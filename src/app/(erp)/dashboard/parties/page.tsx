// src/app/(erp)/dashboard/parties/page.tsx
// Customers + Suppliers management hub.

'use client';

import { useEffect, useState, useCallback } from 'react';
import { PartiesPanel } from '@/components/reports/PartiesPanel';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Plus, Users, Truck, Pencil, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { LoadingState, ErrorState, EmptyState } from '@/components/shared/StateList';
import { apiFetch } from '@/lib/api/client';

interface Customer { id: string; name: string; phone: string | null; email: string | null; credit_limit: string; is_active: boolean }
interface Supplier { id: string; name: string; phone: string | null; email: string | null; currency_code: string; payment_terms_days: number; is_active: boolean }

export default function PartiesPage() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCustomerForm, setShowCustomerForm] = useState(false);
  const [showSupplierForm, setShowSupplierForm] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cRes, sRes] = await Promise.all([
        apiFetch('/api/v1/customers?limit=50'),
        apiFetch('/api/v1/suppliers?limit=50'),
      ]);
      const [c, s] = await Promise.all([cRes.json(), sRes.json()]);
      if (!cRes.ok) throw new Error(c?.error?.message ?? 'Failed to load customers');
      if (!sRes.ok) throw new Error(s?.error?.message ?? 'Failed to load suppliers');
      setCustomers(c.items ?? []);
      setSuppliers(s.items ?? []);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Network error';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2"><Users className="h-6 w-6" /> Customers & Suppliers</h1>
        <p className="text-muted-foreground">গ্রাহক ও সাপ্লায়ার খুঁজুন, তারিখ অনুযায়ী দেখুন, PDF/Excel নিন। নিচে নতুন যোগ করা যায়।</p>
      </div>

      <PartiesPanel />

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-base"><Users className="h-5 w-5" /> Customers ({customers.length})</CardTitle>
              <CardDescription>Walk-in sales do not require a customer account.</CardDescription>
            </div>
            <Button size="icon" variant="outline" onClick={() => setShowCustomerForm(!showCustomerForm)} aria-label="Add customer" className="min-h-[40px] min-w-[40px]">
              <Plus className="h-4 w-4" />
            </Button>
          </CardHeader>
          <CardContent>
            {showCustomerForm && <CustomerForm onCreated={() => { setShowCustomerForm(false); load(); }} />}
            {loading ? (
              <LoadingState label="Loading customers…" />
            ) : error ? (
              <ErrorState message={error} onRetry={load} />
            ) : customers.length === 0 ? (
              <EmptyState message="No customers yet." />
            ) : (
              <div className="space-y-1 max-h-96 overflow-y-auto pr-1">
                {customers.map(c => (
                  <CustomerRow key={c.id} customer={c}
                    onSaved={limit => setCustomers(list => list.map(x => x.id === c.id ? { ...x, credit_limit: limit } : x))} />
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-base"><Truck className="h-5 w-5" /> Suppliers ({suppliers.length})</CardTitle>
              <CardDescription>Suppliers have a currency + payment terms.</CardDescription>
            </div>
            <Button size="icon" variant="outline" onClick={() => setShowSupplierForm(!showSupplierForm)} aria-label="Add supplier" className="min-h-[40px] min-w-[40px]">
              <Plus className="h-4 w-4" />
            </Button>
          </CardHeader>
          <CardContent>
            {showSupplierForm && <SupplierForm onCreated={() => { setShowSupplierForm(false); load(); }} />}
            {loading ? (
              <LoadingState label="Loading suppliers…" />
            ) : error ? (
              <ErrorState message={error} onRetry={load} />
            ) : suppliers.length === 0 ? (
              <EmptyState message="No suppliers yet." />
            ) : (
              <div className="space-y-1 max-h-96 overflow-y-auto pr-1">
                {suppliers.map(s => (
                  <div key={s.id} className="flex items-center justify-between p-2 border rounded text-sm gap-2">
                    <div className="min-w-0">
                      <div className="font-medium truncate">{s.name}</div>
                      <div className="text-xs text-muted-foreground truncate">{s.phone ?? s.email ?? '—'}</div>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <Badge variant="outline" className="text-xs">{s.currency_code}</Badge>
                      <div className="text-xs text-muted-foreground">{s.payment_terms_days}d terms</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

const MONEY = /^\d+(\.\d{1,2})?$/;

/** One customer, with an inline editor for the credit limit (PUT /api/v1/customers/:id). */
function CustomerRow({ customer, onSaved }: { customer: Customer; onSaved: (limit: string) => void }) {
  const t = useTranslations('parties');
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const inputId = `credit-${customer.id}`;
  const limit = Number(customer.credit_limit).toFixed(0);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = value.trim();
    if (!MONEY.test(trimmed)) { setError(t('credit_invalid')); return; }
    setSaving(true); setError(null);
    try {
      const res = await apiFetch(`/api/v1/customers/${customer.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `credit-${customer.id}-${crypto.randomUUID()}` },
        body: JSON.stringify({ credit_limit: Number(trimmed) }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) { setError(t('credit_failed', { reason: data?.error?.message ?? res.statusText })); return; }
      const saved = String(data?.credit_limit ?? trimmed);
      onSaved(saved);
      toast.success(Number(saved) === 0
        ? t('credit_saved_cash', { name: customer.name })
        : t('credit_saved', { name: customer.name, amount: Number(saved).toLocaleString('en-IN') }));
      setEditing(false);
    } catch {
      setError(t('credit_network'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="p-2 border rounded text-sm space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium truncate">{customer.name}</div>
          <div className="text-xs text-muted-foreground truncate">{customer.phone ?? customer.email ?? '—'}</div>
        </div>
        <div className="flex flex-shrink-0 items-center gap-2">
          <Badge variant="outline" className="text-xs tabular-nums" aria-label={t('credit_badge', { amount: limit })}>৳ {limit}</Badge>
          {!editing && (
            <Button type="button" size="icon" variant="ghost" className="min-h-[40px] min-w-[40px]"
              aria-label={t('credit_edit_named', { name: customer.name })} title={t('credit_edit')}
              onClick={() => { setValue(Number(customer.credit_limit).toFixed(2)); setError(null); setEditing(true); }}>
              <Pencil className="h-4 w-4" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>
      {editing && (
        <form onSubmit={save} className="space-y-2 border-t pt-2" noValidate>
          <Label htmlFor={inputId}>{t('credit_label')}</Label>
          <Input id={inputId} inputMode="decimal" autoFocus value={value} onChange={e => setValue(e.target.value)}
            aria-invalid={!!error} aria-describedby={`${inputId}-help`} className="min-h-[44px] tabular-nums" />
          <p id={`${inputId}-help`} className="text-xs text-muted-foreground">{t('credit_help')}</p>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" className="min-h-[40px]" disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" /> : null}
              {saving ? t('credit_saving') : t('credit_save')}
            </Button>
            <Button type="button" size="sm" variant="ghost" className="min-h-[40px]" disabled={saving} onClick={() => setEditing(false)}>
              {t('credit_cancel')}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

function CustomerForm({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [creditLimit, setCreditLimit] = useState('0');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiFetch('/api/v1/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `cust-${Date.now()}` },
        body: JSON.stringify({ name, phone: phone || undefined, email: email || undefined, credit_limit: Number(creditLimit) }),
      });
      const data = await res.json();
      if (!res.ok) { toast.error(data?.error?.message ?? 'Failed'); return; }
      toast.success('Customer created');
      onCreated();
    } finally { setLoading(false); }
  }

  return (
    <form onSubmit={handleSubmit} className="border rounded p-3 mb-3 space-y-3">
      <Input placeholder="Name *" value={name} onChange={e => setName(e.target.value)} required className="min-h-[40px]" />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Input placeholder="Phone" value={phone} onChange={e => setPhone(e.target.value)} className="min-h-[40px]" />
        <Input placeholder="Email" type="email" value={email} onChange={e => setEmail(e.target.value)} className="min-h-[40px]" />
      </div>
      <Input placeholder="Credit limit (BDT)" type="number" value={creditLimit} onChange={e => setCreditLimit(e.target.value)} className="min-h-[40px]" />
      <Button type="submit" size="sm" disabled={loading} className="min-h-[40px]">{loading ? 'Creating...' : 'Create'}</Button>
    </form>
  );
}

function SupplierForm({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [currency, setCurrency] = useState('BDT');
  const [termsDays, setTermsDays] = useState('0');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiFetch('/api/v1/suppliers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `sup-${Date.now()}` },
        body: JSON.stringify({ name, phone: phone || undefined, email: email || undefined, currency_code: currency, payment_terms_days: Number(termsDays) }),
      });
      const data = await res.json();
      if (!res.ok) { toast.error(data?.error?.message ?? 'Failed'); return; }
      toast.success('Supplier created');
      onCreated();
    } finally { setLoading(false); }
  }

  return (
    <form onSubmit={handleSubmit} className="border rounded p-3 mb-3 space-y-3">
      <Input placeholder="Name *" value={name} onChange={e => setName(e.target.value)} required className="min-h-[40px]" />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Input placeholder="Phone" value={phone} onChange={e => setPhone(e.target.value)} className="min-h-[40px]" />
        <Input placeholder="Email" type="email" value={email} onChange={e => setEmail(e.target.value)} className="min-h-[40px]" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <select className="border rounded px-2 py-1.5 text-sm min-h-[40px] bg-background" value={currency} onChange={e => setCurrency(e.target.value)}>
          <option value="BDT">BDT</option>
          <option value="USD">USD</option>
          <option value="EUR">EUR</option>
        </select>
        <Input placeholder="Payment terms (days)" type="number" value={termsDays} onChange={e => setTermsDays(e.target.value)} className="min-h-[40px]" />
      </div>
      <Button type="submit" size="sm" disabled={loading} className="min-h-[40px]">{loading ? 'Creating...' : 'Create'}</Button>
    </form>
  );
}
