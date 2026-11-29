import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { buildTenantContext } from '@/lib/db/transaction';
import type { AuthResult } from '@/lib/auth/middleware';
import { listUsers, readUser, saveUser, saveRole, deleteRole } from '@/lib/access/service';
import { issuePasswordReset, redeemPasswordReset } from '@/lib/access/reset';
import { ADMIN_GRANTS } from '@/lib/access/policy';
import { verifyPassword } from '@/lib/auth/password';
import { ensureBdt } from './helpers/disposableFixtures';

const raw = new PrismaClient({ log: [] });
const grants = [...ADMIN_GRANTS, 'user.create', 'role.create', 'user.reset_password', 'branch.read', 'company.read', 'product.read'];
const fixturePassword = 'Synthetic-Only-Password-123!';
let permissionIds: Record<string, string>;
beforeAll(async () => {
  const target = new URL(process.env.DATABASE_URL || 'invalid:');
  if (target.hostname !== '127.0.0.1' || target.port !== '43318' || target.pathname !== '/readiness_20260912_disposable') throw new Error('Guarded disposable MariaDB required');
  expect((await raw.$queryRaw<Array<{ version: string }>>`SELECT VERSION() AS version`)[0].version.startsWith('11.8.')).toBe(true);
  await ensureBdt(raw);
  permissionIds = {};
  for (const code of [...grants, 'platform.onboarding.execute', 'sale.post']) permissionIds[code] = (await raw.permission.upsert({ where: { code }, update: {}, create: { code, module: 'test', description: code } })).id;
});
afterAll(async () => { await raw.$disconnect(); });

async function fixture() {
  const company = await raw.company.create({ data: { code: randomUUID(), legalName: 'Synthetic Access', displayName: 'Synthetic Access', baseCurrencyCode: 'BDT' } });
  const a = await raw.branch.create({ data: { companyId: company.id, code: 'A', name: 'A' } });
  const b = await raw.branch.create({ data: { companyId: company.id, code: 'B', name: 'B' } });
  const adminRole = await raw.role.create({ data: { companyId: company.id, name: 'Access administrator', permissions: { create: grants.map(code => ({ permissionId: permissionIds[code] })) } } });
  const staffRole = await raw.role.create({ data: { companyId: company.id, name: 'Staff', permissions: { create: [{ permissionId: permissionIds['product.read'] }] } } });
  async function administrator(accessScope = 'global', branchIds = [a.id, b.id]) {
    const user = await raw.user.create({ data: { companyId: company.id, name: 'Synthetic administrator', email: `${randomUUID()}@example.invalid`, passwordHash: 'unused-synthetic',
      accessScope, mfaEnabled: true, mfaSecretCiphertext: Buffer.alloc(64), roles: { create: [{ roleId: adminRole.id }] }, branchAccess: { create: branchIds.map(branchId => ({ branchId })) } } });
    const familyId = randomUUID(), sessionId = randomUUID();
    await raw.refreshToken.create({ data: { companyId: company.id, userId: user.id, familyId, sessionId, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600000), mfaVerified: true, mfaVerifiedAt: new Date() } });
    const auth: AuthResult = { userId: user.id, companyId: company.id, accessScope, isGlobal: false, branchIds, sessionId, familyId, mfaVerified: true,
      ctx: buildTenantContext({ companyId: company.id, userId: user.id, branchIds, allBranches: accessScope === 'global' }) };
    return auth;
  }
  const auth = await administrator();
  const input = () => ({ company_id: company.id, name: 'Synthetic staff', email: `${randomUUID()}@example.invalid`, role_ids: [staffRole.id], branch_ids: [a.id], access_scope: 'single_branch', is_active: true, password: fixturePassword });
  return { company, a, b, adminRole, staffRole, auth, administrator, input };
}

