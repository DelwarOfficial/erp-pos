// Workstream 2: maker must not equal checker, against the disposable MariaDB.
//
// A sale discount above sale_discount_threshold and a manual journal above
// journal_adjustment_threshold used to pass for anyone holding
// approval.resolve: a manager approved their own. Now each needs an approved
// request resolved by a different user, used once, and the audit log names the
// approver. The journal running total is read inside the posting transaction
// under a lock, so two journals posted at once cannot both pass on one total.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { ensureSyntheticIssuerTenant } from './helpers/disposableFixtures';
import { ensureOpenShift } from '../helpers/openShift';
import { runInTenantContext } from '@/lib/db/transaction';
import { postSale } from '@/domain/commands/m3/PostSale';
import { DomainError } from '@/lib/errors/codes';

const auth = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/lib/auth/middleware', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/auth/middleware')>()),
  authenticateRequest: async () => auth.current,
}));
// The poster's fresh MFA is a separate control (requireMfaForAction); assume it passed.
vi.mock('@/lib/auth/requireMfa', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/auth/requireMfa')>()),
  requireMfaForAction: async () => undefined,
}));
import { POST as postJournal } from '@/app/api/v1/journal-entries/route';

const db = new PrismaClient();
const COMPANY_ID = 'c7d8e9f0-a1b2-4c3d-8e4f-5a6b7c8d9e0f';
const ROLLBACK = new Error('ROLLBACK_MAKER_CHECKER');
let fx: Awaited<ReturnType<typeof ensureSyntheticIssuerTenant>>;
let roleId: string;
let approverId: string;
let debitAccount: string;
let creditAccount: string;

beforeAll(async () => {
  const target = new URL(process.env.DATABASE_URL ?? '');
  if (target.hostname !== '127.0.0.1' || target.port !== '43318' || target.pathname !== '/readiness_20260912_disposable') {
    throw new Error('Only the known local synthetic disposable MariaDB is permitted');
  }
  fx = await ensureSyntheticIssuerTenant(db, { companyId: COMPANY_ID, label: 'MC', code: 'SYN-MC' });
  // A manager: may post journals and resolve approvals. Holding both used to be enough.
  const perms = await db.permission.findMany({ where: { code: { in: ['journal.post', 'approval.resolve'] } } });
  expect(perms).toHaveLength(2);
  roleId = (await db.role.create({ data: { companyId: COMPANY_ID, name: `manager-${randomUUID().slice(0, 6)}`, permissions: { create: perms.map(p => ({ permissionId: p.id })) } } })).id;
  approverId = await newUser();
  const account = async (cls: string, nb: string) => (await db.chartOfAccount.findFirst({ where: { companyId: COMPANY_ID, code: 'mc-' + cls } })
    ?? await db.chartOfAccount.create({ data: { companyId: COMPANY_ID, code: 'mc-' + cls, name: 'MC ' + cls, accountClass: cls, accountSubtype: cls === 'expense' ? 'operating_expense' : 'current_liability', normalBalance: nb, allowManualPosting: true } })).id;
  debitAccount = await account('expense', 'D');
  creditAccount = await account('liability', 'C');
}, 120_000);
afterAll(() => db.$disconnect());

async function newUser() {
  return (await db.user.create({ data: { companyId: COMPANY_ID, name: 'Manager', email: `${randomUUID()}@example.invalid`, passwordHash: 'x', accessScope: 'global',
    roles: { create: { roleId } } } })).id;
}
function as(userId: string) {
  const ctx = { companyId: COMPANY_ID, branchIds: [], allBranches: true, isGlobal: false, userId, correlationId: randomUUID(), requestId: randomUUID() };
  auth.current = { userId, companyId: COMPANY_ID, branchIds: [], accessScope: 'global', isGlobal: false, ctx };
}
async function approval(client: Prisma.TransactionClient | PrismaClient, p: {
  requestType: string; referenceType: string; requestedBy: string; approvedBy: string; amountBase: string;
}) {
  return client.approvalRequest.create({ data: {
    companyId: COMPANY_ID, requestType: p.requestType, referenceType: p.referenceType, referenceId: randomUUID(),
    requestedBy: p.requestedBy, approvedBy: p.approvedBy, status: 'approved', reason: 'test', resolvedAt: new Date(),
    payload: JSON.stringify({ amount_base: p.amountBase }),
  } });
}
const journal = (amount: number, approvalRequestId?: string) => postJournal(new NextRequest('http://local.test/api/v1/journal-entries', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `t-${randomUUID()}` },
  body: JSON.stringify({ entry_date: new Date().toISOString(), description: 'Correction', approval_request_id: approvalRequestId, lines: [
    { chart_of_account_id: debitAccount, debit: amount, credit: 0 },
    { chart_of_account_id: creditAccount, debit: 0, credit: amount },
  ] }) }));
