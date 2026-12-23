// src/app/(erp)/dashboard/products/import/page.tsx
// Add many products from an Excel (.xlsx) or CSV file: name, category, brand,
// supplier, quantity, purchase price and sale price per piece. Each row goes
// through the same stock-in as the form (POST /api/v1/products/stock-in): a new
// product is created, or a product with the same name gets more stock.
// Categories, brands and suppliers are matched by name, or created.

'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { FileSpreadsheet, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { apiFetch } from '@/lib/api/client';
import { readSheet } from '@/lib/export/readSheet';

interface Row { line: number; name: string; category: string; brand: string; supplier: string; supplierPhone: string; qty: number; purchase: number; sale: number; unit: 'pcs' | 'meter'; date: string; problem: string | null }
type Result = { status: 'ok' | 'error'; text: string };

const HEADERS: Record<keyof Omit<Row, 'line' | 'problem'>, string[]> = {
  name: ['নাম', 'পণ্যের নাম', 'প্রোডাক্টের নাম', 'name', 'product', 'product name'],
  category: ['ক্যাটাগরি', 'category'], brand: ['ব্র্যান্ড', 'ব্রান্ড', 'brand'],
  supplier: ['সাপ্লায়ার', 'supplier'], supplierPhone: ['সাপ্লায়ার মোবাইল', 'supplier mobile', 'supplier phone'],
  qty: ['সংখ্যা', 'পরিমাণ', 'qty', 'quantity'], purchase: ['কেনা দাম', 'কেনা দাম পিস', 'purchase price', 'cost', 'buy price'],
  sale: ['বিক্রি দাম', 'বিক্রয় মূল্য', 'বিক্রি দাম পিস', 'sale price', 'price', 'sell price'], unit: ['একক', 'unit'], date: ['তারিখ', 'কেনার তারিখ', 'ক্রয়ের তারিখ', 'স্টকের তারিখ', 'ডেট', 'date', 'purchase date', 'buy date', 'stock date'],
};
const TEMPLATE = ['নাম', 'ক্যাটাগরি', 'ব্র্যান্ড', 'সাপ্লায়ার', 'সাপ্লায়ার মোবাইল', 'সংখ্যা', 'কেনা দাম', 'বিক্রি দাম', 'একক', 'তারিখ'];
const tk = (v: number) => `৳${v.toLocaleString('en-BD', { maximumFractionDigits: 2 })}`;
const bnDigits = (s: string) => s.replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).replace(/,/g, '');
const pad = (n: number) => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  'জানু': 1, 'ফেব্রু': 2, 'মার্চ': 3, 'এপ্রি': 4, 'মে': 5, 'জুন': 6, 'জুলা': 7, 'আগ': 8, 'সেপ্ট': 9, 'অক্টো': 10, 'নভে': 11, 'ডিসে': 12 };
const ymd = (y: number, m: number, d: number) => {
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
};

/**
 * The date of a row. Excel keeps dates as day numbers (46376), or as text:
 * 20/12/2026, 20-12-2026, 2026-12-20, 12/20/2026 (month first, when the day is over 12),
 * 20 Dec 2026, ২০/১২/২০২৬. Two-digit years are 20xx. Empty → today.
 */
function toDate(v: string): string | null {
  if (!v) return today();
  const t = bnDigits(v).trim();
  if (/^\d{4,6}(\.\d+)?$/.test(t)) { const d = new Date(Date.UTC(1899, 11, 30) + Math.round(Number(t)) * 86400000); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; }
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/); if (m) return ymd(+m[1], +m[2], +m[3]);
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (m) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; const a = +m[1], b = +m[2]; return b > 12 && a <= 12 ? ymd(y, a, b) : ymd(y, b, a); }
  m = t.match(/^(\d{1,2})[\s-]+([^\s\d-,]+)[\s,-]+(\d{4})$/) ?? null;
  if (m) { const key = Object.keys(MONTHS).find(k => m![2].toLowerCase().startsWith(k)); if (key) return ymd(+m[3], MONTHS[key], +m[1]); }
  m = t.match(/^([^\s\d-,]+)[\s-]+(\d{1,2}),?[\s-]+(\d{4})$/);
  if (m) { const key = Object.keys(MONTHS).find(k => m![1].toLowerCase().startsWith(k)); if (key) return ymd(+m[3], MONTHS[key], +m[2]); }
  return null;
}

