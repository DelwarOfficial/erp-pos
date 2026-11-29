// Bug-hunt workstream 7: foreign-currency amounts are converted to BDT before
// they are posted or compared with BDT, at the rate the sale recorded.
//   - a $100 return on a sale at rate 120 credits ৳12,000, not ৳100;
//   - a customer with a ৳20,000 limit cannot take $1,000 on credit;
//   - a BDT collection pays a USD installment at the converted amount;
//   - BDT sales and returns are unchanged.
// Disposable MariaDB.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { withTenant } from '@/lib/db/transaction';
import { postSale } from '@/domain/commands/m3/PostSale';
import { postSaleReturn } from '@/domain/commands/m3/PostSaleReturn';
import { collectCustomerPayment } from '@/domain/receivables/CollectCustomerPayment';
import { installmentBalances } from '@/domain/receivables/balances';
import { addDays, localDate } from '@/domain/receivables/calendar';
import { ensureSyntheticIssuerTenant } from './helpers/disposableFixtures';

const db = new PrismaClient();
const COMPANY_ID = randomUUID();
let fx: Awaited<ReturnType<typeof ensureSyntheticIssuerTenant>>;
let warehouseId: string;
let productId: string;
const ctx = () => ({ companyId: COMPANY_ID, branchIds: [], allBranches: true, isGlobal: false, correlationId: randomUUID(), requestId: randomUUID() }) as never;

const customer = (creditLimit: number) => db.customer.create({ data: { companyId: COMPANY_ID, name: `FX ${randomUUID().slice(0, 6)}`, creditLimit } });

/** A credit sale of `total` in `currency`, all of it due in 30 days. */
function creditSale(customerId: string, total: number, currencyCode: string, exchangeRate: number) {
  return withTenant(ctx(), tx => postSale(tx, {
    companyId: COMPANY_ID, branchId: fx.branches[0].id, warehouseId, cashierId: fx.user.id, customerId,
    currencyCode, exchangeRate, businessDate: new Date(),
    items: [{ productId, qty: 1, unitPrice: total }], payments: [],
    paymentArrangement: { type: 'installments', installments: [{ dueDate: addDays(localDate('Asia/Dhaka'), 30), amount: String(total) }] },
  }, randomUUID()));
}

async function returnAll(saleId: string) {
  const item = await db.saleItem.findFirstOrThrow({ where: { saleId } });
  const ret = await withTenant(ctx(), tx => postSaleReturn(tx, {
    saleId, companyId: COMPANY_ID, branchId: fx.branches[0].id, warehouseId, postedBy: fx.user.id, businessDate: new Date(),
    disposition: 'scrap', reason: 'Not wanted', items: [{ saleItemId: item.id, qtyReturned: 1, condition: 'scrap' }],
  }, randomUUID()));
  const entry = await db.journalEntry.findFirstOrThrow({ where: { companyId: COMPANY_ID, sourceType: 'sale_return', sourceId: `${ret.saleReturnId}:credit` }, include: { lines: true } });
  const sum = (k: 'debitBase' | 'creditBase') => entry.lines.reduce((s, l) => s.plus(l[k]), new Prisma.Decimal(0)).toFixed(2);
  return { debit: sum('debitBase'), credit: sum('creditBase') };
}

beforeAll(async () => {
  const target = new URL(process.env.DATABASE_URL ?? '');
  if (target.hostname !== '127.0.0.1' || target.port !== '43318' || target.pathname !== '/readiness_20260912_disposable') {
    throw new Error('Only the known local synthetic disposable MariaDB is permitted');
  }
  fx = await ensureSyntheticIssuerTenant(db, { companyId: COMPANY_ID, label: 'FX', code: `SYN-FX-${COMPANY_ID.slice(0, 8)}` });
  await db.featureFlag.upsert({ where: { companyId_flagKey: { companyId: COMPANY_ID, flagKey: 'credit_sales' } },
    update: { enabled: true }, create: { companyId: COMPANY_ID, flagKey: 'credit_sales', enabled: true, updatedBy: fx.user.id } });
  warehouseId = (await db.warehouse.create({ data: { companyId: COMPANY_ID, branchId: fx.branches[0].id, name: 'FX WH', code: 'FXWH' } })).id;
  const category = await db.category.create({ data: { companyId: COMPANY_ID, name: 'FX', code: 'FXCAT' } });
  const unit = await db.unit.create({ data: { companyId: COMPANY_ID, name: 'Piece', code: 'FXPC' } });
  productId = (await db.product.create({ data: { companyId: COMPANY_ID, name: 'FX plan', code: 'FX-1', productType: 'service', categoryId: category.id, unitId: unit.id } })).id;
}, 120_000);
afterAll(() => db.$disconnect());

describe('foreign currency is converted to BDT', () => {
  it('a $100 return at rate 120 credits ৳12,000, and the entry balances', async () => {
    const c = await customer(1_000_000);
    const sale = await creditSale(c.id, 100, 'USD', 120);
    expect(await returnAll(sale.saleId)).toEqual({ debit: '12000.00', credit: '12000.00' });
  });

  it('a BDT return is unchanged', async () => {
    const c = await customer(1_000_000);
    const sale = await creditSale(c.id, 100, 'BDT', 1);
    expect(await returnAll(sale.saleId)).toEqual({ debit: '100.00', credit: '100.00' });
  });

  it('a ৳20,000 limit refuses $1,000 on credit but still allows ৳1,000', async () => {
    const c = await customer(20_000);
    await expect(creditSale(c.id, 1000, 'USD', 120)).rejects.toMatchObject({ code: 'CREDIT_LIMIT_EXCEEDED' });
    await expect(creditSale(c.id, 1000, 'BDT', 1)).resolves.toBeTruthy();
  });

  it('counts an open USD installment at its BDT value against the limit', async () => {
    const c = await customer(20_000);
    await creditSale(c.id, 150, 'USD', 120); // ৳18,000 owed
    await expect(creditSale(c.id, 3000, 'BDT', 1)).rejects.toMatchObject({ code: 'CREDIT_LIMIT_EXCEEDED' });
  });

  it('a ৳6,000 collection pays $50 of a $100 installment at rate 120', async () => {
    const c = await customer(1_000_000);
    await creditSale(c.id, 100, 'USD', 120);
    const out = await withTenant(ctx(), tx => collectCustomerPayment(tx, {
      companyId: COMPANY_ID, branchId: fx.branches[0].id, customerId: c.id, amount: '6000', financialAccountId: fx.cash.id,
      paymentMethod: 'bank_transfer', businessDate: new Date(), collectedBy: fx.user.id,
    }, randomUUID()));
    expect(out.applied).toEqual([expect.objectContaining({ amount: '6000.00', remaining: '50.00' })]);
    expect(out.customerOutstanding).toBe('6000.00');
    const [b] = await withTenant(ctx(), tx => installmentBalances(tx, COMPANY_ID, { customerId: c.id }));
    expect(b.outstanding.toFixed(2)).toBe('50.00');
    // More than the ৳6,000 still owed is refused.
    await expect(withTenant(ctx(), tx => collectCustomerPayment(tx, {
      companyId: COMPANY_ID, branchId: fx.branches[0].id, customerId: c.id, amount: '6000.01', financialAccountId: fx.cash.id,
      paymentMethod: 'bank_transfer', businessDate: new Date(), collectedBy: fx.user.id,
    }, randomUUID()))).rejects.toMatchObject({ httpStatus: 409 });
  });
});
