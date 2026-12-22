// GET /api/v1/dues?search= — the due list: every sale that still has money owed.
import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { authenticateRequest, requirePermission } from '@/lib/auth/middleware';
import { runInTenantContext, withTenant } from '@/lib/db/transaction';
import { errorResponse } from '@/lib/errors/codes';
import { getCorrelationId } from '@/lib/http';
import { listDues } from '@/domain/receivables/dueList';

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req);
  try {
    const auth = await authenticateRequest();
    await requirePermission(auth, 'sale.read');
    const search = new URL(req.url).searchParams.get('search') ?? undefined;
    const items = await runInTenantContext(auth.ctx, () => withTenant(auth.ctx, tx => listDues(tx as Prisma.TransactionClient, auth.companyId, search)));
    return NextResponse.json({ items });
  } catch (e) { return errorResponse(e, correlationId); }
}
