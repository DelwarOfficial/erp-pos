'use client';
// A discount above the cashier's limit needs another user's approval (the
// sale refuses the cashier's own). From the till: ask for it, wait while a
// manager approves it on the Approvals page, check, then finish the sale with
// it. Uses POST /api/v1/approvals and GET /api/v1/approvals?status=...
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useFormat } from '@/components/i18n/I18nProvider';
import { apiFetch } from '@/lib/api/client';

type Stage = 'ask' | 'pending' | 'approved' | 'rejected';

export function DiscountApprovalDialog({ need, branchId, onApproved, onFinish, onClose }: {
  /** The discount to approve (base currency), or null when closed. */
  need: { amountBase: string } | null;
  branchId: string;
  onApproved: (approvalId: string) => void;
  onFinish: () => void;
  onClose: () => void;
}) {
  const t = useTranslations('pos');
  const f = useFormat();
  const [stage, setStage] = useState<Stage>('ask');
  const [reason, setReason] = useState('');
  const [requestId, setRequestId] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  // A new discount starts over.
  useEffect(() => { if (need) { setStage('ask'); setRequestId(''); setMessage(''); setReason(''); } }, [need]);

  const ask = async () => {
    if (!need || busy) return;
    setBusy(true); setMessage('');
    try {
      const res = await apiFetch('/api/v1/approvals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `discount-approval-${crypto.randomUUID()}` },
        body: JSON.stringify({
          request_type: 'sale_discount', reference_type: 'sale', reference_id: crypto.randomUUID(),
          branch_id: branchId || undefined,
          payload: { amount_base: need.amountBase, ...(reason.trim() ? { reason: reason.trim() } : {}) },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setMessage(t('discount_failed', { reason: data?.error?.message ?? res.statusText })); return; }
      setRequestId(data.item.id); setStage('pending');
    } catch { setMessage(t('discount_failed', { reason: t('err.network') })); }
    finally { setBusy(false); }
  };

  const check = async () => {
    if (!requestId || busy) return;
    setBusy(true); setMessage('');
    try {
      for (const status of ['approved', 'rejected'] as const) {
        const res = await apiFetch(`/api/v1/approvals?status=${status}&limit=200`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { setMessage(t('discount_failed', { reason: data?.error?.message ?? res.statusText })); return; }
        if ((data.items ?? []).some((item: { id: string }) => item.id === requestId)) {
          setStage(status);
          if (status === 'approved') onApproved(requestId);
          return;
        }
      }
      setMessage(t('discount_still_pending'));
    } catch { setMessage(t('discount_failed', { reason: t('err.network') })); }
    finally { setBusy(false); }
  };

  return (
    <AlertDialog open={need !== null} onOpenChange={open => { if (!open) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('discount_title')}</AlertDialogTitle>
          <AlertDialogDescription>{need ? t('discount_body', { amount: f.money(need.amountBase) }) : null}</AlertDialogDescription>
        </AlertDialogHeader>
        {stage === 'ask' && (
          <div className="space-y-1.5">
            <Label htmlFor="discount-reason">{t('discount_reason')}</Label>
            <Input id="discount-reason" value={reason} maxLength={200} onChange={e => setReason(e.target.value)} />
          </div>
        )}
        {stage === 'pending' && <p className="text-sm text-pretty">{t('discount_waiting')}</p>}
        {stage === 'approved' && <p className="text-sm font-medium text-emerald-700 dark:text-emerald-400">{t('discount_approved')}</p>}
        {stage === 'rejected' && <p className="text-sm font-medium text-destructive">{t('discount_rejected')}</p>}
        <p role="status" aria-live="polite" className="min-h-5 text-sm text-muted-foreground">{message}</p>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('discount_cancel')}</AlertDialogCancel>
          {stage === 'ask' && <Button type="button" onClick={ask} disabled={busy}>{busy ? <><Loader2 className="size-4 animate-spin" aria-hidden="true" />{t('discount_requesting')}</> : t('discount_request')}</Button>}
          {stage === 'pending' && <Button type="button" onClick={check} disabled={busy}>{busy ? <><Loader2 className="size-4 animate-spin" aria-hidden="true" />{t('discount_checking')}</> : t('discount_check')}</Button>}
          {stage === 'rejected' && <Button type="button" onClick={() => { setStage('ask'); setRequestId(''); setMessage(''); }}>{t('discount_ask_again')}</Button>}
          {stage === 'approved' && <Button type="button" onClick={onFinish}>{t('discount_finish')}</Button>}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
