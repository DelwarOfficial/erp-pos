// Local development helper: turn MFA off for one user so a test account signs in
// with email and password only (development mode lets a user without MFA in).
// Refuses to run in production. Records the change in the audit log.
//   npx tsx scripts/dev-mfa-off.ts owner@testshop.local
// To use MFA again, sign in on a production build (it requires enrolment) or
// enrol through /mfa/setup.
import { db } from '../src/lib/db';

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Not available in production');
  const email = process.argv[2]?.toLowerCase();
  if (!email) throw new Error('Usage: tsx scripts/dev-mfa-off.ts <email>');
  // Raw SQL: this runs outside any tenant context, by email alone.
  const users = await db.$queryRaw<{ id: string; company_id: string; mfa_enabled: number }[]>`
    SELECT id, company_id, mfa_enabled FROM users WHERE email = ${email} AND deleted_at IS NULL`;
  if (users.length !== 1) throw new Error('No single user with that email');
  const u = users[0];
  if (!u.mfa_enabled) { console.log('MFA is already off for', email); return; }
  await db.$executeRaw`UPDATE users SET mfa_enabled = 0, mfa_secret_ciphertext = NULL WHERE id = ${u.id}`;
  await db.$executeRaw`INSERT INTO audit_logs (id, company_id, user_id, correlation_id, action, entity_type, entity_id, before_value, after_value, occurred_at)
    VALUES (UUID(), ${u.company_id}, ${u.id}, UUID(), 'user.mfa_disabled_dev', 'user', ${u.id}, '{"mfa_enabled":true}', '{"mfa_enabled":false,"via":"scripts/dev-mfa-off.ts"}', NOW(3))`;
  console.log('MFA turned off for', email);
  await db.$disconnect();
}
main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
