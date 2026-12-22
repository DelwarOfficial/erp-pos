// GET /api/v1/reports/sales-overview — sales today, this month, this year, plus month-by-month and total due.
import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { authenticateRequest, requirePermission } from '@/lib/auth/middleware';
import { runInTenantContext, withTenant } from '@/lib/db/transaction';
import { errorResponse } from '@/lib/errors/codes';
import { getCorrelationId } from '@/lib/http';
import { salesOverview } from '@/domain/receivables/dueList';

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req);
  try {
    const auth = await authenticateRequest();
    await requirePermission(auth, 'sale.read');
    const body = await runInTenantContext(auth.ctx, () => withTenant(auth.ctx, tx => salesOverview(tx as Prisma.TransactionClient, auth.companyId)));
    return NextResponse.json(body);
  } catch (e) { return errorResponse(e, correlationId); }
}
