// tests/helpers/openShift.ts
// A cash sale needs the cashier's open shift in the sale's branch (bug-hunt
// workstream 3). Suites that post cash sales open one for their cashier with
// this. Idempotent: an existing open shift of that cashier in that branch is
// reused. Works with the client or inside a transaction.

import type { Prisma, PrismaClient } from '@prisma/client';

type Client = PrismaClient | Prisma.TransactionClient;

export async function ensureOpenShift(db: Client, params: {
  companyId: string; branchId: string; cashierId: string;
  warehouseId?: string; cashAccountId?: string;
}): Promise<string> {
  const open = await db.cashierShift.findFirst({
    where: { companyId: params.companyId, branchId: params.branchId, cashierId: params.cashierId, status: 'open' },
    select: { id: true },
  });
  if (open) return open.id;
  const warehouseId = params.warehouseId
    ?? (await db.warehouse.findFirstOrThrow({ where: { companyId: params.companyId, branchId: params.branchId }, select: { id: true } })).id;
  const cashAccountId = params.cashAccountId
    ?? (await db.financialAccount.findFirst({ where: { companyId: params.companyId, branchId: params.branchId, accountType: 'cash' }, select: { id: true } }))?.id
    ?? (await db.financialAccount.findFirstOrThrow({ where: { companyId: params.companyId }, select: { id: true } })).id;
  const shift = await db.cashierShift.create({ data: {
    companyId: params.companyId, branchId: params.branchId, warehouseId, cashierId: params.cashierId, cashAccountId, openingFloat: 0,
  } });
  return shift.id;
}
