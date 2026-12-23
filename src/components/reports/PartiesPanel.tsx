'use client';
// Customers & Suppliers search with a period: who was added in it, or who bought /
// supplied in it. Search by name or mobile; PDF / Excel of what is shown.
// Data: GET /api/v1/reports/parties.

import { Fragment, useEffect, useState } from 'react';
import { openPrint } from '@/lib/api/openPrint';
import { Search } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api/client';
import { ExportButtons } from '@/components/shared/ExportButtons';

interface Row { serial: number; id: string; name: string; phone: string | null; address: string | null; added: string; activity_count: number; activity_total: string; due: string | null; last_activity: string | null }
type Preset = 'all' | 'today' | 'week' | 'month' | 'year' | 'custom';
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const tk = (v: string | number) => `৳${Number(v).toLocaleString('en-BD', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const day = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
const seg = (on: boolean) => `h-9 px-3 text-sm ${on ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`;

export function PartiesPanel() {
  const [kind, setKind] = useState<'customers' | 'suppliers'>('customers');
  const [mode, setMode] = useState<'new' | 'active'>('new');
  const [preset, setPreset] = useState<Preset>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState({ from: '', to: '', search: '' });
  const [rows, setRows] = useState<Row[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const q = new URLSearchParams({ kind, mode });
    if (applied.from) q.set('from', applied.from); if (applied.to) q.set('to', applied.to); if (applied.search) q.set('search', applied.search);
    void apiFetch(`/api/v1/reports/parties?${q}`).then(async r => { if (live && r.ok) setRows((await r.json()).items ?? []); });
    return () => { live = false; };
  }, [kind, mode, applied]);

  function choose(p: Preset) {
    setPreset(p);
    const n = new Date(); const back = (d: number) => { const x = new Date(n); x.setDate(x.getDate() - d); return iso(x); };
    const r: Record<Preset, [string, string]> = { all: ['', ''], today: [iso(n), iso(n)], week: [back(6), iso(n)], month: [back(29), iso(n)], year: [back(364), iso(n)], custom: [from || iso(n), to || iso(n)] };
    setFrom(r[p][0]); setTo(r[p][1]);
    if (p !== 'custom') setApplied({ from: r[p][0], to: r[p][1], search: search.trim() });
  }
  const isSup = kind === 'suppliers';
  const label = isSup ? 'সাপ্লায়ার' : 'গ্রাহক';
  const period = applied.from ? (applied.from === applied.to ? day(applied.from) : `${day(applied.from)} – ${day(applied.to)}`) : 'সব সময়';
  const list = rows ?? [];

  return (
    <Card>
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>{label} খুঁজুন ও হিসাব</CardTitle>
          <div className="inline-flex overflow-hidden rounded-md border" role="radiogroup" aria-label="কাদের তালিকা">
            <button type="button" role="radio" aria-checked={!isSup} className={seg(!isSup)} onClick={() => setKind('customers')}>গ্রাহক (Customers)</button>
            <button type="button" role="radio" aria-checked={isSup} className={seg(isSup)} onClick={() => setKind('suppliers')}>সাপ্লায়ার (Suppliers)</button>
          </div>
        </div>
        <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); setApplied({ from, to, search: search.trim() }); }}>
          <div className="relative min-w-56 flex-1">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input aria-label={`${label} খুঁজুন`} placeholder="নাম বা মোবাইল নম্বর" className="h-10 pl-9" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <Button type="submit" className="h-10">খুঁজুন</Button>
        </form>
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="সময়">
            {([['all', 'সব'], ['today', 'আজ'], ['week', 'শেষ ৭ দিন'], ['month', 'শেষ ১ মাস'], ['year', 'শেষ ১ বছর'], ['custom', 'তারিখ বাছাই']] as const).map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={preset === k} onClick={() => choose(k)} className={`rounded-md border ${seg(preset === k)}`}>{l}</button>
            ))}
          </div>
          {preset === 'custom' && <>
            <Input aria-label="থেকে" type="date" className="h-9 w-40" value={from} onChange={e => setFrom(e.target.value)} />
            <Input aria-label="পর্যন্ত" type="date" className="h-9 w-40" value={to} onChange={e => setTo(e.target.value)} />
            <Button type="button" className="h-9" onClick={() => setApplied({ from, to, search: search.trim() })}>দেখুন</Button>
          </>}
          {preset !== 'all' && (
            <div className="inline-flex overflow-hidden rounded-md border" role="radiogroup" aria-label="কোন হিসাব">
              <button type="button" role="radio" aria-checked={mode === 'new'} className={seg(mode === 'new')} onClick={() => setMode('new')}>নতুন যোগ হয়েছে</button>
              <button type="button" role="radio" aria-checked={mode === 'active'} className={seg(mode === 'active')} onClick={() => setMode('active')}>{isSup ? 'মাল দিয়েছে' : 'কিনেছে'}</button>
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm"><b className="text-lg tabular-nums">{list.length}</b> জন {label} · {period}{preset !== 'all' ? ` · ${mode === 'new' ? 'নতুন যোগ হয়েছে' : isSup ? 'মাল দিয়েছে' : 'কিনেছে'}` : ''}</div>
          <ExportButtons disabled={!list.length} spec={() => ({
            filename: `${kind}-${applied.from || 'all'}_${applied.to || 'all'}`, title: isSup ? 'Suppliers — সাপ্লায়ার' : 'Customers — গ্রাহক',
            subtitle: `${period}${preset !== 'all' ? ` · ${mode === 'new' ? 'নতুন যোগ' : isSup ? 'মাল দিয়েছে' : 'কিনেছে'}` : ''}${applied.search ? ` · খোঁজা: ${applied.search}` : ''}`,
            summary: [['মোট', `${list.length} জন`]],
            columns: [
              { label: '#', value: (r: Row) => r.serial }, { label: 'Name', value: (r: Row) => r.name }, { label: 'Mobile', value: (r: Row) => r.phone },
              { label: 'Address', value: (r: Row) => r.address }, { label: 'Added', value: (r: Row) => r.added },
              { label: isSup ? 'Bills' : 'Sales', value: (r: Row) => r.activity_count, numeric: true },
              { label: isSup ? 'Bought from them' : 'Bought (total)', value: (r: Row) => r.activity_total, numeric: true },
              ...(isSup ? [{ label: 'Due', value: (r: Row) => r.due, numeric: true }] : []),
              { label: 'Last', value: (r: Row) => r.last_activity },
            ],
            rows: list,
          })} />
        </div>
        {rows === null ? <p className="text-sm text-muted-foreground">লোড হচ্ছে…</p> : list.length === 0 ? <p className="text-sm text-muted-foreground">কেউ নেই।</p> : (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-left"><tr>
                <th className="px-3 py-2">ক্রমিক</th><th className="px-3 py-2">নাম</th><th className="px-3 py-2">মোবাইল</th><th className="px-3 py-2">যোগ হয়েছে</th>
                <th className="px-3 py-2 text-right">{isSup ? 'বিল' : 'বিক্রি'}</th><th className="px-3 py-2 text-right">{isSup ? 'মোট কেনা' : 'মোট কিনেছে'}</th>
                {isSup && <th className="px-3 py-2 text-right">বাকি</th>}<th className="px-3 py-2">শেষ লেনদেন</th><th className="px-3 py-2" />
              </tr></thead>
              <tbody>{list.map(r => (
                <Fragment key={r.id}>
                <tr className="border-t">
                  <td className="px-3 py-2 tabular-nums">{r.serial}</td>
                  <td className="px-3 py-2"><div className="font-medium">{r.name}</div>{r.address && <div className="text-xs text-muted-foreground">{r.address}</div>}</td>
                  <td className="px-3 py-2">{r.phone ?? '—'}</td>
                  <td className="px-3 py-2">{day(r.added)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.activity_count}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{tk(r.activity_total)}</td>
                  {isSup && <td className="px-3 py-2 text-right tabular-nums">{Number(r.due) > 0 ? <span className="font-semibold text-amber-700">{tk(r.due!)}</span> : '—'}</td>}
                  <td className="px-3 py-2">{r.last_activity ? day(r.last_activity) : '—'}</td>
                  <td className="px-3 py-2">{r.activity_count > 0 && <Button size="sm" variant="outline" onClick={() => setOpenId(openId === r.id ? null : r.id)}>{openId === r.id ? 'বন্ধ' : `${r.activity_count} বার ${isSup ? 'কেনা' : 'বিক্রি'} দেখুন`}</Button>}</td>
                </tr>
                {openId === r.id && <tr className="border-t bg-muted/20"><td colSpan={isSup ? 9 : 8} className="px-3 py-3"><History kind={kind} id={r.id} name={r.name} /></td></tr>}
                </Fragment>
              ))}</tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

interface Hist { id: string; ref: string; date: string; items: string; total: string; paid: string; due: string }
function History({ kind, id, name }: { kind: 'customers' | 'suppliers'; id: string; name: string }) {
  const [items, setItems] = useState<Hist[] | null>(null);
  useEffect(() => { void apiFetch(`/api/v1/reports/parties/${id}?kind=${kind}`).then(async r => { if (r.ok) setItems((await r.json()).items ?? []); }); }, [kind, id]);
  if (!items) return <p className="text-sm text-muted-foreground">লোড হচ্ছে…</p>;
  const sum = (k: 'total' | 'paid' | 'due') => items.reduce((s, i) => s + Number(i[k]), 0);
  const isSup = kind === 'suppliers';
  return (
    <div className="space-y-2">
      <div className="text-sm font-medium">{name}-{isSup ? 'এর কাছ থেকে' : 'এর কাছে'} {items.length} বার {isSup ? 'কেনা হয়েছে' : 'বিক্রি হয়েছে'} · মোট {tk(sum('total'))} · দিয়েছে {tk(sum('paid'))} · বাকি <span className="text-amber-700">{tk(sum('due'))}</span></div>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1">#</th><th>তারিখ</th><th>{isSup ? 'বিল' : 'ইনভয়েস'}</th><th>কী</th><th className="text-right">মোট</th><th className="text-right">জমা</th><th className="text-right">বাকি</th></tr></thead>
        <tbody>{items.map((i, k) => (
          <tr key={i.id} className="border-t">
            <td className="py-1 tabular-nums">{k + 1}</td><td>{day(i.date)}</td>
            <td>{isSup ? <span className="font-mono text-xs">{i.ref}</span> : <a href={`/print/invoice/${i.id}`} onClick={e => { e.preventDefault(); void openPrint(`/print/invoice/${i.id}`); }} className="font-mono text-xs underline">{i.ref}</a>}</td>
            <td className="text-xs">{i.items}</td>
            <td className="text-right tabular-nums">{tk(i.total)}</td><td className="text-right tabular-nums">{tk(i.paid)}</td>
            <td className="text-right tabular-nums">{Number(i.due) > 0 ? <span className="text-amber-700">{tk(i.due)}</span> : '—'}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
