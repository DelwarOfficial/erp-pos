// src/app/(erp)/dashboard/dues/page.tsx
// Due list (বাকির তালিকা): search by customer name, mobile or invoice; open a due
// to see what was bought, what was paid and when, and receive a due payment.
// A part-paid instalment's shortfall moves to the next instalment (server side).

'use client';

import { useCallback, useEffect, useState } from 'react';
import { Search, HandCoins, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { apiFetch } from '@/lib/api/client';
import { openPrint } from '@/lib/api/openPrint';
import { ErrorState, LoadingState } from '@/components/shared/StateList';
import { DueDetails, tk, day, typeLabel } from '@/components/dues/DueDetails';
import { ExportButtons } from '@/components/shared/ExportButtons';

interface DueRow {
  sale_id: string; invoice_no: string; sale_date: string; customer_name: string; customer_phone: string | null;
  due_type: 'one_time' | 'instalment'; instalments: number; instalments_paid: number;
  total: string; paid: string; due: string; next_payment_date: string | null; next_payment_amount: string | null; overdue: boolean;
}


export default function DueListPage() {
  const [search, setSearch] = useState('');
  const [allRows, setRows] = useState<DueRow[] | null>(null);
  // Filter by the date the due was made (sale date); the latest due on top.
  type Preset = 'all' | 'today' | 'week' | 'month' | 'year' | 'custom';
  const [preset, setPreset] = useState<Preset>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  function choose(p: Preset) {
    setPreset(p);
    const now = new Date(); const back = (days: number) => { const d = new Date(now); d.setDate(d.getDate() - days); return isoDay(d); };
    if (p === 'all') { setFrom(''); setTo(''); }
    if (p === 'today') { setFrom(isoDay(now)); setTo(isoDay(now)); }
    if (p === 'week') { setFrom(back(6)); setTo(isoDay(now)); }
    if (p === 'month') { setFrom(back(29)); setTo(isoDay(now)); }
    if (p === 'year') { setFrom(back(364)); setTo(isoDay(now)); }
  }
  const rows = allRows === null ? null : allRows
    .filter(r => (!from || r.sale_date >= from) && (!to || r.sale_date <= to))
    .sort((a, b) => b.sale_date.localeCompare(a.sale_date) || b.invoice_no.localeCompare(a.invoice_no));
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const load = useCallback(async (q: string) => {
    setError(null);
    const res = await apiFetch(`/api/v1/dues${q.trim() ? `?search=${encodeURIComponent(q.trim())}` : ''}`);
    if (!res.ok) { setError('বাকির তালিকা আনা যায়নি'); return; }
    setRows((await res.json()).items ?? []);
  }, []);

  useEffect(() => { const h = setTimeout(() => void load(search), 250); return () => clearTimeout(h); }, [search, load]);

  const totalDue = (rows ?? []).reduce((s, r) => s + Number(r.due), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">বাকির তালিকা (Due List)</h1>
          <p className="text-muted-foreground">গ্রাহকের নাম, মোবাইল নম্বর বা ইনভয়েস দিয়ে খুঁজুন।</p>
        </div>
        <div className="rounded-md border px-4 py-2 text-right">
          <div className="text-xs text-muted-foreground">মোট বাকি</div>
          <div className="text-lg font-bold tabular-nums">{tk(totalDue)}</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="relative w-full max-w-md">
        <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input aria-label="বাকি খুঁজুন" placeholder="মোবাইল নম্বর, নাম বা ইনভয়েস" className="h-11 pl-9" value={search} onChange={e => setSearch(e.target.value)} autoFocus />
      </div>
      <ExportButtons disabled={!rows?.length} spec={() => ({
        filename: `due-list-${new Date().toISOString().slice(0, 10)}`, title: 'Due List — বাকির তালিকা',
        subtitle: `${new Date().toLocaleDateString('en-GB')}${from || to ? ` · ${from || '…'} – ${to || '…'}` : ''}${search.trim() ? ` · খোঁজা: ${search.trim()}` : ''}`,
        summary: [['মোট বাকি', tk(totalDue)], ['বাকি আছে', `${rows?.length ?? 0}টি ইনভয়েসে`]],
        columns: [
          { label: '#', value: (r: DueRow) => (rows ?? []).indexOf(r) + 1 }, { label: 'Customer', value: (r: DueRow) => r.customer_name }, { label: 'Phone', value: (r: DueRow) => r.customer_phone },
          { label: 'Type', value: (r: DueRow) => typeLabel(r.due_type) }, { label: 'Instalments paid', value: (r: DueRow) => (r.due_type === 'instalment' ? `${r.instalments_paid}/${r.instalments}` : '') },
          { label: 'Invoice', value: (r: DueRow) => r.invoice_no }, { label: 'Bought', value: (r: DueRow) => r.sale_date },
          { label: 'Total', value: (r: DueRow) => r.total, numeric: true }, { label: 'Paid', value: (r: DueRow) => r.paid, numeric: true }, { label: 'Due', value: (r: DueRow) => r.due, numeric: true },
          { label: 'Next payment', value: (r: DueRow) => r.next_payment_date }, { label: 'Next amount', value: (r: DueRow) => r.next_payment_amount, numeric: true },
          { label: 'Overdue', value: (r: DueRow) => (r.overdue ? 'Yes' : '') },
        ],
        rows: rows ?? [],
        footer: ['', 'Total', '', '', '', '', '', '', '', totalDue, '', '', ''],
      })} />
      </div>

      <div className="flex flex-wrap items-end gap-2 rounded-md border p-3">
        <div role="radiogroup" aria-label="সময়" className="flex flex-wrap gap-1">
          {([['all', 'সব'], ['today', 'আজ'], ['week', 'শেষ ৭ দিন'], ['month', 'শেষ ১ মাস'], ['year', 'শেষ ১ বছর'], ['custom', 'তারিখ বাছাই']] as const).map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={preset === k} onClick={() => choose(k)}
              className={`h-10 rounded-md border px-3 text-sm ${preset === k ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}>{l}</button>
          ))}
        </div>
        {preset === 'custom' && <>
          <div className="space-y-1"><label htmlFor="due-from" className="text-xs text-muted-foreground">থেকে</label>
            <Input id="due-from" type="date" className="h-10 w-40" value={from} onChange={e => setFrom(e.target.value)} /></div>
          <div className="space-y-1"><label htmlFor="due-to" className="text-xs text-muted-foreground">পর্যন্ত</label>
            <Input id="due-to" type="date" className="h-10 w-40" value={to} onChange={e => setTo(e.target.value)} /></div>
        </>}
        <span className="ml-auto pb-2 text-sm text-muted-foreground">{rows?.length ?? 0}টি বাকি · নতুন বাকি ওপরে</span>
      </div>

      {error && <ErrorState message={error} onRetry={() => load(search)} />}
      {!rows && !error && <LoadingState label="লোড হচ্ছে…" />}
      {rows && rows.length === 0 && <p className="text-muted-foreground">কোনো বাকি পাওয়া যায়নি।</p>}

      {rows && rows.length > 0 && (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-left">
              <tr>
                <th className="px-3 py-2">গ্রাহক</th><th className="px-3 py-2">ধরন</th><th className="px-3 py-2">ইনভয়েস / কেনার তারিখ</th>
                <th className="px-3 py-2 text-right">মোট বাকি</th><th className="px-3 py-2">পরবর্তী পেমেন্ট</th><th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.sale_id} className={`border-t hover:bg-muted/40 cursor-pointer ${selected === r.sale_id ? 'bg-primary/5' : ''}`} onClick={() => setSelected(r.sale_id)}>
                  <td className="px-3 py-2"><div className="font-medium">{r.customer_name}</div><div className="text-xs text-muted-foreground">{r.customer_phone}</div></td>
                  <td className="px-3 py-2">
                    <Badge variant={r.due_type === 'one_time' ? 'secondary' : 'outline'}>{typeLabel(r.due_type)}</Badge>
                    {r.due_type === 'instalment' && <div className="mt-1 text-xs text-muted-foreground">{r.instalments_paid}/{r.instalments} কিস্তি পরিশোধ</div>}
                  </td>
                  <td className="px-3 py-2"><div className="font-mono text-xs">{r.invoice_no}</div><div className="text-xs text-muted-foreground">{day(r.sale_date)}</div></td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">{tk(r.due)}</td>
                  <td className="px-3 py-2">
                    {r.next_payment_date ? <><div className={r.overdue ? 'font-semibold text-destructive' : ''}>{day(r.next_payment_date)}{r.overdue ? ' (মেয়াদ পার)' : ''}</div>
                      <div className="text-xs text-muted-foreground tabular-nums">{tk(r.next_payment_amount!)}</div></> : '—'}
                  </td>
                  <td className="px-3 py-2"><Button size="sm" variant="outline" onClick={e => { e.stopPropagation(); setSelected(r.sale_id); }}>বিস্তারিত</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && <DueDetails key={selected} saleId={selected} onChanged={() => load(search)} />}
    </div>
  );
}
