/** Deliberate, operator-controlled MFA suspension. Never defaults to active. */
export function temporaryMfaDisableUntil(env: Record<string, string | undefined> = process.env): Date | null {
  const raw = env.MFA_DISABLED_UNTIL?.trim();
  if (!raw) return null;
  const until = new Date(raw);
  return Number.isNaN(until.getTime()) || until.getTime() <= Date.now() ? null : until;
}

export function isTemporaryMfaDisabled(env: Record<string, string | undefined> = process.env): boolean {
  return temporaryMfaDisableUntil(env) !== null;
}
