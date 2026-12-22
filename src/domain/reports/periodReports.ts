// Period reports for the Sales History and Payments pages.
//
// Sales: each sale in the range with what was paid at the counter and what went
// on due. "Paid at sale" excludes dues collected later — those are payments, and
// show on the Payments report. The amount put on due at the sale is the sum of
// its instalments (moving a shortfall between instalments keeps that sum).
//
// Payments: every posted incoming payment against sales in the range, split into
// money taken at a new sale and dues collected later (a collection is the one
// that is applied to instalments).

import { Prisma } from '@prisma/client';
import { installmentBalances } from '@/domain/receivables/balances';

type Tx = Prisma.TransactionClient;
const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const money = (v: Prisma.Decimal.Value) => D(v).toFixed(2);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** [from 00:00, to 23:59:59.999] in server local time; defaults to today. */
export function dayRange(from?: string | null, to?: string | null) {
  const today = iso(new Date());
  const f = /^\d{4}-\d{2}-\d{2}$/.test(from ?? '') ? from! : today;
  const t = /^\d{4}-\d{2}-\d{2}$/.test(to ?? '') ? to! : f;
  const [a, b] = f <= t ? [f, t] : [t, f];
  return { from: a, to: b, start: new Date(`${a}T00:00:00`), end: new Date(`${b}T23:59:59.999`) };
}

export async function salesPeriod(tx: Tx, companyId: string, from?: string | null, to?: string | null, filter: string = 'all') {
  const range = dayRange(from, to);
  const sales = await tx.sale.findMany({
    where: { companyId, saleStatus: { in: ['completed', 'partially_returned'] }, businessDate: { gte: range.start, lte: range.end } },
    select: { id: true, referenceNo: true, businessDate: true, grandTotal: true, customerNameSnapshot: true,
      customer: { select: { name: true, phone: true } },
      installments: { where: { status: 'scheduled' }, select: { amount: true, installmentNo: true } } },
    orderBy: { businessDate: 'desc' },
  });
  const balances = sales.length ? await installmentBalances(tx, companyId, { saleIds: sales.map(s => s.id) }) : [];
  const dueNow = new Map<string, Prisma.Decimal>();
  for (const b of balances) dueNow.set(b.saleId, (dueNow.get(b.saleId) ?? D(0)).plus(b.outstanding));

  const rows = sales.map(s => {
    const dueAtSale = s.installments.reduce((sum, i) => sum.plus(i.amount), D(0));
    const paidAtSale = D(s.grandTotal).minus(dueAtSale);
    return {
      sale_id: s.id, invoice_no: s.referenceNo, date: iso(s.businessDate),
      customer_name: s.customer?.name ?? s.customerNameSnapshot ?? 'Walk-in', customer_phone: s.customer?.phone ?? null,
      total: money(s.grandTotal), paid_at_sale: money(paidAtSale), due_at_sale: money(dueAtSale),
      due_now: money(dueNow.get(s.id) ?? 0),
      kind: dueAtSale.gt(0) ? (s.installments.length > 1 ? 'instalment' : 'one_time') : 'paid',
    };
  });
  const filtered = rows.filter(r => filter === 'paid' ? r.kind === 'paid' : filter === 'due' ? r.kind !== 'paid' : true);
  const sum = (k: 'total' | 'paid_at_sale' | 'due_at_sale' | 'due_now') => money(filtered.reduce((s, r) => s.plus(r[k]), D(0)));
  return {
    from: range.from, to: range.to, filter,
    totals: { sales: filtered.length, total: sum('total'), paid_at_sale: sum('paid_at_sale'), due_at_sale: sum('due_at_sale'), due_now: sum('due_now'),
      paid_sales: rows.filter(r => r.kind === 'paid').length, due_sales: rows.filter(r => r.kind !== 'paid').length },
    items: filtered,
  };
}

export async function paymentsPeriod(tx: Tx, companyId: string, from?: string | null, to?: string | null, filter: string = 'all') {
  const range = dayRange(from, to);
  const payments = await tx.payment.findMany({
    where: { companyId, direction: 'incoming', paymentStatus: 'posted', businessDate: { gte: range.start, lte: range.end },
      allocations: { some: { saleId: { not: null } } } },
    select: { id: true, referenceNo: true, businessDate: true, amount: true, paymentMethod: true, createdAt: true,
      customer: { select: { name: true, phone: true } },
      allocations: { where: { saleId: { not: null } }, select: { allocatedAmount: true, sale: { select: { referenceNo: true, customerNameSnapshot: true } } } } },
    orderBy: { createdAt: 'desc' },
  });
  const collectionIds = new Set((await tx.installmentAllocation.findMany({
    where: { companyId, paymentAllocation: { paymentId: { in: payments.map(p => p.id) } } },
    select: { paymentAllocation: { select: { paymentId: true } } },
  })).map(a => a.paymentAllocation.paymentId));

  const rows = payments.map(p => ({
    payment_id: p.id, reference_no: p.referenceNo, date: iso(p.businessDate), time: p.createdAt.toISOString(),
    customer_name: p.customer?.name ?? p.allocations[0]?.sale?.customerNameSnapshot ?? 'Walk-in', customer_phone: p.customer?.phone ?? null,
    method: p.paymentMethod, amount: money(p.allocations.reduce((s, a) => s.plus(a.allocatedAmount), D(0))),
    kind: collectionIds.has(p.id) ? 'due_collection' as const : 'sale' as const,
    invoices: [...new Set(p.allocations.map(a => a.sale?.referenceNo).filter(Boolean))] as string[],
  }));
  const filtered = rows.filter(r => filter === 'sale' ? r.kind === 'sale' : filter === 'due_collection' ? r.kind === 'due_collection' : true);
  const total = (list: typeof rows) => money(list.reduce((s, r) => s.plus(r.amount), D(0)));
  const byMethod: Record<string, string> = {};
  for (const r of filtered) byMethod[r.method] = money(D(byMethod[r.method] ?? 0).plus(r.amount));
  return {
    from: range.from, to: range.to, filter,
    totals: { payments: filtered.length, total: total(filtered),
      from_sales: total(rows.filter(r => r.kind === 'sale')), due_collected: total(rows.filter(r => r.kind === 'due_collection')), by_method: byMethod },
    items: filtered,
  };
}
