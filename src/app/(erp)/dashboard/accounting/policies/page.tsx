// src/app/(erp)/dashboard/accounting/policies/page.tsx
// Accounting policy: which ledger account each kind of posting uses.
// Reads GET /api/v1/accounting-policies and saves the changed roles through
// PUT /api/v1/accounting-policies, which refuses a policy whose core accounts
// (inventory, COGS, revenue, AR, AP) share an account.

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2, Settings2 } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { LoadingState, ErrorState } from '@/components/shared/StateList';
import { apiFetch } from '@/lib/api/client';

/** Roles the PUT route accepts: [policy field from GET, request field for PUT]. */
const CORE: Array<[string, string]> = [
  ['inventoryAccountId', 'inventory_account_id'],
  ['cogsAccountId', 'cogs_account_id'],
  ['salesRevenueAccountId', 'sales_revenue_account_id'],
  ['arAccountId', 'ar_account_id'],
  ['apAccountId', 'ap_account_id'],
];
const OTHER: Array<[string, string]> = [
  ['customerAdvanceAccountId', 'customer_advance_account_id'],
  ['supplierAdvanceAccountId', 'supplier_advance_account_id'],
  ['purchaseVarianceAccountId', 'purchase_variance_account_id'],
  ['giftCardLiabilityAccountId', 'gift_card_liability_account_id'],
  ['cashOverShortAccountId', 'cash_over_short_account_id'],
  ['chequeClearingAccountId', 'cheque_clearing_account_id'],
  ['chequeBounceFeeAccountId', 'cheque_bounce_fee_account_id'],
  ['grniAccountId', 'grni_account_id'],
  ['courierClearingAccountId', 'courier_clearing_account_id'],
  ['serviceCogsAccountId', 'service_cogs_account_id'],
  ['repairWipAccountId', 'repair_wip_account_id'],
  ['roundingAccountId', 'rounding_account_id'],
  ['openingBalanceEquityAccountId', 'opening_balance_equity_account_id'],
  ['impairmentAllowanceAccountId', 'impairment_allowance_account_id'],
];

interface Account { id: string; code: string; name: string; account_class: string; is_active: boolean }
type Saved = Record<string, string | null>;

