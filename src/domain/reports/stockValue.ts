// Stock value report: every product with its quantity, average purchase cost per
// unit and total value, as at the end of a date (default: now). With a start date
// it also shows how much came in and went out between the two dates.
//
// Built from the stock ledger (stock_movements, on-hand bucket): quantity is the
// sum of qty_delta and value the sum of total_cost_delta up to the date, so a
// past date gives the stock as it stood then. Average cost = value / quantity.
// Products are listed with the most recently changed (stock or details) first.

import { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;
const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const isDate = (s?: string | null) => /^\d{4}-\d{2}-\d{2}$/.test(s ?? '');

export async function stockValue(tx: Tx, companyId: string, asOf?: string | null, search?: string | null, from?: string | null) {
  const date = isDate(asOf) ? asOf! : null;
  const start = isDate(from) ? from! : null;
  const end = date ? new Date(`${date}T23:59:59.999`) : null;
  const begin = start ? new Date(`${start}T00:00:00`) : null;
  const upTo = end ? { effectiveAt: { lte: end } } : {};

  const grouped = await tx.stockMovement.groupBy({
    by: ['productId'], where: { companyId, stockBucket: 'on_hand', ...upTo },
    _sum: { qtyDelta: true, totalCostDelta: true }, _max: { effectiveAt: true },
  });
  const byProduct = new Map(grouped.map(g => [g.productId, { qty: D(g._sum.qtyDelta), value: D(g._sum.totalCostDelta), last: g._max.effectiveAt }]));

  // Stock in / out between the two dates.
  const flow = new Map<string, { inQty: Prisma.Decimal; outQty: Prisma.Decimal }>();
  if (begin) {
    const moves = await tx.stockMovement.findMany({
      where: { companyId, stockBucket: 'on_hand', effectiveAt: { gte: begin, ...(end ? { lte: end } : {}) } },
      select: { productId: true, qtyDelta: true },
    });
    for (const m of moves) {
      const f = flow.get(m.productId) ?? { inQty: D(0), outQty: D(0) };
      if (D(m.qtyDelta).gt(0)) f.inQty = f.inQty.plus(m.qtyDelta); else f.outQty = f.outQty.plus(D(m.qtyDelta).abs());
      flow.set(m.productId, f);
    }
  }

  const q = search?.trim();
  const products = await tx.product.findMany({
    where: { companyId, deletedAt: null, productType: 'standard', ...(end ? { createdAt: { lte: end } } : {}),
      ...(q ? { OR: [{ name: { contains: q } }, { code: { contains: q } }] } : {}) },
    select: { id: true, name: true, code: true, referenceCost: true, defaultPrice: true, createdAt: true, updatedAt: true,
      unit: { select: { code: true } }, category: { select: { name: true } }, brand: { select: { name: true } } },
  });

  const rows = products.map(p => {
    const s = byProduct.get(p.id) ?? { qty: D(0), value: D(0), last: null };
    const updated = end && p.updatedAt > end ? p.createdAt : p.updatedAt;
    const last = [s.last, updated].filter(Boolean).reduce((a, b) => (b! > a! ? b : a)) as Date;
    const f = flow.get(p.id);
    return {
      product_id: p.id, name: p.name, code: p.code, unit: p.unit.code,
      category: p.category?.name ?? null, brand: p.brand?.name ?? null,
      qty: s.qty.toDecimalPlaces(4).toString(), avg_cost: (s.qty.gt(0) ? s.value.div(s.qty) : D(p.referenceCost)).toFixed(2),
      value: s.value.toFixed(2), sale_price: D(p.defaultPrice).toFixed(2),
      in_qty: f ? f.inQty.toDecimalPlaces(4).toString() : null, out_qty: f ? f.outQty.toDecimalPlaces(4).toString() : null,
      last_update: last.toISOString(), qtyD: s.qty, valueD: s.value,
    };
  }).sort((a, b) => b.last_update.localeCompare(a.last_update));

  const items = rows.map(({ qtyD: _q, valueD: _v, ...r }, i) => ({ serial: i + 1, ...r }));
  return {
    as_of: date, from: start, products: items.length, in_stock: rows.filter(r => r.qtyD.gt(0)).length,
    total_qty: rows.reduce((s, r) => s.plus(r.qtyD), D(0)).toDecimalPlaces(4).toString(),
    total_value: rows.reduce((s, r) => s.plus(r.valueD), D(0)).toFixed(2), items,
  };
}