const errorOf = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;

describe('manual journal above the threshold (50,000)', () => {
  it('a manager cannot post it on their own permission', async () => {
    as(await newUser());
    const res = await journal(60_000);
    expect(res.status).toBe(403);
    expect(await errorOf(res)).toBe('APPROVAL_REQUIRED');
  });

  it('a manager cannot approve their own', async () => {
    const poster = await newUser();
    as(poster);
    const own = await approval(db, { requestType: 'journal_adjustment', referenceType: 'journal_entry', requestedBy: poster, approvedBy: poster, amountBase: '60000' });
    const res = await journal(60_000, own.id);
    expect(res.status).toBe(403);
    expect(await errorOf(res)).toBe('SELF_APPROVAL_PROHIBITED');
    expect(await db.journalEntry.count({ where: { companyId: COMPANY_ID, createdBy: poster } })).toBe(0);
  });

  it('another user\'s approval posts it once, and the audit row names the approver', async () => {
    const poster = await newUser();
    as(poster);
    const ok = await approval(db, { requestType: 'journal_adjustment', referenceType: 'journal_entry', requestedBy: poster, approvedBy: approverId, amountBase: '60000' });
    const res = await journal(60_000, ok.id);
    expect(res.status).toBe(201);
    const { journalEntryId } = await res.json() as { journalEntryId: string };
    const audit = await db.auditLog.findFirstOrThrow({ where: { companyId: COMPANY_ID, action: 'approval.distinct_approver', entityId: journalEntryId } });
    expect(audit.userId).toBe(poster);
    expect(JSON.parse(audit.afterValue ?? '{}')).toMatchObject({ approval_request_id: ok.id, approved_by: approverId, amount_base: '60000.00' });
    // The same approval does not release a second journal.
    const again = await journal(60_000, ok.id);
    expect(again.status).toBe(409);
  });

  it('an approval for less than the journal is refused', async () => {
    const poster = await newUser();
    as(poster);
    const small = await approval(db, { requestType: 'journal_adjustment', referenceType: 'journal_entry', requestedBy: poster, approvedBy: approverId, amountBase: '55000' });
    const res = await journal(60_000, small.id);
    expect(res.status).toBe(403);
    expect(await errorOf(res)).toBe('APPROVAL_REQUIRED');
  });

  it('two journals posted at once cannot both pass on the same running total', async () => {
    as(await newUser());
    // Each is under the threshold alone; together they cross it.
    const statuses = (await Promise.all([journal(30_000), journal(30_000)])).map(r => r.status).sort();
    expect(statuses).toEqual([201, 403]);
  }, 60_000);
});

