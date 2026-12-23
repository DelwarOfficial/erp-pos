// GET /api/v1/reports/parties/{id}?kind=customers|suppliers — every sale to a customer, or bill from a supplier.
import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { authenticateRequest, requirePermission } from '@/lib/auth/middleware';
import { runInTenantContext, withTenant } from '@/lib/db/transaction';
import { errorResponse } from '@/lib/errors/codes';
import { getCorrelationId } from '@/lib/http';
import { partyHistory } from '@/domain/reports/partiesReport';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const correlationId = getCorrelationId(req);
  try {
    const auth = await authenticateRequest();
    const kind = new URL(req.url).searchParams.get('kind') === 'suppliers' ? 'suppliers' : 'customers';
    if (kind === 'suppliers') await requirePermission(auth, 'supplier.read'); else await requirePermission(auth, 'sale.read');
    const { id } = await params;
    const items = await runInTenantContext(auth.ctx, () => withTenant(auth.ctx, tx => partyHistory(tx as Prisma.TransactionClient, auth.companyId, kind, id)));
    return NextResponse.json({ items });
  } catch (e) { return errorResponse(e, correlationId); }
}
