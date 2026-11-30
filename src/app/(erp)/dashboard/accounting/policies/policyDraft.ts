// src/app/(erp)/dashboard/accounting/policies/policyDraft.ts
// Pure helpers for the accounting policy screen: which roles exist, which
// core roles clash, and which roles changed. Kept apart from the page so
// they can be unit tested without a browser.

/** Roles the PUT route accepts: [policy field from GET, request field for PUT]. */
export const CORE: Array<[string, string]> = [
  ['inventoryAccountId', 'inventory_account_id'],
  ['cogsAccountId', 'cogs_account_id'],
  ['salesRevenueAccountId', 'sales_revenue_account_id'],
  ['arAccountId', 'ar_account_id'],
  ['apAccountId', 'ap_account_id'],
];
export const OTHER: Array<[string, string]> = [
  ['customerAdvanceAccountId', 'customer_advance_account_id'],
  ['supplierAdvanceAccountId', 'supplier_advance_account_id'],
  ['purchaseVarianceAccountId', 'purchase_variance_account_id'],
  ['giftCardLiabilityAccountId', 'gift_card_liability_account_id'],
  ['cashOverShortAccountId', 'cash_over_short_account_id'],
  ['chequeClearingAccountId', 'cheque_clearing_account_id'],
  ['chequeBounceFeeAccountId', 'cheque_bounce_fee_account_id'],
  ['grniAccountId', 'grni_account_id'],
  ['courierClearingAccountId', 'courier_clearing_account_id'],
  ['serviceCogsAccountId', 'service_cogs_account_id'],
  ['repairWipAccountId', 'repair_wip_account_id'],
  ['roundingAccountId', 'rounding_account_id'],
  ['openingBalanceEquityAccountId', 'opening_balance_equity_account_id'],
  ['impairmentAllowanceAccountId', 'impairment_allowance_account_id'],
];

export type Saved = Record<string, string | null>;

/** Core roles that share an account with another core role. */
export function findClashes(draft: Saved): Set<string> {
  const seen = new Map<string, string[]>();
  for (const [field] of CORE) {
    const id = draft[field];
    if (id) seen.set(id, [...(seen.get(id) ?? []), field]);
  }
  return new Set([...seen.values()].filter(f => f.length > 1).flat());
}

/** The other core roles that use the same account as `field`. */
export function clashPartners(draft: Saved, field: string): string[] {
  const value = draft[field];
  if (!value) return [];
  return CORE.filter(([f]) => f !== field && draft[f] === value).map(([f]) => f);
}

/** Roles whose draft account is set and differs from the saved one. */
export function changedRoles(draft: Saved, saved: Saved): Array<[string, string]> {
  return [...CORE, ...OTHER].filter(([field]) => draft[field] && draft[field] !== saved[field]);
}

/** PUT body holding only the changed roles, keyed by request field. */
export function buildPolicyBody(draft: Saved, saved: Saved): Record<string, string> {
  return Object.fromEntries(changedRoles(draft, saved).map(([field, key]) => [key, draft[field] as string]));
}
