// src/app/(erp)/dashboard/inventory/page.tsx
// Stock & Inventory: serial no., product name and code, stock quantity, average
// purchase cost per unit and stock value, with the grand total. Pick a date to
// see the stock as it stood then (e.g. end of last month).
// Data: GET /api/v1/reports/stock-value?as_of=&search=

'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Package, Search } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFetch } from '@/lib/api/client';
import { ErrorState, LoadingState } from '@/components/shared/StateList';
import { ExportButtons } from '@/components/shared/ExportButtons';

interface Row { serial: number; product_id: string; name: string; code: string; unit: string; category: string | null; brand: string | null; qty: string; avg_cost: string; value: string; sale_price: string; in_qty: string | null; out_qty: string | null; last_update: string }
interface Report { as_of: string | null; from: string | null; products: number; in_stock: number; total_qty: string; total_value: string; items: Row[] }

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const tk = (v: string | number) => `৳${Number(v).toLocaleString('en-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qty = (v: string) => Number(v).toLocaleString('en-BD', { maximumFractionDigits: 2 });
const day = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

type Preset = 'now' | 'today' | 'week' | 'month' | 'last_month' | 'year' | 'custom';

export default function StockInventoryPage() {
  const [preset, setPreset] = useState<Preset>('now');
  // What the form shows; `applied` is what the table uses (set by the Filter button).
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState({ from: '', to: '', search: '' });
  const [onlyInStock, setOnlyInStock] = useState(false);
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState(false);
  const [supplierDue, setSupplierDue] = useState<string | null>(null);
  useEffect(() => { void apiFetch('/api/v1/supplier-bills?due_only=true').then(async r => { if (r.ok) setSupplierDue((await r.json()).total_due); }); }, []);

  useEffect(() => {
    let live = true; setError(false);
    const q = new URLSearchParams();
    if (applied.to) q.set('as_of', applied.to);
    if (applied.from) q.set('from', applied.from);
    if (applied.search) q.set('search', applied.search);
    void apiFetch(`/api/v1/reports/stock-value?${q}`).then(async r => { if (!live) return; if (r.ok) setData(await r.json()); else setError(true); });
    return () => { live = false; };
  }, [applied]);

  const applyFilter = (f = from, t = to, s = search) => setApplied({ from: f, to: t, search: s.trim() });

  function choose(p: Preset) {
    setPreset(p);
    const n = new Date(); const today = iso(n); const back = (d: number) => { const x = new Date(n); x.setDate(x.getDate() - d); return iso(x); };
    const ranges: Record<Preset, [string, string]> = {
      now: ['', ''], today: [today, today], week: [back(6), today], month: [back(29), today],
      last_month: [iso(new Date(n.getFullYear(), n.getMonth() - 1, 1)), iso(new Date(n.getFullYear(), n.getMonth(), 0))],
      year: [back(364), today], custom: [from || back(29), to || today],
    };
    const [f, t] = ranges[p]; setFrom(f); setTo(t);
    if (p !== 'custom') applyFilter(f, t);
  }

  const rows = (data?.items ?? []).filter(r => !onlyInStock || Number(r.qty) > 0);
  const hasFlow = !!data?.from;
  const title = data?.from ? `${day(data.from)} – ${day(data.as_of ?? iso(new Date()))}: আসা-যাওয়া ও শেষে স্টক` : data?.as_of ? `${day(data.as_of)} তারিখে স্টক` : 'এখনকার স্টক';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><Package className="size-6" aria-hidden="true" />Stock & Inventory</h1>
          <p className="text-muted-foreground">প্রতিটি প্রোডাক্টের স্টক, গড় কেনা দাম আর মোট স্টক মূল্য।</p>
        </div>
        <div className="flex gap-2 print:hidden">
          <ExportButtons disabled={!data} spec={() => ({
            filename: `stock-${data?.as_of ?? iso(new Date())}`, title: 'Stock & Inventory — স্টক রিপোর্ট', subtitle: title,
            summary: [['মোট স্টক মূল্য', tk(rows.reduce((s, r) => s + Number(r.value), 0))], ['মোট পরিমাণ', qty(String(rows.reduce((s, r) => s + Number(r.qty), 0)))], ['প্রোডাক্ট', String(rows.length)]],
            columns: [
              { label: 'ক্রমিক', value: (r: Row) => rows.indexOf(r) + 1 }, { label: 'Product', value: (r: Row) => r.name }, { label: 'Code', value: (r: Row) => r.code },
              { label: 'Category', value: (r: Row) => r.category }, { label: 'Brand', value: (r: Row) => r.brand }, { label: 'Stock', value: (r: Row) => r.qty, numeric: true },
              { label: 'Unit', value: (r: Row) => r.unit }, { label: 'Avg cost / unit', value: (r: Row) => r.avg_cost, numeric: true }, { label: 'Total value', value: (r: Row) => r.value, numeric: true },
            ],
            rows,
            footer: ['', 'Total', '', '', '', rows.reduce((s, r) => s + Number(r.qty), 0), '', '', rows.reduce((s, r) => s + Number(r.value), 0).toFixed(2)],
          })} />
          <Button asChild><Link href="/dashboard/products/new">প্রোডাক্ট / স্টক যোগ করুন</Link></Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-md border p-4"><div className="text-xs text-muted-foreground">মোট স্টক মূল্য (কেনা দামে)</div><div className="text-2xl font-bold tabular-nums">{data ? tk(data.total_value) : '—'}</div></div>
        <div className="rounded-md border p-4"><div className="text-xs text-muted-foreground">মোট পরিমাণ</div><div className="text-2xl font-bold tabular-nums">{data ? qty(data.total_qty) : '—'}</div></div>
        <div className="rounded-md border p-4"><div className="text-xs text-muted-foreground">স্টকে আছে / মোট প্রোডাক্ট</div><div className="text-2xl font-bold tabular-nums">{data ? `${data.in_stock} / ${data.products}` : '—'}</div></div>
        <Link href="/dashboard/supplier-dues" className="rounded-md border border-amber-500/40 p-4 hover:bg-amber-500/5">
          <div className="text-xs text-muted-foreground">সাপ্লায়ার বাকি (মোট) →</div>
          <div className="text-2xl font-bold tabular-nums text-amber-700">{supplierDue === null ? '—' : tk(supplierDue)}</div>
        </Link>
      </div>

      <Card>
        <CardHeader className="space-y-3 print:hidden">
          <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); applyFilter(); }}>
            <div role="radiogroup" aria-label="কোন সময়ের স্টক" className="flex w-full flex-wrap gap-1">
              {([['now', 'এখন'], ['today', 'আজ'], ['week', 'শেষ ৭ দিন'], ['month', 'শেষ ১ মাস'], ['last_month', 'গত মাস'], ['year', 'শেষ ১ বছর'], ['custom', 'তারিখ বাছাই']] as const).map(([k, l]) => (
                <button key={k} type="button" role="radio" aria-checked={preset === k} onClick={() => choose(k)}
                  className={`h-10 rounded-md border px-3 text-sm ${preset === k ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}>{l}</button>
              ))}
            </div>
            {preset !== 'now' && <>
              <div className="space-y-1"><Label htmlFor="stock-from" className="text-xs">থেকে</Label>
                <Input id="stock-from" type="date" className="h-10" max={iso(new Date())} value={from} onChange={e => { setPreset('custom'); setFrom(e.target.value); }} /></div>
              <div className="space-y-1"><Label htmlFor="stock-to" className="text-xs">পর্যন্ত</Label>
                <Input id="stock-to" type="date" className="h-10" max={iso(new Date())} value={to} onChange={e => { setPreset('custom'); setTo(e.target.value); }} /></div>
            </>}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input aria-label="প্রোডাক্ট খুঁজুন" placeholder="নাম বা কোড" className="h-10 w-56 pl-9" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
            <Button type="submit" className="h-10">ফিল্টার</Button>
            {(applied.from || applied.to || applied.search) && <Button type="button" variant="ghost" className="h-10" onClick={() => { setPreset('now'); setFrom(''); setTo(''); setSearch(''); applyFilter('', '', ''); }}>মুছুন</Button>}
            <label className="flex h-10 items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={onlyInStock} onChange={e => setOnlyInStock(e.target.checked)} />শুধু স্টকে থাকা</label>
          </form>
          <p className="text-xs text-muted-foreground">সবশেষে যেটার স্টক বা তথ্য বদলেছে, সেটা সবার ওপরে।</p>
        </CardHeader>
        <CardContent>
          <CardTitle className="mb-3 text-base">{title}</CardTitle>
          {error && <ErrorState message="স্টকের হিসাব আনা যায়নি" />}
          {!data && !error && <LoadingState label="লোড হচ্ছে…" />}
          {data && (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-left">
                  <tr>
                    <th className="px-3 py-2 w-14">ক্রমিক</th><th className="px-3 py-2">প্রোডাক্টের নাম</th><th className="px-3 py-2">কোড</th>
                    {hasFlow && <><th className="px-3 py-2 text-right">এসেছে</th><th className="px-3 py-2 text-right">গেছে</th></>}<th className="px-3 py-2 text-right">স্টক (কয়টি)</th><th className="px-3 py-2 text-right">গড় কেনা দাম (প্রতি পিস)</th><th className="px-3 py-2 text-right">মোট মূল্য</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 && <tr><td colSpan={hasFlow ? 8 : 6} className="px-3 py-6 text-center text-muted-foreground">কোনো প্রোডাক্ট নেই।</td></tr>}
                  {rows.map((r, i) => (
                    <tr key={r.product_id} className={`border-t ${Number(r.qty) <= 0 ? 'text-muted-foreground' : ''}`}>
                      <td className="px-3 py-2 tabular-nums">{i + 1}</td>
                      <td className="px-3 py-2"><div className="font-medium">{r.name}</div>{(r.category || r.brand) && <div className="text-xs text-muted-foreground">{[r.category, r.brand].filter(Boolean).join(' · ')}</div>}</td>
                      <td className="px-3 py-2 font-mono text-xs">{r.code}</td>
                      {hasFlow && <><td className="px-3 py-2 text-right tabular-nums text-green-700">{r.in_qty ? `+${qty(r.in_qty)}` : '—'}</td><td className="px-3 py-2 text-right tabular-nums text-red-700">{r.out_qty ? `−${qty(r.out_qty)}` : '—'}</td></>}
                      <td className="px-3 py-2 text-right tabular-nums">{qty(r.qty)} {r.unit}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{tk(r.avg_cost)}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">{tk(r.value)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 bg-muted/40 font-bold">
                    <td className="px-3 py-2" colSpan={hasFlow ? 5 : 3}>মোট</td>
                    <td className="px-3 py-2 text-right tabular-nums">{qty(String(rows.reduce((s, r) => s + Number(r.qty), 0)))}</td>
                    <td className="px-3 py-2" />
                    <td className="px-3 py-2 text-right tabular-nums">{tk(rows.reduce((s, r) => s + Number(r.value), 0))}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
