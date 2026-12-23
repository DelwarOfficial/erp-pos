// POST /api/v1/supplier-bills/{id}/pay — pay a supplier's due on one bill (Cash, bKash, Nagad, Bank …).
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { authenticateRequest, requirePermission } from '@/lib/auth/middleware';
import { runInTenantContext, withTenant } from '@/lib/db/transaction';
import { withIdempotency, computeRequestHash, requireIdempotencyKey } from '@/lib/idempotency';
import { DomainError, errorResponse } from '@/lib/errors/codes';
import { getCorrelationId } from '@/lib/http';
import { paySupplierBill, SUPPLIER_PAY_METHODS } from '@/domain/suppliers/supplierBills';

const PaySchema = z.object({ amount: z.number().positive(), method: z.enum(SUPPLIER_PAY_METHODS), note: z.string().max(190).optional() });

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const correlationId = getCorrelationId(req);
  try {
    const auth = await authenticateRequest();
    await requirePermission(auth, 'stock_adjustment.post');
    const idempotencyKey = requireIdempotencyKey(req);
    const { id } = await params;
    const body = PaySchema.parse(await req.json());
    const requestHash = computeRequestHash({ method: 'POST', path: `/api/v1/supplier-bills/${id}/pay`, body });
    const result = await runInTenantContext(auth.ctx, () => withTenant(auth.ctx, tx => withIdempotency(
      { idempotencyKey, operation: 'supplier_bill.pay', requestHash, companyId: auth.companyId, userId: auth.userId },
      async () => ({ status: 201, body: await paySupplierBill(tx as Prisma.TransactionClient, { companyId: auth.companyId, billId: id, amount: body.amount, method: body.method, userId: auth.userId, note: body.note }), resourceType: 'supplier_bill', resourceId: id }),
      tx)));
    return NextResponse.json(result.body, { status: result.status });
  } catch (e) {
    if (e instanceof z.ZodError) return errorResponse(new DomainError('VALIDATION_FAILED', e.issues[0]?.message ?? 'Invalid payment', { issues: e.issues }, 400), correlationId);
    return errorResponse(e, correlationId);
  }
}
