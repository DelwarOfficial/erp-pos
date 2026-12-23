// src/app/(erp)/dashboard/products/page.tsx
// Product list with search + filter. Cursor pagination.

'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, Search, Package, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { LoadingState, ErrorState, EmptyState } from '@/components/shared/StateList';
import { apiFetch } from '@/lib/api/client';

interface ProductListItem {
  id: string;
  name: string;
  code: string;
  product_type: string;
  is_serialized: boolean;
  is_active: boolean;
  is_featured: boolean;
  reference_cost: string;
  default_price: string;
  category: { id: string; name: string; code: string };
  brand: { id: string; name: string } | null;
  unit: { id: string; name: string; code: string };
}

export default function ProductsPage() {
  const t = useTranslations('products');
  const [items, setItems] = useState<ProductListItem[]>([]);
  const [search, setSearch] = useState('');
  const [productType, setProductType] = useState<string>('all');
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (reset: boolean = false) => {
    if (reset) setLoading(true); else setLoadingMore(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (search) params.set('search', search);
      if (productType !== 'all') params.set('product_type', productType);
      params.set('is_active', 'true');
      if (!reset && cursor) params.set('cursor', cursor);
      params.set('limit', '20');
      const res = await apiFetch(`/api/v1/products?${params}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message ?? t('list.load_failed'));
      setItems(prev => reset ? data.items : [...prev, ...data.items]);
      setCursor(data.next_cursor);
      setHasMore(data.has_more);
    } catch (e) {
      const msg = e instanceof Error && !(e instanceof TypeError) ? e.message : t('list.load_failed');
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [search, productType, cursor]);

  useEffect(() => {
    setItems([]);
    setCursor(null);
    load(true);
  }, [search, productType]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Package className="h-6 w-6" aria-hidden="true" /> {t('list.title')}
          </h1>
          <p className="text-muted-foreground">{t('list.subtitle')}</p>
        </div>
        <Button className="min-h-[44px]" asChild><Link href="/dashboard/products/new"><Plus className="h-4 w-4 mr-2" aria-hidden="true" /> {t('list.new')}</Link></Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t('list.filters')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col sm:flex-row gap-3">
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
            <Input
              placeholder={t('list.search_placeholder')}
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="pl-9"
              aria-label={t('list.search_label')}
            />
          </div>
          <Select value={productType} onValueChange={setProductType}>
            <SelectTrigger className="w-full sm:w-44" aria-label={t('list.type_filter')}><SelectValue placeholder={t('field.type')} /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('list.all_types')}</SelectItem>
              <SelectItem value="standard">{t('type.standard')}</SelectItem>
              <SelectItem value="combo">{t('type.combo')}</SelectItem>
              <SelectItem value="service">{t('type.service')}</SelectItem>
              <SelectItem value="digital">{t('type.digital')}</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      {/* The list shows only search results; nothing is listed until something is searched. */}
      {search.trim() && <Card>
        <CardHeader>
          <CardTitle>{t('list.count', { count: items.length })}</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingState label={t('list.loading')} />
          ) : error ? (
            <ErrorState message={error} onRetry={() => load(true)} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<Package className="h-8 w-8 text-muted-foreground/50" />}
              message={t('list.empty')}
              action={
                <Button size="sm" variant="outline" asChild><Link href="/dashboard/products/new"><Plus className="h-4 w-4 mr-2" aria-hidden="true" /> {t('list.new')}</Link></Button>
              }
            />
          ) : (
            <div className="space-y-2">
              {items.map(p => (
                <Link
                  key={p.id}
                  href={`/dashboard/products/${p.id}`}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 border rounded-md hover:bg-muted transition-colors min-h-[44px]"
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="font-medium">{p.name}</div>
                    <Badge variant="outline" className="font-mono text-xs">{p.code}</Badge>
                    <Badge variant="secondary" className="text-xs">{t.has(`type.${p.product_type}`) ? t(`type.${p.product_type}`) : p.product_type}</Badge>
                    {p.is_serialized && <Badge variant="outline" className="text-xs">{t('badge.serialized')}</Badge>}
                    {p.is_featured && <Badge className="text-xs">{t('badge.featured')}</Badge>}
                  </div>
                  <div className="flex items-center gap-3 text-sm text-muted-foreground">
                    <span className="truncate max-w-[140px]">{p.category?.name}</span>
                    <span className="font-mono whitespace-nowrap" title={t('selling_price_short')}><span className="sr-only">{t('selling_price_short')}: </span>৳ {Number(p.default_price).toFixed(2)}</span>
                    {p.is_active
                      ? <Badge>{t('badge.active')}</Badge>
                      : <Badge variant="outline">{t('badge.inactive')}</Badge>}
                  </div>
                </Link>
              ))}
              {hasMore && (
                <Button variant="outline" className="w-full min-h-[44px]" onClick={() => load(false)} disabled={loadingMore}>
                  {loadingMore ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
                  {t('list.load_more')}
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>}
    </div>
  );
}
