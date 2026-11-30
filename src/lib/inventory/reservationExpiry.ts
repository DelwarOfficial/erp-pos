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

const RESERVATION_TTL_MINUTES = parseInt(process.env.RESERVATION_TTL_MINUTES ?? '30', 10);

/** Releases one active reservation: marks it expired and gives back its reserved quantity. */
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
      buildTenantContext({ companyId: r.companyId, userId: 'system:reservation-expiry', branchIds: [], isGlobal: true }),
      tx => releaseExpiredReservation(tx, r.id),
    );
    if (released) expired++;
  }

  return { expired };
}
