// src/domain/commands/m3/VoidSale.ts
// VoidSale domain command per §7.3.
//
// Voids a posted sale by:
//   1. Reversing all stock movements (posts opposite movements with movementType='reversal')
//   2. Reverting serial status from 'sold' back to 'in_stock'
//   3. Reversing payments (creates reversed payment records)
//   4. Setting sale.saleStatus = 'voided', voided_at, voided_by
//
// Voids after the sale_void_hours threshold (default 24h) require a full reversal
// instead (§20.D04). This implementation supports void within the threshold.

import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { reverseStockMovement, validateSerialTransition } from '@/domain/inventory/stockMovement';
import { reverseJournalEntry } from '@/domain/commands/m4/PostJournalEntry';
import { DomainError } from '@/lib/errors/codes';
import { restoreGiftCardTender } from '@/domain/commands/m6/Loyalty';
import { reversePointsForSale } from '@/domain/loyalty/points';

export interface VoidSaleInput {
  saleId: string;
  companyId: string;
  voidedBy: string;
  reason: string;
}

export async function voidSale(
  tx: Prisma.TransactionClient,
  input: VoidSaleInput,
  correlationId: string,
): Promise<{ saleId: string; saleStatus: string; voidedAt: Date }> {
  const sale = await tx.sale.findFirst({
    where: { id: input.saleId, companyId: input.companyId },
    include: {
      items: { include: { serials: true } },
      payments: true,
    },
  });
  if (!sale) {
    throw new DomainError('RESOURCE_NOT_FOUND', 'Sale not found', {}, 404);
  }
  if (sale.saleStatus === 'voided') {
    throw new DomainError('VALIDATION_FAILED', 'Sale is already voided', {}, 409);
  }
  if (sale.saleStatus === 'returned' || sale.saleStatus === 'partially_returned') {
    throw new DomainError('VALIDATION_FAILED', 'Cannot void a sale with returns — use full return instead', {}, 409);
  }

  // Check void threshold (configurable per §20.D04)
  const { getApprovalThresholds } = await import('@/lib/approval/thresholds');
  const thresholds = await getApprovalThresholds(sale.companyId);
  const postedAt = sale.postedAt ?? sale.createdAt;
  const hoursSincePost = (Date.now() - postedAt.getTime()) / (1000 * 60 * 60);
  if (hoursSincePost > thresholds.sale_void_hours) {
    throw new DomainError(
      'APPROVAL_REQUIRED',
      `Sale cannot be voided after ${thresholds.sale_void_hours} hours — requires full reversal (approval required)`,
      { hours_since_post: Math.floor(hoursSincePost), threshold_hours: thresholds.sale_void_hours },
      409,
    );
  }

  // A void undoes the sale as it was taken at the till. Money that reached
  // the sale some other way must be undone first, or the void would reverse
  // it a second time: a refund already paid out, a later due collection, or
  // one payment split across several sales.
  for (const alloc of sale.payments) {
    const refunded = await tx.payment.count({
      where: { companyId: input.companyId, reversedPaymentId: alloc.paymentId, paymentStatus: { not: 'failed' } },
    });
    if (refunded > 0) {
      throw new DomainError('VALIDATION_FAILED', 'This sale has a refund on one of its payments. Return the goods instead of voiding.', { payment_id: alloc.paymentId }, 409);
    }
    const otherSales = await tx.paymentAllocation.count({ where: { companyId: input.companyId, paymentId: alloc.paymentId, saleId: { not: sale.id } } });
    const collections = await tx.installmentAllocation.count({ where: { companyId: input.companyId, paymentAllocationId: alloc.id } });
    if (otherSales > 0 || collections > 0) {
      throw new DomainError('VALIDATION_FAILED', 'Dues were collected against this sale after it was made. Reverse those collections first, or return the goods instead.', { payment_id: alloc.paymentId }, 409);
    }
  }

  const eventId = randomUUID();
  await tx.businessEvent.create({
    data: {
      id: eventId,
      companyId: input.companyId,
      eventType: 'sale.voided',
      sourceType: 'sale',
      sourceId: sale.id,
      correlationId,
      occurredAt: new Date(),
    },
  });

  // Reverse stock movements + revert serials
  let eventLineNo = 1;
  for (const item of sale.items) {
    // Find the original stock movement for this sale item
    const originalMovement = await tx.stockMovement.findFirst({
      where: { referenceType: 'sale', referenceId: sale.id, sourceLineId: item.id },
    });
    if (originalMovement) {
      await reverseStockMovement(tx, {
        originalMovementId: originalMovement.id,
        eventId,
        eventLineNo,
        createdBy: input.voidedBy,
        reason: input.reason,
      });
      eventLineNo++;
    }

    // Revert serials from 'sold' to 'in_stock'
    for (const saleSerial of item.serials) {
      const serial = await tx.productSerial.findUnique({ where: { id: saleSerial.serialId } });
      if (serial && serial.status === 'sold') {
        validateSerialTransition(serial.status, 'in_stock');
        await tx.productSerial.update({
          where: { id: serial.id },
          data: {
            status: 'in_stock',
            currentWarehouseId: sale.warehouseId,
            soldSaleItemId: null,
            version: { increment: 1 },
            updatedAt: new Date(),
          },
        });
        await tx.serialEvent.create({
          data: {
            companyId: input.companyId,
            serialId: serial.id,
            eventId,
            eventLineNo,
            eventType: 'voided_return_to_stock',
            fromStatus: 'sold',
            toStatus: 'in_stock',
            fromWarehouseId: null,
            toWarehouseId: sale.warehouseId,
            referenceType: 'sale_void',
            referenceId: sale.id,
            createdBy: input.voidedBy,
          },
        });
        eventLineNo++;
      }
    }
  }

  // Reverse payments
  for (const alloc of sale.payments) {
    const payment = await tx.payment.findUnique({ where: { id: alloc.paymentId } });
    if (payment && payment.paymentStatus === 'posted') {
      await tx.payment.update({
        where: { id: payment.id },
        data: { paymentStatus: 'reversed' },
      });
      // A gift card gets back what this sale took from it; reversing the sale
      // journal below restores the liability to match.
      if (payment.paymentMethod === 'gift_card' && payment.methodReference) {
        await restoreGiftCardTender(tx, { companyId: input.companyId, code: payment.methodReference, amount: payment.amount,
          restoredBy: input.voidedBy, saleReferenceNo: sale.referenceNo }, correlationId);
      }
      // Create a reversal payment (outgoing)
      await tx.payment.create({
        data: {
          companyId: payment.companyId,
          branchId: payment.branchId,
          referenceNo: payment.referenceNo + '-REV',
          clientTxnId: randomUUID(),
          paymentType: 'sale_refund',
          direction: 'outgoing',
          customerId: payment.customerId,
          financialAccountId: payment.financialAccountId,
          // Same drawer as the money it gives back, so shift close nets them.
          cashierShiftId: payment.cashierShiftId,
          currencyCode: payment.currencyCode,
          exchangeRate: payment.exchangeRate,
          amount: payment.amount,
          baseAmount: payment.baseAmount,
          paymentMethod: payment.paymentMethod,
          methodReference: payment.methodReference,
          chequeStatus: 'not_applicable',
          paymentStatus: 'posted',
          businessDate: payment.businessDate,
          receivedOrPaidAt: new Date(),
          reversedPaymentId: payment.id,
          postedAt: new Date(),
          createdBy: input.voidedBy,
          notes: `Reversal of ${payment.referenceNo}: ${input.reason}`,
        },
      });
    }
  }

  // Reverse the sale's general-ledger postings.
  //
  // Voiding previously reversed stock, serials and payments but left revenue,
  // output tax and COGS on the books permanently, so every void overstated
  // revenue and VAT payable. PostSale writes two entries for a sale, keyed
  // `${sale.id}:revenue` and `${sale.id}:cogs`; reverse whatever is present.
  const saleJournals = await tx.journalEntry.findMany({
    where: {
      companyId: input.companyId,
      sourceType: 'sale',
      sourceId: { in: [`${sale.id}:revenue`, `${sale.id}:cogs`] },
      status: 'posted',
    },
    select: { id: true },
  });
  for (const journal of saleJournals) {
    await reverseJournalEntry(tx, {
      journalEntryId: journal.id,
      companyId: input.companyId,
      reversedBy: input.voidedBy,
      reason: `Sale void: ${input.reason}`,
    }, correlationId);
  }

  // A cheque taken on this sale may since have cleared (Dr cash, Cr clearing)
  // or bounced (Dr AR, Cr clearing). Reversing only the revenue entry above
  // credits clearing a second time: it went negative, and the cash or the
  // receivable stayed. Reverse those entries too, so cash, clearing and AR all
  // return to where they were before the sale. A bounced cheque's payment is
  // already 'reversed', so this looks at every payment on the sale.
  const paymentIds = sale.payments.map(a => a.paymentId);
  const chequeJournals = paymentIds.length ? await tx.journalEntry.findMany({
    where: {
      companyId: input.companyId,
      sourceType: 'payment',
      sourceId: { in: paymentIds.flatMap(id => [`${id}:cleared`, `${id}:bounced`]) },
      status: 'posted',
    },
    select: { id: true },
  }) : [];
  for (const journal of chequeJournals) {
    await reverseJournalEntry(tx, {
      journalEntryId: journal.id,
      companyId: input.companyId,
      reversedBy: input.voidedBy,
      reason: `Sale void: ${input.reason}`,
    }, correlationId);
  }

  // A coupon used on this sale gets its use back.
  const redemptions = await tx.couponRedemption.findMany({ where: { companyId: input.companyId, saleId: sale.id }, select: { id: true, couponId: true } });
  for (const r of redemptions) {
    await tx.coupon.update({ where: { id: r.couponId }, data: { usageCount: { decrement: 1 } } });
    await tx.couponRedemption.delete({ where: { id: r.id } });
  }

  // The customer loses the points this sale earned and gets back any spent on it.
  await reversePointsForSale(tx, { companyId: input.companyId, saleId: sale.id, referenceNo: sale.referenceNo, createdBy: input.voidedBy,
    branchId: sale.branchId, giveBackSpent: true }, correlationId);

  // Nothing is owed on a voided sale: stop its schedule (and its reminders).
  await tx.installment.updateMany({ where: { companyId: input.companyId, saleId: sale.id, status: 'scheduled' }, data: { status: 'cancelled' } });

  // Mark sale as voided
  await tx.sale.update({
    where: { id: sale.id },
    data: {
      saleStatus: 'voided',
      voidedAt: new Date(),
      voidedBy: input.voidedBy,
    },
  });

  await tx.auditLog.create({
    data: {
      companyId: input.companyId,
      userId: input.voidedBy,
      correlationId,
      action: 'sale.void',
      entityType: 'sale',
      entityId: sale.id,
      beforeValue: JSON.stringify({ sale_status: 'completed' }),
      afterValue: JSON.stringify({ sale_status: 'voided', reason: input.reason }),
    },
  });

  return {
    saleId: sale.id,
    saleStatus: 'voided',
    voidedAt: new Date(),
  };
}
