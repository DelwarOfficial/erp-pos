// POST /api/v1/auth/login
// Validates email+password, applies progressive lockout, sets MFA pending cookie
// if MFA is enabled, otherwise issues access+refresh cookies directly.

import { NextRequest, NextResponse } from 'next/server';
import { insecureTestModeAcknowledged } from '@/lib/config/productionGuards';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { systemDb as db } from '@/lib/db';
import { verifyPassword, getLockoutDuration } from '@/lib/auth/password';
import { setAuthCookies, setMfaPendingCookie, setMfaSetupCookie, applyCookiesToResponse } from '@/lib/auth/sessions';
import { issueEnrollment, isAwaitingActivation } from '@/lib/auth/enrollment';
import { withTenant, buildTenantContext } from '@/lib/db/transaction';
import { recordSecurityEvent } from '@/lib/audit';
import { DomainError, errorResponse } from '@/lib/errors/codes';
import { getCorrelationId, getClientIp, getUserAgent } from '@/lib/http';
import { checkDistributedRateLimit, unavailableError } from '@/lib/auth/distributedRateLimiter';
import { DEFAULT_LOGIN_LIMIT } from '@/lib/auth/rateLimiter';
import { revokeUserSessions } from '@/lib/auth/refreshToken';
import { deviceBinding } from '@/lib/auth/refreshToken';
import { temporaryMfaDisableUntil } from '@/lib/auth/temporaryMfaDisable';

const LoginSchema = z.object({
  email: z.string().email().max(150),
  password: z.string().min(1).max(200),
  company_code: z.string().min(1).max(30).optional(),
});

