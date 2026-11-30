// src/lib/inventory/reservationExpiry.ts
// Releases stale cart/hold reservations older than the configured TTL.
// Per §5.6 stock_reservations + §20.D11 hold rules.
//
// A reservation never takes stock out of qty_on_hand; it only raises
// qty_reserved. Expiry therefore only lowers qty_reserved again. It used to
// post an adjustment_in at cost 0, which added stock that never existed and
// pulled the moving-average cost toward zero.

import { Prisma } from '@prisma/client';
import { systemDb as db } from '@/lib/db';
import { withTenant, buildTenantContext } from '@/lib/db/transaction';
import { randomUUID } from 'node:crypto';
import { validateSerialTransition } from '@/domain/inventory/stockMovement';

const RESERVATION_TTL_MINUTES = parseInt(process.env.RESERVATION_TTL_MINUTES ?? '30', 10);
const SYSTEM_USER = 'system:reservation-expiry';

/** Releases one active reservation: marks it expired, gives back its reserved quantity and returns its serials to stock. */
export async function releaseExpiredReservation(tx: Prisma.TransactionClient, reservationId: string): Promise<boolean> {
  const r = await tx.stockReservation.findUnique({ where: { id: reservationId } });
  if (!r || r.status !== 'active') return false;
  // Only the run that flips it from 'active' gives the quantity back, so a
  // reservation consumed or released meanwhile is not released twice.
  const now = new Date();
  const flipped = await tx.stockReservation.updateMany({
    where: { id: r.id, status: 'active' },
    data: { status: 'expired', releasedAt: now },
  });
  if (flipped.count === 0) return false;
  const stock = await tx.warehouseStock.findUnique({
    where: { companyId_warehouseId_productId: { companyId: r.companyId, warehouseId: r.warehouseId, productId: r.productId } },
  });
  if (stock) {
    const left = new Prisma.Decimal(stock.qtyReserved).minus(r.qty);
    await tx.warehouseStock.update({
      where: { id: stock.id },
      data: { qtyReserved: left.lt(0) ? 0 : left, version: { increment: 1 } },
    });
  }
  // Serials this reservation held go back to stock in the same warehouse,
  // or they would stay 'reserved' with nothing holding them and could never
  // be sold or moved.
  const serials = await tx.productSerial.findMany({ where: { companyId: r.companyId, currentReservationId: r.id, status: 'reserved' } });
  if (serials.length) {
    const event = await tx.businessEvent.create({ data: { companyId: r.companyId, eventType: 'reservation.expired',
      sourceType: 'stock_reservation', sourceId: r.id, correlationId: randomUUID(), occurredAt: now } });
    let lineNo = 1;
    for (const serial of serials) {
      validateSerialTransition(serial.status, 'in_stock');
      await tx.productSerial.update({ where: { id: serial.id }, data: { status: 'in_stock', currentReservationId: null, version: { increment: 1 }, updatedAt: now } });
      await tx.serialEvent.create({ data: { companyId: r.companyId, serialId: serial.id, eventId: event.id, eventLineNo: lineNo++,
        eventType: 'reservation.expired', fromStatus: 'reserved', toStatus: 'in_stock',
        fromWarehouseId: serial.currentWarehouseId, toWarehouseId: serial.currentWarehouseId,
        referenceType: 'stock_reservation', referenceId: r.id, createdBy: SYSTEM_USER } });
    }
  }
  return true;
}

export async function expireStaleReservations(): Promise<{ expired: number }> {
  const cutoff = new Date(Date.now() - RESERVATION_TTL_MINUTES * 60 * 1000);

  const stale = await db.stockReservation.findMany({
    where: {
      status: 'active',
      expiresAt: { lt: cutoff },
    },
    select: { id: true, companyId: true },
    take: 200,
  });

  let expired = 0;
  for (const r of stale) {
    const released = await withTenant(
      buildTenantContext({ companyId: r.companyId, userId: SYSTEM_USER, branchIds: [], isGlobal: true }),
      tx => releaseExpiredReservation(tx, r.id),
    );
    if (released) expired++;
  }

  return { expired };
}
