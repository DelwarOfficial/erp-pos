// src/app/(erp)/dashboard/collections/page.tsx
// Collect Payments: total due, a month calendar of what falls due each day, the
// dues on a chosen day, and the due's details with "Due Received" — the same
// details and collection as the Due List (src/components/dues/DueDetails.tsx).
// A collected due is a payment and shows on the Payments page.
// Data: GET /api/v1/dues/calendar?month=YYYY-MM.

'use client';

import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { apiFetch } from '@/lib/api/client';
import { ErrorState, LoadingState } from '@/components/shared/StateList';
import { DueDetails, tk, day, typeLabel } from '@/components/dues/DueDetails';
import { MethodTotalsToday } from '@/components/reports/PeriodReports';

interface Entry { sale_id: string; invoice_no: string; customer_name: string; customer_phone: string | null; due_type: 'one_time' | 'instalment'; installment_no: number; instalments: number; amount: string }
interface Calendar { month: string; today: string; total_due: string; overdue: string; month_total: string; days: Record<string, { total: string; count: number; items: Entry[] }> }

const pad = (n: number) => String(n).padStart(2, '0');
const WEEK = ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি'];

export default function CollectPaymentsPage() {
  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${pad(now.getMonth() + 1)}`);
  const [cal, setCal] = useState<Calendar | null>(null);
  const [error, setError] = useState(false);
  const [date, setDate] = useState<string | null>(null);
  const [saleId, setSaleId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(false);
    const res = await apiFetch(`/api/v1/dues/calendar?month=${month}`);
    if (!res.ok) { setError(true); return; }
    setCal(await res.json());
  }, [month]);
  useEffect(() => { void load(); }, [load]);

  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const daysInMonth = new Date(y, m, 0).getDate();
  const cells: (string | null)[] = [...Array(first.getDay()).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => `${month}-${pad(i + 1)}`)];
  const shift = (k: number) => { const d = new Date(y, m - 1 + k, 1); setMonth(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`); setDate(null); setSaleId(null); };
  const selected = date && cal ? cal.days[date] : null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Collect Payment (বাকি আদায়)</h1>
        <p className="text-muted-foreground">ক্যালেন্ডারে কোন দিনে কত বাকি দেখুন, দিনে ক্লিক করে কার কার বাকি দেখুন, তারপর জমা নিন।</p>
      </div>

      <MethodTotalsToday filter="due_collection" title="বাকি আদায় হয়েছে" />

      {error && <ErrorState message="বাকির হিসাব আনা যায়নি" onRetry={load} />}
      {!cal && !error && <LoadingState label="লোড হচ্ছে…" />}
      {cal && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-md border p-4"><div className="text-xs text-muted-foreground">মোট বাকি (সব)</div><div className="text-2xl font-bold tabular-nums text-amber-600">{tk(cal.total_due)}</div></div>
          <div className="rounded-md border p-4"><div className="text-xs text-muted-foreground">তারিখ পার হয়ে গেছে</div><div className="text-2xl font-bold tabular-nums text-destructive">{tk(cal.overdue)}</div></div>
          <div className="rounded-md border p-4"><div className="text-xs text-muted-foreground">এই মাসে আদায়যোগ্য</div><div className="text-2xl font-bold tabular-nums">{tk(cal.month_total)}</div></div>
        </div>
      )}

      {cal && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <Button variant="outline" size="icon" aria-label="আগের মাস" onClick={() => shift(-1)}><ChevronLeft aria-hidden="true" /></Button>
            <CardTitle>{first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</CardTitle>
            <Button variant="outline" size="icon" aria-label="পরের মাস" onClick={() => shift(1)}><ChevronRight aria-hidden="true" /></Button>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-muted-foreground">{WEEK.map(w => <div key={w} className="py-1">{w}</div>)}</div>
            <div className="grid grid-cols-7 gap-1">
              {cells.map((c, i) => {
                if (!c) return <div key={`e${i}`} />;
                const d = cal.days[c];
                const past = c < cal.today;
                const isToday = c === cal.today;
                return (
                  <button key={c} type="button" onClick={() => { setDate(c); setSaleId(null); }} aria-pressed={date === c}
                    aria-label={`${day(c)}${d ? `: ${d.count}টি বাকি, ${tk(d.total)}` : ''}`}
                    className={`flex min-h-[72px] flex-col items-start rounded-md border p-1.5 text-left transition-colors hover:bg-muted
                      ${date === c ? 'ring-2 ring-primary' : ''} ${isToday ? 'border-primary' : ''}
                      ${d ? (past ? 'border-destructive/40 bg-destructive/10' : 'bg-amber-500/10') : ''}`}>
                    <span className={`text-xs ${isToday ? 'font-bold text-primary' : ''}`}>{Number(c.slice(8))}</span>
                    {d && <>
                      <span className={`mt-auto text-xs font-semibold tabular-nums ${past ? 'text-destructive' : 'text-amber-700'}`}>{tk(d.total)}</span>
                      <span className="text-[10px] text-muted-foreground">{d.count}টি বাকি</span>
                    </>}
                  </button>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {date && cal && (
        <Card>
          <CardHeader><CardTitle>{day(date)} — {selected ? `${selected.count}টি বাকি, মোট ${tk(selected.total)}` : 'এই দিনে কোনো বাকি নেই'}</CardTitle></CardHeader>
          {selected && (
            <CardContent>
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/60 text-left"><tr><th className="px-3 py-2">গ্রাহক</th><th className="px-3 py-2">ইনভয়েস</th><th className="px-3 py-2">ধরন</th><th className="px-3 py-2 text-right">এই দিনের বাকি</th><th className="px-3 py-2" /></tr></thead>
                  <tbody>{selected.items.map(e => (
                    <tr key={`${e.sale_id}-${e.installment_no}`} className={`cursor-pointer border-t hover:bg-muted/40 ${saleId === e.sale_id ? 'bg-primary/5' : ''}`} onClick={() => setSaleId(e.sale_id)}>
                      <td className="px-3 py-2"><div className="font-medium">{e.customer_name}</div><div className="text-xs text-muted-foreground">{e.customer_phone}</div></td>
                      <td className="px-3 py-2 font-mono text-xs">{e.invoice_no}</td>
                      <td className="px-3 py-2"><Badge variant={e.due_type === 'one_time' ? 'secondary' : 'outline'}>{typeLabel(e.due_type)}</Badge>
                        {e.due_type === 'instalment' && <div className="mt-1 text-xs text-muted-foreground">কিস্তি {e.installment_no}/{e.instalments}</div>}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">{tk(e.amount)}</td>
                      <td className="px-3 py-2"><Button size="sm" variant="outline" onClick={ev => { ev.stopPropagation(); setSaleId(e.sale_id); }}>বিস্তারিত</Button></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </CardContent>
          )}
        </Card>
      )}

      {saleId && <DueDetails key={saleId} saleId={saleId} onChanged={load} />}
    </div>
  );
}