describe('MariaDB administration security', () => {
  it('creates/edits/suspends/reactivates with safe responses, assignments and audit', async () => {
    const f = await fixture(); const input = f.input();
    const user = await saveUser(f.auth, input);
    expect(JSON.stringify(user)).not.toMatch(/passwordHash|mfaSecret|tokenHash|Ciphertext/);
    expect(user.branchAccess.map(item => item.branch.id)).toEqual([f.a.id]);
    const { password: _password, ...update } = input;
    expect((await saveUser(f.auth, { ...update, name: 'Updated staff', is_active: false }, user.id)).isActive).toBe(false);
    expect((await saveUser(f.auth, { ...update, is_active: true }, user.id)).isActive).toBe(true);
    expect(await raw.auditLog.count({ where: { companyId: f.company.id, entityId: user.id, action: { startsWith: 'access.user.' } } })).toBe(3);
  });
  it('rejects duplicate email without exposing database internals', async () => {
    const f = await fixture(), input = f.input(); await saveUser(f.auth, input);
    await expect(saveUser(f.auth, input)).rejects.toMatchObject({ httpStatus: 409 });
  });
  it('cannot read, modify, or list another tenant', async () => {
    const a = await fixture(), b = await fixture(); const user = await saveUser(b.auth, b.input());
    await expect(readUser(a.auth, b.company.id, user.id)).rejects.toMatchObject({ httpStatus: 403 });
    await expect(readUser(a.auth, a.company.id, user.id)).rejects.toMatchObject({ httpStatus: 404 });
    await expect(saveUser(a.auth, { ...a.input(), password: undefined }, user.id)).rejects.toMatchObject({ httpStatus: 404 });
    await expect(listUsers(a.auth, new URLSearchParams({ company_id: b.company.id }))).rejects.toMatchObject({ httpStatus: 403 });
  });
  it('cannot assign foreign roles or branches', async () => {
    const a = await fixture(), b = await fixture();
    await expect(saveUser(a.auth, { ...a.input(), branch_ids: [b.a.id] })).rejects.toMatchObject({ httpStatus: 403 });
    await expect(saveUser(a.auth, { ...a.input(), role_ids: [b.staffRole.id] })).rejects.toMatchObject({ httpStatus: 403 });
  });
  it('accepts multiple own-company branches', async () => {
    const f = await fixture(); const user = await saveUser(f.auth, { ...f.input(), access_scope: 'multi_branch', branch_ids: [f.a.id, f.b.id] });
    expect(user.branchAccess).toHaveLength(2);
  });
  it('rejects platform and unowned permission grants', async () => {
    const f = await fixture();
    for (const code of ['platform.onboarding.execute', 'sale.post']) await expect(saveRole(f.auth, { company_id: f.company.id, name: randomUUID(), permission_ids: [permissionIds[code]] })).rejects.toMatchObject({ httpStatus: 403 });
  });
  it('branch-limited manager cannot read/edit/assign denied branch users', async () => {
    const f = await fixture(), manager = await f.administrator('single_branch', [f.a.id]);
    const denied = await saveUser(f.auth, { ...f.input(), branch_ids: [f.b.id] });
    await expect(readUser(manager, f.company.id, denied.id)).rejects.toMatchObject({ httpStatus: 404 });
    const list = await listUsers(manager, new URLSearchParams({ company_id: f.company.id }));
    expect(list.data.some(user => user.id === denied.id)).toBe(false);
    await expect(saveUser(manager, { ...f.input(), password: undefined }, denied.id)).rejects.toMatchObject({ httpStatus: 404 });
    await expect(saveUser(manager, { ...f.input(), branch_ids: [f.b.id] })).rejects.toThrow('Branch assignment outside');
    expect((await saveUser(manager, f.input())).branchAccess[0].branch.id).toBe(f.a.id);
  });
  it('multi-branch manager can manage either assigned branch', async () => {
    const f = await fixture(), manager = await f.administrator('multi_branch', [f.a.id, f.b.id]);
    expect((await saveUser(manager, { ...f.input(), branch_ids: [f.b.id] })).branchAccess[0].branch.id).toBe(f.b.id);
  });
  it('platform administrator selects target tenant explicitly and retains valid audit provenance', async () => {
    const f = await fixture();
    const company = await raw.company.upsert({ where: { code: 'PLATFORM' }, update: {}, create: { code: 'PLATFORM', legalName: 'Synthetic Platform', displayName: 'Synthetic Platform', baseCurrencyCode: 'BDT' } });
    const user = await raw.user.create({ data: { companyId: company.id, name: 'Synthetic platform actor', email: `${randomUUID()}@example.invalid`, passwordHash: 'unused-synthetic', accessScope: 'global', mfaEnabled: true, mfaSecretCiphertext: Buffer.alloc(64) } });
    const familyId = randomUUID();
    await raw.refreshToken.create({ data: { companyId: company.id, userId: user.id, familyId, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600000), mfaVerifiedAt: new Date() } });
    const auth: AuthResult = { ...f.auth, userId: user.id, companyId: company.id, familyId, isGlobal: true, branchIds: [],
      ctx: buildTenantContext({ companyId: company.id, userId: user.id, branchIds: [], allBranches: true, isGlobal: true }) };
    const created = await saveUser(auth, f.input());
    const audit = await raw.auditLog.findFirstOrThrow({ where: { companyId: company.id, entityId: created.id } });
    expect(audit.userId).toBe(user.id); expect(JSON.parse(audit.afterValue!).target_company_id).toBe(f.company.id);
    const empty = await raw.company.create({ data: { code: randomUUID(), legalName: 'Bootstrap', displayName: 'Bootstrap', baseCurrencyCode: 'BDT' } });
    const role = await saveRole(auth, { company_id: empty.id, name: 'Bootstrap administrator', permission_ids: grants.map(code => permissionIds[code]) });
    const bootstrap = await saveUser(auth, { ...f.input(), company_id: empty.id, role_ids: [role.id], branch_ids: [], access_scope: 'global' });
    expect(bootstrap.isActive).toBe(true); expect(bootstrap.mfaEnabled).toBe(false);
  });
  it('role permission removal cannot eliminate last administrator', async () => {
    const f = await fixture();
    await expect(saveRole(f.auth, { company_id: f.company.id, name: 'Access administrator', permission_ids: [] }, f.adminRole.id)).rejects.toThrow('no usable administrator');
    expect(await raw.rolePermission.count({ where: { roleId: f.adminRole.id } })).toBe(grants.length);
  });
  it('creates/updates/deletes unassigned custom roles and audits changes', async () => {
    const f = await fixture(); const role = await saveRole(f.auth, { company_id: f.company.id, name: 'Custom', permission_ids: [] });
    await saveRole(f.auth, { company_id: f.company.id, name: 'Custom updated', permission_ids: [permissionIds['product.read']] }, role.id);
    await deleteRole(f.auth, f.company.id, role.id);
    expect(await raw.role.count({ where: { id: role.id } })).toBe(0);
    expect(await raw.auditLog.count({ where: { entityId: role.id, companyId: f.company.id } })).toBe(3);
  });
  it('protects system and assigned roles', async () => {
    const f = await fixture(); await raw.role.update({ where: { id: f.staffRole.id }, data: { isSystemRole: true } });
    await expect(deleteRole(f.auth, f.company.id, f.staffRole.id)).rejects.toMatchObject({ httpStatus: 403 });
    await expect(saveRole(f.auth, { company_id: f.company.id, name: 'Overwrite', permission_ids: [] }, f.staffRole.id)).rejects.toMatchObject({ httpStatus: 403 });
    await expect(deleteRole(f.auth, f.company.id, f.adminRole.id)).rejects.toMatchObject({ httpStatus: 403 });
  });
  it('blocks last-admin self-suspension and removal of admin role, atomically', async () => {
    const f = await fixture(); const user = await raw.user.findUniqueOrThrow({ where: { id: f.auth.userId } });
    const input = { company_id: f.company.id, name: user.name, email: user.email, branch_ids: [f.a.id, f.b.id], access_scope: 'global', is_active: true, role_ids: [f.adminRole.id] };
    await expect(saveUser(f.auth, { ...input, is_active: false }, user.id)).rejects.toThrow('no usable administrator');
    await expect(saveUser(f.auth, { ...input, role_ids: [] }, user.id)).rejects.toThrow('no usable administrator');
    expect(await raw.refreshToken.count({ where: { familyId: f.auth.familyId, revokedAt: null } })).toBe(1);
    expect(await raw.auditLog.count({ where: { companyId: f.company.id, entityId: user.id } })).toBe(0);
  });
  it('serializes competing last-admin removals: only one succeeds', async () => {
    const f = await fixture(), second = await f.administrator();
    const disable = async (auth: AuthResult) => { const user = await raw.user.findUniqueOrThrow({ where: { id: auth.userId } });
      return saveUser(auth, { company_id: f.company.id, name: user.name, email: user.email, branch_ids: [f.a.id, f.b.id], access_scope: 'global', is_active: false, role_ids: [f.adminRole.id] }, user.id); };
    const results = await Promise.allSettled([disable(f.auth), disable(second)]);
    expect(results.filter(item => item.status === 'fulfilled')).toHaveLength(1);
    const loser = results.find(item => item.status === 'rejected') as PromiseRejectedResult;
    // Depending on which actor wins, the loser has either lost authority or
    // would now remove the sole remaining administrator. Never accept a DB error.
    expect([403, 409]).toContain(loser.reason.httpStatus);
    expect(['FORBIDDEN_SCOPE', 'VALIDATION_FAILED']).toContain(loser.reason.code);
    expect(await raw.user.count({ where: { companyId: f.company.id, isActive: true, accessScope: 'global' } })).toBe(1);
  });
  it('requires MFA and current mutation authority', async () => {
    const f = await fixture();
    await expect(saveUser({ ...f.auth, mfaVerified: false }, f.input())).rejects.toMatchObject({ httpStatus: 403 });
    await raw.rolePermission.delete({ where: { roleId_permissionId: { roleId: f.adminRole.id, permissionId: permissionIds['user.create'] } } });
    await expect(saveUser(f.auth, f.input())).rejects.toMatchObject({ httpStatus: 403 });
  });
  it('one-time reset stores hash only, preserves MFA and revokes sessions', async () => {
    const f = await fixture(); const user = await saveUser(f.auth, f.input());
    await raw.user.update({ where: { id: user.id }, data: { mfaEnabled: true } });
    await raw.refreshToken.create({ data: { companyId: f.company.id, userId: user.id, familyId: randomUUID(), tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600000) } });
    const issued = await issuePasswordReset(f.auth, f.company.id, user.id);
    const payload = JSON.parse(Buffer.from(issued.token.split('.')[0], 'base64url').toString('utf8'));
    const row = await raw.webAuthnChallenge.findUniqueOrThrow({ where: { id: payload.id } });
    expect(row.challenge === payload.nonce).toBe(false); expect(row.challenge).toHaveLength(64);
    const results = await Promise.allSettled([1, 2].map(() => redeemPasswordReset({ token: issued.token, password: fixturePassword + 'new' })));
    expect(results.filter(item => item.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(item => item.status === 'rejected')).toMatchObject({ reason: { httpStatus: 401 } });
    const persisted = await raw.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(persisted.mfaEnabled).toBe(true); expect(await verifyPassword(persisted.passwordHash, fixturePassword + 'new')).toBe(true);
    expect(await raw.refreshToken.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
    const logs = await raw.auditLog.findMany({ where: { companyId: f.company.id, entityId: user.id } });
    expect(JSON.stringify(logs).includes(payload.nonce)).toBe(false); expect(JSON.stringify(logs).includes(fixturePassword)).toBe(false);
  });
  it('rejects tampered, replaced, and expired reset capabilities without changing password', async () => {
    const f = await fixture(), user = await saveUser(f.auth, f.input());
    const first = await issuePasswordReset(f.auth, f.company.id, user.id);
    const second = await issuePasswordReset(f.auth, f.company.id, user.id);
    const [body, mac] = second.token.split('.');
    const changedBody = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    changedBody.userId = f.auth.userId;
    const tampered = `${Buffer.from(JSON.stringify(changedBody)).toString('base64url')}.${mac}`;
    for (const token of [first.token, tampered]) {
      await expect(redeemPasswordReset({ token, password: fixturePassword + 'changed' })).rejects.toMatchObject({ httpStatus: 401 });
    }
    await raw.webAuthnChallenge.update({ where: { id: changedBody.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(redeemPasswordReset({ token: second.token, password: fixturePassword + 'changed' })).rejects.toMatchObject({ httpStatus: 401 });
    const stored = await raw.user.findUniqueOrThrow({ where: { id: user.id }, select: { passwordHash: true } });
    expect(await verifyPassword(stored.passwordHash, fixturePassword)).toBe(true);
  });
  it('role changes revoke outstanding reset capabilities before later redemption', async () => {
    const f = await fixture(), user = await saveUser(f.auth, f.input());
    const issued = await issuePasswordReset(f.auth, f.company.id, user.id);
    await saveRole(f.auth, { company_id: f.company.id, name: 'Staff updated', permission_ids: [permissionIds['product.read']] }, f.staffRole.id);
    await expect(redeemPasswordReset({ token: issued.token, password: fixturePassword + 'changed' })).rejects.toMatchObject({ httpStatus: 401 });
  });

});

describe('access changes need a fresh MFA check (bug-hunt workstream 4)', () => {
  // The sign-in MFA lasts the whole 30-day session; an access change needs a
  // real check on this session within the step-up window (one hour).
  const stale = (auth: AuthResult) => raw.refreshToken.updateMany({ where: { familyId: auth.familyId },
    data: { mfaVerifiedAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } });
  const fresh = (auth: AuthResult) => raw.refreshToken.updateMany({ where: { familyId: auth.familyId }, data: { mfaVerifiedAt: new Date() } });
  const stepUp = { httpStatus: 403, code: 'INVALID_MFA', details: { action: 'access_change', step_up: true } };

  it('refuses user creation, role creation and password reset on a stale sign-in MFA, and changes nothing', async () => {
    const f = await fixture();
    const target = await saveUser(f.auth, f.input());
    await stale(f.auth);
    const input = f.input();
    await expect(saveUser(f.auth, input)).rejects.toMatchObject(stepUp);
    await expect(saveRole(f.auth, { company_id: f.company.id, name: 'Blocked role', permission_ids: [] })).rejects.toMatchObject(stepUp);
    await expect(issuePasswordReset(f.auth, f.company.id, target.id)).rejects.toMatchObject(stepUp);
    expect(await raw.user.count({ where: { companyId: f.company.id, email: input.email } })).toBe(0);
    expect(await raw.role.count({ where: { companyId: f.company.id, name: 'Blocked role' } })).toBe(0);
    expect(await raw.webAuthnChallenge.count({ where: { userId: target.id } })).toBe(0);
  });

  it('refuses a session that never stepped up', async () => {
    const f = await fixture();
    await raw.refreshToken.updateMany({ where: { familyId: f.auth.familyId }, data: { mfaVerifiedAt: null } });
    await expect(saveUser(f.auth, f.input())).rejects.toMatchObject(stepUp);
  });

  it('allows the same changes after a fresh check, and audits them', async () => {
    const f = await fixture();
    await stale(f.auth);
    await fresh(f.auth);
    const user = await saveUser(f.auth, f.input());
    const role = await saveRole(f.auth, { company_id: f.company.id, name: 'Allowed role', permission_ids: [] });
    await issuePasswordReset(f.auth, f.company.id, user.id);
    const actions = (await raw.auditLog.findMany({ where: { companyId: f.company.id, userId: f.auth.userId }, select: { action: true } })).map(a => a.action);
    expect(actions).toEqual(expect.arrayContaining(['access.user.created', 'access.role.created', 'access.password_reset.initiated']));
    expect((await raw.role.findUniqueOrThrow({ where: { id: role.id } })).name).toBe('Allowed role');
  });
});
