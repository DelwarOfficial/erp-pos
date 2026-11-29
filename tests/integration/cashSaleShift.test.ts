// Bug-hunt workstream 3: a cash sale must be taken inside the cashier's own
// open shift, because shift close counts only the payments inside a shift.
// Against the disposable MariaDB, each case rolled back:
//   - cash with no open shift is refused and posts nothing;
//   - cash on the cashier's own open shift posts and is counted at close;
//   - cash with no shift named goes to the cashier's open shift;
//   - another cashier's shift, a closed shift or another branch's is refused;
//   - card and other non-cash sales still post without a shift.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { postSale } from '@/domain/commands/m3/PostSale';
import { closeCashierShift } from '@/domain/commands/m3/CashierShift';
import { runInTenantContext } from '@/lib/db/transaction';
import { DomainError } from '@/lib/errors/codes';
import { ensureSyntheticIssuerTenant } from './helpers/disposableFixtures';

const db = new PrismaClient();
const COMPANY_ID = 'c5d7e8f9-0a12-4c67-f890-b4c5d6e7f809';
const ROLLBACK = new Error('ROLLBACK_CASH_SALE_SHIFT');
let fx: Awaited<ReturnType<typeof ensureSyntheticIssuerTenant>>;

beforeAll(async () => {
  const target = new URL(process.env.DATABASE_URL ?? '');
  if (target.hostname !== '127.0.0.1' || target.port !== '43318' || target.pathname !== '/readiness_20260912_disposable') {
    throw new Error('Only the known local synthetic disposable MariaDB is permitted');
  }
  fx = await ensureSyntheticIssuerTenant(db, { companyId: COMPANY_ID, label: 'CS', code: 'SYN-CS' });
}, 120_000);
afterAll(() => db.$disconnect());

async function probe(body: (tx: Prisma.TransactionClient) => Promise<void>) {
  const ctx = { companyId: COMPANY_ID, branchIds: [], allBranches: true, isGlobal: false, correlationId: randomUUID(), requestId: randomUUID() } as never;
  try { await runInTenantContext(ctx, () => db.$transaction(async tx => { await body(tx); throw ROLLBACK; }, { timeout: 60_000 })); }
  catch (error) { if (error !== ROLLBACK) throw error; }
}

async function setup(tx: Prisma.TransactionClient) {
  const branch = fx.branches[0];
  const tag = randomUUID().slice(0, 6);
  const warehouse = await tx.warehouse.create({ data: { companyId: COMPANY_ID, branchId: branch.id, code: `CS${tag}`, name: `CS ${tag}`, isActive: true } });
  const unit = await tx.unit.create({ data: { companyId: COMPANY_ID, code: `CS${tag}`, name: `Piece ${tag}` } });
  const category = await tx.category.create({ data: { companyId: COMPANY_ID, code: `CS${tag}`, name: `General ${tag}` } });
  // A service needs no stock.
  const product = await tx.product.create({ data: { companyId: COMPANY_ID, code: `CS-${tag}`, name: 'Repair', productType: 'service',
    unitId: unit.id, categoryId: category.id, defaultPrice: 500, isActive: true } });
  const person = (name: string) => tx.user.create({ data: { companyId: COMPANY_ID, name, email: `${randomUUID()}@example.invalid`, passwordHash: 'x' } });
  const cashier = await person('Cashier');
  const other = await person('Other cashier');
  const shiftOf = (cashierId: string, branchId = branch.id, status = 'open') => tx.cashierShift.create({ data: {
    companyId: COMPANY_ID, branchId, warehouseId: warehouse.id, cashierId, cashAccountId: fx.cash.id, openingFloat: 0, status } });
  const sale = (extra: { cashierShiftId?: string; paymentMethod?: string } = {}) => postSale(tx, {
    companyId: COMPANY_ID, branchId: branch.id, warehouseId: warehouse.id, cashierId: cashier.id,
    currencyCode: 'BDT', exchangeRate: 1, businessDate: new Date(), cashierShiftId: extra.cashierShiftId,
    items: [{ productId: product.id, qty: 1, unitPrice: 500 }],
    payments: [{ paymentMethod: extra.paymentMethod ?? 'cash', amount: 500, financialAccountId: fx.cash.id }],
  }, randomUUID());
  const salesBy = () => tx.sale.count({ where: { companyId: COMPANY_ID, billerId: cashier.id } });
  return { cashier, other, shiftOf, sale, salesBy };
}

const refusal = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (err: unknown) => err);
  expect(e).toBeInstanceOf(DomainError);
  return e as DomainError;
};

describe('cash sales need the cashier\'s open shift', () => {
  it('refuses cash with no open shift, and posts nothing', async () => {
    await probe(async tx => {
      const s = await setup(tx);
      const e = await refusal(s.sale());
      expect(e.code).toBe('NO_OPEN_SHIFT');
      expect(e.httpStatus).toBe(409);
      expect(await s.salesBy()).toBe(0);
    });
  });

  it('posts cash on the cashier\'s own open shift, and shift close counts it', async () => {
    await probe(async tx => {
      const s = await setup(tx);
      const shift = await s.shiftOf(s.cashier.id);
      const posted = await s.sale({ cashierShiftId: shift.id });
      expect((await tx.sale.findUniqueOrThrow({ where: { id: posted.saleId } })).cashierShiftId).toBe(shift.id);
      const close = await closeCashierShift(tx, { companyId: COMPANY_ID, shiftId: shift.id, countedClosingCash: 500, closedBy: s.cashier.id, closerCanApprove: false }, randomUUID());
      expect(close.expectedCash).toBe(500);
      expect(close.variance).toBe(0);
    });
  });

  it('puts cash with no shift named on the cashier\'s open shift', async () => {
    await probe(async tx => {
      const s = await setup(tx);
      const shift = await s.shiftOf(s.cashier.id);
      const posted = await s.sale();
      expect((await tx.sale.findUniqueOrThrow({ where: { id: posted.saleId } })).cashierShiftId).toBe(shift.id);
      const payment = await tx.payment.findFirstOrThrow({ where: { companyId: COMPANY_ID, cashierShiftId: shift.id } });
      expect(payment.paymentMethod).toBe('cash');
    });
  });

  it('refuses another cashier\'s shift, a closed shift and another branch\'s shift', async () => {
    await probe(async tx => {
      const s = await setup(tx);
      const theirs = await s.shiftOf(s.other.id);
      const closed = await s.shiftOf(s.cashier.id, fx.branches[0].id, 'closed');
      const elsewhere = await s.shiftOf(s.cashier.id, fx.branches[1].id);
      for (const shift of [theirs, closed, elsewhere]) {
        const e = await refusal(s.sale({ cashierShiftId: shift.id }));
        expect(e.code).toBe('NO_OPEN_SHIFT');
      }
      // Another cashier's open shift is not used for a sale that names none.
      expect((await refusal(s.sale())).code).toBe('NO_OPEN_SHIFT');
      expect(await s.salesBy()).toBe(0);
    });
  });

  it('still posts a card sale without a shift', async () => {
    await probe(async tx => {
      const s = await setup(tx);
      const posted = await s.sale({ paymentMethod: 'card' });
      expect((await tx.sale.findUniqueOrThrow({ where: { id: posted.saleId } })).cashierShiftId).toBeNull();
    });
  });
});
