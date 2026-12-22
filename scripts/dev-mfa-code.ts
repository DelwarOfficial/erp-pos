// Local development helper: print the current 6-digit MFA code for a user, so a
// test account can sign in without a phone. Refuses to run in production.
//   npx tsx scripts/dev-mfa-code.ts owner@testshop.local
import { authenticator } from '@otplib/preset-default';
import { db } from '../src/lib/db';
import { decryptString } from '../src/lib/crypto';

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Not available in production');
  const email = process.argv[2];
  if (!email) throw new Error('Usage: tsx scripts/dev-mfa-code.ts <email>');
  // Raw read: this runs outside any tenant context, by email alone.
  const users = await db.$queryRaw<{ c: Uint8Array | null }[]>`SELECT mfa_secret_ciphertext AS c FROM users WHERE email = ${email} AND mfa_enabled = 1`;
  if (users.length !== 1 || !users[0].c) throw new Error('No single MFA-enabled user with that email');
  const secret = decryptString(Buffer.from(users[0].c));
  // --key prints the setup key instead, for adding the test account to an authenticator app.
  console.log(process.argv.includes('--key') ? secret : authenticator.generate(secret));
  await db.$disconnect();
}
main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
