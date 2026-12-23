// src/app/(erp)/dashboard/supplier-dues/page.tsx
// Supplier dues (সাপ্লায়ার বাকি): every supplier bill from stock-in, latest first,
// with what was bought, paid and still owed, and a "pay due" form per bill.
// Data: GET /api/v1/supplier-bills, POST /api/v1/supplier-bills/{id}/pay.

'use client';

import { useCallback, useEffect, useState } from 'react';
import { Search, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { apiFetch } from '@/lib/api/client';
import { ErrorState, LoadingState } from '@/components/shared/StateList';
import { ExportButtons } from '@/components/shared/ExportButtons';

interface Bill {
  bill_id: string; bill_no: string; date: string; supplier_id: string; supplier_name: string; supplier_phone: string | null; supplier_address: string | null;
  items: { name: string; code: string; qty: string; unit_cost: string; line_total: string }[];
  total: string; paid: string; due: string; payments: { date: string; amount: string; method: string; note: string | null }[];
}
const tk = (v: string | number) => `৳${Number(v).toLocaleString('en-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
const METHODS: [string, string][] = [['cash', 'Cash'], ['bkash', 'bKash'], ['nagad', 'Nagad'], ['rocket', 'Rocket'], ['card', 'Card'], ['bank_transfer', 'Bank']];
const mName = (m: string) => METHODS.find(([k]) => k === m)?.[1] ?? m;

export default function SupplierDuesPage() {
  const [search, setSearch] = useState('');
  const [dueOnly, setDueOnly] = useState(true);
  const [data, setData] = useState<{ total_due: string; bills: Bill[] } | null>(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(false);
    const q = new URLSearchParams(); if (search.trim()) q.set('search', search.trim()); if (dueOnly) q.set('due_only', 'true');
    const r = await apiFetch(`/api/v1/supplier-bills?${q}`);
    if (r.ok) setData(await r.json()); else setError(true);
  }, [search, dueOnly]);
  useEffect(() => { const h = setTimeout(() => void load(), 250); return () => clearTimeout(h); }, [load]);

  const bills = data?.bills ?? [];
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><Truck className="size-6" aria-hidden="true" />সাপ্লায়ার বাকি (Supplier Dues)</h1>
          <p className="text-muted-foreground">কোন সাপ্লায়ারের কাছে কত বাকি, কী কেনা হয়েছিল, আর বাকি পরিশোধ।</p>
        </div>
        <div className="rounded-md border px-4 py-2 text-right">
          <div className="text-xs text-muted-foreground">সাপ্লায়ারদের মোট বাকি</div>
          <div className="text-lg font-bold tabular-nums text-amber-700">{data ? tk(data.total_due) : '—'}</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-md">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="খুঁজুন" placeholder="সাপ্লায়ার, মোবাইল, প্রোডাক্ট বা বিল নম্বর" className="h-11 pl-9" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={dueOnly} onChange={e => setDueOnly(e.target.checked)} />শুধু বাকি থাকা বিল</label>
        <div className="ml-auto"><ExportButtons disabled={!bills.length} spec={() => ({
          filename: `supplier-dues-${new Date().toISOString().slice(0, 10)}`, title: 'Supplier Dues — সাপ্লায়ার বাকি',
          summary: [['মোট বাকি', tk(data?.total_due ?? 0)]],
          columns: [
            { label: '#', value: (b: Bill) => bills.indexOf(b) + 1 }, { label: 'Date', value: (b: Bill) => b.date }, { label: 'Bill', value: (b: Bill) => b.bill_no },
            { label: 'Supplier', value: (b: Bill) => b.supplier_name }, { label: 'Phone', value: (b: Bill) => b.supplier_phone },
            { label: 'Products', value: (b: Bill) => b.items.map(i => `${i.name} × ${Number(i.qty)}`).join(', ') },
            { label: 'Total', value: (b: Bill) => b.total, numeric: true }, { label: 'Paid', value: (b: Bill) => b.paid, numeric: true }, { label: 'Due', value: (b: Bill) => b.due, numeric: true },
          ],
          rows: bills, footer: ['', '', '', '', '', 'Total', '', '', data?.total_due ?? '0'],
        })} /></div>
      </div>

      {error && <ErrorState message="তথ্য আনা যায়নি" onRetry={load} />}
      {!data && !error && <LoadingState label="লোড হচ্ছে…" />}
      {data && bills.length === 0 && <p className="text-muted-foreground">কোনো বিল নেই।</p>}
      {bills.length > 0 && (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-left"><tr>
              <th className="px-3 py-2">ক্রমিক</th><th className="px-3 py-2">সাপ্লায়ার</th><th className="px-3 py-2">কোন পণ্য</th><th className="px-3 py-2">কবে কেনা</th>
              <th className="px-3 py-2 text-right">মোট</th><th className="px-3 py-2 text-right">দিয়েছি</th><th className="px-3 py-2 text-right">বাকি</th><th className="px-3 py-2" />
            </tr></thead>
            <tbody>{bills.map((b, i) => (
              <BillRow key={b.bill_id} b={b} n={i + 1} open={open === b.bill_id} onToggle={() => setOpen(open === b.bill_id ? null : b.bill_id)} onPaid={load} />
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function BillRow({ b, n, open, onToggle, onPaid }: { b: Bill; n: number; open: boolean; onToggle: () => void; onPaid: () => void }) {
  const [amount, setAmount] = useState(Number(b.due).toFixed(2));
  const [method, setMethod] = useState('cash');
  const [saving, setSaving] = useState(false);
  const due = Number(b.due);
  async function pay() {
    const a = Number(amount);
    if (!(a > 0)) { toast.error('টাকার পরিমাণ দিন'); return; }
    if (a > due + 0.004) { toast.error(`বাকি আছে মাত্র ${tk(due)}`); return; }
    setSaving(true);
    try {
      const r = await apiFetch(`/api/v1/supplier-bills/${b.bill_id}/pay`, { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `sup-pay-${crypto.randomUUID()}` }, body: JSON.stringify({ amount: a, method }) });
      const out = await r.json();
      if (!r.ok) { toast.error(out?.error?.message ?? 'পরিশোধ করা যায়নি'); return; }
      toast.success(`${b.supplier_name}-কে ${tk(a)} দেওয়া হয়েছে (${mName(method)}) · বাকি ${tk(out.due)}`);
      onPaid();
    } finally { setSaving(false); }
  }
  return <>
    <tr className={`border-t ${open ? 'bg-primary/5' : 'hover:bg-muted/40'}`}>
      <td className="px-3 py-2 tabular-nums">{n}</td>
      <td className="px-3 py-2"><div className="font-medium">{b.supplier_name}</div><div className="text-xs text-muted-foreground">{b.supplier_phone}</div></td>
      <td className="px-3 py-2 text-xs">{b.items.map(i => `${i.name} × ${Number(i.qty)}`).join(', ')}<div className="font-mono text-muted-foreground">{b.bill_no}</div></td>
      <td className="px-3 py-2">{day(b.date)}</td>
      <td className="px-3 py-2 text-right tabular-nums">{tk(b.total)}</td>
      <td className="px-3 py-2 text-right tabular-nums">{tk(b.paid)}</td>
      <td className="px-3 py-2 text-right font-semibold tabular-nums">{due > 0.004 ? <span className="text-amber-700">{tk(due)}</span> : <Badge>পরিশোধ ✓</Badge>}</td>
      <td className="px-3 py-2"><Button size="sm" variant={due > 0.004 ? 'default' : 'outline'} onClick={onToggle}>{due > 0.004 ? 'বাকি পরিশোধ' : 'বিস্তারিত'}</Button></td>
    </tr>
    {open && (
      <tr className="border-t bg-muted/20"><td colSpan={8} className="px-3 py-3">
        <Card><CardHeader><CardTitle className="text-base">{b.supplier_name} · {b.bill_no} · {day(b.date)}{b.supplier_address ? ` · ${b.supplier_address}` : ''}</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <ul className="space-y-1">{b.items.map((i, k) => <li key={k} className="flex justify-between gap-3"><span>{i.name} <span className="font-mono text-xs text-muted-foreground">{i.code}</span> · {Number(i.qty)} × {tk(i.unit_cost)}</span><span className="tabular-nums">{tk(i.line_total)}</span></li>)}</ul>
            {b.payments.length > 0 && <div><div className="font-medium">পরিশোধের ইতিহাস</div>
              <ul className="space-y-1">{b.payments.map((p, k) => <li key={k} className="flex justify-between gap-3"><span>{day(p.date)} · {mName(p.method)}{p.note ? ` · ${p.note}` : ''}</span><span className="tabular-nums">{tk(p.amount)}</span></li>)}</ul></div>}
            {due > 0.004 && (
              <div className="flex flex-wrap items-end gap-2 rounded-md border border-primary/30 bg-primary/5 p-3">
                <div className="space-y-1"><label htmlFor={`amt-${b.bill_id}`} className="text-xs">টাকা</label>
                  <Input id={`amt-${b.bill_id}`} type="number" min="0" step="0.01" className="h-10 w-40 tabular-nums" value={amount} onChange={e => setAmount(e.target.value)} /></div>
                <div className="space-y-1"><label htmlFor={`m-${b.bill_id}`} className="text-xs">কীভাবে দিচ্ছেন</label>
                  <select id={`m-${b.bill_id}`} className="h-10 rounded-md border bg-background px-2" value={method} onChange={e => setMethod(e.target.value)}>{METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
                <Button className="h-10" disabled={saving} onClick={pay}>{saving ? 'হচ্ছে…' : `পরিশোধ করুন ${tk(Number(amount) || 0)}`}</Button>
              </div>
            )}
          </CardContent></Card>
      </td></tr>
    )}
  </>;
}
