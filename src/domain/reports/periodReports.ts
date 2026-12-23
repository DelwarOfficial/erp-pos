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
      allocations: { where: { saleId: { not: null } }, select: { allocatedAmount: true, eventId: true, sale: { select: { referenceNo: true, customerNameSnapshot: true } } } } },
    orderBy: { createdAt: 'desc' },
  });
  const collectionIds = new Set((await tx.installmentAllocation.findMany({
    where: { companyId, paymentAllocation: { paymentId: { in: payments.map(p => p.id) } } },
    select: { paymentAllocation: { select: { paymentId: true } } },
  })).map(a => a.paymentAllocation.paymentId));

  const lines = payments.map(p => ({
    payment_id: p.id, reference_no: p.referenceNo, date: iso(p.businessDate), time: p.createdAt.toISOString(),
    customer_name: p.customer?.name ?? p.allocations[0]?.sale?.customerNameSnapshot ?? 'Walk-in', customer_phone: p.customer?.phone ?? null,
    method: p.paymentMethod, amount: D(p.allocations.reduce((s, a) => s.plus(a.allocatedAmount), D(0))),
    kind: collectionIds.has(p.id) ? 'due_collection' as const : 'sale' as const,
    invoices: [...new Set(p.allocations.map(a => a.sale?.referenceNo).filter(Boolean))] as string[],
    // Payments posted together (one sale, Cash + bKash) share a business event: one receipt.
    group: p.allocations[0]?.eventId ?? p.id,
  }));
  const byGroup = new Map<string, typeof lines>();
  for (const l of lines) byGroup.set(l.group, [...(byGroup.get(l.group) ?? []), l]);
  const rows = [...byGroup.values()].map(g => {
    const methods: Record<string, Prisma.Decimal> = {};
    for (const l of g) methods[l.method] = (methods[l.method] ?? D(0)).plus(l.amount);
    const first = [...g].sort((a, b) => a.reference_no.localeCompare(b.reference_no))[0];
    return {
      payment_id: first.payment_id, reference_no: first.reference_no, date: first.date, time: first.time,
      customer_name: first.customer_name, customer_phone: first.customer_phone,
      methods: Object.entries(methods).map(([method, v]) => ({ method, amount: money(v) })),
      method: Object.keys(methods).join('+'),
      amount: money(g.reduce((s, l) => s.plus(l.amount), D(0))),
      kind: g.some(l => l.kind === 'due_collection') ? 'due_collection' as const : 'sale' as const,
      invoices: [...new Set(g.flatMap(l => l.invoices))],
    };
  }).sort((a, b) => b.time.localeCompare(a.time));
  const filtered = rows.filter(r => filter === 'sale' ? r.kind === 'sale' : filter === 'due_collection' ? r.kind === 'due_collection' : true);
  const total = (list: typeof rows) => money(list.reduce((s, r) => s.plus(r.amount), D(0)));
  const byMethod: Record<string, string> = {};
  for (const r of filtered) for (const m of r.methods) byMethod[m.method] = money(D(byMethod[m.method] ?? 0).plus(m.amount));
  return {
    from: range.from, to: range.to, filter,
    totals: { payments: filtered.length, total: total(filtered),
      from_sales: total(rows.filter(r => r.kind === 'sale')), due_collected: total(rows.filter(r => r.kind === 'due_collection')), by_method: byMethod },
    items: filtered,
  };
}

/**
 * One report for a period: summary (sales, paid at sale, due sold, due collected,
 * still due), products by quantity sold, customers by amount bought, the due sales,
 * and the due collections.
 */
export async function salesAnalysis(tx: Tx, companyId: string, from?: string | null, to?: string | null) {
  const range = dayRange(from, to);
  const [sales, pays] = await Promise.all([salesPeriod(tx, companyId, from, to, 'all'), paymentsPeriod(tx, companyId, from, to, 'all')]);
  const items = await tx.saleItem.findMany({
    where: { companyId, sale: { saleStatus: { in: ['completed', 'partially_returned'] }, businessDate: { gte: range.start, lte: range.end } } },
    select: { productId: true, productNameSnapshot: true, productCodeSnapshot: true, qty: true, lineTotal: true, unitCostSnapshot: true, saleId: true },
  });
  const prod = new Map<string, { name: string; code: string; qty: Prisma.Decimal; amount: Prisma.Decimal; cost: Prisma.Decimal; sales: Set<string> }>();
  for (const i of items) {
    const p = prod.get(i.productId) ?? { name: i.productNameSnapshot, code: i.productCodeSnapshot, qty: D(0), amount: D(0), cost: D(0), sales: new Set<string>() };
    p.qty = p.qty.plus(i.qty); p.amount = p.amount.plus(i.lineTotal); p.cost = p.cost.plus(D(i.unitCostSnapshot).mul(i.qty)); p.sales.add(i.saleId);
    prod.set(i.productId, p);
  }
  const products = [...prod.entries()].map(([id, p]) => ({ product_id: id, name: p.name, code: p.code, qty: p.qty.toDecimalPlaces(4).toString(),
    sales: p.sales.size, amount: money(p.amount), profit: money(p.amount.minus(p.cost)) }))
    .sort((a, b) => Number(b.qty) - Number(a.qty) || Number(b.amount) - Number(a.amount));

  const cust = new Map<string, { name: string; phone: string | null; sales: number; total: Prisma.Decimal; paid: Prisma.Decimal; due: Prisma.Decimal; dueNow: Prisma.Decimal }>();
  for (const s of sales.items) {
    const key = `${s.customer_name}|${s.customer_phone ?? ''}`;
    const c = cust.get(key) ?? { name: s.customer_name, phone: s.customer_phone, sales: 0, total: D(0), paid: D(0), due: D(0), dueNow: D(0) };
    c.sales++; c.total = c.total.plus(s.total); c.paid = c.paid.plus(s.paid_at_sale); c.due = c.due.plus(s.due_at_sale); c.dueNow = c.dueNow.plus(s.due_now);
    cust.set(key, c);
  }
  const customers = [...cust.values()].map(c => ({ name: c.name, phone: c.phone, sales: c.sales, total: money(c.total), paid: money(c.paid), due_at_sale: money(c.due), due_now: money(c.dueNow) }))
    .sort((a, b) => Number(b.total) - Number(a.total));

  const dueSales = sales.items.filter(s => s.kind !== 'paid');
  const collections = pays.items.filter(p => p.kind === 'due_collection');
  return {
    from: range.from, to: range.to,
    summary: {
      sales: sales.totals.sales, total: sales.totals.total, paid_at_sale: sales.totals.paid_at_sale,
      due_sold: sales.totals.due_at_sale, due_sales: dueSales.length, due_still_open: sales.totals.due_now,
      due_collected: pays.totals.due_collected, collections: collections.length,
      customers: customers.filter(c => c.name !== 'Walk-in').length, products: products.length,
      units: products.reduce((s, p) => s + Number(p.qty), 0), profit: money(products.reduce((s, p) => s.plus(p.profit), D(0))),
      by_method: pays.totals.by_method,
    },
    products, customers, due_sales: dueSales, collections,
  };
}
