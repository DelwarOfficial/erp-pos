// Supplier bills (সাপ্লায়ারের বিল): goods taken from a supplier at the counter.
//
// Every stock-in names a supplier. All stock-ins from one supplier on one day go
// on one bill. Money paid at stock-in, and later "due payments", are recorded
// against a bill; what is left is owed to the supplier (supplier due).
//
// These records keep the shop's own supplier ledger. They do not post journal
// entries: counter stock-in already posts its value against opening balance
// equity (src/app/api/v1/products/stock-in/route.ts), not accounts payable.

import { Prisma } from '@prisma/client';
import { DomainError } from '@/lib/errors/codes';

type Tx = Prisma.TransactionClient;
const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const money = (v: Prisma.Decimal.Value) => D(v).toFixed(2);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const SUPPLIER_PAY_METHODS = ['cash', 'bkash', 'nagad', 'rocket', 'card', 'bank_transfer'] as const;

/** The financial account a method's money comes from. */
async function accountFor(tx: Tx, companyId: string, method: string) {
  const want = method === 'cash' ? 'cash' : ['bkash', 'nagad', 'rocket'].includes(method) ? 'mobile_wallet' : 'bank';
  const acc = await tx.financialAccount.findFirst({ where: { companyId, accountType: want, isActive: true }, select: { id: true } });
  return acc?.id ?? null;
}

/** Find or create the supplier: an existing id, or a new name (with phone / address). */
export async function resolveSupplier(tx: Tx, companyId: string, input: { supplier_id?: string; new_supplier?: { name: string; phone?: string; address?: string } }) {
  if (input.supplier_id) {
    const s = await tx.supplier.findFirst({ where: { id: input.supplier_id, companyId, deletedAt: null }, select: { id: true, name: true } });
    if (!s) throw new DomainError('VALIDATION_FAILED', 'সাপ্লায়ার পাওয়া যায়নি', {}, 404);
    return s;
  }
  const n = input.new_supplier;
  if (!n?.name?.trim()) throw new DomainError('VALIDATION_FAILED', 'সাপ্লায়ার বাছাই করুন বা নতুন সাপ্লায়ারের নাম দিন', {}, 400);
  const phone = n.phone?.trim() || null;
  // Same mobile = same supplier; with no mobile, the same name is (bulk import names suppliers only).
  const existing = phone
    ? await tx.supplier.findFirst({ where: { companyId, phone, deletedAt: null }, select: { id: true, name: true } })
    : await tx.supplier.findFirst({ where: { companyId, name: n.name.trim(), deletedAt: null }, select: { id: true, name: true } });
  if (existing) return existing;
  return tx.supplier.create({ data: { companyId, name: n.name.trim(), phone, address: n.address?.trim() || null }, select: { id: true, name: true } });
}

/** Add a stock-in line to the supplier's bill for that day, and record any money paid now. */
export async function addToSupplierBill(tx: Tx, input: {
  companyId: string; supplierId: string; branchId: string | null; date: Date; userId: string;
  product: { id: string; name: string; code: string }; qty: number; unitCost: number;
  paid?: { amount: number; method: string }[];
}) {
  const day = new Date(`${iso(input.date)}T00:00:00`);
  let bill = await tx.supplierBill.findFirst({ where: { companyId: input.companyId, supplierId: input.supplierId, billDate: day } });
  if (!bill) {
    const count = await tx.supplierBill.count({ where: { companyId: input.companyId } });
    bill = await tx.supplierBill.create({ data: {
      companyId: input.companyId, supplierId: input.supplierId, branchId: input.branchId, billDate: day,
      billNo: `SB-${iso(day).replace(/-/g, '')}-${String(count + 1).padStart(4, '0')}`, total: 0, createdBy: input.userId,
    } });
  }
  const line = D(input.qty).mul(input.unitCost).toDecimalPlaces(2);
  await tx.supplierBillItem.create({ data: {
    companyId: input.companyId, billId: bill.id, productId: input.product.id, productName: input.product.name, productCode: input.product.code,
    qty: input.qty, unitCost: input.unitCost, lineTotal: line,
  } });
  await tx.supplierBill.update({ where: { id: bill.id }, data: { total: D(bill.total).plus(line) } });
  for (const p of input.paid ?? []) {
    if (!(p.amount > 0)) continue;
    await recordPayment(tx, { companyId: input.companyId, billId: bill.id, supplierId: input.supplierId, amount: p.amount, method: p.method, userId: input.userId, at: input.date, note: 'স্টক যোগের সময়' });
  }
  return billSummary(tx, input.companyId, bill.id);
}

async function recordPayment(tx: Tx, p: { companyId: string; billId: string; supplierId: string; amount: number; method: string; userId: string; at?: Date; note?: string }) {
  if (!SUPPLIER_PAY_METHODS.includes(p.method as never)) throw new DomainError('VALIDATION_FAILED', 'পেমেন্টের মাধ্যম সঠিক নয়', {}, 400);
  await tx.supplierPayment.create({ data: {
    companyId: p.companyId, billId: p.billId, supplierId: p.supplierId, amount: D(p.amount).toDecimalPlaces(2), method: p.method,
    financialAccountId: await accountFor(tx, p.companyId, p.method), paidAt: p.at ?? new Date(), note: p.note ?? null, createdBy: p.userId,
  } });
}

