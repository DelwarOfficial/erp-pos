// Period panels for Sales History and Payments: Today / This week / This month /
// This year / Custom dates, with totals and a filtered list.
// Data: GET /api/v1/reports/sales-period and /api/v1/reports/payments-period.
'use client';

import { useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { apiFetch } from '@/lib/api/client';
import { openPrint } from '@/lib/api/openPrint';
import { ExportButtons } from '@/components/shared/ExportButtons';
import type { ExportSpec } from '@/lib/export/tableExport';

type Preset = 'today' | 'week' | 'month' | 'year' | 'custom';
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const tk = (v: string | number) => `৳${Number(v).toLocaleString('en-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
const METHOD: Record<string, string> = { cash: 'Cash', card: 'Card', cheque: 'Cheque', bkash: 'bKash', nagad: 'Nagad', rocket: 'Rocket', bank_transfer: 'Bank', other: 'Other' };

function presetRange(p: Preset): [string, string] {
  const now = new Date();
  if (p === 'week') { const s = new Date(now); s.setDate(now.getDate() - 6); return [iso(s), iso(now)]; } // last 7 days
  if (p === 'month') return [iso(new Date(now.getFullYear(), now.getMonth(), 1)), iso(now)];
  if (p === 'year') return [iso(new Date(now.getFullYear(), 0, 1)), iso(now)];
  return [iso(now), iso(now)];
}

function usePeriod() {
  const [preset, setPreset] = useState<Preset>('today');
  const [from, setFrom] = useState(iso(new Date()));
  const [to, setTo] = useState(iso(new Date()));
  const choose = (p: Preset) => { setPreset(p); if (p !== 'custom') { const [a, b] = presetRange(p); setFrom(a); setTo(b); } };
  return { preset, from, to, choose, setFrom: (v: string) => { setPreset('custom'); setFrom(v); }, setTo: (v: string) => { setPreset('custom'); setTo(v); } };
}

function PeriodPicker({ p }: { p: ReturnType<typeof usePeriod> }) {
  const labels: [Preset, string][] = [['today', 'আজ'], ['week', 'এই সপ্তাহ (৭ দিন)'], ['month', 'এই মাস'], ['year', 'এই বছর'], ['custom', 'তারিখ বাছাই']];
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div role="radiogroup" aria-label="সময়" className="flex flex-wrap gap-1">
        {labels.map(([k, l]) => (
          <button key={k} type="button" role="radio" aria-checked={p.preset === k} onClick={() => p.choose(k)}
            className={`h-10 rounded-md border px-3 text-sm ${p.preset === k ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}>{l}</button>
        ))}
      </div>
      <div className="flex items-end gap-2">
        <div className="space-y-1"><Label htmlFor={`pf-${p.preset}`} className="text-xs">থেকে</Label><Input id={`pf-${p.preset}`} type="date" className="h-10" value={p.from} onChange={e => p.setFrom(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor={`pt-${p.preset}`} className="text-xs">পর্যন্ত</Label><Input id={`pt-${p.preset}`} type="date" className="h-10" value={p.to} onChange={e => p.setTo(e.target.value)} /></div>
      </div>
    </div>
  );
}