let noDateColumn = false;
function parse(rows: string[][]): Row[] {
  const head = rows[0].map(h => h.toLowerCase().replace(/\s+/g, ' ').replace(/[()*]/g, '').trim());
  const col = (k: keyof typeof HEADERS) => {
    const exact = head.findIndex(h => HEADERS[k].some(x => h === x || h.startsWith(x)));
    if (exact >= 0 || k !== 'date') return exact;
    return head.findIndex(h => /তারিখ|ডেট|date/.test(h)); // "কেনার তারিখ (DD/MM/YYYY)" etc.
  };
  const idx = Object.fromEntries((Object.keys(HEADERS) as (keyof typeof HEADERS)[]).map(k => [k, col(k)])) as Record<keyof typeof HEADERS, number>;
  if (idx.name < 0) throw new Error('প্রথম সারিতে "নাম" কলাম পাওয়া যায়নি। টেমপ্লেট নামিয়ে সেভাবে সাজান।');
  noDateColumn = idx.date < 0;
  const get = (r: string[], k: keyof typeof HEADERS) => (idx[k] >= 0 ? (r[idx[k]] ?? '').trim() : '');
  const num = (s: string) => (s === '' ? NaN : Number(bnDigits(s)));
  return rows.slice(1).map((r, i) => {
    const row: Row = {
      line: i + 2, name: get(r, 'name'), category: get(r, 'category'), brand: get(r, 'brand'), supplier: get(r, 'supplier'), supplierPhone: bnDigits(get(r, 'supplierPhone')),
      qty: num(get(r, 'qty')), purchase: num(get(r, 'purchase')), sale: num(get(r, 'sale')),
      unit: /meter|মিটার/i.test(get(r, 'unit')) ? 'meter' : 'pcs', date: toDate(get(r, 'date')) ?? '', problem: null,
    };
    row.problem = !row.name ? 'নাম নেই' : !(row.qty > 0) ? 'সংখ্যা ঠিক নেই' : !(row.purchase >= 0) ? 'কেনা দাম ঠিক নেই' : !(row.sale >= 0) ? 'বিক্রি দাম ঠিক নেই'
      : !row.supplier ? 'সাপ্লায়ার নেই' : !row.date ? `তারিখ বোঝা যায়নি (${get(r, 'date')})` : row.date > today() ? 'ভবিষ্যতের তারিখ' : row.unit === 'pcs' && !Number.isInteger(row.qty) ? 'pcs পূর্ণ সংখ্যা হতে হবে' : null;
    return row;
  });
}

