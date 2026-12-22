// Due details with payment history and "Due Received"; used by the Due List and Collect Payments pages.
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

interface Instalment { installment_id: string; no: number; due_date: string; amount: string; collected: string; remaining: string; status: 'paid' | 'partial' | 'pending'; collections: { date: string; amount: string; reference_no: string }[] }
interface Details {
  sale_id: string; invoice_no: string; sale_date: string; customer_name: string; customer_phone: string | null; customer_address: string | null;
  due_type: 'one_time' | 'instalment'; total: string; paid: string; due: string;
  items: { name: string; code: string; qty: string; unit_price: string; line_total: string }[];
  last_payment: { date: string; amount: string; reference_no: string; method: string } | null;
  instalments: Instalment[];
  payments: { payment_id: string; date: string; amount: string; reference_no: string; method: string }[];
}
interface Account { id: string; name: string; account_type: string }
interface Shift { id: string; status: string }

export const tk = (v: string | number) => `৳${Number(v).toLocaleString('en-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
export const typeLabel = (t: 'one_time' | 'instalment') => (t === 'one_time' ? 'One time due' : 'Instalment due');
const METHODS = [['cash', 'Cash'], ['bkash', 'bKash'], ['nagad', 'Nagad'], ['rocket', 'Rocket'], ['card', 'Card'], ['bank_transfer', 'Bank']] as const;

export function DueDetails({ saleId, onChanged }: { saleId: string; onChanged: () => void }) {
  const [d, setD] = useState<Details | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [shiftId, setShiftId] = useState<string | undefined>();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<string>('cash');
  const [accountId, setAccountId] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void (async () => {
      const [r, a, s] = await Promise.all([apiFetch(`/api/v1/dues/${saleId}`), apiFetch('/api/v1/financial-accounts'), apiFetch('/api/v1/cashier-shifts?status=open')]);
      if (!r.ok) { setError('বিস্তারিত আনা যায়নি'); return; }
      const det: Details = await r.json(); setD(det);
      const next = det.instalments.find(i => Number(i.remaining) > 0); if (next) setAmount(Number(next.remaining).toFixed(2));
      if (a.ok) { const items: Account[] = (await a.json()).items ?? []; setAccounts(items); setAccountId(items.find(x => x.account_type === 'cash')?.id ?? items[0]?.id ?? ''); }
      if (s.ok) { const items: Shift[] = (await s.json()).items ?? []; setShiftId(items.find(x => x.status === 'open')?.id); }
    })();
  }, [saleId]);

  useEffect(() => { // method → matching account type
    const want = method === 'cash' ? 'cash' : ['bkash', 'nagad', 'rocket'].includes(method) ? 'mobile_wallet' : 'bank';
    const match = accounts.find(a => a.account_type === want); if (match) setAccountId(match.id);
  }, [method, accounts]);

  async function receive() {
    if (!d) return;
    if (!(Number(amount) > 0)) { toast.error('টাকার পরিমাণ দিন'); return; }
    if (Number(amount) > Number(d.due) + 0.001) { toast.error(`বাকি আছে মাত্র ${tk(d.due)}`); return; }
    if (!accountId) { toast.error('টাকা কোন অ্যাকাউন্টে যাবে বাছাই করুন'); return; }
    setSaving(true);
    try {
      const res = await apiFetch(`/api/v1/dues/${saleId}/receive`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `due-${crypto.randomUUID()}` },
        body: JSON.stringify({ amount: Number(amount).toFixed(2), payment_method: method, financial_account_id: accountId, ...(shiftId ? { cashier_shift_id: shiftId } : {}) }),
      });
      const out = await res.json();
      if (!res.ok) { toast.error(out?.error?.message ?? 'জমা নেওয়া যায়নি'); return; }
      toast.success(`${tk(out.amount)} জমা নেওয়া হয়েছে (${out.reference_no})` + (out.carried ? ` · বাকি ${tk(out.carried.amount)} কিস্তি ${out.carried.to}-এ যোগ হয়েছে` : ''));
      setD(out.details);
      void openPrint(`/print/payment/${out.payment_id}`);
      const next = (out.details as Details).instalments.find(i => Number(i.remaining) > 0); setAmount(next ? Number(next.remaining).toFixed(2) : '');
      onChanged();
    } finally { setSaving(false); }
  }

  if (error) return <ErrorState message={error} />;
  if (!d) return <LoadingState label="বিস্তারিত লোড হচ্ছে…" />;
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>{d.customer_name} <span className="text-sm font-normal text-muted-foreground">{d.customer_phone}</span></CardTitle>
          <p className="text-sm text-muted-foreground">{d.invoice_no} · কিনেছে {day(d.sale_date)} · <Badge variant="secondary">{typeLabel(d.due_type)}</Badge></p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void openPrint(`/print/invoice/${d.sale_id}`)}><Printer aria-hidden="true" />ইনভয়েস</Button>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[['মোট দাম', d.total], ['মোট দিয়েছে', d.paid], ['বাকি আছে', d.due]].map(([l, v]) => (
            <div key={l} className="rounded-md border p-3"><div className="text-xs text-muted-foreground">{l}</div><div className={`text-lg font-semibold tabular-nums ${l === 'বাকি আছে' ? 'text-amber-600' : ''}`}>{tk(v)}</div></div>
          ))}
          <div className="rounded-md border p-3"><div className="text-xs text-muted-foreground">শেষ পেমেন্ট</div>
            <div className="text-sm font-semibold">{d.last_payment ? `${day(d.last_payment.date)} · ${tk(d.last_payment.amount)}` : '—'}</div></div>
        </div>

        <div>
          <h3 className="mb-2 font-semibold">কী কিনেছে</h3>
          <ul className="space-y-1 text-sm">{d.items.map((i, k) => <li key={k} className="flex justify-between gap-3"><span>{i.name} <span className="font-mono text-xs text-muted-foreground">{i.code}</span> × {Number(i.qty)}</span><span className="tabular-nums">{tk(i.line_total)}</span></li>)}</ul>
        </div>

        <div>
          <h3 className="mb-2 font-semibold">{d.due_type === 'instalment' ? 'কিস্তির খাতা' : 'বাকির হিসাব'}</h3>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-left"><tr><th className="px-3 py-2">#</th><th className="px-3 py-2">তারিখ</th><th className="px-3 py-2 text-right">দেওয়ার কথা</th><th className="px-3 py-2 text-right">দিয়েছে</th><th className="px-3 py-2 text-right">বাকি</th><th className="px-3 py-2">কবে কত জমা</th></tr></thead>
              <tbody>
                {d.instalments.map(i => (
                  <tr key={i.installment_id} className="border-t">
                    <td className="px-3 py-2">Payment {i.no}</td>
                    <td className="px-3 py-2">{day(i.due_date)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{tk(i.amount)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{tk(i.collected)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{i.status === 'paid' ? <Badge>পরিশোধ ✓</Badge> : tk(i.remaining)}</td>
                    <td className="px-3 py-2 text-xs">{i.collections.length ? i.collections.map(c => `${day(c.date)}: ${tk(c.amount)}`).join(', ') : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {d.payments.length > 0 && (
          <div>
            <h3 className="mb-2 font-semibold">সব জমার ইতিহাস</h3>
            <ul className="space-y-1 text-sm">{d.payments.map((p, k) => <li key={k} className="flex justify-between gap-3"><span>{day(p.date)} · {p.method} · <span className="font-mono text-xs">{p.reference_no}</span></span><span className="flex items-center gap-3"><span className="tabular-nums">{tk(p.amount)}</span><a className="text-xs underline" href={`/print/payment/${p.payment_id}`} onClick={e => { e.preventDefault(); void openPrint(`/print/payment/${p.payment_id}`); }}>রসিদ</a></span></li>)}</ul>
          </div>
        )}

        {Number(d.due) > 0 && (
          <div className="space-y-3 rounded-md border border-primary/30 bg-primary/5 p-4">
            <h3 className="flex items-center gap-2 font-semibold"><HandCoins className="size-4" aria-hidden="true" />Due Received (বাকি জমা নিন)</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5"><Label htmlFor="due-amount">টাকা</Label>
                <Input id="due-amount" type="number" min="0" step="0.01" className="h-11 tabular-nums" value={amount} onChange={e => setAmount(e.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="due-method">কীভাবে দিচ্ছে</Label>
                <select id="due-method" className="h-11 w-full rounded-md border bg-background px-2" value={method} onChange={e => setMethod(e.target.value)}>
                  {METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select></div>
              <div className="space-y-1.5"><Label htmlFor="due-account">কোন অ্যাকাউন্টে</Label>
                <select id="due-account" className="h-11 w-full rounded-md border bg-background px-2" value={accountId} onChange={e => setAccountId(e.target.value)}>
                  {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select></div>
            </div>
            <p className="text-xs text-muted-foreground">কিস্তির চেয়ে কম দিলে যতটুকু কম, সেটা পরের কিস্তিতে যোগ হয়ে যাবে।</p>
            <Button className="min-h-11" disabled={saving} onClick={receive}>{saving ? 'জমা হচ্ছে…' : `জমা নিন ${amount ? tk(amount) : ''}`}</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
