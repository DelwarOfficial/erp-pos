// POST /api/v1/dues/{saleId}/receive — "Due received": take a due payment for this sale.
// A part-paid instalment's shortfall moves to the next instalment (src/domain/receivables/dueList.ts).
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { authenticateRequest, hasPermission, requirePermission } from '@/lib/auth/middleware';
import { runInTenantContext, withTenant } from '@/lib/db/transaction';
import { withIdempotency, computeRequestHash, requireIdempotencyKey } from '@/lib/idempotency';
import { DomainError, errorResponse } from '@/lib/errors/codes';
import { getCorrelationId } from '@/lib/http';
import { assertBranchAccess } from '@/lib/db/branchScope';
import { receiveDue } from '@/domain/receivables/dueList';

const ReceiveSchema = z.object({
  amount: z.string().regex(/^\d{1,15}(\.\d{1,2})?$/, 'টাকার পরিমাণ দিন (সর্বোচ্চ দুই দশমিক)'),
  financial_account_id: z.string().uuid(),
  payment_method: z.enum(['cash', 'card', 'cheque', 'bkash', 'nagad', 'rocket', 'bank_transfer', 'other']),
  cashier_shift_id: z.string().uuid().optional(),
  method_reference: z.string().max(120).optional(),
  notes: z.string().max(500).optional(),
});

export async function POST(req: NextRequest, { params }: { params: Promise<{ saleId: string }> }) {
  const correlationId = getCorrelationId(req);
  try {
    const auth = await authenticateRequest();
    const idempotencyKey = requireIdempotencyKey(req);
    const { saleId } = await params;
    const body = ReceiveSchema.parse(await req.json());
    const requestHash = computeRequestHash({ method: 'POST', path: `/api/v1/dues/${saleId}/receive`, body });
    const result = await runInTenantContext(auth.ctx, () =>
      withTenant(auth.ctx, async tx => {
        const sale = await tx.sale.findFirst({ where: { id: saleId, companyId: auth.companyId }, select: { branchId: true } });
        if (!sale) throw new DomainError('RESOURCE_NOT_FOUND', 'Sale not found', {}, 404);
        assertBranchAccess(sale.branchId, auth.ctx);
        if (!(await hasPermission(auth, 'payment.allocate', sale.branchId))) {
          await requirePermission(auth, 'payment.pay.branch', sale.branchId);
        }
        return withIdempotency(
          { idempotencyKey, operation: 'due.receive', requestHash, companyId: auth.companyId, userId: auth.userId },
          async () => {
            const out = await receiveDue(tx as Prisma.TransactionClient, {
              companyId: auth.companyId, saleId, amount: body.amount, financialAccountId: body.financial_account_id,
              paymentMethod: body.payment_method, cashierShiftId: body.cashier_shift_id, methodReference: body.method_reference,
              notes: body.notes, userId: auth.userId,
            }, correlationId);
            return { status: 201, body: out, resourceType: 'payment', resourceId: out.payment_id };
          },
          tx,
        );
      }),
    );
    return NextResponse.json(result.body, { status: result.status });
  } catch (e) {
    if (e instanceof z.ZodError) return errorResponse(new DomainError('VALIDATION_FAILED', e.issues[0]?.message ?? 'Invalid payment', { issues: e.issues }, 400), correlationId);
    return errorResponse(e, correlationId);
  }
}
