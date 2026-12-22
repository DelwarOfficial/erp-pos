// Stock value report: every product with its quantity, average purchase cost per
// unit and total value, now or as at the end of any past date.
//
// Built from the stock ledger (stock_movements, on-hand bucket): quantity is the
// sum of qty_delta and value the sum of total_cost_delta up to the date, so a
// past date gives the stock as it stood then. Average cost = value / quantity.

import { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;
const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);

export async function stockValue(tx: Tx, companyId: string, asOf?: string | null, search?: string | null) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(asOf ?? '') ? asOf! : null;
  const end = date ? new Date(`${date}T23:59:59.999`) : null;
  const grouped = await tx.stockMovement.groupBy({
    by: ['productId'],
    where: { companyId, stockBucket: 'on_hand', ...(end ? { effectiveAt: { lte: end } } : {}) },
    _sum: { qtyDelta: true, totalCostDelta: true },
  });
  const byProduct = new Map(grouped.map(g => [g.productId, { qty: D(g._sum.qtyDelta), value: D(g._sum.totalCostDelta) }]));
  const q = search?.trim();
  const products = await tx.product.findMany({
    where: { companyId, deletedAt: null, productType: 'standard', ...(q ? { OR: [{ name: { contains: q } }, { code: { contains: q } }] } : {}) },
    select: { id: true, name: true, code: true, referenceCost: true, defaultPrice: true, unit: { select: { code: true } }, category: { select: { name: true } }, brand: { select: { name: true } } },
    orderBy: { createdAt: 'asc' },
  });
  let totalQty = D(0); let totalValue = D(0);
  const items = products.map((p, i) => {
    const s = byProduct.get(p.id) ?? { qty: D(0), value: D(0) };
    const avg = s.qty.gt(0) ? s.value.div(s.qty) : D(p.referenceCost);
    totalQty = totalQty.plus(s.qty); totalValue = totalValue.plus(s.value);
    return {
      serial: i + 1, product_id: p.id, name: p.name, code: p.code, unit: p.unit.code,
      category: p.category?.name ?? null, brand: p.brand?.name ?? null,
      qty: s.qty.toDecimalPlaces(4).toString(), avg_cost: avg.toFixed(2), value: s.value.toFixed(2), sale_price: D(p.defaultPrice).toFixed(2),
    };
  });
  return {
    as_of: date, products: items.length, in_stock: items.filter(i => Number(i.qty) > 0).length,
    total_qty: totalQty.toDecimalPlaces(4).toString(), total_value: totalValue.toFixed(2), items,
  };
}
