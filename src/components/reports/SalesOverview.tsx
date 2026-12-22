// Sales today / this month / this year, month-by-month for the year, and total due.
// Data: GET /api/v1/reports/sales-overview.
'use client';

import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { apiFetch } from '@/lib/api/client';

interface Period { sales: number; total: string; collected: string }
interface Overview { today: Period; month: Period; year: Period; due_outstanding: string; by_month: { month: number; sales: number; total: string }[] }

const tk = (v: string | number) => `৳${Number(v).toLocaleString('en-BD', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const MONTHS = ['জানু', 'ফেব্রু', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টে', 'অক্টো', 'নভে', 'ডিসে'];

export function SalesOverview() {
  const [data, setData] = useState<Overview | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { void apiFetch('/api/v1/reports/sales-overview').then(async r => (r.ok ? setData(await r.json()) : setFailed(true))); }, []);
  if (failed) return <p className="text-sm text-destructive">বিক্রির হিসাব আনা যায়নি।</p>;
  if (!data) return <p className="text-sm text-muted-foreground">বিক্রির হিসাব লোড হচ্ছে…</p>;
  const max = Math.max(1, ...data.by_month.map(m => Number(m.total)));
  return (
    <Card>
      <CardHeader><CardTitle>বিক্রির হিসাব</CardTitle></CardHeader>
      <CardContent className="space-y-5">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {([['আজকের বিক্রি', data.today], ['এই মাসের বিক্রি', data.month], ['এই বছরের বিক্রি', data.year]] as const).map(([label, p]) => (
            <div key={label} className="rounded-md border p-3">
              <div className="text-xs text-muted-foreground">{label}</div>
              <div className="text-xl font-bold tabular-nums">{tk(p.total)}</div>
              <div className="text-xs text-muted-foreground">{p.sales}টি বিক্রি · জমা {tk(p.collected)}</div>
            </div>
          ))}
          <div className="rounded-md border border-amber-500/40 p-3">
            <div className="text-xs text-muted-foreground">মোট বাকি (বাজারে)</div>
            <div className="text-xl font-bold tabular-nums text-amber-600">{tk(data.due_outstanding)}</div>
            <a href="/dashboard/dues" className="text-xs underline">বাকির তালিকা দেখুন</a>
          </div>
        </div>
        <div>
          <div className="mb-2 text-sm font-medium">মাসভিত্তিক বিক্রি (এই বছর)</div>
          <div className="grid grid-cols-12 items-end gap-1" style={{ height: 120 }}>
            {data.by_month.map(m => (
              <div key={m.month} className="flex h-full flex-col items-center justify-end gap-1" title={`${MONTHS[m.month - 1]}: ${tk(m.total)} (${m.sales}টি)`}>
                <div className="w-full rounded-t bg-primary/70" style={{ height: `${(Number(m.total) / max) * 90}%`, minHeight: Number(m.total) > 0 ? 3 : 0 }} />
                <span className="text-[10px] text-muted-foreground">{MONTHS[m.month - 1]}</span>
              </div>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
