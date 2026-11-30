// tests/unit/policyDraft.test.ts
// Helpers behind the accounting policy screen: clash detection between core
// roles, and the PUT body that holds only the changed roles.

import { describe, it, expect } from 'vitest';
import {
  CORE, OTHER, findClashes, clashPartners, changedRoles, buildPolicyBody, type Saved,
} from '@/app/(erp)/dashboard/accounting/policies/policyDraft';

const distinct: Saved = {
  inventoryAccountId: 'inv', cogsAccountId: 'cogs', salesRevenueAccountId: 'rev',
  arAccountId: 'ar', apAccountId: 'ap', roundingAccountId: 'round',
};

describe('policy roles', () => {
  it('lists 5 core and 14 other roles with snake_case request fields', () => {
    expect(CORE).toHaveLength(5);
    expect(OTHER).toHaveLength(14);
    for (const [, key] of [...CORE, ...OTHER]) expect(key).toMatch(/^[a-z_]+_account_id$/);
  });
});

describe('findClashes', () => {
  it('finds none when core accounts differ', () => {
    expect(findClashes(distinct).size).toBe(0);
  });

  it('flags every core role sharing an account', () => {
    const clashes = findClashes({ ...distinct, cogsAccountId: 'inv', apAccountId: 'ar' });
    expect([...clashes].sort()).toEqual(['apAccountId', 'arAccountId', 'cogsAccountId', 'inventoryAccountId']);
  });

  it('ignores other roles that reuse a core account', () => {
    expect(findClashes({ ...distinct, roundingAccountId: 'rev', grniAccountId: 'ap' }).size).toBe(0);
  });

  it('ignores unset core roles', () => {
    expect(findClashes({ inventoryAccountId: null, cogsAccountId: null, arAccountId: 'ar' }).size).toBe(0);
  });
});

describe('clashPartners', () => {
  it('names the other core roles on the same account', () => {
    const draft = { ...distinct, cogsAccountId: 'inv', arAccountId: 'inv' };
    expect(clashPartners(draft, 'inventoryAccountId')).toEqual(['cogsAccountId', 'arAccountId']);
    expect(clashPartners(draft, 'apAccountId')).toEqual([]);
  });

  it('returns none for an unset role', () => {
    expect(clashPartners({ inventoryAccountId: null }, 'inventoryAccountId')).toEqual([]);
  });
});

describe('changedRoles and buildPolicyBody', () => {
  it('returns nothing when the draft matches what is saved', () => {
    expect(changedRoles(distinct, distinct)).toEqual([]);
    expect(buildPolicyBody(distinct, distinct)).toEqual({});
  });

  it('sends only the changed roles under their request fields', () => {
    const draft = { ...distinct, arAccountId: 'ar2', roundingAccountId: 'round2' };
    expect(buildPolicyBody(draft, distinct)).toEqual({ ar_account_id: 'ar2', rounding_account_id: 'round2' });
  });

  it('sends a role set for the first time', () => {
    const draft = { ...distinct, grniAccountId: 'grni' };
    expect(buildPolicyBody(draft, { ...distinct, grniAccountId: null })).toEqual({ grni_account_id: 'grni' });
  });

  it('never sends a role cleared to empty', () => {
    expect(buildPolicyBody({ ...distinct, arAccountId: '' }, distinct)).toEqual({});
  });
});
