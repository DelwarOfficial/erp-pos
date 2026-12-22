// GET /api/v1/reports/payments-period?from=YYYY-MM-DD&to=YYYY-MM-DD&filter= — see src/domain/reports/periodReports.ts
import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { authenticateRequest, requirePermission } from '@/lib/auth/middleware';
import { runInTenantContext, withTenant } from '@/lib/db/transaction';
import { errorResponse } from '@/lib/errors/codes';
import { getCorrelationId } from '@/lib/http';
import { paymentsPeriod } from '@/domain/reports/periodReports';

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req);
  try {
    const auth = await authenticateRequest();
    await requirePermission(auth, 'payment.read');
    const q = new URL(req.url).searchParams;
    const body = await runInTenantContext(auth.ctx, () => withTenant(auth.ctx, tx =>
      paymentsPeriod(tx as Prisma.TransactionClient, auth.companyId, q.get('from'), q.get('to'), q.get('filter') ?? 'all')));
    return NextResponse.json(body);
  } catch (e) { return errorResponse(e, correlationId); }
}
