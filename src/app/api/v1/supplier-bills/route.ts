// GET /api/v1/supplier-bills?search=&due_only=true&supplier_id= — supplier bills, latest first, with paid and due.
import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { authenticateRequest, requirePermission } from '@/lib/auth/middleware';
import { runInTenantContext, withTenant } from '@/lib/db/transaction';
import { errorResponse } from '@/lib/errors/codes';
import { getCorrelationId } from '@/lib/http';
import { listSupplierBills } from '@/domain/suppliers/supplierBills';

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req);
  try {
    const auth = await authenticateRequest();
    await requirePermission(auth, 'supplier.read');
    const q = new URL(req.url).searchParams;
    const body = await runInTenantContext(auth.ctx, () => withTenant(auth.ctx, tx => listSupplierBills(tx as Prisma.TransactionClient, auth.companyId,
      { search: q.get('search'), dueOnly: q.get('due_only') === 'true', supplierId: q.get('supplier_id') })));
    return NextResponse.json(body);
  } catch (e) { return errorResponse(e, correlationId); }
}
