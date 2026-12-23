// Customers and suppliers for a period: who was added in the range ("new"), or who
// did business in it ("active": a customer with a sale, a supplier with a bill).
// Searchable by name or mobile. Dates are server-local days.

import { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;
const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const isDate = (s?: string | null) => /^\d{4}-\d{2}-\d{2}$/.test(s ?? '');

export async function partiesReport(tx: Tx, companyId: string, opts: { kind: string; mode: string; from?: string | null; to?: string | null; search?: string | null }) {
  const start = isDate(opts.from) ? new Date(`${opts.from}T00:00:00`) : null;
  const end = isDate(opts.to) ? new Date(`${opts.to}T23:59:59.999`) : null;
  const range = start || end ? { ...(start ? { gte: start } : {}), ...(end ? { lte: end } : {}) } : undefined;
  const q = opts.search?.trim();
  const textMatch = q ? { OR: [{ name: { contains: q } }, { phone: { contains: q } }] } : {};
  const active = opts.mode === 'active';

  if (opts.kind === 'suppliers') {
    const bills = await tx.supplierBill.findMany({ where: { companyId, ...(range ? { billDate: range } : {}) }, select: { supplierId: true, total: true, billDate: true, payments: { select: { amount: true } } } });
    const sums = new Map<string, { count: number; total: Prisma.Decimal; due: Prisma.Decimal; last: Date }>();
    for (const b of bills) {
      const s = sums.get(b.supplierId) ?? { count: 0, total: D(0), due: D(0), last: b.billDate };
      s.count++; s.total = s.total.plus(b.total); s.due = s.due.plus(D(b.total).minus(b.payments.reduce((x, p) => x.plus(p.amount), D(0))));
      if (b.billDate > s.last) s.last = b.billDate; sums.set(b.supplierId, s);
    }
    const rows = await tx.supplier.findMany({
      where: { companyId, deletedAt: null, ...textMatch, ...(active ? { id: { in: [...sums.keys()] } } : range ? { createdAt: range } : {}) },
      select: { id: true, name: true, phone: true, address: true, createdAt: true }, orderBy: { createdAt: 'desc' },
    });
    return { kind: 'suppliers', mode: opts.mode, count: rows.length, items: rows.map((r, i) => {
      const s = sums.get(r.id);
      return { serial: i + 1, id: r.id, name: r.name, phone: r.phone, address: r.address, added: iso(r.createdAt),
        activity_count: s?.count ?? 0, activity_total: (s?.total ?? D(0)).toFixed(2), due: (s?.due ?? D(0)).toFixed(2), last_activity: s ? iso(s.last) : null };
    }) };
  }

  const sales = await tx.sale.findMany({ where: { companyId, customerId: { not: null }, saleStatus: { in: ['completed', 'partially_returned'] }, ...(range ? { businessDate: range } : {}) }, select: { customerId: true, grandTotal: true, businessDate: true } });
  const sums = new Map<string, { count: number; total: Prisma.Decimal; last: Date }>();
  for (const s of sales) {
    const x = sums.get(s.customerId!) ?? { count: 0, total: D(0), last: s.businessDate };
    x.count++; x.total = x.total.plus(s.grandTotal); if (s.businessDate > x.last) x.last = s.businessDate; sums.set(s.customerId!, x);
  }
  const rows = await tx.customer.findMany({
    where: { companyId, deletedAt: null, ...textMatch, ...(active ? { id: { in: [...sums.keys()] } } : range ? { createdAt: range } : {}) },
    select: { id: true, name: true, phone: true, address: true, createdAt: true }, orderBy: { createdAt: 'desc' },
  });
  return { kind: 'customers', mode: opts.mode, count: rows.length, items: rows.map((r, i) => {
    const s = sums.get(r.id);
    return { serial: i + 1, id: r.id, name: r.name, phone: r.phone, address: r.address, added: iso(r.createdAt),
      activity_count: s?.count ?? 0, activity_total: (s?.total ?? D(0)).toFixed(2), due: null as string | null, last_activity: s ? iso(s.last) : null };
  }) };
}

/** Every sale to one customer (newest first) with paid and still-due amounts; or every bill from one supplier. */
export async function partyHistory(tx: Tx, companyId: string, kind: string, id: string) {
  if (kind === 'suppliers') {
    const bills = await tx.supplierBill.findMany({ where: { companyId, supplierId: id }, orderBy: { billDate: 'desc' },
      select: { id: true, billNo: true, billDate: true, total: true, items: { select: { productName: true, qty: true } }, payments: { select: { amount: true } } } });
    return bills.map(b => { const paid = b.payments.reduce((s, p) => s.plus(p.amount), D(0));
      return { id: b.id, ref: b.billNo, date: iso(b.billDate), items: b.items.map(i => `${i.productName} × ${D(i.qty).toNumber()}`).join(', '),
        total: D(b.total).toFixed(2), paid: paid.toFixed(2), due: D(b.total).minus(paid).toFixed(2) }; });
  }
  const sales = await tx.sale.findMany({ where: { companyId, customerId: id, saleStatus: { in: ['completed', 'partially_returned'] } }, orderBy: { businessDate: 'desc' },
    select: { id: true, referenceNo: true, businessDate: true, grandTotal: true, items: { select: { productNameSnapshot: true, qty: true } },
      payments: { where: { payment: { paymentStatus: 'posted' } }, select: { allocatedAmount: true } } } });
  return sales.map(s => { const paid = s.payments.reduce((x, p) => x.plus(p.allocatedAmount), D(0));
    return { id: s.id, ref: s.referenceNo, date: iso(s.businessDate), items: s.items.map(i => `${i.productNameSnapshot} × ${D(i.qty).toNumber()}`).join(', '),
      total: D(s.grandTotal).toFixed(2), paid: paid.toFixed(2), due: Prisma.Decimal.max(D(s.grandTotal).minus(paid), 0).toFixed(2) }; });
}
