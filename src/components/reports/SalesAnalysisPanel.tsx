'use client';
// Reports: pick a period (today / this month / custom range), then choose what to
// see — summary, products sold most, customers who bought, due sales, due collected.
// PDF / Excel of the view shown. Data: GET /api/v1/reports/sales-analysis.

import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { apiFetch } from '@/lib/api/client';
import { ExportButtons } from '@/components/shared/ExportButtons';
import type { ExportSpec } from '@/lib/export/tableExport';

interface Product { product_id: string; name: string; code: string; qty: string; sales: number; amount: string; profit: string }
interface Customer { name: string; phone: string | null; sales: number; total: string; paid: string; due_at_sale: string; due_now: string }
interface DueSale { sale_id: string; invoice_no: string; date: string; customer_name: string; customer_phone: string | null; total: string; paid_at_sale: string; due_at_sale: string; due_now: string; kind: string }
interface Collection { payment_id: string; reference_no: string; date: string; customer_name: string; customer_phone: string | null; methods: { method: string; amount: string }[]; amount: string; invoices: string[] }
interface Analysis {
  from: string; to: string;
  summary: { sales: number; total: string; paid_at_sale: string; due_sold: string; due_sales: number; due_still_open: string; due_collected: string; collections: number; customers: number; products: number; units: number; profit: string; by_method: Record<string, string> };
  products: Product[]; customers: Customer[]; due_sales: DueSale[]; collections: Collection[];
}
type Preset = 'today' | 'yesterday' | 'week' | 'month' | 'last_month' | 'year' | 'custom';
type View = 'summary' | 'products' | 'customers' | 'due_sales' | 'collections';

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const tk = (v: string | number) => `৳${Number(v).toLocaleString('en-BD', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const day = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
const METHOD: Record<string, string> = { cash: 'Cash', bkash: 'bKash', nagad: 'Nagad', rocket: 'Rocket', card: 'Card', bank_transfer: 'Bank' };
const btn = (on: boolean) => `h-9 rounded-md border px-3 text-sm ${on ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`;

function rangeOf(p: Preset, from: string, to: string): [string, string] {
  const n = new Date(); const back = (d: number) => { const x = new Date(n); x.setDate(x.getDate() - d); return iso(x); };
  switch (p) {
    case 'today': return [iso(n), iso(n)];
    case 'yesterday': return [back(1), back(1)];
    case 'week': return [back(6), iso(n)];
    case 'month': return [iso(new Date(n.getFullYear(), n.getMonth(), 1)), iso(n)];
    case 'last_month': return [iso(new Date(n.getFullYear(), n.getMonth() - 1, 1)), iso(new Date(n.getFullYear(), n.getMonth(), 0))];
    case 'year': return [iso(new Date(n.getFullYear(), 0, 1)), iso(n)];
    default: return [from || iso(n), to || iso(n)];
  }
}

export function SalesAnalysisPanel() {
  const [preset, setPreset] = useState<Preset>('today');
  const [from, setFrom] = useState(iso(new Date()));
  const [to, setTo] = useState(iso(new Date()));
  const [applied, setApplied] = useState<[string, string]>([iso(new Date()), iso(new Date())]);
  const [view, setView] = useState<View>('summary');
  const [data, setData] = useState<Analysis | null>(null);

  useEffect(() => {
    let live = true; setData(null);
    void apiFetch(`/api/v1/reports/sales-analysis?from=${applied[0]}&to=${applied[1]}`).then(async r => { if (live && r.ok) setData(await r.json()); });
    return () => { live = false; };
  }, [applied]);

  function choose(p: Preset) { setPreset(p); const [f, t] = rangeOf(p, from, to); setFrom(f); setTo(t); if (p !== 'custom') setApplied([f, t]); }
  const period = applied[0] === applied[1] ? day(applied[0]) : `${day(applied[0])} – ${day(applied[1])}`;
  const s = data?.summary;

  return (
    <Card>
      <CardHeader className="space-y-3">
        <CardTitle>বিক্রি ও বাকির রিপোর্ট — {period}</CardTitle>
        <div className="flex flex-wrap items-end gap-1">
          {([['today', 'আজ'], ['yesterday', 'গতকাল'], ['week', 'শেষ ৭ দিন'], ['month', 'এই মাস'], ['last_month', 'গত মাস'], ['year', 'এই বছর'], ['custom', 'তারিখ বাছাই']] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={preset === k} onClick={() => choose(k)} className={btn(preset === k)}>{l}</button>
          ))}
          {preset === 'custom' && <>
            <Input aria-label="থেকে" type="date" className="h-9 w-40" value={from} onChange={e => setFrom(e.target.value)} />
            <Input aria-label="পর্যন্ত" type="date" className="h-9 w-40" value={to} onChange={e => setTo(e.target.value)} />
            <Button className="h-9" onClick={() => setApplied([from, to])}>দেখুন</Button>
          </>}
        </div>
        <div className="flex flex-wrap items-center gap-1 border-t pt-3">
          <span className="mr-1 text-sm text-muted-foreground">কী দেখবেন:</span>
          {([['summary', 'সারসংক্ষেপ'], ['products', 'কোন পণ্য বেশি বিক্রি'], ['customers', 'কোন গ্রাহক কিনেছে'], ['due_sales', 'বাকিতে বিক্রি'], ['collections', 'বাকি আদায়']] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)} className={btn(view === k)}>{l}</button>
          ))}
          <div className="ml-auto">{data && view !== 'summary' && <ExportButtons spec={() => exportSpec(view, data, period)} />}</div>
        </div>
      </CardHeader>
      <CardContent>
        {!data ? <p className="text-sm text-muted-foreground">লোড হচ্ছে…</p> : view === 'summary' ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Tile label={`মোট বিক্রি (${s!.sales}টি)`} value={tk(s!.total)} onClick={() => setView('due_sales')} />
              <Tile label="বিক্রির সময় জমা" value={tk(s!.paid_at_sale)} tone="text-green-700" />
              <Tile label={`বাকিতে বিক্রি (${s!.due_sales}টি)`} value={tk(s!.due_sold)} tone="text-amber-700" onClick={() => setView('due_sales')} />
              <Tile label="এর মধ্যে এখনো বাকি" value={tk(s!.due_still_open)} tone="text-amber-700" />
              <Tile label={`বাকি আদায় (${s!.collections}টি)`} value={tk(s!.due_collected)} tone="text-green-700" onClick={() => setView('collections')} />
              <Tile label="কয়জন গ্রাহক কিনেছে" value={`${s!.customers} জন`} onClick={() => setView('customers')} />
              <Tile label={`পণ্য বিক্রি (${s!.products} রকম)`} value={`${s!.units} টি`} onClick={() => setView('products')} />
              <Tile label="আনুমানিক লাভ" value={tk(s!.profit)} tone="text-green-700" />
            </div>
            <div className="text-sm text-muted-foreground">টাকা এসেছে: {Object.keys(s!.by_method).length ? Object.entries(s!.by_method).map(([m, v]) => `${METHOD[m] ?? m} ${tk(v)}`).join(' · ') : '—'}</div>
            <p className="text-xs text-muted-foreground">যেকোনো ঘরে ক্লিক করলে তার বিস্তারিত তালিকা খুলবে।</p>
          </div>
        ) : <Table view={view} data={data} />}
      </CardContent>
    </Card>
  );
}

function Tile({ label, value, tone, onClick }: { label: string; value: string; tone?: string; onClick?: () => void }) {
  const inner = <><div className="text-xs text-muted-foreground">{label}{onClick ? ' →' : ''}</div><div className={`text-xl font-bold tabular-nums ${tone ?? ''}`}>{value}</div></>;
  return onClick ? <button type="button" onClick={onClick} className="rounded-md border p-3 text-left hover:bg-muted">{inner}</button> : <div className="rounded-md border p-3">{inner}</div>;
}

const TH = ({ children, r }: { children: React.ReactNode; r?: boolean }) => <th className={`px-3 py-2 ${r ? 'text-right' : ''}`}>{children}</th>;
const TD = ({ children, r, b }: { children: React.ReactNode; r?: boolean; b?: boolean }) => <td className={`px-3 py-2 ${r ? 'text-right tabular-nums' : ''} ${b ? 'font-semibold' : ''}`}>{children}</td>;

function Table({ view, data }: { view: View; data: Analysis }) {
  const wrap = (head: React.ReactNode, body: React.ReactNode, empty: boolean) => empty ? <p className="text-sm text-muted-foreground">এই সময়ে কিছু নেই।</p> : (
    <div className="overflow-x-auto rounded-md border"><table className="w-full text-sm"><thead className="bg-muted/60 text-left"><tr>{head}</tr></thead><tbody>{body}</tbody></table></div>);
  if (view === 'products') return wrap(<><TH>ক্রম</TH><TH>পণ্য</TH><TH>কোড</TH><TH r>কয়টি বিক্রি</TH><TH r>কয়টি ইনভয়েসে</TH><TH r>বিক্রির টাকা</TH><TH r>আনুমানিক লাভ</TH></>,
    data.products.map((p, i) => <tr key={p.product_id} className="border-t"><TD>{i + 1}</TD><TD b>{p.name}</TD><TD><span className="font-mono text-xs">{p.code}</span></TD><TD r b>{Number(p.qty)}</TD><TD r>{p.sales}</TD><TD r>{tk(p.amount)}</TD><TD r>{tk(p.profit)}</TD></tr>), !data.products.length);
  if (view === 'customers') return wrap(<><TH>ক্রম</TH><TH>গ্রাহক</TH><TH>মোবাইল</TH><TH r>কয়বার</TH><TH r>মোট কিনেছে</TH><TH r>জমা</TH><TH r>বাকিতে</TH><TH r>এখনো বাকি</TH></>,
    data.customers.map((c, i) => <tr key={`${c.name}${c.phone}`} className="border-t"><TD>{i + 1}</TD><TD b>{c.name}</TD><TD>{c.phone ?? '—'}</TD><TD r>{c.sales}</TD><TD r b>{tk(c.total)}</TD><TD r>{tk(c.paid)}</TD><TD r>{tk(c.due_at_sale)}</TD><TD r>{Number(c.due_now) > 0 ? <span className="text-amber-700">{tk(c.due_now)}</span> : '—'}</TD></tr>), !data.customers.length);
  if (view === 'due_sales') return wrap(<><TH>ক্রম</TH><TH>তারিখ</TH><TH>ইনভয়েস</TH><TH>গ্রাহক</TH><TH>ধরন</TH><TH r>মোট</TH><TH r>জমা</TH><TH r>বাকিতে গেছে</TH><TH r>এখনো বাকি</TH></>,
    data.due_sales.map((d, i) => <tr key={d.sale_id} className="border-t"><TD>{i + 1}</TD><TD>{day(d.date)}</TD><TD><span className="font-mono text-xs">{d.invoice_no}</span></TD><TD>{d.customer_name}<div className="text-xs text-muted-foreground">{d.customer_phone}</div></TD>
      <TD><Badge variant="secondary">{d.kind === 'one_time' ? 'One time' : 'Instalment'}</Badge></TD><TD r>{tk(d.total)}</TD><TD r>{tk(d.paid_at_sale)}</TD><TD r b>{tk(d.due_at_sale)}</TD><TD r>{Number(d.due_now) > 0 ? <span className="text-amber-700">{tk(d.due_now)}</span> : 'পরিশোধ ✓'}</TD></tr>), !data.due_sales.length);
  return wrap(<><TH>ক্রম</TH><TH>তারিখ</TH><TH>রসিদ</TH><TH>গ্রাহক</TH><TH>ইনভয়েস</TH><TH>মাধ্যম</TH><TH r>আদায়</TH></>,
    data.collections.map((c, i) => <tr key={c.payment_id} className="border-t"><TD>{i + 1}</TD><TD>{day(c.date)}</TD><TD><span className="font-mono text-xs">{c.reference_no}</span></TD><TD>{c.customer_name}<div className="text-xs text-muted-foreground">{c.customer_phone}</div></TD>
      <TD><span className="font-mono text-xs">{c.invoices.join(', ')}</span></TD><TD>{c.methods.map(m => METHOD[m.method] ?? m.method).join(' + ')}</TD><TD r b>{tk(c.amount)}</TD></tr>), !data.collections.length);
}

function exportSpec(view: View, d: Analysis, period: string): ExportSpec<unknown> {
  const base = { filename: `report-${view}-${d.from}_${d.to}`, subtitle: period };
  if (view === 'products') return { ...base, title: 'কোন পণ্য বেশি বিক্রি', summary: [['মোট', `${d.summary.units} টি`], ['টাকা', tk(d.summary.total)]], rows: d.products,
    columns: [{ label: '#', value: r => d.products.indexOf(r as Product) + 1 }, { label: 'Product', value: r => (r as Product).name }, { label: 'Code', value: r => (r as Product).code },
      { label: 'Qty sold', value: r => (r as Product).qty, numeric: true }, { label: 'Invoices', value: r => (r as Product).sales, numeric: true }, { label: 'Amount', value: r => (r as Product).amount, numeric: true }, { label: 'Profit', value: r => (r as Product).profit, numeric: true }] } as ExportSpec<unknown>;
  if (view === 'customers') return { ...base, title: 'কোন গ্রাহক কিনেছে', summary: [['গ্রাহক', `${d.customers.length} জন`]], rows: d.customers,
    columns: [{ label: '#', value: r => d.customers.indexOf(r as Customer) + 1 }, { label: 'Customer', value: r => (r as Customer).name }, { label: 'Mobile', value: r => (r as Customer).phone },
      { label: 'Times', value: r => (r as Customer).sales, numeric: true }, { label: 'Total', value: r => (r as Customer).total, numeric: true }, { label: 'Paid', value: r => (r as Customer).paid, numeric: true },
      { label: 'On due', value: r => (r as Customer).due_at_sale, numeric: true }, { label: 'Still due', value: r => (r as Customer).due_now, numeric: true }] } as ExportSpec<unknown>;
  if (view === 'due_sales') return { ...base, title: 'বাকিতে বিক্রি', summary: [['বাকিতে গেছে', tk(d.summary.due_sold)], ['এখনো বাকি', tk(d.summary.due_still_open)]], rows: d.due_sales,
    columns: [{ label: '#', value: r => d.due_sales.indexOf(r as DueSale) + 1 }, { label: 'Date', value: r => (r as DueSale).date }, { label: 'Invoice', value: r => (r as DueSale).invoice_no },
      { label: 'Customer', value: r => (r as DueSale).customer_name }, { label: 'Phone', value: r => (r as DueSale).customer_phone }, { label: 'Total', value: r => (r as DueSale).total, numeric: true },
      { label: 'Paid', value: r => (r as DueSale).paid_at_sale, numeric: true }, { label: 'On due', value: r => (r as DueSale).due_at_sale, numeric: true }, { label: 'Still due', value: r => (r as DueSale).due_now, numeric: true }] } as ExportSpec<unknown>;
  return { ...base, title: 'বাকি আদায়', summary: [['মোট আদায়', tk(d.summary.due_collected)]], rows: d.collections,
    columns: [{ label: '#', value: r => d.collections.indexOf(r as Collection) + 1 }, { label: 'Date', value: r => (r as Collection).date }, { label: 'Receipt', value: r => (r as Collection).reference_no },
      { label: 'Customer', value: r => (r as Collection).customer_name }, { label: 'Invoice', value: r => (r as Collection).invoices.join(', ') },
      { label: 'Method', value: r => (r as Collection).methods.map(m => METHOD[m.method] ?? m.method).join(' + ') }, { label: 'Amount', value: r => (r as Collection).amount, numeric: true }] } as ExportSpec<unknown>;
}
