// src/proxy.ts (Next.js 16 renamed the middleware file convention to proxy)
// Next.js middleware — CSRF protection for cookie-auth mutations per §6 rule 5.
//
// Strategy: Double-submit cookie pattern.
//   1. For GET/HEAD/OPTIONS requests: pass through (no CSRF needed)
//   2. For mutations (POST/PUT/PATCH/DELETE):
//      a. A Bearer token does not bypass CSRF when a session cookie is present.
//         Cookie-authenticated browser requests always need CSRF protection.
//      b. If the request uses cookie auth (no session cookie), require either:
//         - Origin/Referer header matching the request host, OR
//         - X-CSRF-Token header matching the erp_access cookie value (double-submit)
//      c. Webhook endpoints (/api/v1/webhooks/*) are exempt (they use HMAC signatures)
//
// Page requests also get their Content-Security-Policy here, with a fresh
// script nonce per request (F-68, src/lib/security/csp.ts).

import { NextRequest, NextResponse } from 'next/server';
import { getAccessCookieName } from '@/lib/auth/cookieNames';
import { contentSecurityPolicy, newNonce } from '@/lib/security/csp';

/** A page response with a per-request nonce in its Content-Security-Policy. */
function withNonce(req: NextRequest) {
  const nonce = newNonce();
  const policy = contentSecurityPolicy(nonce, process.env.NODE_ENV === 'development');
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

const MUTATION_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];
const EXEMPT_PATHS = [
  '/api/v1/webhooks/',      // webhooks use HMAC signatures, not CSRF
  '/api/v1/auth/login',     // login doesn't have a cookie yet
  // /api/v1/auth/refresh is NOT exempt: the app calls it same-origin, so the
  // Origin check passes, and a cross-site post is refused here even before
  // the SameSite=Strict cookie would have kept the session out of it.
  '/api/v1/health',         // health check
  '/api/v1/cron/',          // cron endpoints use Bearer token auth
];

export function proxy(req: NextRequest) {
  const { method, headers } = req;
  const path = req.nextUrl.pathname;

  // Only check mutations
  if (!MUTATION_METHODS.includes(method)) {
    return path.startsWith('/api/') ? NextResponse.next() : withNonce(req);
  }

  // Exempt paths (webhooks, auth, cron)
  if (EXEMPT_PATHS.some(p => path.startsWith(p))) {
    return NextResponse.next();
  }

  // Bearer is only CSRF-exempt for requests with no browser session cookies.
  // A browser can send both an Authorization header and cookies, so the header
  // alone must never turn a cookie-authenticated mutation into a CSRF bypass.
  const authHeader = headers.get('authorization');
  const hasSessionCookie = Boolean(
    req.cookies.get(getAccessCookieName())?.value ||
    req.cookies.get('erp_refresh')?.value,
  );
  if (authHeader?.startsWith('Bearer ') && !hasSessionCookie) {
    return NextResponse.next();
  }

  // For cookie-auth mutations: check Origin/Referer
  const origin = headers.get('origin');
  const referer = headers.get('referer');
  const host = headers.get('host');

  // Check Origin header (preferred)
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) {
        return NextResponse.next(); // Origin matches — allowed
      }
    } catch {
      // Invalid origin URL — fall through to rejection
    }
  }

  // Check Referer header (fallback)
  if (referer && host) {
    try {
      const refererHost = new URL(referer).host;
      if (refererHost === host) {
        return NextResponse.next(); // Referer matches — allowed
      }
    } catch {
      // Invalid referer URL — fall through to rejection
    }
  }

  // Double-submit cookie check (X-CSRF-Token matches cookie)
  const csrfToken = headers.get('x-csrf-token');
  const accessCookie = req.cookies.get(getAccessCookieName())?.value;
  if (csrfToken && accessCookie && csrfToken === accessCookie) {
    return NextResponse.next();
  }

  // All checks failed — reject
  return NextResponse.json(
    {
      error: {
        code: 'CSRF_TOKEN_INVALID',
        message: 'Cross-site request forgery check failed. Origin/Referer must match or X-CSRF-Token header must be provided.',
        correlation_id: crypto.randomUUID(),
      },
    },
    { status: 403 },
  );
}

export const config = {
  // Apply to all API routes + page mutations
  matcher: [
    '/api/:path*',
    '/((?!_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|locales|logo.svg).*)',
  ],
};
