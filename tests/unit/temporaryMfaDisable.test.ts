import { describe, expect, it, vi, afterEach } from 'vitest';
import { isTemporaryMfaDisabled, temporaryMfaDisableUntil } from '@/lib/auth/temporaryMfaDisable';

describe('temporary MFA disable window', () => {
  afterEach(() => vi.useRealTimers());

  it('is active only for a valid future ISO timestamp', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T00:00:00.000Z'));
    expect(temporaryMfaDisableUntil({ MFA_DISABLED_UNTIL: '2026-12-27T00:00:00.000Z' })?.toISOString()).toBe('2026-12-27T00:00:00.000Z');
    expect(isTemporaryMfaDisabled({ MFA_DISABLED_UNTIL: '2026-12-27T00:00:00.000Z' })).toBe(true);
  });

  it('enforces MFA when unset or expired', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T00:00:00.000Z'));
    expect(isTemporaryMfaDisabled({})).toBe(false);
    expect(isTemporaryMfaDisabled({ MFA_DISABLED_UNTIL: '2026-12-25T23:59:59.000Z' })).toBe(false);
    expect(isTemporaryMfaDisabled({ MFA_DISABLED_UNTIL: 'not-a-date' })).toBe(false);
  });
});
