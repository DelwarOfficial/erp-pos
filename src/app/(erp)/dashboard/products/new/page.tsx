// src/app/(erp)/dashboard/products/new/page.tsx
// Counter product intake: add a NEW product (auto code, new category/brand on the
// spot) or add stock to a PREVIOUS product. Saving puts the quantity straight into
// inventory at the purchase price. The full product form lives at ./advanced.

'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PackagePlus, RefreshCw, Search } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { apiFetch } from '@/lib/api/client';
import { ErrorState, LoadingState } from '@/components/shared/StateList';

interface Option { id: string; name: string }
interface Warehouse { id: string; name: string; code: string }
interface ProductHit { id: string; code: string; name: string; reference_cost: string; default_price: string; unit?: { code: string; name: string } }
interface StockInResult {
  product: { code: string; name: string; unit: string; created: boolean };
  added: { quantity: number; unit_cost: number; value: number };
  stock: { qty_on_hand: number };
  supplier?: { id: string; name: string; total_due: string; bill: { bill_no: string; total: string; paid: string; due: string } };
}

const NEW = '__new__';
const taka = (n: number) => `৳${n.toLocaleString('en-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const num = (s: string) => (s.trim() === '' ? NaN : Number(s));

export default function ProductStockInPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'new' | 'previous'>('new');
  const [categories, setCategories] = useState<Option[]>([]);
  const [brands, setBrands] = useState<Option[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [last, setLast] = useState<StockInResult | null>(null);

  const [warehouseId, setWarehouseId] = useState('');
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [brandId, setBrandId] = useState('');
  const [newBrand, setNewBrand] = useState('');
  const [unit, setUnit] = useState<'pcs' | 'meter'>('pcs');
  const [qty, setQty] = useState('');
  const [purchasePrice, setPurchasePrice] = useState('');
  const [salePrice, setSalePrice] = useState('');
  const [warranty, setWarranty] = useState('');
  const [stockDate, setStockDate] = useState(() => iso(new Date()));
  // Supplier: pick an existing one (search) or add a new one; the supplier stays chosen for the next product.
  const [supplier, setSupplier] = useState<{ id: string; name: string; phone: string | null } | null>(null);
  const [supQuery, setSupQuery] = useState('');
  const [supHits, setSupHits] = useState<{ id: string; name: string; phone: string | null }[]>([]);
  const [newSup, setNewSup] = useState<{ name: string; phone: string; address: string } | null>(null);
  const [supDue, setSupDue] = useState<string | null>(null);
  const [payRows, setPayRows] = useState<{ id: string; method: string; amount: string }[]>([{ id: 'p1', method: 'cash', amount: '' }]);

  const [search, setSearch] = useState('');
  const [hits, setHits] = useState<ProductHit[]>([]);
  const [picked, setPicked] = useState<ProductHit | null>(null);

  useEffect(() => { void loadOptions(); }, []);

  async function loadOptions() {
    setLoadingOptions(true); setOptionsError(null);
    try {
      const res = await Promise.all([apiFetch('/api/v1/categories'), apiFetch('/api/v1/brands'), apiFetch('/api/v1/warehouses')]);
      if (res.some(r => !r.ok)) throw new Error('ক্যাটাগরি/ব্র্যান্ড/গুদামের তালিকা আনা যায়নি');
      const [c, b, w] = await Promise.all(res.map(r => r.json()));
      setCategories(c.items ?? []); setBrands(b.items ?? []);
      const whs: Warehouse[] = w.items ?? [];
      setWarehouses(whs);
      if (whs.length && !warehouseId) setWarehouseId(whs[0].id);
    } catch (e) {
      setOptionsError(e instanceof Error ? e.message : 'লোড করা যায়নি');
    } finally { setLoadingOptions(false); }
  }

  const [supAll, setSupAll] = useState<{ id: string; name: string; phone: string | null }[]>([]);
  const [supOpen, setSupOpen] = useState(false);
  useEffect(() => { void apiFetch('/api/v1/suppliers?limit=500').then(async r => { if (r.ok) setSupAll((await r.json()).items ?? []); }); }, [last]);
  useEffect(() => {
    const q = supQuery.trim().toLowerCase();
    setSupHits(supAll.filter(x => !q || x.name.toLowerCase().includes(q) || (x.phone ?? '').includes(q)).slice(0, 30));
  }, [supQuery, supAll]);
  useEffect(() => {
    if (!supplier) { setSupDue(null); return; }
    void apiFetch(`/api/v1/supplier-bills?supplier_id=${supplier.id}`).then(async r => { if (r.ok) setSupDue((await r.json()).total_due); });
  }, [supplier, last]);

  // Previous product search (code or name), debounced.
  useEffect(() => {
    if (mode !== 'previous' || !search.trim() || picked) { setHits([]); return; }
    const handle = setTimeout(async () => {
      const res = await apiFetch(`/api/v1/products?is_active=true&limit=20&search=${encodeURIComponent(search.trim())}`);
      if (res.ok) setHits((await res.json()).items ?? []);
    }, 250);
    return () => clearTimeout(handle);
  }, [search, mode, picked]);

  function pick(p: ProductHit) {
    setPicked(p); setSearch(`${p.code} — ${p.name}`); setHits([]);
    setPurchasePrice(String(Number(p.reference_cost))); setSalePrice(String(Number(p.default_price)));
  }

  const qtyN = num(qty), ppN = num(purchasePrice);
  const totalValue = Number.isFinite(qtyN) && Number.isFinite(ppN) ? Math.round(qtyN * ppN * 100) / 100 : null;
  const unitLabel = mode === 'previous' ? (picked?.unit?.code === 'MTR' ? 'meter' : 'pcs') : unit;

  const problem = useMemo(() => {
    if (!warehouseId) return 'গুদাম বাছাই করুন';
    if (!stockDate || stockDate > iso(new Date())) return 'স্টক যোগের তারিখ আজ বা আগের দিন হতে হবে';
    if (!supplier && !(newSup && newSup.name.trim())) return 'সাপ্লায়ার বাছাই করুন বা নতুন সাপ্লায়ার যোগ করুন';
    if (mode === 'new') {
      if (!name.trim()) return 'প্রোডাক্টের নাম লিখুন';
      if (!categoryId || (categoryId === NEW && !newCategory.trim())) return 'ক্যাটাগরি বাছাই করুন বা নতুন লিখুন';
      if (brandId === NEW && !newBrand.trim()) return 'নতুন ব্র্যান্ডের নাম লিখুন';
    } else if (!picked) return 'আগের প্রোডাক্ট খুঁজে বাছাই করুন';
    if (!(qtyN > 0)) return 'পরিমাণ ০-এর বেশি হতে হবে';
    if (unitLabel === 'pcs' && !Number.isInteger(qtyN)) return 'pcs পূর্ণ সংখ্যায় দিন';
    if (!(ppN >= 0)) return 'কেনা দাম লিখুন';
    if (!(num(salePrice) >= 0)) return 'বিক্রয় মূল্য লিখুন';
    return null;
  }, [supplier, newSup, stockDate, warehouseId, mode, name, categoryId, newCategory, brandId, newBrand, picked, qtyN, ppN, salePrice, unitLabel]);

  function resetForm() {
    setName(''); setCategoryId(''); setNewCategory(''); setBrandId(''); setNewBrand(''); setUnit('pcs');
    setQty(''); setPurchasePrice(''); setSalePrice(''); setWarranty(''); setSearch(''); setPicked(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (problem) { toast.error(problem); return; }
    setSaving(true);
    try {
      const body = mode === 'new' ? {
        mode, warehouse_id: warehouseId, date: stockDate, name: name.trim(), unit, ...(supplier ? { supplier_id: supplier.id } : { new_supplier: { name: newSup!.name.trim(), phone: newSup!.phone.trim() || undefined, address: newSup!.address.trim() || undefined } }), supplier_paid: payRows.filter(r => Number(r.amount) > 0).map(r => ({ method: r.method, amount: Number(r.amount) })),
        ...(categoryId === NEW ? { new_category_name: newCategory.trim() } : { category_id: categoryId }),
        ...(brandId === NEW ? { new_brand_name: newBrand.trim() } : brandId ? { brand_id: brandId } : {}),
        quantity: qtyN, purchase_price: ppN, sale_price: num(salePrice),
        ...(warranty ? { warranty_period_months: parseInt(warranty, 10) } : {}),
      } : {
        mode, warehouse_id: warehouseId, date: stockDate, product_id: picked!.id, ...(supplier ? { supplier_id: supplier.id } : { new_supplier: { name: newSup!.name.trim(), phone: newSup!.phone.trim() || undefined, address: newSup!.address.trim() || undefined } }), supplier_paid: payRows.filter(r => Number(r.amount) > 0).map(r => ({ method: r.method, amount: Number(r.amount) })),
        quantity: qtyN, purchase_price: ppN, sale_price: num(salePrice),
      };
      const res = await apiFetch('/api/v1/products/stock-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `stock-in-${crypto.randomUUID()}` },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) { toast.error(data?.error?.message ?? 'সেভ করা যায়নি'); return; }
      setLast(data);
      if (data.supplier && !supplier) { setSupplier({ id: data.supplier.id, name: data.supplier.name, phone: newSup?.phone || null }); setNewSup(null); }
      setPayRows([{ id: 'p1', method: 'cash', amount: '' }]);
      toast.success(`${data.product.code} — ${data.product.name}: ${data.added.quantity} ${data.product.unit} স্টকে যোগ হয়েছে`);
      if (mode === 'new') { const [c, b] = await Promise.all([apiFetch('/api/v1/categories'), apiFetch('/api/v1/brands')]);
        if (c.ok) setCategories((await c.json()).items ?? []); if (b.ok) setBrands((await b.json()).items ?? []); }
      resetForm();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'নেটওয়ার্ক সমস্যা');
    } finally { setSaving(false); }
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">প্রোডাক্ট যোগ করুন</h1>
          <p className="text-muted-foreground text-pretty">সেভ করলেই পরিমাণ ও মোট মূল্যসহ ইনভেন্টরিতে যোগ হবে।</p>
        </div>
        <div className="flex flex-wrap gap-3"><Link href="/dashboard/products/import" className="text-sm font-medium underline">📄 Excel থেকে একসাথে যোগ</Link><Link href="/dashboard/products/new/advanced" className="text-sm underline text-muted-foreground">বিস্তারিত ফর্ম (সিরিয়াল/IMEI, ব্যাচ)</Link></div>
      </div>

      <div role="radiogroup" aria-label="প্রোডাক্টের ধরন" className="grid grid-cols-2 gap-3">
        {([['new', 'নতুন প্রোডাক্ট', PackagePlus], ['previous', 'আগের প্রোডাক্ট', RefreshCw]] as const).map(([value, label, Icon]) => (
          <button key={value} type="button" role="radio" aria-checked={mode === value}
            onClick={() => { setMode(value); resetForm(); }}
            className={`flex items-center justify-center gap-2 rounded-lg border-2 p-4 min-h-[56px] font-medium transition-colors ${mode === value ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted'}`}>
            <Icon className="size-5" aria-hidden="true" />{label}
          </button>
        ))}
      </div>

      {last && (
        <Card className="border-green-600/40 bg-green-600/5">
          <CardContent className="pt-6 grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
            <div><div className="text-muted-foreground">প্রোডাক্ট কোড</div><div className="font-mono text-lg font-semibold">{last.product.code}</div></div>
            <div><div className="text-muted-foreground">যোগ হয়েছে</div><div className="font-semibold">{last.added.quantity} {last.product.unit}</div></div>
            <div><div className="text-muted-foreground">স্টক মূল্য যোগ</div><div className="font-semibold">{taka(last.added.value)}</div></div>
            <div><div className="text-muted-foreground">এখন স্টকে</div><div className="font-semibold">{last.stock.qty_on_hand} {last.product.unit}</div></div>
            {last.supplier && <div className="col-span-2 sm:col-span-4 border-t pt-2">সাপ্লায়ার <b>{last.supplier.name}</b> · বিল {last.supplier.bill.bill_no}: মোট {taka(Number(last.supplier.bill.total))}, দিয়েছি {taka(Number(last.supplier.bill.paid))}, বাকি <b className="text-amber-700">{taka(Number(last.supplier.bill.due))}</b> · এই সাপ্লায়ারের মোট বাকি <b className="text-amber-700">{taka(Number(last.supplier.total_due))}</b></div>}
          </CardContent>
        </Card>
      )}

      <Card>
        <form onSubmit={submit}>
          <CardHeader>
            <CardTitle>{mode === 'new' ? 'নতুন প্রোডাক্ট' : 'আগের প্রোডাক্টে স্টক যোগ'}</CardTitle>
            <CardDescription>
              {mode === 'new' ? 'প্রোডাক্ট কোড অটো তৈরি হবে: প্রোডাক্ট নম্বর + তারিখ (যেমন 502121626)।' : 'কোড বা নাম দিয়ে খুঁজুন।'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {loadingOptions && <LoadingState label="লোড হচ্ছে…" />}
            {optionsError && <ErrorState message={optionsError} onRetry={loadOptions} />}

            {warehouses.length > 1 && (
              <div className="space-y-1.5">
                <Label htmlFor="wh">গুদাম</Label>
                <Select value={warehouseId} onValueChange={v => v && setWarehouseId(v)}>
                  <SelectTrigger id="wh" className="min-h-[40px]"><SelectValue placeholder="গুদাম বাছাই করুন" /></SelectTrigger>
                  <SelectContent>{warehouses.map(w => <SelectItem key={w.id} value={w.id}>{w.name} ({w.code})</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}

            {mode === 'new' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="name">প্রোডাক্টের নাম *</Label>
                  <Input id="name" value={name} onChange={e => setName(e.target.value)} className="min-h-[40px]" autoFocus />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cat">ক্যাটাগরি *</Label>
                  <Select value={categoryId} onValueChange={v => v && setCategoryId(v)}>
                    <SelectTrigger id="cat" className="min-h-[40px]"><SelectValue placeholder="বাছাই করুন" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NEW}>➕ নতুন ক্যাটাগরি</SelectItem>
                      {categories.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {categoryId === NEW && <Input aria-label="নতুন ক্যাটাগরির নাম" placeholder="নতুন ক্যাটাগরির নাম" value={newCategory} onChange={e => setNewCategory(e.target.value)} className="min-h-[40px]" />}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="brand">ব্র্যান্ড</Label>
                  <Select value={brandId} onValueChange={v => v && setBrandId(v)}>
                    <SelectTrigger id="brand" className="min-h-[40px]"><SelectValue placeholder="ব্র্যান্ড ছাড়া" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NEW}>➕ নতুন ব্র্যান্ড</SelectItem>
                      {brands.map(b => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {brandId === NEW && <Input aria-label="নতুন ব্র্যান্ডের নাম" placeholder="নতুন ব্র্যান্ডের নাম" value={newBrand} onChange={e => setNewBrand(e.target.value)} className="min-h-[40px]" />}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="unit">একক *</Label>
                  <Select value={unit} onValueChange={v => v && setUnit(v as 'pcs' | 'meter')}>
                    <SelectTrigger id="unit" className="min-h-[40px]"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="pcs">পিস (pcs)</SelectItem><SelectItem value="meter">মিটার (meter)</SelectItem></SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="warranty">ওয়ারেন্টি (মাস)</Label>
                  <Input id="warranty" type="number" min="0" max="600" value={warranty} onChange={e => setWarranty(e.target.value)} className="min-h-[40px]" />
                </div>
              </div>
            ) : (
              <div className="space-y-1.5 relative">
                <Label htmlFor="search">প্রোডাক্ট খুঁজুন (কোড বা নাম) *</Label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" aria-hidden="true" />
                  <Input id="search" value={search} autoFocus className="min-h-[40px] pl-9" autoComplete="off"
                    onChange={e => { setSearch(e.target.value); setPicked(null); }} />
                </div>
                {hits.length > 0 && (
                  <ul role="listbox" className="absolute z-20 mt-1 w-full max-h-72 overflow-auto rounded-md border bg-popover shadow-md">
                    {hits.map(p => (
                      <li key={p.id}><button type="button" role="option" aria-selected={false} onClick={() => pick(p)}
                        className="w-full text-left px-3 py-2 hover:bg-muted flex justify-between gap-3">
                        <span><span className="font-mono">{p.code}</span> — {p.name}</span>
                        <span className="text-muted-foreground text-sm">ক্রয় {taka(Number(p.reference_cost))} · বিক্রয় {taka(Number(p.default_price))}</span>
                      </button></li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="space-y-1.5 max-w-xs">
              <Label htmlFor="stock-date">কোন তারিখে কেনা / স্টক হয়েছে</Label>
              <Input id="stock-date" type="date" className="min-h-[40px]" max={iso(new Date())} value={stockDate} onChange={e => setStockDate(e.target.value)} />
              {stockDate !== iso(new Date()) && <p className="text-xs text-amber-700">আগের তারিখে স্টক যোগ হবে: {stockDate}</p>}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="qty">পরিমাণ ({unitLabel}) *</Label>
                <Input id="qty" type="number" min="0" step={unitLabel === 'pcs' ? '1' : '0.01'} value={qty} onChange={e => setQty(e.target.value)} className="min-h-[40px]" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pp">কেনা দাম (প্রতি {unitLabel}) *</Label>
                <Input id="pp" type="number" min="0" step="0.01" value={purchasePrice} onChange={e => setPurchasePrice(e.target.value)} className="min-h-[40px]" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sp">বিক্রয় মূল্য (প্রতি {unitLabel}) *</Label>
                <Input id="sp" type="number" min="0" step="0.01" value={salePrice} onChange={e => setSalePrice(e.target.value)} className="min-h-[40px]" />
              </div>
            </div>

            <div className="space-y-2 rounded-md border p-3">
              <Label htmlFor="sup-search">সাপ্লায়ার *</Label>
              {supplier ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted px-3 py-2 text-sm">
                  <span><b>{supplier.name}</b> {supplier.phone && <span className="text-muted-foreground">{supplier.phone}</span>}</span>
                  <span>আগের বাকি: <b className="text-amber-700 tabular-nums">{supDue === null ? '…' : taka(Number(supDue))}</b></span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => { setSupplier(null); setSupQuery(''); }}>বদলান</Button>
                </div>
              ) : newSup ? (
                <div className="grid gap-2 sm:grid-cols-3">
                  <Input aria-label="নতুন সাপ্লায়ারের নাম" placeholder="সাপ্লায়ারের নাম *" autoFocus value={newSup.name} onChange={e => setNewSup({ ...newSup, name: e.target.value })} className="min-h-[40px]" />
                  <Input aria-label="মোবাইল নম্বর" placeholder="মোবাইল নম্বর" value={newSup.phone} onChange={e => setNewSup({ ...newSup, phone: e.target.value })} className="min-h-[40px]" />
                  <Input aria-label="ঠিকানা" placeholder="ঠিকানা" value={newSup.address} onChange={e => setNewSup({ ...newSup, address: e.target.value })} className="min-h-[40px]" />
                  <Button type="button" variant="ghost" size="sm" className="justify-start" onClick={() => setNewSup(null)}>আগের সাপ্লায়ার খুঁজুন</Button>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <div className="relative min-w-56 flex-1">
                      <Input id="sup-search" placeholder="আগের সাপ্লায়ার খুঁজুন (নাম বা মোবাইল)" autoComplete="off" value={supQuery}
                        onFocus={() => setSupOpen(true)} onBlur={() => setTimeout(() => setSupOpen(false), 200)} onChange={e => { setSupQuery(e.target.value); setSupOpen(true); }} className="min-h-[40px]" />
                      {supOpen && (
                        <ul role="listbox" className="absolute z-20 mt-1 w-full max-h-64 overflow-auto rounded-md border bg-popover shadow-md">
                          {supHits.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">{supAll.length ? 'মেলেনি' : 'এখনো কোনো সাপ্লায়ার নেই'}</li>}
                          {supHits.map(h => <li key={h.id}><button type="button" role="option" aria-selected={false} className="w-full px-3 py-2 text-left hover:bg-muted" onMouseDown={e => e.preventDefault()} onClick={() => { setSupplier(h); setSupOpen(false); }}>{h.name} <span className="text-xs text-muted-foreground">{h.phone}</span></button></li>)}
                        </ul>
                      )}
                    </div>
                    <Button type="button" variant="outline" className="min-h-[40px]" onClick={() => setNewSup({ name: supQuery.trim(), phone: '', address: '' })}>➕ নতুন সাপ্লায়ার</Button>
                  </div>
                  <p className="text-xs text-muted-foreground">ঘরে ক্লিক করলে সব সাপ্লায়ারের তালিকা আসবে। নতুন হলে "➕ নতুন সাপ্লায়ার" চাপুন।</p>
                </div>
              )}
            </div>

            <div className="rounded-md bg-muted px-4 py-3 flex justify-between text-sm">
              <span>মোট স্টক মূল্য যোগ হবে</span>
              <span className="font-semibold tabular-nums">{totalValue === null ? '—' : taka(totalValue)}</span>
            </div>

            <div className="space-y-2 rounded-md border p-3">
              <div className="text-sm font-medium">সাপ্লায়ারকে এখন কত দিচ্ছেন</div>
              {payRows.map(r => (
                <div key={r.id} className="grid grid-cols-[1fr_1fr_auto] gap-2">
                  <select aria-label="মাধ্যম" className="h-10 rounded-md border bg-background px-2" value={r.method} onChange={e => setPayRows(rows => rows.map(x => x.id === r.id ? { ...x, method: e.target.value } : x))}>
                    {([['cash', 'Cash'], ['bkash', 'bKash'], ['nagad', 'Nagad'], ['rocket', 'Rocket'], ['card', 'Card'], ['bank_transfer', 'Bank']] as const).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                  <Input aria-label="টাকা" type="number" min="0" step="0.01" placeholder="0" value={r.amount} onChange={e => setPayRows(rows => rows.map(x => x.id === r.id ? { ...x, amount: e.target.value } : x))} />
                  <Button type="button" variant="ghost" size="sm" disabled={payRows.length === 1} onClick={() => setPayRows(rows => rows.filter(x => x.id !== r.id))}>মুছুন</Button>
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" onClick={() => setPayRows(rows => [...rows, { id: crypto.randomUUID(), method: 'bkash', amount: '' }])}>+ আরেকটি মাধ্যম</Button>
              {(() => { const paid = payRows.reduce((s, r) => s + (Number(r.amount) || 0), 0); const due = (totalValue ?? 0) - paid;
                return <div className="flex flex-wrap justify-between gap-2 text-sm tabular-nums"><span>দিচ্ছেন: <b>{taka(paid)}</b></span>
                  <span className={due > 0 ? 'font-semibold text-amber-700' : due < 0 ? 'text-destructive' : ''}>{due < 0 ? `মোটের চেয়ে ${taka(-due)} বেশি` : `সাপ্লায়ার বাকি: ${taka(due)}`}</span></div>; })()}
              <p className="text-xs text-muted-foreground">একই দিনে একই সাপ্লায়ারের সব প্রোডাক্ট একটা বিলে যোগ হয়। কিছু না দিলে পুরোটা বাকি থাকবে।</p>
            </div>
          </CardContent>
          <CardFooter className="flex justify-between gap-2">
            <Button type="button" variant="ghost" onClick={() => router.push('/dashboard/products')} className="min-h-[44px]">বাতিল</Button>
            <Button type="submit" disabled={saving || loadingOptions} className="min-h-[44px]">
              {saving ? 'সেভ হচ্ছে…' : mode === 'new' ? 'প্রোডাক্ট ও স্টক সেভ করুন' : 'স্টক যোগ করুন'}
            </Button>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}
