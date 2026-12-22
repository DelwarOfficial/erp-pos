// GET /api/v1/dues/{saleId} — one due in full: items, instalments, collections and payments.
import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { authenticateRequest, requirePermission } from '@/lib/auth/middleware';
import { runInTenantContext, withTenant } from '@/lib/db/transaction';
import { errorResponse } from '@/lib/errors/codes';
import { getCorrelationId } from '@/lib/http';
import { dueDetails } from '@/domain/receivables/dueList';

export async function GET(req: NextRequest, { params }: { params: Promise<{ saleId: string }> }) {
  const correlationId = getCorrelationId(req);
  try {
    const auth = await authenticateRequest();
    await requirePermission(auth, 'sale.read');
    const { saleId } = await params;
    const body = await runInTenantContext(auth.ctx, () => withTenant(auth.ctx, tx => dueDetails(tx as Prisma.TransactionClient, auth.companyId, saleId)));
    return NextResponse.json(body);
  } catch (e) { return errorResponse(e, correlationId); }
}
