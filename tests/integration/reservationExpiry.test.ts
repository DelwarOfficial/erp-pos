// Bug-hunt workstream 8: an expired reservation gives back its reserved
// quantity and nothing else. It must not add stock or change the
// moving-average cost, and it must not post an adjustment_in.
// Disposable MariaDB.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { withTenant } from '@/lib/db/transaction';
import { expireStaleReservations, releaseExpiredReservation } from '@/lib/inventory/reservationExpiry';
import { ensureSyntheticIssuerTenant } from './helpers/disposableFixtures';

const db = new PrismaClient();
const COMPANY_ID = randomUUID();
let warehouseId: string;
let categoryId: string;
let unitId: string;
const ctx = () => ({ companyId: COMPANY_ID, branchIds: [], allBranches: true, isGlobal: true, correlationId: randomUUID(), requestId: randomUUID() }) as never;

/** 10 units on hand at ৳50, with an active reservation of 3 that expired an hour ago. */
async function reservedStock() {
  const tag = randomUUID().slice(0, 6);
  const product = await db.product.create({ data: { companyId: COMPANY_ID, name: `Res ${tag}`, code: `RES-${tag}`, categoryId, unitId } });
  const stock = await db.warehouseStock.create({ data: { companyId: COMPANY_ID, warehouseId, productId: product.id, qtyOnHand: 10, qtyReserved: 3, movingAverageCost: 50 } });
  const reservation = await db.stockReservation.create({ data: { companyId: COMPANY_ID, warehouseId, productId: product.id,
    reservationType: 'hold', referenceId: randomUUID(), qty: 3, status: 'active', expiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000) } });
  return { productId: product.id, stockId: stock.id, reservationId: reservation.id };
}

beforeAll(async () => {
  const target = new URL(process.env.DATABASE_URL ?? '');
  if (target.hostname !== '127.0.0.1' || target.port !== '43318' || target.pathname !== '/readiness_20260912_disposable') {
    throw new Error('Only the known local synthetic disposable MariaDB is permitted');
  }
  const fx = await ensureSyntheticIssuerTenant(db, { companyId: COMPANY_ID, label: 'RES', code: `SYN-RES-${COMPANY_ID.slice(0, 8)}` });
  warehouseId = (await db.warehouse.create({ data: { companyId: COMPANY_ID, branchId: fx.branches[0].id, name: 'Res WH', code: 'RESWH' } })).id;
  categoryId = (await db.category.create({ data: { companyId: COMPANY_ID, name: 'Res', code: 'RESCAT' } })).id;
  unitId = (await db.unit.create({ data: { companyId: COMPANY_ID, name: 'Piece', code: 'RESPC' } })).id;
}, 120_000);
afterAll(() => db.$disconnect());

describe('reservation expiry', () => {
  it('gives back the reserved quantity without adding stock or changing cost', async () => {
    const { productId, stockId, reservationId } = await reservedStock();
    await expireStaleReservations();

    const stock = await db.warehouseStock.findUniqueOrThrow({ where: { id: stockId } });
    expect(stock.qtyOnHand.toFixed(2)).toBe('10.00');
    expect(stock.movingAverageCost.toFixed(2)).toBe('50.00');
    expect(stock.qtyReserved.toFixed(2)).toBe('0.00');
    expect((await db.stockReservation.findUniqueOrThrow({ where: { id: reservationId } })).status).toBe('expired');
    expect(await db.stockMovement.count({ where: { companyId: COMPANY_ID, productId } })).toBe(0);
  });

  it('releases a reservation only once', async () => {
    const { stockId, reservationId } = await reservedStock();
    await db.warehouseStock.update({ where: { id: stockId }, data: { qtyReserved: 5 } }); // another hold of 2 on the same stock
    expect(await withTenant(ctx(), tx => releaseExpiredReservation(tx, reservationId))).toBe(true);
    expect(await withTenant(ctx(), tx => releaseExpiredReservation(tx, reservationId))).toBe(false);
    expect((await db.warehouseStock.findUniqueOrThrow({ where: { id: stockId } })).qtyReserved.toFixed(2)).toBe('2.00');
  });

  it('returns the serials it held to stock in the same warehouse', async () => {
    const { productId, reservationId } = await reservedStock();
    await db.product.update({ where: { id: productId }, data: { isSerialized: true } });
    const numbers = [0, 1, 2].map(() => `SN-${randomUUID().slice(0, 8)}`);
    for (const serialNumber of numbers) {
      await db.productSerial.create({ data: { companyId: COMPANY_ID, productId, serialNumber, status: 'reserved',
        currentWarehouseId: warehouseId, currentReservationId: reservationId } });
    }
    await expireStaleReservations();

    const serials = await db.productSerial.findMany({ where: { companyId: COMPANY_ID, serialNumber: { in: numbers } } });
    expect(serials.map(s => [s.status, s.currentReservationId, s.currentWarehouseId])).toEqual(numbers.map(() => ['in_stock', null, warehouseId]));
    const events = await db.serialEvent.findMany({ where: { companyId: COMPANY_ID, referenceType: 'stock_reservation', referenceId: reservationId } });
    expect(events).toHaveLength(3);
    expect(events.every(e => e.fromStatus === 'reserved' && e.toStatus === 'in_stock')).toBe(true);
  });


});
