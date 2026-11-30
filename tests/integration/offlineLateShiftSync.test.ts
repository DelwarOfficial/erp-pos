// An offline till can send a cash sale after the shift it was taken in has
// closed. The sale goes to that shift; the shift's expected cash and variance
// are corrected, and the overage the close booked for that cash is moved back
// out of cash over/short. A sale taken when no shift was open is refused.
// Disposable MariaDB.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { withTenant } from '@/lib/db/transaction';
import { applyOfflineCommand } from '@/domain/offline/applyOfflineCommand';
import { ensureSyntheticIssuerTenant } from './helpers/disposableFixtures';

const db = new PrismaClient();
const COMPANY_ID = randomUUID();
let fx: Awaited<ReturnType<typeof ensureSyntheticIssuerTenant>>;
let warehouseId: string;
let productId: string;
const ctx = () => ({ companyId: COMPANY_ID, branchIds: [], allBranches: true, isGlobal: false, userId: fx.user.id, correlationId: randomUUID(), requestId: randomUUID() }) as never;
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);

const offlineSale = (takenAt: Date, amount = 100) => withTenant(ctx(), tx => applyOfflineCommand(tx, {
  companyId: COMPANY_ID, userId: fx.user.id, commandType: 'cash_sale',
  payload: { cashier_id: fx.user.id, branch_id: fx.branches[0].id, warehouse_id: warehouseId, currency_code: 'BDT', exchange_rate: 1,
    business_date: takenAt.toISOString(), items: [{ product_id: productId, qty: 1, unit_price: amount }],
    payments: [{ payment_method: 'cash', amount, financial_account_id: fx.cash.id }] },
}, randomUUID()));

beforeAll(async () => {
  const target = new URL(process.env.DATABASE_URL ?? '');
  if (target.hostname !== '127.0.0.1' || target.port !== '43318' || target.pathname !== '/readiness_20260912_disposable') {
    throw new Error('Only the known local synthetic disposable MariaDB is permitted');
  }
  fx = await ensureSyntheticIssuerTenant(db, { companyId: COMPANY_ID, label: 'LATE', code: `SYN-LATE-${COMPANY_ID.slice(0, 8)}` });
  warehouseId = (await db.warehouse.create({ data: { companyId: COMPANY_ID, branchId: fx.branches[0].id, name: 'Late WH', code: 'LATEWH' } })).id;
  const category = await db.category.create({ data: { companyId: COMPANY_ID, name: 'Late', code: 'LATECAT' } });
  const unit = await db.unit.create({ data: { companyId: COMPANY_ID, name: 'Piece', code: 'LATEPC' } });
  productId = (await db.product.create({ data: { companyId: COMPANY_ID, name: 'Late service', code: 'LATE-1', productType: 'service', categoryId: category.id, unitId: unit.id } })).id;
  // A shift that ran from 3 hours ago to 1 hour ago. The drawer was counted at
  // ৳100 with nothing expected, so the close booked a ৳100 overage.
  await db.cashierShift.create({ data: { companyId: COMPANY_ID, branchId: fx.branches[0].id, warehouseId, cashierId: fx.user.id, cashAccountId: fx.cash.id,
    status: 'closed', openedAt: ago(180), closedAt: ago(60), openingFloat: 0, expectedClosingCash: 0, countedClosingCash: 100, variance: 100 } });
}, 120_000);
afterAll(() => db.$disconnect());

describe('offline cash sale synced after its shift closed', () => {
  it('goes to the shift it was taken in and corrects that shift', async () => {
    const out = await offlineSale(ago(120));
    expect(out).toMatchObject({ status: 'applied', resourceType: 'sale' });
    const saleId = (out as { resourceId: string }).resourceId;

    const shift = await db.cashierShift.findFirstOrThrow({ where: { companyId: COMPANY_ID } });
    const payment = await db.payment.findFirstOrThrow({ where: { companyId: COMPANY_ID, allocations: { some: { saleId } } } });
    expect(payment.cashierShiftId).toBe(shift.id);
    expect(new Prisma.Decimal(shift.expectedClosingCash!).toFixed(2)).toBe('100.00');
    expect(new Prisma.Decimal(shift.variance!).toFixed(2)).toBe('0.00');

    const entry = await db.journalEntry.findFirstOrThrow({ where: { companyId: COMPANY_ID, sourceType: 'cashier_shift', sourceId: `${shift.id}:late:${saleId}` }, include: { lines: true } });
    const policy = await db.accountingPolicy.findUniqueOrThrow({ where: { companyId: COMPANY_ID } });
    const overShort = entry.lines.find(l => l.chartOfAccountId === policy.cashOverShortAccountId)!;
    const cash = entry.lines.find(l => l.chartOfAccountId === fx.cash.chartOfAccountId)!;
    expect([overShort.debitBase.toFixed(2), cash.creditBase.toFixed(2)]).toEqual(['100.00', '100.00']);
  });

  it('refuses a sale taken when the cashier had no open shift', async () => {
    await expect(offlineSale(ago(30))).rejects.toMatchObject({ code: 'NO_OPEN_SHIFT' });
  });
});