function downloadTemplate() {
  const sample = ['Samsung 32 inch TV', 'Television', 'Samsung', 'Rahman Traders', '01900000001', '5', '15000', '18000', 'pcs', today()];
  const csv = '\uFEFF' + [TEMPLATE, sample].map(r => r.map(c => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = 'product-import-template.csv';
  document.body.appendChild(a); a.click(); a.remove();
}

export default function ProductImportPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [fileName, setFileName] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<Record<number, Result>>({});
  const [noDate, setNoDate] = useState(false);

  useEffect(() => { void apiFetch('/api/v1/warehouses').then(async r => { if (r.ok) setWarehouseId((await r.json()).items?.[0]?.id ?? ''); }); }, []);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setResults({}); setFileName(file.name);
    try {
      const data = await readSheet(file); if (data.length < 2) throw new Error('ফাইলে কোনো প্রোডাক্টের সারি নেই');
      setRows(parse(data)); setNoDate(noDateColumn);
    }
    catch (e) { setRows(null); toast.error(e instanceof Error ? e.message : 'ফাইল পড়া যায়নি'); }
  }

  async function runImport() {
    if (!rows || !warehouseId) return;
    setRunning(true);
    const cache = new Map<string, string>(); // product name → id, for repeated names in the file
    for (const r of rows) {
      if (r.problem || results[r.line]?.status === 'ok') continue;
      try {
        let productId = cache.get(r.name.toLowerCase());
        if (!productId) {
          const s = await apiFetch(`/api/v1/products?limit=20&search=${encodeURIComponent(r.name)}`);
          productId = s.ok ? ((await s.json()).items ?? []).find((p: { id: string; name: string }) => p.name.trim().toLowerCase() === r.name.toLowerCase())?.id : undefined;
        }
        const supplier = { new_supplier: { name: r.supplier, ...(r.supplierPhone ? { phone: r.supplierPhone } : {}) } };
        const body = productId
          ? { mode: 'previous', warehouse_id: warehouseId, date: r.date, product_id: productId, quantity: r.qty, purchase_price: r.purchase, sale_price: r.sale, ...supplier }
          : { mode: 'new', warehouse_id: warehouseId, date: r.date, name: r.name, unit: r.unit, quantity: r.qty, purchase_price: r.purchase, sale_price: r.sale,
              new_category_name: r.category || 'অন্যান্য', ...(r.brand ? { new_brand_name: r.brand } : {}), ...supplier };
        const res = await apiFetch('/api/v1/products/stock-in', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `import-${crypto.randomUUID()}` }, body: JSON.stringify(body) });
        const out = await res.json();
        if (!res.ok) throw new Error(out?.error?.message ?? 'সেভ হয়নি');
        cache.set(r.name.toLowerCase(), out.product.id);
        setResults(prev => ({ ...prev, [r.line]: { status: 'ok', text: `${out.product.created ? 'নতুন' : 'স্টক যোগ'} · কোড ${out.product.code}` } }));
      } catch (e) {
        setResults(prev => ({ ...prev, [r.line]: { status: 'error', text: e instanceof Error ? e.message : 'সমস্যা' } }));
      }
    }
    setRunning(false);
    toast.success('ইমপোর্ট শেষ। প্রতিটি সারির ফলাফল দেখুন।');
  }

  const good = rows?.filter(r => !r.problem) ?? [];
  const done = Object.values(results).filter(r => r.status === 'ok').length;
  const total = good.reduce((s, r) => s + r.qty * r.purchase, 0);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><FileSpreadsheet className="size-6" aria-hidden="true" />Excel থেকে প্রোডাক্ট যোগ</h1>
          <p className="text-muted-foreground">অনেক প্রোডাক্ট একসাথে স্টকে যোগ করুন। একই নামের প্রোডাক্ট থাকলে তার স্টক বাড়বে।</p>
        </div>
        <Link href="/dashboard/products/new" className="text-sm underline text-muted-foreground">একটা একটা করে যোগ করুন</Link>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">১. টেমপ্লেট নামিয়ে Excel-এ সাজান</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p>কলাম: <b>নাম, ক্যাটাগরি, ব্র্যান্ড, সাপ্লায়ার, সাপ্লায়ার মোবাইল, সংখ্যা, কেনা দাম, বিক্রি দাম, একক, তারিখ</b>। দাম প্রতি পিসের। ইংরেজি নামেও চলবে (Name, Category, Brand, Supplier, Qty, Purchase price, Sale price)।</p>
          <p className="text-muted-foreground">বাধ্যতামূলক: নাম, সাপ্লায়ার, সংখ্যা, কেনা দাম, বিক্রি দাম। একক না দিলে pcs, তারিখ না দিলে আজ। সাপ্লায়ারকে কোনো টাকা দেওয়া হয়নি ধরা হবে, পুরোটা সাপ্লায়ার বাকিতে যাবে।</p>
          <Button type="button" variant="outline" onClick={downloadTemplate}><FileSpreadsheet aria-hidden="true" />টেমপ্লেট নামান</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">২. ফাইল বাছাই করুন (.xlsx বা .csv)</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <label className="flex cursor-pointer items-center gap-3 rounded-md border-2 border-dashed p-6 hover:bg-muted">
            <Upload className="size-6 text-muted-foreground" aria-hidden="true" />
            <span>{fileName ? <b>{fileName}</b> : 'এখানে ক্লিক করে Excel ফাইল বাছাই করুন'}</span>
            <input type="file" accept=".xlsx,.csv" className="sr-only" onChange={e => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
        </CardContent>
      </Card>

      {rows && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">৩. দেখে নিয়ে যোগ করুন — {rows.length}টি সারি, ঠিক আছে {good.length}টি · মোট কেনা {tk(total)}</CardTitle>
            <Button disabled={running || !good.length || !warehouseId} onClick={runImport}>{running ? `যোগ হচ্ছে… ${done}/${good.length}` : done ? 'বাকিগুলো আবার চেষ্টা করুন' : `${good.length}টি প্রোডাক্ট যোগ করুন`}</Button>
          </CardHeader>
          <CardContent>
            {noDate && <p role="alert" className="mb-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm">ফাইলে "তারিখ" কলাম পাওয়া যায়নি, তাই সব প্রোডাক্ট আজকের তারিখে যোগ হবে। আগের তারিখে যোগ করতে প্রথম সারিতে কলামের নাম "তারিখ" দিন।</p>}
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-left"><tr>
                  <th className="px-2 py-2">সারি</th><th className="px-2 py-2">নাম</th><th className="px-2 py-2">ক্যাটাগরি</th><th className="px-2 py-2">ব্র্যান্ড</th><th className="px-2 py-2">সাপ্লায়ার</th>
                  <th className="px-2 py-2 text-right">সংখ্যা</th><th className="px-2 py-2 text-right">কেনা</th><th className="px-2 py-2 text-right">বিক্রি</th><th className="px-2 py-2 text-right">মোট</th><th className="px-2 py-2">তারিখ</th><th className="px-2 py-2">অবস্থা</th>
                </tr></thead>
                <tbody>{rows.map(r => {
                  const res = results[r.line];
                  return (
                    <tr key={r.line} className={`border-t ${r.problem ? 'bg-destructive/5' : ''}`}>
                      <td className="px-2 py-1.5 tabular-nums">{r.line}</td><td className="px-2 py-1.5 font-medium">{r.name}</td><td className="px-2 py-1.5">{r.category || '—'}</td><td className="px-2 py-1.5">{r.brand || '—'}</td>
                      <td className="px-2 py-1.5">{r.supplier}{r.supplierPhone && <div className="text-xs text-muted-foreground">{r.supplierPhone}</div>}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{Number.isFinite(r.qty) ? r.qty : '—'} {r.unit}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{Number.isFinite(r.purchase) ? tk(r.purchase) : '—'}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{Number.isFinite(r.sale) ? tk(r.sale) : '—'}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{r.qty > 0 && r.purchase >= 0 ? tk(r.qty * r.purchase) : '—'}</td>
                      <td className="px-2 py-1.5 whitespace-nowrap">{r.date ? <span className={r.date !== today() ? 'font-semibold text-amber-700' : ''}>{new Date(`${r.date}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</span> : '—'}</td>
                      <td className="px-2 py-1.5 text-xs">{r.problem ? <Badge variant="destructive">{r.problem}</Badge> : res ? <span className={res.status === 'ok' ? 'text-green-700' : 'text-destructive'}>{res.status === 'ok' ? '✓ ' : '✗ '}{res.text}</span> : <span className="text-muted-foreground">প্রস্তুত</span>}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">লাল সারিগুলো যোগ হবে না। Excel-এ ঠিক করে ফাইলটা আবার বাছাই করুন।</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