describe('sale discount above the threshold (1,000)', () => {
  async function probe(body: (tx: Prisma.TransactionClient, s: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
    const ctx = { companyId: COMPANY_ID, branchIds: [], allBranches: true, isGlobal: false, correlationId: randomUUID(), requestId: randomUUID() } as never;
    try { await runInTenantContext(ctx, () => db.$transaction(async tx => { await body(tx, await setup(tx)); throw ROLLBACK; }, { timeout: 60_000 })); }
    catch (error) { if (error !== ROLLBACK) throw error; }
  }
  async function setup(tx: Prisma.TransactionClient) {
    const branch = fx.branches[0];
    const warehouse = await tx.warehouse.findFirst({ where: { companyId: COMPANY_ID, branchId: branch.id } })
      ?? await tx.warehouse.create({ data: { companyId: COMPANY_ID, branchId: branch.id, code: 'WH-MC', name: 'MC warehouse', isActive: true } });
    await ensureOpenShift(tx, { companyId: COMPANY_ID, branchId: branch.id, cashierId: fx.user.id, warehouseId: warehouse.id, cashAccountId: fx.cash.id });
    const unit = await tx.unit.findFirst({ where: { companyId: COMPANY_ID } }) ?? await tx.unit.create({ data: { companyId: COMPANY_ID, code: 'pc', name: 'Piece' } });
    const category = await tx.category.findFirst({ where: { companyId: COMPANY_ID } }) ?? await tx.category.create({ data: { companyId: COMPANY_ID, code: 'gen', name: 'General' } });
    const product = await tx.product.create({ data: { companyId: COMPANY_ID, code: `MC-${randomUUID().slice(0, 8)}`, name: 'Fridge',
      productType: 'standard', unitId: unit.id, categoryId: category.id, defaultPrice: 10000, referenceCost: 7000, isActive: true } });
    await tx.warehouseStock.create({ data: { companyId: COMPANY_ID, warehouseId: warehouse.id, productId: product.id, qtyOnHand: 20, movingAverageCost: 7000 } });
    // 2 × 10,000 less 5,000: ৳5,000 below list price, five times the threshold.
    const sale = (discountApprovalRequestId?: string) => postSale(tx, {
      companyId: COMPANY_ID, branchId: branch.id, warehouseId: warehouse.id, cashierId: fx.user.id,
      currencyCode: 'BDT', exchangeRate: 1, businessDate: new Date(), discountApprovalRequestId,
      items: [{ productId: product.id, qty: 2, unitPrice: 10000, discountAmount: 5000 }],
      payments: [{ paymentMethod: 'cash', amount: 15000, financialAccountId: fx.cash.id }],
    }, randomUUID());
    return { sale };
  }
  const codeOf = async (p: Promise<unknown>) => {
    try { await p; return 'posted'; } catch (e) { if (e instanceof DomainError) return `${e.httpStatus} ${e.code}`; throw e; }
  };

  it('needs an approval', async () => {
    await probe(async (_tx, s) => { expect(await codeOf(s.sale())).toBe('403 APPROVAL_REQUIRED'); });
  });

  it('the cashier cannot approve their own', async () => {
    await probe(async (tx, s) => {
      const own = await approval(tx, { requestType: 'sale_discount', referenceType: 'sale', requestedBy: fx.user.id, approvedBy: fx.user.id, amountBase: '5000' });
      expect(await codeOf(s.sale(own.id))).toBe('403 SELF_APPROVAL_PROHIBITED');
    });
  });

  it('another user\'s approval posts it once, and the audit row names the approver', async () => {
    await probe(async (tx, s) => {
      const ok = await approval(tx, { requestType: 'sale_discount', referenceType: 'sale', requestedBy: fx.user.id, approvedBy: approverId, amountBase: '5000' });
      const posted = await s.sale(ok.id);
      const row = await tx.sale.findUniqueOrThrow({ where: { id: posted.saleId }, select: { clientTxnId: true } });
      expect(row.clientTxnId).toBe(ok.referenceId);
      const audit = await tx.auditLog.findFirstOrThrow({ where: { companyId: COMPANY_ID, action: 'approval.distinct_approver', entityId: posted.saleId } });
      expect(JSON.parse(audit.afterValue ?? '{}')).toMatchObject({ approval_request_id: ok.id, approved_by: approverId, amount_base: '5000.00' });
      expect(await codeOf(s.sale(ok.id))).toBe('409 VALIDATION_FAILED');
    });
  });

  it('an approval for a smaller discount is refused', async () => {
    await probe(async (tx, s) => {
      const small = await approval(tx, { requestType: 'sale_discount', referenceType: 'sale', requestedBy: fx.user.id, approvedBy: approverId, amountBase: '4000' });
      expect(await codeOf(s.sale(small.id))).toBe('403 APPROVAL_REQUIRED');
    });
  });
});