export async function POST(req: NextRequest) {
  const correlationId = getCorrelationId(req);
  const ip = getClientIp(req);
  const ua = getUserAgent(req);

  try {
    const body = LoginSchema.parse(await req.json());
    // Layered abuse control: Redis identity throttle plus a bounded IP ceiling.
    // DB account lockout below remains authoritative for verified accounts.
    const identity = body.email.toLowerCase();
    const identityLimit = await checkDistributedRateLimit('login-identity', identity, DEFAULT_LOGIN_LIMIT);
    const ipLimit = await checkDistributedRateLimit('login-ip', ip || 'unknown', { ...DEFAULT_LOGIN_LIMIT, maxAttempts: 100 });
    if (identityLimit.unavailable || ipLimit.unavailable) throw unavailableError();
    if (!identityLimit.allowed || !ipLimit.allowed) {
      throw new DomainError('RATE_LIMITED', 'Too many login attempts. Please try again later.', {}, 429);
    }

    // Find user by email across tenants (login is pre-tenant)
    // In production with RLS, this endpoint bypasses RLS via migration_role
    // equivalent — it must look up users across companies to resolve tenant.
    const users = await db.user.findMany({
      where: { email: body.email.toLowerCase(), deletedAt: null },
      include: { company: true, branchAccess: true },
    });

    if (users.length === 0) {
      // Do not disclose whether email exists
      await recordSecurityEvent({
        eventType: 'login_failed_unknown_user',
        severity: 'warning',
        metadata: { email: body.email.toLowerCase() },
        companyId: (await db.company.findFirst({ where: { code: 'PLATFORM' } }))!.id,
        ip,
        userAgent: ua,
      });
      // Still hash a dummy to keep timing constant
      await verifyPassword('$argon2id$v=19$m=65536,t=3,p=1$c2FsdA$dummyhash', body.password);
      throw new DomainError('UNAUTHORIZED', 'Invalid credentials', {}, 401);
    }

    // If company_code provided, narrow to that company
    const matchingUsers = body.company_code
      ? users.filter(u => u.company.code === body.company_code)
      : users;
    if (!body.company_code && matchingUsers.length > 1) {
      throw new DomainError('VALIDATION_FAILED', 'Company selection is required for this email', {}, 400);
    }
    const user = matchingUsers[0];
    if (!user) throw new DomainError('UNAUTHORIZED', 'Invalid credentials', {}, 401);

    if (!user.isActive) throw new DomainError('UNAUTHORIZED', 'Invalid credentials', {}, 401);

    // A newly onboarded company stays suspended until the platform activates
    // it, and activation needs an owner with MFA. Its owner may therefore sign
    // in only to enrol MFA (no session is issued until activation); any other
    // non-active company is refused outright.
    const awaitingActivation = await isAwaitingActivation(user.company);
    if (user.company.status !== 'active' && !awaitingActivation) {
      throw new DomainError('COMPANY_SUSPENDED', 'Company is not active', {}, 403);
    }

    // Check lockout
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await recordSecurityEvent({
        eventType: 'login_attempt_locked_account',
        severity: 'warning',
        metadata: { user_id: user.id, locked_until: user.lockedUntil },
        companyId: user.companyId,
        userId: user.id,
        ip,
        userAgent: ua,
      });
      throw new DomainError('ACCOUNT_LOCKED', 'Account is temporarily locked', { until: user.lockedUntil }, 423);
    }

    // Verify password
    const passwordOk = await verifyPassword(user.passwordHash, body.password);
    if (!passwordOk) {
      const newCount = user.failedLoginCount + 1;
      const { lockUntil } = getLockoutDuration(newCount);
      await db.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: newCount,
          lockedUntil: lockUntil ?? null,
        },
      });
      // A lock ends every session the account already has, not only new
      // sign-ins (red-team workstream 4): sessions used to stay usable for up
      // to 30 days. Access tokens die with their refresh family.
      if (lockUntil) await revokeUserSessions({ companyId: user.companyId, userId: user.id, reason: 'account_locked' });
      await recordSecurityEvent({
        eventType: 'login_failed_bad_password',
        severity: newCount >= 5 ? 'high' : 'info',
        metadata: { user_id: user.id, attempt: newCount },
        companyId: user.companyId,
        userId: user.id,
        ip,
        userAgent: ua,
      });
      throw new DomainError('UNAUTHORIZED', 'Invalid credentials', {}, 401);
    }

    // Reset failed count on success
    await db.user.update({
      where: { id: user.id },
      data: {
        failedLoginCount: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
        lastLoginIp: ip ?? null,
      },
    });

    const branchIds = user.branchAccess.map(b => b.branchId);

    // ── §6 Rule 2: MFA mandatory for owners and global admins ──
    // Privileged users cannot log in without MFA enabled.
    // This prevents a privileged user from disabling MFA and then logging in without it.
    const isPlatformUser = user.company.code === 'PLATFORM';
    const isGlobalAccess = user.accessScope === 'global';
    const userRoles = await db.userRole.findMany({
      where: { userId: user.id },
      include: { role: { include: { permissions: { include: { permission: true } } } } },
    });
    const hasPrivilegedRole = isPlatformUser || isGlobalAccess ||
      userRoles.some(ur => {
        const name = ur.role.name.toLowerCase();
        // accountant, branch_manager and hr_manager approve money and people
        // changes (red-team workstream 5), so they enrol MFA like owners.
        return name.includes('owner') || name.includes('admin') || name.includes('super')
          || ['accountant', 'branch_manager', 'hr_manager'].includes(name)
          || ur.role.permissions.some(item => ['user.create', 'user.update', 'user.deactivate', 'user.reset_password',
            'role.create', 'role.update', 'role.assign'].includes(item.permission.code));
      });
    const temporaryMfaUntil = temporaryMfaDisableUntil();
    const temporaryMfaDisabled = temporaryMfaUntil !== null;

    // Sandbox bypass: in development mode or when E2E_TESTING is set, allow
    // privileged users without MFA. Production strictly enforces MFA per §6 rule 2.
    // E2E_TESTING alone used to bypass mandatory MFA for privileged users in
    // any environment, production included. In production it now also needs
    // the explicit acknowledgement, which the boot guard refuses to start with
    // unless deliberately set.
    const e2eBypassAllowed = process.env.E2E_TESTING === 'true'
      && (process.env.NODE_ENV !== 'production' || insecureTestModeAcknowledged(process.env));
    const isSandboxBypass = (process.env.NODE_ENV === 'development' || e2eBypassAllowed) && !user.mfaEnabled;
    if (hasPrivilegedRole && !user.mfaEnabled && !temporaryMfaDisabled && (!isSandboxBypass || awaitingActivation)) {
      // Bootstrap path: password is valid but MFA was never enrolled. Issue a
      // short-lived, HMAC-bound enrollment state (NOT a session) and direct
      // the client to the setup flow. MFA remains mandatory — this is the only
      // way to satisfy it, and activation still requires TOTP proof.
      const enrollment = await issueEnrollment({
        userId: user.id,
        companyId: user.companyId,
        ctx: { ip, userAgent: ua },
      });
      const setupDef = await setMfaSetupCookie(enrollment.cookieValue);
      const setupResponse = NextResponse.json({
        mfa_required: false,
        mfa_setup_required: true,
        family_id: enrollment.familyId,
      });
      setupResponse.cookies.set(setupDef.name, setupDef.value, setupDef.options as never);
      return setupResponse;
    }

    if (temporaryMfaDisabled) {
      await recordSecurityEvent({
        eventType: 'mfa_bypassed_temp_disable', severity: 'high',
        metadata: { user_id: user.id, expires_at: temporaryMfaUntil.toISOString(), surface: 'login' },
        companyId: user.companyId, userId: user.id, ip, userAgent: ua,
      });
    }

    // Awaiting activation: nothing past MFA enrolment is available yet.
    if (awaitingActivation) {
      throw new DomainError('COMPANY_SUSPENDED',
        user.mfaEnabled ? 'Your company is waiting for activation. You can sign in once it is active.' : 'Company is not active',
        { awaiting_activation: true }, 403);
    }

    // If MFA enabled, set pending cookie and require verification
    if (user.mfaEnabled && user.mfaSecretCiphertext && !temporaryMfaDisabled) {
      const familyId = randomUUID();
      await setMfaPendingCookie({
        userId: user.id,
        companyId: user.companyId,
        familyId,
        deviceId: undefined,
        ip,
        userAgent: ua,
      });
      await recordSecurityEvent({
        eventType: 'login_mfa_challenge_issued',
        severity: 'info',
        metadata: { user_id: user.id, family_id: familyId },
        companyId: user.companyId,
        userId: user.id,
        ip,
        userAgent: ua,
      });
      return NextResponse.json({
        mfa_required: true,
        family_id: familyId,
      });
    }

    // No MFA — issue cookies
    const sessionId = randomUUID();
    const result = await setAuthCookies({
      userId: user.id,
      companyId: user.companyId,
      accessScope: user.accessScope,
      isGlobal: user.accessScope === 'global' && user.company.code === 'PLATFORM',
      branchIds,
      sessionId,
      deviceBinding: deviceBinding(ua),
      mfaVerified: false,
    });

    // Record successful login (run inside a tenant context)
    const ctx = buildTenantContext({
      companyId: user.companyId,
      userId: user.id,
      branchIds,
      isGlobal: user.accessScope === 'global' && user.company.code === 'PLATFORM',
      ip,
      userAgent: ua,
      correlationId,
    });
    await withTenant(ctx, async (tx) => {
      await tx.securityEvent.create({
        data: {
          companyId: ctx.companyId,
          userId: user.id,
          eventType: 'login_success',
          severity: 'info',
          ipAddress: ip ?? null,
          userAgent: ua ?? null,
          metadata: JSON.stringify({ session_id: sessionId }),
        },
      });
    });

    const response = NextResponse.json({
      mfa_required: false,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        company_id: user.companyId,
        company_code: user.company.code,
        company_name: user.company.displayName,
        access_scope: user.accessScope,
        branch_ids: branchIds,
      },
      access_token_expires_in: 900,
    });
    // Apply auth cookies to the response (Route Handler pattern)
    applyCookiesToResponse(response, result);
    return response;
  } catch (e) {
    if (e instanceof z.ZodError) {
      return errorResponse(
        new DomainError('VALIDATION_FAILED', 'Invalid login payload', { issues: e.issues }, 400),
        correlationId,
      );
    }
    if (e instanceof DomainError) {
      return errorResponse(e, correlationId);
    }
    return errorResponse(e, correlationId);
  }
}