export default function AccountingPolicyPage() {
  const t = useTranslations('policy');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [saved, setSaved] = useState<Saved>({});
  const [draft, setDraft] = useState<Saved>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notConfigured, setNotConfigured] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setLoadError(null); setNotConfigured(false);
    try {
      const [pRes, aRes] = await Promise.all([
        apiFetch('/api/v1/accounting-policies'),
        apiFetch('/api/v1/chart-of-accounts?limit=1000&active=true'),
      ]);
      if (pRes.status === 404) { setNotConfigured(true); return; }
      const [p, a] = await Promise.all([pRes.json(), aRes.json()]);
      if (!pRes.ok) throw new Error(p?.error?.message ?? t('load_failed'));
      if (!aRes.ok) throw new Error(a?.error?.message ?? t('load_failed'));
      const current: Saved = {};
      for (const [field] of [...CORE, ...OTHER]) current[field] = p.policy?.[field]?.id ?? null;
      setSaved(current); setDraft(current);
      // An account the policy uses stays selectable even if it is now inactive.
      const list: Account[] = a.items ?? [];
      for (const [field] of [...CORE, ...OTHER]) {
        const used = p.policy?.[field];
        if (used?.id && !list.some(x => x.id === used.id)) list.push({ id: used.id, code: used.code ?? '', name: used.name ?? used.id, account_class: used.accountClass ?? '', is_active: false });
      }
      setAccounts(list);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : t('load_failed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { load(); }, [load]);

  // Core roles that share an account with another core role, in the draft.
  const clashes = useMemo(() => {
    const seen = new Map<string, string[]>();
    for (const [field] of CORE) {
      const id = draft[field];
      if (id) seen.set(id, [...(seen.get(id) ?? []), field]);
    }
    return new Set([...seen.values()].filter(f => f.length > 1).flat());
  }, [draft]);

  const changed = [...CORE, ...OTHER].filter(([field]) => draft[field] && draft[field] !== saved[field]);
  const label = (field: string) => t(`role.${field}`);

  async function save() {
    if (clashes.size) { setSaveError(t('clash_block')); return; }
    setSaving(true); setSaveError(null);
    try {
      const body = Object.fromEntries(changed.map(([field, key]) => [key, draft[field]]));
      const res = await apiFetch('/api/v1/accounting-policies', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `policy-${crypto.randomUUID()}` },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) { setSaveError(data?.error?.message ?? t('save_failed')); return; }
      setSaved(draft);
      toast.success(t('saved', { count: changed.length }));
    } catch {
      setSaveError(t('save_network'));
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <LoadingState label={t('loading')} />;
  if (loadError) return <ErrorState message={loadError} onRetry={load} />;

  const header = (
    <div className="space-y-2">
      <h1 className="text-2xl font-bold flex items-center gap-2"><Settings2 className="h-6 w-6" aria-hidden="true" />{t('title')}</h1>
      <p className="text-muted-foreground max-w-2xl">{t('subtitle')}</p>
    </div>
  );

  if (notConfigured) return <div className="space-y-6 max-w-4xl mx-auto">{header}<p className="rounded-md border p-4">{t('not_configured')}</p></div>;

  const picker = (field: string, core: boolean) => {
    const id = `policy-${field}`;
    const clash = core && clashes.has(field);
    const value = draft[field] ?? '';
    return (
      <div key={field} className="grid gap-1 sm:grid-cols-[minmax(0,14rem)_1fr] sm:items-center">
        <label htmlFor={id} className="text-sm font-medium">{label(field)}</label>
        <div>
          <select id={id} value={value} disabled={saving}
            aria-invalid={clash} aria-describedby={clash ? `${id}-clash` : undefined}
            onChange={e => { setDraft(d => ({ ...d, [field]: e.target.value })); setSaveError(null); }}
            className={`h-11 w-full rounded-md border bg-background px-3 text-sm ${clash ? 'border-destructive' : ''}`}>
            {!value && <option value="">{t('not_set')}</option>}
            {accounts.map(a => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
          </select>
          {clash && (
            <p id={`${id}-clash`} className="mt-1 text-xs text-destructive">
              {t('clash_with', { roles: CORE.filter(([f]) => f !== field && draft[f] === value).map(([f]) => label(f)).join(', ') })}
            </p>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6 max-w-4xl mx-auto pb-24">
      {header}

      {clashes.size > 0 && (
        <div role="alert" className="rounded-md border border-destructive/50 bg-destructive/5 p-4 text-sm">
          <p className="font-medium">{t('clash_title')}</p>
          <p className="text-muted-foreground mt-1">{t('clash_body')}</p>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">{t('core_title')} <Badge variant="outline">{t('core_badge')}</Badge></CardTitle>
          <CardDescription>{t('core_help')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">{CORE.map(([field]) => picker(field, true))}</CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('other_title')}</CardTitle>
          <CardDescription>{t('other_help')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">{OTHER.map(([field]) => picker(field, false))}</CardContent>
      </Card>

      <div className="sticky bottom-0 -mx-4 border-t bg-background/95 px-4 py-3 backdrop-blur">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {changed.length ? t('changes', { count: changed.length }) : t('no_changes')}
          </p>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" className="min-h-[44px]" disabled={saving || !changed.length} onClick={() => { setDraft(saved); setSaveError(null); }}>
              {t('discard')}
            </Button>
            <Button type="button" className="min-h-[44px]" disabled={saving || !changed.length || clashes.size > 0} onClick={save}>
              {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" /> : null}
              {saving ? t('saving') : t('save')}
            </Button>
          </div>
        </div>
        {saveError && <p role="alert" className="mt-2 text-sm text-destructive">{saveError}</p>}
      </div>
    </div>
  );
}
