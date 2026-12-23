// GET /api/v1/reports/stock-value?as_of=YYYY-MM-DD&search= — stock quantity, average cost and value (now, or at a past date).
import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { authenticateRequest, requirePermission } from '@/lib/auth/middleware';
import { runInTenantContext, withTenant } from '@/lib/db/transaction';
import { errorResponse } from '@/lib/errors/codes';
import { getCorrelationId } from '@/lib/http';
import { stockValue } from '@/domain/reports/stockValue';

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req);
  try {
    const auth = await authenticateRequest();
    await requirePermission(auth, 'inventory.read');
    const q = new URL(req.url).searchParams;
    const body = await runInTenantContext(auth.ctx, () => withTenant(auth.ctx, tx => stockValue(tx as Prisma.TransactionClient, auth.companyId, q.get('as_of'), q.get('search'), q.get('from'))));
    return NextResponse.json(body);
  } catch (e) { return errorResponse(e, correlationId); }
}
