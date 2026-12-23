// GET /api/v1/reports/parties?kind=customers|suppliers&mode=new|active&from=&to=&search=
import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { authenticateRequest, requirePermission } from '@/lib/auth/middleware';
import { runInTenantContext, withTenant } from '@/lib/db/transaction';
import { errorResponse } from '@/lib/errors/codes';
import { getCorrelationId } from '@/lib/http';
import { partiesReport } from '@/domain/reports/partiesReport';

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req);
  try {
    const auth = await authenticateRequest();
    const q = new URL(req.url).searchParams;
    const kind = q.get('kind') === 'suppliers' ? 'suppliers' : 'customers';
    if (kind === 'suppliers') await requirePermission(auth, 'supplier.read'); else await requirePermission(auth, 'customer.read');
    const body = await runInTenantContext(auth.ctx, () => withTenant(auth.ctx, tx => partiesReport(tx as Prisma.TransactionClient, auth.companyId,
      { kind, mode: q.get('mode') === 'active' ? 'active' : 'new', from: q.get('from'), to: q.get('to'), search: q.get('search') })));
    return NextResponse.json(body);
  } catch (e) { return errorResponse(e, correlationId); }
}
