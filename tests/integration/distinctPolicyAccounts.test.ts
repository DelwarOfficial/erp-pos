// Bug-hunt workstream 9: an accounting policy whose core accounts (inventory,
// COGS, revenue, AR, AP) collapse onto one account is refused when saved, and
// a sale under a policy already saved that way fails instead of posting a
// journal that nets to zero. Disposable MariaDB; only the session is stubbed.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { ensureSyntheticIssuerTenant } from './helpers/disposableFixtures';

const auth = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/lib/auth/middleware', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/auth/middleware')>()),
  authenticateRequest: async () => auth.current,
}));
import { PUT as putPolicy } from '@/app/api/v1/accounting-policies/route';
import { postSale } from '@/domain/commands/m3/PostSale';
import { withTenant } from '@/lib/db/transaction';
import { ensureOpenShift } from '../helpers/openShift';

const db = new PrismaClient();
const COMPANY_ID = randomUUID();
let fx: Awaited<ReturnType<typeof ensureSyntheticIssuerTenant>>;
let userId: string;
let warehouseId: string;
let productId: string;
let cashCoaId: string;
const ctx = () => ({ companyId: COMPANY_ID, branchIds: [], allBranches: true, isGlobal: false, userId, correlationId: randomUUID(), requestId: randomUUID() }) as never;

const save = (body: Record<string, string>) => putPolicy(new NextRequest('http://local.test/api/v1/accounting-policies', {
  method: 'PUT', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `t-${randomUUID()}` }, body: JSON.stringify(body),
}));

beforeAll(async () => {
  const target = new URL(process.env.DATABASE_URL ?? '');
  if (target.hostname !== '127.0.0.1' || target.port !== '43318' || target.pathname !== '/readiness_20260912_disposable') {
    throw new Error('Only the known local synthetic disposable MariaDB is permitted');
  }
  fx = await ensureSyntheticIssuerTenant(db, { companyId: COMPANY_ID, label: 'POL', code: `SYN-POL-${COMPANY_ID.slice(0, 8)}` });
  cashCoaId = fx.cash.chartOfAccountId;
  const perm = await db.permission.findFirstOrThrow({ where: { code: 'journal.post' } });
  const role = await db.role.create({ data: { companyId: COMPANY_ID, name: `policy-${randomUUID().slice(0, 6)}`, permissions: { create: { permissionId: perm.id } } } });
  userId = (await db.user.create({ data: { companyId: COMPANY_ID, name: 'Policy admin', email: `${randomUUID()}@example.invalid`,
    passwordHash: 'x', accessScope: 'global', roles: { create: { roleId: role.id } } } })).id;
  auth.current = { userId, companyId: COMPANY_ID, branchIds: [], accessScope: 'global', isGlobal: false, ctx: ctx() };
  warehouseId = (await db.warehouse.create({ data: { companyId: COMPANY_ID, branchId: fx.branches[0].id, name: 'Pol WH', code: 'POLWH' } })).id;
  await ensureOpenShift(db, { companyId: COMPANY_ID, branchId: fx.branches[0].id, cashierId: userId, warehouseId, cashAccountId: fx.cash.id });
  const category = await db.category.create({ data: { companyId: COMPANY_ID, name: 'Pol', code: 'POLCAT' } });
  const unit = await db.unit.create({ data: { companyId: COMPANY_ID, name: 'Piece', code: 'POLPC' } });
  productId = (await db.product.create({ data: { companyId: COMPANY_ID, name: 'Pol service', code: 'POL-1', productType: 'service', categoryId: category.id, unitId: unit.id } })).id;
}, 120_000);
afterAll(() => db.$disconnect());

const cashSale = () => withTenant(ctx(), tx => postSale(tx, {
  companyId: COMPANY_ID, branchId: fx.branches[0].id, warehouseId, cashierId: userId, currencyCode: 'BDT', exchangeRate: 1,
  businessDate: new Date(), items: [{ productId, qty: 1, unitPrice: 100 }],
  payments: [{ paymentMethod: 'cash', amount: 100, financialAccountId: fx.cash.id }],
} as never, randomUUID()));

describe('accounting policy accounts must be distinct', () => {
  it('refuses to save a policy with every sale account on the cash account, naming it', async () => {
    const before = await db.accountingPolicy.findUniqueOrThrow({ where: { companyId: COMPANY_ID } });
    const res = await save({ inventory_account_id: cashCoaId, cogs_account_id: cashCoaId, sales_revenue_account_id: cashCoaId,
      ar_account_id: cashCoaId, ap_account_id: cashCoaId });
    expect(res.status).toBe(409);
    const err = (await res.json()).error;
    const cash = await db.chartOfAccount.findUniqueOrThrow({ where: { id: cashCoaId } });
    expect(err.message).toContain(cash.code);
    expect(err.details).toMatchObject({ account_id: cashCoaId });
    expect(await db.accountingPolicy.findUniqueOrThrow({ where: { companyId: COMPANY_ID } })).toEqual(before);
  });

  it('refuses a single change that puts revenue on the AR account', async () => {
    const policy = await db.accountingPolicy.findUniqueOrThrow({ where: { companyId: COMPANY_ID } });
    expect((await save({ sales_revenue_account_id: policy.arAccountId })).status).toBe(409);
  });

  it('saves a change that keeps the accounts distinct, and the sale posts', async () => {
    const policy = await db.accountingPolicy.findUniqueOrThrow({ where: { companyId: COMPANY_ID } });
    const res = await save({ purchase_variance_account_id: policy.purchaseVarianceAccountId });
    expect(res.status).toBe(200);
    await expect(cashSale()).resolves.toBeTruthy();
  });

  it('a sale under an already-collapsed policy fails instead of posting a net-zero journal', async () => {
    const original = await db.accountingPolicy.findUniqueOrThrow({ where: { companyId: COMPANY_ID } });
    await db.accountingPolicy.update({ where: { companyId: COMPANY_ID }, data: {
      inventoryAccountId: cashCoaId, cogsAccountId: cashCoaId, salesRevenueAccountId: cashCoaId, arAccountId: cashCoaId, apAccountId: cashCoaId } });
    const sales = await db.sale.count({ where: { companyId: COMPANY_ID } });
    try {
      await expect(cashSale()).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: { account_id: cashCoaId } });
      expect(await db.sale.count({ where: { companyId: COMPANY_ID } })).toBe(sales);
    } finally {
      await db.accountingPolicy.update({ where: { companyId: COMPANY_ID }, data: {
        inventoryAccountId: original.inventoryAccountId, cogsAccountId: original.cogsAccountId, salesRevenueAccountId: original.salesRevenueAccountId,
        arAccountId: original.arAccountId, apAccountId: original.apAccountId } });
    }
  });
});
