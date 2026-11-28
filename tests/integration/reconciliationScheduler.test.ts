// Workstream 1: the scheduled reconciliation must record a run.
//
// reconciliation_runs.initiated_by is a foreign key to users. The scheduler
// used to pass 'system:scheduler', which is not a user, so the insert failed
// and no scheduled run was ever recorded. A scheduled run now has no
// initiating user (NULL); a run started by a person still records them.

import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { ALL_CHECKS, runReconciliation } from '@/lib/reconciliation/checks';
import { ensureBdt } from './helpers/disposableFixtures';

const db = new PrismaClient();
beforeAll(async () => {
  const target = new URL(process.env.DATABASE_URL ?? '');
  if (!['127.0.0.1', 'localhost'].includes(target.hostname)
      || !target.pathname.endsWith('_disposable')) throw new Error('Local disposable MariaDB required');
  await ensureBdt(db);
});
afterAll(() => db.$disconnect());

// One quick passing check keeps the run about the insert, not the checks.
async function withStubCheck<T>(fn: () => Promise<T>): Promise<T> {
  const original = [...ALL_CHECKS];
  ALL_CHECKS.splice(0, ALL_CHECKS.length, { code: 'SYNTHETIC_PASS', fn: async () => [] });
  try { return await fn(); } finally { ALL_CHECKS.splice(0, ALL_CHECKS.length, ...original); }
}

async function company() {
  return db.company.create({ data: {
    code: 'REC-SCHED-' + randomUUID(), legalName: 'Synthetic', displayName: 'Synthetic', baseCurrencyCode: 'BDT',
  } });
}

it('the scheduler no longer names a user that does not exist', () => {
  const scheduler = readFileSync('src/lib/reconciliation/scheduler.ts', 'utf8');
  expect(scheduler).not.toMatch(/runReconciliation\([^)]*'system:scheduler'/);
  expect(scheduler).toContain("runReconciliation(company.id, 'nightly')");
});

it('MariaDB: a system-initiated nightly run is recorded with no initiating user and completes', async () => {
  const c = await company();
  const result = await withStubCheck(() => runReconciliation(c.id, 'nightly'));
  const run = await db.reconciliationRun.findUniqueOrThrow({ where: { id: result.runId } });
  expect(run.initiatedBy).toBeNull();
  expect(run.runType).toBe('nightly');
  expect(run.status).toBe('passed');
  expect(run.completedAt).not.toBeNull();
});

it('MariaDB: the old scheduler value is rejected by the foreign key (the bug)', async () => {
  const c = await company();
  await expect(withStubCheck(() => runReconciliation(c.id, 'nightly', 'system:scheduler'))).rejects.toThrow();
  expect(await db.reconciliationRun.count({ where: { companyId: c.id } })).toBe(0);
});

it('MariaDB: a run started by a real user still records that user', async () => {
  const c = await company();
  const user = await db.user.create({ data: {
    companyId: c.id, name: 'Synthetic', email: randomUUID() + '@example.invalid', passwordHash: 'not-a-login',
  } });
  const result = await withStubCheck(() => runReconciliation(c.id, 'manual', user.id));
  const run = await db.reconciliationRun.findUniqueOrThrow({ where: { id: result.runId } });
  expect(run.initiatedBy).toBe(user.id);
});
