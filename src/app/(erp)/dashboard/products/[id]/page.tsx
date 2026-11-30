// src/app/(erp)/dashboard/products/[id]/page.tsx
// Product detail: show info, barcodes, activate button.

'use client';

import { useEffect, useState, use } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { ArrowLeft, QrCode, CheckCircle2, Loader2, Pencil } from 'lucide-react';
import { apiFetch } from '@/lib/api/client';
import { LoadingState, ErrorState, EmptyState } from '@/components/shared/StateList';

interface Product {
  id: string;
  name: string;
  code: string;
  product_type: string;
  is_serialized: boolean;
  track_batches: boolean;
  is_active: boolean;
  is_featured: boolean;
  reference_cost: string;
  default_price: string;
  alert_quantity: string;
  warranty_period_months: number | null;
  short_description: string | null;
  description: string | null;
  category: { id: string; name: string; code: string };
  brand: { id: string; name: string } | null;
  unit: { id: string; name: string; code: string };
}

interface Barcode {
  id: string;
  code: string;
  symbology: string;
  is_primary: boolean;
  package_quantity: string;
}

export default function ProductDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const t = useTranslations('products');
  const [product, setProduct] = useState<Product | null>(null);
  const [barcodes, setBarcodes] = useState<Barcode[]>([]);
  const [activating, setActivating] = useState(false);
  const [newBarcode, setNewBarcode] = useState({ code: '', symbology: 'CODE128', is_primary: false });
  const [addingBarcode, setAddingBarcode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [barcodeError, setBarcodeError] = useState<string | null>(null);
  const [barcodesLoading, setBarcodesLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setLoadError(null); setBarcodeError(null); setBarcodesLoading(true);
    // Fetch product (we use the list endpoint with id filter — no detail endpoint yet)
    apiFetch(`/api/v1/products?limit=200`)
      .then(async response => {
        if (!response.ok) throw new Error(t('detail.load_failed'));
        return response.json();
      })
      .then(d => {
        if (cancelled) return;
        const p = d.items?.find((x: Product) => x.id === id);
        setProduct(p ?? null);
      })
      .catch(() => { if (!cancelled) setLoadError(t('detail.load_failed')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    apiFetch(`/api/v1/products/${id}/barcodes`)
      .then(async response => {
        if (!response.ok) throw new Error(t('detail.barcodes_failed'));
        return response.json();
      })
      .then(d => { if (!cancelled) setBarcodes(d.items ?? []); })
      .catch(() => { if (!cancelled) setBarcodeError(t('detail.barcodes_failed')); })
      .finally(() => { if (!cancelled) setBarcodesLoading(false); });
    return () => { cancelled = true; };
  }, [id, attempt, t]);

  async function handleActivate() {
    setActivating(true);
    try {
      const idempotencyKey = `activate-${id}-${Date.now()}`;
      const res = await apiFetch(`/api/v1/products/${id}/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error?.message ?? t('detail.activate_failed'));
        if (data?.error?.details?.errors) {
          console.error('Validation errors:', data.error.details.errors);
        }
        return;
      }
      toast.success(t('detail.activated'));
      setProduct(p => p ? { ...p, is_active: true } : p);
    } catch {
      toast.error(t('detail.unconfirmed'));
    } finally {
      setActivating(false);
    }
  }

  async function handleAddBarcode(e: React.FormEvent) {
    e.preventDefault();
    setAddingBarcode(true);
    try {
      const idempotencyKey = `barcode-${id}-${Date.now()}`;
      const res = await apiFetch(`/api/v1/products/${id}/barcodes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
          ...(newBarcode.symbology === 'QR' ? {} : { code: newBarcode.code }),
          symbology: newBarcode.symbology,
          is_primary: newBarcode.is_primary,
          package_quantity: 1,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error?.message ?? t('detail.barcode_failed'));
        return;
      }
      setBarcodes(prev => [...prev, data]);
      setNewBarcode({ code: '', symbology: 'CODE128', is_primary: false });
      toast.success(t('detail.barcode_added'));
    } catch {
      toast.error(t('detail.unconfirmed'));
    } finally {
      setAddingBarcode(false);
    }
  }

  if (loading) return <LoadingState label={t('detail.loading')} />;
  if (loadError) return <ErrorState message={loadError} onRetry={() => setAttempt(value => value + 1)} />;
  if (!product) return <EmptyState message={t('detail.not_found')}
    action={<Button variant="outline" onClick={() => router.push('/dashboard/products')}>{t('back')}</Button>} />;

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <Button variant="ghost" size="sm" onClick={() => router.push('/dashboard/products')}>
        <ArrowLeft className="h-4 w-4 mr-2" aria-hidden="true" /> {t('back')}
      </Button>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">{product.name}</h1>
          <div className="flex flex-wrap items-center gap-2 mt-1">
            <Badge variant="outline" className="font-mono">{product.code}</Badge>
            <Badge variant="secondary">{t.has(`type.${product.product_type}`) ? t(`type.${product.product_type}`) : product.product_type}</Badge>
            {product.is_serialized && <Badge variant="outline">{t('badge.serialized')}</Badge>}
            {product.is_featured && <Badge>{t('badge.featured')}</Badge>}
            {product.is_active
              ? <Badge><CheckCircle2 className="h-3 w-3 mr-1" aria-hidden="true" />{t('badge.active')}</Badge>
              : <Badge variant="outline">{t('badge.inactive')}</Badge>}
          </div>
        </div>
        {!product.is_active && (
          <Button onClick={handleActivate} disabled={activating}>
            {activating ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
            {t('detail.activate')}
          </Button>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">{t('detail.details')}</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <Row label={t('field.category')} value={`${product.category?.name} (${product.category?.code})`} />
            <Row label={t('field.brand')} value={product.brand?.name ?? '—'} />
            <Row label={t('field.unit')} value={`${product.unit?.name} (${product.unit?.code})`} />
            <PriceRow product={product} onSaved={price => setProduct(p => p ? { ...p, default_price: price } : p)} />
            <Row label={t('purchase_price_short')} value={`৳ ${Number(product.reference_cost).toFixed(6)}`} />
            <Row label={t('quantity')} value={product.alert_quantity} />
            <Row label={t('field.warranty')} value={product.warranty_period_months ? t('warranty_months', { count: product.warranty_period_months }) : '—'} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('detail.barcodes')}</CardTitle>
            <CardDescription>{t('detail.barcodes_help')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {barcodesLoading ? <LoadingState label={t('detail.barcodes_loading')} /> : barcodeError ? <ErrorState message={barcodeError} onRetry={() => setAttempt(value => value + 1)} /> : barcodes.length === 0 ? (
              <div className="text-sm text-muted-foreground">{t('detail.no_barcodes')}</div>
            ) : (
              <div className="space-y-1">
                {barcodes.map(b => (
                  <div key={b.id} className="flex items-center justify-between text-sm border-b pb-1">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="text-xs">{b.symbology}</Badge>
                      <code className="text-xs break-all">{b.code.slice(0, 60)}{b.code.length > 60 ? '...' : ''}</code>
                    </div>
                    {b.is_primary && <Badge>{t('detail.primary')}</Badge>}
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={handleAddBarcode} className="space-y-2 pt-2 border-t">
              <div className="grid grid-cols-2 gap-2">
                <Select value={newBarcode.symbology} onValueChange={v => setNewBarcode({ ...newBarcode, symbology: v })}>
                  <SelectTrigger aria-label={t('detail.barcode_format')}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="CODE128">CODE128</SelectItem>
                    <SelectItem value="CODE39">CODE39</SelectItem>
                    <SelectItem value="EAN13">EAN13</SelectItem>
                    <SelectItem value="EAN8">EAN8</SelectItem>
                    <SelectItem value="UPCA">UPC-A</SelectItem>
                    <SelectItem value="QR"><QrCode className="h-3 w-3 inline mr-1" aria-hidden="true" />{t('detail.qr_signed')}</SelectItem>
                  </SelectContent>
                </Select>
                {newBarcode.symbology !== 'QR' && (
                  <Input
                    aria-label={t('detail.barcode_value')}
                    placeholder={t('detail.barcode_value')}
                    value={newBarcode.code}
                    onChange={e => setNewBarcode({ ...newBarcode, code: e.target.value })}
                    required
                  />
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="primary"
                  checked={newBarcode.is_primary}
                  onChange={e => setNewBarcode({ ...newBarcode, is_primary: e.target.checked })}
                />
                <Label htmlFor="primary" className="text-sm">{t('detail.mark_primary')}</Label>
              </div>
              <Button type="submit" size="sm" disabled={addingBarcode}>
                {addingBarcode ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
                {t('detail.add_barcode')}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

const MONEY = /^\d+(\.\d{1,2})?$/;

/** The selling price, with an inline editor. Saves through PUT /api/v1/products/:id. */
function PriceRow({ product, onSaved }: { product: Product; onSaved: (price: string) => void }) {
  const t = useTranslations('products');
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const current = `৳ ${Number(product.default_price).toFixed(2)}`;

  if (!editing) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <span className="text-muted-foreground">{t('selling_price_short')}</span>
        <span className="flex items-center gap-2">
          <span className="font-medium tabular-nums">{current}</span>
          <Button type="button" variant="outline" size="sm" className="min-h-[40px]"
            aria-label={t('detail.price_edit_named', { name: product.name })}
            onClick={() => { setValue(Number(product.default_price).toFixed(2)); setError(null); setEditing(true); }}>
            <Pencil className="h-4 w-4 mr-1" aria-hidden="true" />{t('detail.price_edit')}
          </Button>
        </span>
      </div>
    );
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = value.trim();
    if (!MONEY.test(trimmed)) { setError(t('detail.price_invalid')); return; }
    setSaving(true); setError(null);
    try {
      const res = await apiFetch(`/api/v1/products/${product.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `price-${product.id}-${crypto.randomUUID()}` },
        body: JSON.stringify({ default_price: Number(trimmed) }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) { setError(t('detail.price_failed', { reason: data?.error?.message ?? res.statusText })); return; }
      const saved = String(data?.default_price ?? trimmed);
      onSaved(saved);
      toast.success(t('detail.price_saved', { amount: Number(saved).toFixed(2) }));
      setEditing(false);
    } catch {
      setError(t('detail.price_network'));
    } finally {
      setSaving(false);
    }
  }

  const zero = MONEY.test(value.trim()) && Number(value) === 0;
  return (
    <form onSubmit={save} className="space-y-2 rounded-md border p-3" noValidate>
      <Label htmlFor="product-price">{t('detail.price_label')}</Label>
      <Input id="product-price" inputMode="decimal" autoFocus value={value} onChange={e => setValue(e.target.value)}
        aria-invalid={!!error} aria-describedby="product-price-help" className="min-h-[44px] tabular-nums" />
      <p id="product-price-help" className="text-xs text-muted-foreground">{t('detail.price_help')}</p>
      {zero && <p className="text-xs text-amber-700 dark:text-amber-400">{t('detail.price_zero')}</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" className="min-h-[40px]" disabled={saving}>
          {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" /> : null}
          {saving ? t('detail.price_saving') : t('detail.price_save')}
        </Button>
        <Button type="button" size="sm" variant="ghost" className="min-h-[40px]" disabled={saving} onClick={() => setEditing(false)}>
          {t('detail.price_cancel')}
        </Button>
      </div>
    </form>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words font-medium">{value}</span>
    </div>
  );
}
