// src/lib/approval/distinctApprover.ts
// Maker != checker for operations that are approved before they exist
// (bug-hunt workstream 2): an above-threshold sale discount and an
// above-threshold manual journal.
//
// The requester first creates an ApprovalRequest (POST /api/v1/approvals) with
//   request_type   'sale_discount'   | 'journal_adjustment'
//   reference_type 'sale'            | 'journal_entry'
//   reference_id   a new UUID chosen by the requester
//   payload        { "amount_base": "<the most it may cover, base currency>" }
// and another user resolves it (resolveApprovalRequest refuses the requester).
// The operation then presents approval_request_id. Here the approver must also
// differ from the user posting it, the amount must be covered, and the
// reference_id becomes the new record's single-use key (the sale's
// client_txn_id, the journal's source_id), so one approval releases one
// operation. Holding approval.resolve no longer lets anyone approve their own.

import { Prisma } from '@prisma/client';
import { DomainError } from '@/lib/errors/codes';

export const SALE_DISCOUNT_REQUEST_TYPE = 'sale_discount';
export const JOURNAL_ADJUSTMENT_REQUEST_TYPE = 'journal_adjustment';

export interface DistinctApproval { approvalRequestId: string; approvedBy: string; referenceId: string }

export async function requireDistinctApproval(
  tx: Prisma.TransactionClient,
  params: {
    companyId: string; userId: string; branchId?: string;
    requestType: string; referenceType: string;
    amountBase: Prisma.Decimal; approvalRequestId?: string;
    /** Shown when no approval was presented: what needs approving and why. */
    missingMessage: string;
    /** Extra details for the refusal (threshold, running total). */
    details?: Record<string, unknown>;
  },
): Promise<DistinctApproval> {
  const details = {
    request_type: params.requestType, reference_type: params.referenceType,
    amount_base: params.amountBase.toFixed(2), ...params.details,
  };
  if (!params.approvalRequestId) throw new DomainError('APPROVAL_REQUIRED', params.missingMessage, details, 403);
  const approval = await tx.approvalRequest.findFirst({
    where: { id: params.approvalRequestId, companyId: params.companyId, requestType: params.requestType, referenceType: params.referenceType },
  });
  if (!approval || approval.status !== 'approved' || !approval.approvedBy) {
    throw new DomainError('APPROVAL_REQUIRED', 'No approved request was found for this', details, 403);
  }
  if (approval.approvedBy === params.userId) {
    throw new DomainError('SELF_APPROVAL_PROHIBITED', 'A different user must approve this', { approval_request_id: approval.id }, 403);
  }
  if (approval.branchId && params.branchId && approval.branchId !== params.branchId) {
    throw new DomainError('APPROVAL_REQUIRED', 'The approval is for another branch', { ...details, approval_request_id: approval.id }, 403);
  }
  let raw: unknown;
  try { raw = (JSON.parse(approval.payload) as { amount_base?: unknown }).amount_base; } catch { /* unreadable: nothing approved */ }
  const approved = typeof raw === 'number' || (typeof raw === 'string' && /^\d{1,15}(\.\d{1,2})?$/.test(raw)) ? new Prisma.Decimal(raw) : null;
  if (!approved || approved.lt(params.amountBase.toDecimalPlaces(2))) {
    throw new DomainError('APPROVAL_REQUIRED',
      `The approval covers ${approved ? approved.toFixed(2) : 'no amount'}; this needs ${details.amount_base}`,
      { ...details, approved_amount_base: approved?.toFixed(2) ?? null, approval_request_id: approval.id }, 403);
  }
  return { approvalRequestId: approval.id, approvedBy: approval.approvedBy, referenceId: approval.referenceId };
}

/** Audit row naming who approved what, written in the same transaction as the operation. */
export function distinctApprovalAuditData(params: {
  companyId: string; userId: string; correlationId: string;
  entityType: string; entityId: string; approval: DistinctApproval; amountBase: Prisma.Decimal;
}) {
  return {
    companyId: params.companyId, userId: params.userId, correlationId: params.correlationId,
    action: 'approval.distinct_approver', entityType: params.entityType, entityId: params.entityId,
    afterValue: JSON.stringify({
      approval_request_id: params.approval.approvalRequestId, approved_by: params.approval.approvedBy,
      amount_base: params.amountBase.toFixed(2),
    }),
  };
}