async function billSummary(tx: Tx, companyId: string, billId: string) {
  const bill = await tx.supplierBill.findFirstOrThrow({ where: { id: billId, companyId }, include: { items: true, payments: true } });
  const paid = bill.payments.reduce((s, p) => s.plus(p.amount), D(0));
  return { bill_id: bill.id, bill_no: bill.billNo, total: money(bill.total), paid: money(paid), due: money(D(bill.total).minus(paid)) };
}

/** What the shop owes one supplier now (all bills). */
export async function supplierDue(tx: Tx, companyId: string, supplierId: string) {
  const [bills, pays] = await Promise.all([
    tx.supplierBill.aggregate({ where: { companyId, supplierId }, _sum: { total: true } }),
    tx.supplierPayment.aggregate({ where: { companyId, supplierId }, _sum: { amount: true } }),
  ]);
  return money(D(bills._sum.total).minus(D(pays._sum.amount)));
}

/** All supplier bills, latest first, with paid / due; `dueOnly` keeps those still owed. */
export async function listSupplierBills(tx: Tx, companyId: string, opts: { search?: string | null; dueOnly?: boolean; supplierId?: string | null } = {}) {
  const bills = await tx.supplierBill.findMany({ where: { companyId, ...(opts.supplierId ? { supplierId: opts.supplierId } : {}) }, include: { items: true, payments: { orderBy: { paidAt: 'asc' } } }, orderBy: [{ billDate: 'desc' }, { createdAt: 'desc' }] });
  const suppliers = await tx.supplier.findMany({ where: { companyId, id: { in: [...new Set(bills.map(b => b.supplierId))] } }, select: { id: true, name: true, phone: true, address: true } });
  const sup = new Map(suppliers.map(s => [s.id, s]));
  const q = opts.search?.trim().toLowerCase() ?? '';
  const rows = bills.map(b => {
    const s = sup.get(b.supplierId);
    const paid = b.payments.reduce((x, p) => x.plus(p.amount), D(0));
    return {
      bill_id: b.id, bill_no: b.billNo, date: iso(b.billDate), supplier_id: b.supplierId,
      supplier_name: s?.name ?? '', supplier_phone: s?.phone ?? null, supplier_address: s?.address ?? null,
      items: b.items.map(i => ({ name: i.productName, code: i.productCode, qty: D(i.qty).toDecimalPlaces(4).toString(), unit_cost: money(i.unitCost), line_total: money(i.lineTotal) })),
      total: money(b.total), paid: money(paid), due: money(D(b.total).minus(paid)),
      payments: b.payments.map(p => ({ date: iso(p.paidAt), amount: money(p.amount), method: p.method, note: p.note })),
    };
  }).filter(r => (!opts.dueOnly || Number(r.due) > 0.004)
    && (!q || r.supplier_name.toLowerCase().includes(q) || (r.supplier_phone ?? '').includes(q) || r.bill_no.toLowerCase().includes(q) || r.items.some(i => i.name.toLowerCase().includes(q) || i.code.includes(q))));
  const totalDue = rows.reduce((s, r) => s.plus(r.due), D(0));
  return { total_due: money(totalDue), bills: rows };
}

/** Total owed to all suppliers (for Stock & Inventory). */
export async function totalSupplierDue(tx: Tx, companyId: string) {
  const [bills, pays] = await Promise.all([
    tx.supplierBill.aggregate({ where: { companyId }, _sum: { total: true } }),
    tx.supplierPayment.aggregate({ where: { companyId }, _sum: { amount: true } }),
  ]);
  return money(D(bills._sum.total).minus(D(pays._sum.amount)));
}

/** Pay a supplier bill (Cash, bKash, Nagad, Bank …); refuses more than is owed. */
export async function paySupplierBill(tx: Tx, input: { companyId: string; billId: string; amount: number; method: string; userId: string; note?: string }) {
  const bill = await tx.supplierBill.findFirst({ where: { id: input.billId, companyId: input.companyId }, include: { payments: true } });
  if (!bill) throw new DomainError('RESOURCE_NOT_FOUND', 'বিল পাওয়া যায়নি', {}, 404);
  const due = D(bill.total).minus(bill.payments.reduce((s, p) => s.plus(p.amount), D(0)));
  if (!(input.amount > 0)) throw new DomainError('VALIDATION_FAILED', 'টাকার পরিমাণ দিন', {}, 400);
  if (D(input.amount).gt(due.plus(0.004))) throw new DomainError('VALIDATION_FAILED', `এই বিলে বাকি আছে মাত্র ৳${money(due)}`, {}, 400);
  await recordPayment(tx, { companyId: input.companyId, billId: bill.id, supplierId: bill.supplierId, amount: input.amount, method: input.method, userId: input.userId, note: input.note });
  await tx.auditLog.create({ data: { companyId: input.companyId, userId: input.userId, correlationId: crypto.randomUUID(), action: 'supplier_bill.pay',
    entityType: 'supplier_bill', entityId: bill.id, afterValue: JSON.stringify({ amount: input.amount, method: input.method }) } });
  return billSummary(tx, input.companyId, bill.id);
}
