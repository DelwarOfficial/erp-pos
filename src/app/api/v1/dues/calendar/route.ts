// GET /api/v1/dues/calendar?month=YYYY-MM — open dues per day for the month (Collect Payments calendar).
import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { authenticateRequest, requirePermission } from '@/lib/auth/middleware';
import { runInTenantContext, withTenant } from '@/lib/db/transaction';
import { errorResponse } from '@/lib/errors/codes';
import { getCorrelationId } from '@/lib/http';
import { dueCalendar } from '@/domain/receivables/dueList';

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req);
  try {
    const auth = await authenticateRequest();
    await requirePermission(auth, 'sale.read');
    const month = new URL(req.url).searchParams.get('month');
    const body = await runInTenantContext(auth.ctx, () => withTenant(auth.ctx, tx => dueCalendar(tx as Prisma.TransactionClient, auth.companyId, month)));
    return NextResponse.json(body);
  } catch (e) { return errorResponse(e, correlationId); }
}
