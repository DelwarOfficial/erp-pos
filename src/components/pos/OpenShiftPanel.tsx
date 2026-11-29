'use client';
// Opens the cashier's own shift from the till. A cash sale needs one (the
// cash is counted in that shift's drawer at close); card and mobile payments
// do not. Uses POST /api/v1/cashier-shifts/open, as the Cashier page does.
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { apiFetch } from '@/lib/api/client';

export function OpenShiftPanel({ branchId, warehouseId, cashAccounts, onOpened }: {
  branchId: string; warehouseId: string;
  cashAccounts: { id: string; name: string }[];
  onOpened: (shiftId: string) => void;
}) {
  const t = useTranslations('pos');
  const [accountId, setAccountId] = useState(cashAccounts.length === 1 ? cashAccounts[0].id : '');
  const [float, setFloat] = useState('0');
  const [busy, setBusy] = useState(false);
  const floatValue = Number(float);
  const floatOk = float.trim() !== '' && Number.isFinite(floatValue) && floatValue >= 0 && /^\d+(\.\d{1,2})?$/.test(float.trim());
  const ready = Boolean(branchId && warehouseId && accountId && floatOk);

  const open = async () => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      const res = await apiFetch('/api/v1/cashier-shifts/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `shift-open-${crypto.randomUUID()}` },
        body: JSON.stringify({ branch_id: branchId, warehouse_id: warehouseId, cash_account_id: accountId, opening_float: floatValue }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { toast.error(t('shift_open_failed', { reason: data?.error?.message ?? res.statusText })); return; }
      toast.success(t('shift_opened'));
      onOpened(data.shiftId);
    } catch {
      toast.error(t('shift_open_failed', { reason: t('err.network') }));
    } finally { setBusy(false); }
  };

  return (
    <section aria-labelledby="open-shift-title" className="rounded-lg border border-amber-300/70 bg-amber-50 p-3 text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-100">
      <h3 id="open-shift-title" className="flex items-center gap-2 text-sm font-semibold text-balance">
        <Wallet className="size-4 shrink-0" aria-hidden="true" />{t('shift_open_title')}
      </h3>
      <p className="mt-1 text-xs text-pretty">{t('shift_open_body')}</p>
      {!warehouseId ? (
        <p className="mt-2 text-xs font-medium">{t('shift_pick_warehouse')}</p>
      ) : cashAccounts.length === 0 ? (
        <p className="mt-2 text-xs font-medium">{t('shift_no_drawer')}</p>
      ) : (
        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_9rem_auto] sm:items-end">
          <div className="space-y-1">
            <Label htmlFor="open-shift-drawer" className="text-xs">{t('shift_open_drawer')}</Label>
            <Select value={accountId} onValueChange={setAccountId}>
              <SelectTrigger id="open-shift-drawer" className="h-11 w-full bg-background"><SelectValue placeholder={t('shift_open_drawer')} /></SelectTrigger>
              <SelectContent>{cashAccounts.map(a => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="open-shift-float" className="text-xs">{t('shift_open_float')}</Label>
            <Input id="open-shift-float" inputMode="decimal" className="h-11 bg-background tabular-nums" value={float}
              onChange={e => setFloat(e.target.value)} aria-invalid={!floatOk} />
          </div>
          <Button type="button" className="h-11" onClick={open} disabled={!ready || busy}>
            {busy ? <><Loader2 className="size-4 animate-spin" aria-hidden="true" />{t('shift_opening')}</> : t('shift_open_button')}
          </Button>
        </div>
      )}
    </section>
  );
}
