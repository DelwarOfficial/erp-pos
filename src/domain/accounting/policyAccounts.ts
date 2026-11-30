// src/domain/accounting/policyAccounts.ts
// The accounts a sale or purchase posts to must be different accounts.
//
// When inventory, COGS, revenue, AR and AP all point at one account, every
// sale journal debits and credits that same account and nets to zero: revenue
// and COGS never reach profit and loss, yet the journal balances and nothing
// complains. Saving such a policy is refused, and a sale under a policy that
// was already saved this way fails instead of posting.

import { Prisma } from '@prisma/client';
import { DomainError } from '@/lib/errors/codes';

export const DISTINCT_POLICY_ACCOUNTS = [
  ['inventoryAccountId', 'inventory'],
  ['cogsAccountId', 'cost of goods sold'],
  ['salesRevenueAccountId', 'sales revenue'],
  ['arAccountId', 'accounts receivable'],
  ['apAccountId', 'accounts payable'],
] as const;

type PolicyAccounts = { [K in (typeof DISTINCT_POLICY_ACCOUNTS)[number][0]]: string };

/** Throws when two of the core accounts are the same account, naming that account and its roles. */
export async function assertDistinctPolicyAccounts(tx: Prisma.TransactionClient, companyId: string, policy: PolicyAccounts): Promise<void> {
  const roles = new Map<string, string[]>();
  for (const [field, role] of DISTINCT_POLICY_ACCOUNTS) {
    roles.set(policy[field], [...(roles.get(policy[field]) ?? []), role]);
  }
  const shared = [...roles.entries()].find(([, r]) => r.length > 1);
  if (!shared) return;
  const [accountId, sharedRoles] = shared;
  const account = await tx.chartOfAccount.findFirst({ where: { id: accountId, companyId }, select: { code: true, name: true } });
  const label = account ? `${account.code} ${account.name}` : accountId;
  throw new DomainError('VALIDATION_FAILED',
    `Account ${label} is set as ${sharedRoles.join(', ')}. Choose a different account for each, so sales and costs reach profit and loss.`,
    { account_id: accountId, account_code: account?.code ?? null, roles: sharedRoles }, 409);
}