function Filter<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label="ফিল্টার" className="inline-flex overflow-hidden rounded-md border">
      {options.map(([k, l]) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} onClick={() => onChange(k)}
          className={`h-9 px-3 text-sm ${value === k ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}>{l}</button>
      ))}
    </div>
  );
}

const Stat = ({ label, value, tone }: { label: string; value: string; tone?: string }) => (
  <div className="rounded-md border p-3"><div className="text-xs text-muted-foreground">{label}</div><div className={`text-lg font-bold tabular-nums ${tone ?? ''}`}>{value}</div></div>
);

function useReport<T>(path: string, from: string, to: string, filter: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState(false);
  const url = useMemo(() => `${path}?from=${from}&to=${to}&filter=${filter}`, [path, from, to, filter]);
  useEffect(() => {
    let live = true; setError(false);
    void apiFetch(url).then(async r => { if (!live) return; if (r.ok) setData(await r.json()); else setError(true); });
    return () => { live = false; };
  }, [url]);
  return { data, error };
}

// ── Sales ──────────────────────────────────────────────────────────────────
interface SalesData {
  totals: { sales: number; total: string; paid_at_sale: string; due_at_sale: string; due_now: string; paid_sales: number; due_sales: number };
  items: { sale_id: string; invoice_no: string; date: string; customer_name: string; customer_phone: string | null; total: string; paid_at_sale: string; due_at_sale: string; due_now: string; kind: 'paid' | 'one_time' | 'instalment' }[];
}

export function SalesPeriodPanel() {
  const p = usePeriod();
  const [filter, setFilter] = useState<'all' | 'paid' | 'due'>('all');
  const { data, error } = useReport<SalesData>('/api/v1/reports/sales-period', p.from, p.to, filter);
  return (
    <Card>
      <CardHeader className="space-y-3">
        <CardTitle>বিক্রির হিসাব ({p.from === p.to ? day(p.from) : `${day(p.from)} – ${day(p.to)}`})</CardTitle>
        <PeriodPicker p={p} />
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <p className="text-sm text-destructive">হিসাব আনা যায়নি।</p>}
        {data && <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label={`মোট বিক্রি (${data.totals.sales}টি)`} value={tk(data.totals.total)} />
            <Stat label="বিক্রির সময় জমা (Payment)" value={tk(data.totals.paid_at_sale)} tone="text-green-700" />
            <Stat label="বাকিতে গেছে (Due)" value={tk(data.totals.due_at_sale)} tone="text-amber-600" />
            <Stat label="এখনো বাকি আছে" value={tk(data.totals.due_now)} tone="text-amber-700" />
          </div>
          <p className="text-xs text-muted-foreground">পরে আদায় করা বাকি এখানে যোগ হয় না, সেটা Payments পেজে দেখা যাবে।</p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Filter value={filter} onChange={setFilter} options={[['all', `সব (${data.totals.paid_sales + data.totals.due_sales})`], ['paid', `Paid sales (${data.totals.paid_sales})`], ['due', `Due sales (${data.totals.due_sales})`]]} />
            <ExportButtons spec={() => salesExport(data, p.from, p.to, filter)} />
          </div>
          {data.items.length === 0 ? <p className="text-sm text-muted-foreground">এই সময়ে কোনো বিক্রি নেই।</p> : (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-left"><tr><th className="px-3 py-2">ইনভয়েস</th><th className="px-3 py-2">তারিখ</th><th className="px-3 py-2">গ্রাহক</th><th className="px-3 py-2">ধরন</th><th className="px-3 py-2 text-right">মোট</th><th className="px-3 py-2 text-right">জমা</th><th className="px-3 py-2 text-right">বাকি</th></tr></thead>
                <tbody>{data.items.map(r => (
                  <tr key={r.sale_id} className="border-t hover:bg-muted/40">
                    <td className="px-3 py-2"><a href={`/print/invoice/${r.sale_id}`} onClick={e => { e.preventDefault(); void openPrint(`/print/invoice/${r.sale_id}`); }} className="font-mono text-xs underline">{r.invoice_no}</a></td>
                    <td className="px-3 py-2">{day(r.date)}</td>
                    <td className="px-3 py-2">{r.customer_name}<div className="text-xs text-muted-foreground">{r.customer_phone}</div></td>
                    <td className="px-3 py-2"><Badge variant={r.kind === 'paid' ? 'default' : 'secondary'}>{r.kind === 'paid' ? 'Paid' : r.kind === 'one_time' ? 'One time due' : 'Instalment due'}</Badge></td>
                    <td className="px-3 py-2 text-right tabular-nums">{tk(r.total)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{tk(r.paid_at_sale)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{Number(r.due_at_sale) > 0 ? <>{tk(r.due_at_sale)}{r.due_now !== r.due_at_sale && <div className="text-xs text-muted-foreground">এখন {tk(r.due_now)}</div>}</> : '—'}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </>}
      </CardContent>
    </Card>
  );
}

// ── Payments ───────────────────────────────────────────────────────────────
interface PaymentsData {
  totals: { payments: number; total: string; from_sales: string; due_collected: string; by_method: Record<string, string> };
  items: { payment_id: string; reference_no: string; date: string; time: string; customer_name: string; customer_phone: string | null; method: string; methods: { method: string; amount: string }[]; amount: string; kind: 'sale' | 'due_collection'; invoices: string[] }[];
}

export function PaymentsPeriodPanel() {
  const p = usePeriod();
  const [filter, setFilter] = useState<'all' | 'sale' | 'due_collection'>('all');
  const { data, error } = useReport<PaymentsData>('/api/v1/reports/payments-period', p.from, p.to, filter);
  return (
    <Card>
      <CardHeader className="space-y-3">
        <CardTitle>টাকা জমার হিসাব ({p.from === p.to ? day(p.from) : `${day(p.from)} – ${day(p.to)}`})</CardTitle>
        <PeriodPicker p={p} />
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <p className="text-sm text-destructive">হিসাব আনা যায়নি।</p>}
        {data && <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label={`মোট জমা (${data.totals.payments}টি)`} value={tk(data.totals.total)} tone="text-green-700" />
            <Stat label="নতুন বিক্রি থেকে" value={tk(data.totals.from_sales)} />
            <Stat label="বাকি আদায় (Due collect)" value={tk(data.totals.due_collected)} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <MethodTiles byMethod={data.totals.by_method} />
          <Filter value={filter} onChange={setFilter} options={[['all', 'সব'], ['sale', 'নতুন বিক্রি'], ['due_collection', 'বাকি আদায়']]} />
            <ExportButtons spec={() => paymentsExport(data, p.from, p.to, filter)} />
          </div>
          {data.items.length === 0 ? <p className="text-sm text-muted-foreground">এই সময়ে কোনো জমা নেই।</p> : (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-left"><tr><th className="px-3 py-2">ক্রমিক</th><th className="px-3 py-2">রসিদ</th><th className="px-3 py-2">তারিখ</th><th className="px-3 py-2">গ্রাহক</th><th className="px-3 py-2">ধরন</th><th className="px-3 py-2">ইনভয়েস</th><th className="px-3 py-2">মাধ্যম</th><th className="px-3 py-2 text-right">টাকা</th></tr></thead>
                <tbody>{data.items.map((r, idx) => (
                  <tr key={r.payment_id} className="border-t hover:bg-muted/40">
                    <td className="px-3 py-2 tabular-nums">{idx + 1}</td>
                    <td className="px-3 py-2"><a href={`/print/payment/${r.payment_id}`} onClick={e => { e.preventDefault(); void openPrint(`/print/payment/${r.payment_id}`); }} className="font-mono text-xs underline">{r.reference_no}</a></td>
                    <td className="px-3 py-2">{day(r.date)}</td>
                    <td className="px-3 py-2">{r.customer_name}<div className="text-xs text-muted-foreground">{r.customer_phone}</div></td>
                    <td className="px-3 py-2"><Badge variant={r.kind === 'sale' ? 'default' : 'secondary'}>{r.kind === 'sale' ? 'নতুন বিক্রি' : 'বাকি আদায়'}</Badge></td>
                    <td className="px-3 py-2 font-mono text-xs">{r.invoices.join(', ')}</td>
                    <td className="px-3 py-2">{r.methods.map(m => <div key={m.method} className="flex justify-between gap-3 text-xs"><span>{METHOD[m.method] ?? m.method}</span>{r.methods.length > 1 && <span className="tabular-nums text-muted-foreground">{tk(m.amount)}</span>}</div>)}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{tk(r.amount)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </>}
      </CardContent>
    </Card>
  );
}

// ── Export specs ───────────────────────────────────────────────────────────
const rangeText = (from: string, to: string) => (from === to ? day(from) : `${day(from)} – ${day(to)}`);
const KIND: Record<string, string> = { paid: 'Paid', one_time: 'One time due', instalment: 'Instalment due', sale: 'নতুন বিক্রি', due_collection: 'বাকি আদায়' };

function salesExport(data: SalesData, from: string, to: string, filter: string): ExportSpec<SalesData['items'][number]> {
  return {
    filename: `sales-${from}_${to}${filter !== 'all' ? `-${filter}` : ''}`, title: 'Sales History — বিক্রির হিসাব',
    subtitle: `${rangeText(from, to)}${filter !== 'all' ? ` · ${filter === 'paid' ? 'Paid sales' : 'Due sales'}` : ''}`,
    summary: [['মোট বিক্রি', `${tk(data.totals.total)} (${data.totals.sales}টি)`], ['বিক্রির সময় জমা', tk(data.totals.paid_at_sale)], ['বাকিতে গেছে', tk(data.totals.due_at_sale)], ['এখনো বাকি', tk(data.totals.due_now)]],
    columns: [
      { label: '#', value: r => data.items.indexOf(r) + 1 }, { label: 'Invoice', value: r => r.invoice_no }, { label: 'Date', value: r => r.date },
      { label: 'Customer', value: r => r.customer_name }, { label: 'Phone', value: r => r.customer_phone }, { label: 'Type', value: r => KIND[r.kind] },
      { label: 'Total', value: r => r.total, numeric: true }, { label: 'Paid', value: r => r.paid_at_sale, numeric: true },
      { label: 'Due', value: r => r.due_at_sale, numeric: true }, { label: 'Due now', value: r => r.due_now, numeric: true },
    ],
    rows: data.items,
    footer: ['', 'Total', '', '', '', '', data.totals.total, data.totals.paid_at_sale, data.totals.due_at_sale, data.totals.due_now],
  };
}

function paymentsExport(data: PaymentsData, from: string, to: string, filter: string): ExportSpec<PaymentsData['items'][number]> {
  return {
    filename: `payments-${from}_${to}${filter !== 'all' ? `-${filter}` : ''}`, title: 'Payments — টাকা জমার হিসাব',
    subtitle: `${rangeText(from, to)}${filter !== 'all' ? ` · ${KIND[filter]}` : ''}`,
    summary: [['মোট জমা', `${tk(data.totals.total)} (${data.totals.payments}টি)`], ['নতুন বিক্রি থেকে', tk(data.totals.from_sales)], ['বাকি আদায়', tk(data.totals.due_collected)],
      ...Object.entries(data.totals.by_method).map(([m, v]) => [METHOD[m] ?? m, tk(v)] as [string, string])],
    columns: [
      { label: '#', value: r => data.items.indexOf(r) + 1 }, { label: 'Receipt', value: r => r.reference_no }, { label: 'Date', value: r => r.date },
      { label: 'Customer', value: r => r.customer_name }, { label: 'Phone', value: r => r.customer_phone }, { label: 'Type', value: r => KIND[r.kind] },
      { label: 'Invoice', value: r => r.invoices.join(', ') }, { label: 'Method', value: r => r.methods.map(m => `${METHOD[m.method] ?? m.method} ${Number(m.amount)}`).join(' + ') }, { label: 'Amount', value: r => r.amount, numeric: true },
    ],
    rows: data.items,
    footer: ['', 'Total', '', '', '', '', '', '', data.totals.total],
  };
}

// ── Money by method: how much came in as Cash, bKash, Nagad, Rocket, Card, Bank ──
const TILE_METHODS: [string, string][] = [['cash', 'ক্যাশ (হাতে)'], ['bkash', 'বিকাশ'], ['nagad', 'নগদ'], ['rocket', 'রকেট'], ['card', 'কার্ড'], ['bank_transfer', 'ব্যাংক']];

export function MethodTiles({ byMethod }: { byMethod: Record<string, string> }) {
  const other = Object.entries(byMethod).filter(([m]) => !TILE_METHODS.some(([k]) => k === m));
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      {TILE_METHODS.map(([k, l]) => (
        <div key={k} className={`rounded-md border p-2.5 ${Number(byMethod[k] ?? 0) > 0 ? '' : 'opacity-60'}`}>
          <div className="text-xs text-muted-foreground">{l}</div>
          <div className="font-semibold tabular-nums">{tk(byMethod[k] ?? 0)}</div>
        </div>
      ))}
      {other.map(([m, v]) => (
        <div key={m} className="rounded-md border p-2.5"><div className="text-xs text-muted-foreground">{METHOD[m] ?? m}</div><div className="font-semibold tabular-nums">{tk(v)}</div></div>
      ))}
    </div>
  );
}

/** Today's (or a range's) money by method for one kind of payment; used on Collect Payment. */
export function MethodTotalsToday({ filter, title }: { filter: 'all' | 'sale' | 'due_collection'; title: string }) {
  const p = usePeriod();
  const { data } = useReport<PaymentsData>('/api/v1/reports/payments-period', p.from, p.to, filter);
  return (
    <Card>
      <CardHeader className="space-y-3"><CardTitle>{title} — মোট {data ? tk(data.totals.total) : '…'}</CardTitle><PeriodPicker p={p} /></CardHeader>
      <CardContent>{data ? <MethodTiles byMethod={data.totals.by_method} /> : <p className="text-sm text-muted-foreground">লোড হচ্ছে…</p>}</CardContent>
    </Card>
  );
}
