// Due list (বাকির তালিকা): every sale that still has money owed, its details,
// and receiving a due at the counter.
//
// Receiving reuses collectCustomerPayment (payment, allocations, journal), limited
// to the one sale. If the instalment being paid is paid only in part (2,000 due,
// 1,500 paid), the shortfall moves onto the sale's next instalment: this one is
// closed at what was paid and the next grows by the rest. On the last instalment
// the shortfall stays where it is.

import { Prisma } from '@prisma/client';
import { DomainError } from '@/lib/errors/codes';
import { collectCustomerPayment } from './CollectCustomerPayment';
import { installmentBalances, type InstallmentBalance } from './balances';

type Tx = Prisma.TransactionClient;
const ZERO = new Prisma.Decimal(0);
const money = (d: Prisma.Decimal.Value) => new Prisma.Decimal(d).toFixed(2);
const iso = (d: Date) => d.toISOString().slice(0, 10);

export interface DueRow {
  sale_id: string;
  invoice_no: string;
  sale_date: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  due_type: 'one_time' | 'instalment';
  instalments: number;
  instalments_paid: number;
  total: string;
  paid: string;
  due: string;
  next_payment_date: string | null;
  next_payment_amount: string | null;
  overdue: boolean;
}

/** Open dues, soonest next payment first. `search` matches customer name, phone or invoice number. */
export async function listDues(tx: Tx, companyId: string, search?: string): Promise<DueRow[]> {
  const balances = await installmentBalances(tx, companyId, {});
  const bySale = new Map<string, InstallmentBalance[]>();
  for (const b of balances) bySale.set(b.saleId, [...(bySale.get(b.saleId) ?? []), b]);
  const open = [...bySale.entries()].filter(([, rows]) => rows.some(r => r.outstanding.gt(0)));
  if (!open.length) return [];

  const sales = await tx.sale.findMany({
    where: { companyId, id: { in: open.map(([id]) => id) } },
    select: { id: true, referenceNo: true, businessDate: true, grandTotal: true, customerId: true,
      customerNameSnapshot: true, customerPhoneSnapshot: true, customer: { select: { name: true, phone: true } } },
  });
  const today = iso(new Date());
  const q = search?.trim().toLowerCase() ?? '';
  const rows: DueRow[] = [];
  for (const sale of sales) {
    const inst = bySale.get(sale.id)!.sort((a, b) => a.installmentNo - b.installmentNo);
    const name = sale.customer?.name ?? sale.customerNameSnapshot ?? '';
    const phone = sale.customer?.phone ?? sale.customerPhoneSnapshot ?? null;
    if (q && !name.toLowerCase().includes(q) && !(phone ?? '').includes(q) && !sale.referenceNo.toLowerCase().includes(q)) continue;
    const due = inst.reduce((s, r) => s.plus(r.outstanding), ZERO);
    const next = inst.find(r => r.outstanding.gt(0));
    rows.push({
      sale_id: sale.id, invoice_no: sale.referenceNo, sale_date: iso(sale.businessDate),
      customer_id: sale.customerId, customer_name: name, customer_phone: phone,
      due_type: inst.length > 1 ? 'instalment' : 'one_time',
      instalments: inst.length, instalments_paid: inst.filter(r => r.outstanding.lte(0)).length,
      total: money(sale.grandTotal), paid: money(new Prisma.Decimal(sale.grandTotal).minus(due)), due: money(due),
      next_payment_date: next ? iso(next.dueDate) : null, next_payment_amount: next ? money(next.outstanding) : null,
      overdue: inst.some(r => r.outstanding.gt(0) && iso(r.dueDate) < today),
    });
  }
  return rows.sort((a, b) => (a.next_payment_date ?? '9999').localeCompare(b.next_payment_date ?? '9999'));
}

/** One due in full: what was bought, each instalment with what was collected on which date, and every payment. */
export async function dueDetails(tx: Tx, companyId: string, saleId: string) {
  const sale = await tx.sale.findFirst({
    where: { id: saleId, companyId },
    select: { id: true, referenceNo: true, businessDate: true, grandTotal: true, branchId: true, customerId: true,
      customerNameSnapshot: true, customerPhoneSnapshot: true,
      customer: { select: { name: true, phone: true, address: true } },
      items: { select: { productNameSnapshot: true, productCodeSnapshot: true, qty: true, unitPriceSnapshot: true, lineTotal: true }, orderBy: { lineNo: 'asc' } } },
  });
  if (!sale) throw new DomainError('RESOURCE_NOT_FOUND', 'Sale not found', {}, 404);
  const balances = (await installmentBalances(tx, companyId, { saleIds: [saleId] })).sort((a, b) => a.installmentNo - b.installmentNo);
  const allocations = await tx.installmentAllocation.findMany({
    where: { companyId, installmentId: { in: balances.map(b => b.installmentId) }, paymentAllocation: { payment: { paymentStatus: 'posted' } } },
    select: { installmentId: true, allocatedAmount: true, paymentAllocation: { select: { payment: { select: { businessDate: true, referenceNo: true } } } } },
  });
  const payments = await tx.paymentAllocation.findMany({
    where: { companyId, saleId, payment: { paymentStatus: 'posted' } },
    select: { allocatedAmount: true, paymentId: true, payment: { select: { referenceNo: true, businessDate: true, paymentMethod: true, createdAt: true } } },
    orderBy: { allocatedAt: 'asc' },
  });
  const due = balances.reduce((s, r) => s.plus(r.outstanding), ZERO);
  const paid = payments.reduce((s, p) => s.plus(p.allocatedAmount), ZERO);
  const last = payments[payments.length - 1];
  return {
    sale_id: sale.id, invoice_no: sale.referenceNo, sale_date: iso(sale.businessDate), branch_id: sale.branchId,
    customer_id: sale.customerId,
    customer_name: sale.customer?.name ?? sale.customerNameSnapshot ?? '', customer_phone: sale.customer?.phone ?? sale.customerPhoneSnapshot ?? null,
    customer_address: sale.customer?.address ?? null,
    due_type: balances.length > 1 ? 'instalment' : 'one_time',
    items: sale.items.map(i => ({ name: i.productNameSnapshot, code: i.productCodeSnapshot, qty: money(i.qty), unit_price: money(i.unitPriceSnapshot), line_total: money(i.lineTotal) })),
    total: money(sale.grandTotal), paid: money(paid), due: money(due),
    last_payment: last ? { date: iso(last.payment.businessDate), amount: money(last.allocatedAmount), reference_no: last.payment.referenceNo, method: last.payment.paymentMethod } : null,
    instalments: balances.map(b => ({
      installment_id: b.installmentId, no: b.installmentNo, due_date: iso(b.dueDate),
      amount: money(b.amount), collected: money(b.collected), remaining: money(b.outstanding),
      status: b.outstanding.lte(0) ? 'paid' : b.collected.gt(0) ? 'partial' : 'pending',
      collections: allocations.filter(a => a.installmentId === b.installmentId)
        .map(a => ({ date: iso(a.paymentAllocation.payment.businessDate), amount: money(a.allocatedAmount), reference_no: a.paymentAllocation.payment.referenceNo })),
    })),
    payments: payments.map(p => ({ payment_id: p.paymentId, date: iso(p.payment.businessDate), amount: money(p.allocatedAmount), reference_no: p.payment.referenceNo, method: p.payment.paymentMethod })),
  };
}

export interface ReceiveDueInput {
  companyId: string; saleId: string; amount: string; financialAccountId: string; paymentMethod: string;
  cashierShiftId?: string; methodReference?: string; notes?: string; userId: string;
}

/** Take a due payment for one sale; a part-paid instalment's shortfall moves to the next instalment. */
export async function receiveDue(tx: Tx, input: ReceiveDueInput, correlationId: string) {
  const sale = await tx.sale.findFirst({ where: { id: input.saleId, companyId: input.companyId }, select: { id: true, branchId: true, customerId: true, referenceNo: true } });
  if (!sale) throw new DomainError('RESOURCE_NOT_FOUND', 'Sale not found', {}, 404);
  if (!sale.customerId) throw new DomainError('VALIDATION_FAILED', 'This sale has no customer', {}, 400);

  const collected = await collectCustomerPayment(tx, {
    companyId: input.companyId, branchId: sale.branchId, customerId: sale.customerId, amount: input.amount,
    financialAccountId: input.financialAccountId, paymentMethod: input.paymentMethod, methodReference: input.methodReference,
    cashierShiftId: input.cashierShiftId, businessDate: new Date(), collectedBy: input.userId, saleIds: [sale.id], notes: input.notes,
  }, correlationId);

  // Carry a part-paid instalment's shortfall onto the next one.
  let carried: { from: number; to: number; amount: string } | null = null;
  const touched = collected.applied.filter(a => a.saleId === sale.id);
  const lastTouched = touched[touched.length - 1];
  if (lastTouched && new Prisma.Decimal(lastTouched.remaining).gt(0)) {
    const balances = (await installmentBalances(tx, input.companyId, { saleIds: [sale.id] })).sort((a, b) => a.installmentNo - b.installmentNo);
    const current = balances.find(b => b.installmentId === lastTouched.installmentId);
    const next = current ? balances.find(b => b.installmentNo > current.installmentNo) : undefined;
    if (current && next && current.collected.gt(0) && current.outstanding.gt(0)) {
      const shortfall = current.outstanding;
      await tx.installment.update({ where: { id: current.installmentId }, data: { amount: current.collected } });
      await tx.installment.update({ where: { id: next.installmentId }, data: { amount: new Prisma.Decimal(next.amount).plus(shortfall) } });
      await tx.auditLog.create({ data: {
        companyId: input.companyId, userId: input.userId, correlationId, action: 'installment.shortfall_carried',
        entityType: 'sale', entityId: sale.id,
        beforeValue: JSON.stringify({ [current.installmentNo]: money(current.amount), [next.installmentNo]: money(next.amount) }),
        afterValue: JSON.stringify({ [current.installmentNo]: money(current.collected), [next.installmentNo]: money(new Prisma.Decimal(next.amount).plus(shortfall)) }),
      } });
      carried = { from: current.installmentNo, to: next.installmentNo, amount: money(shortfall) };
    }
  }
  return { payment_id: collected.paymentId, reference_no: collected.referenceNo, amount: collected.amount, carried, details: await dueDetails(tx, input.companyId, sale.id) };
}

/** Sales today / this month / this year (by business date, server local time). */
export async function salesOverview(tx: Tx, companyId: string, now = new Date()) {
  const startDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const startYear = new Date(now.getFullYear(), 0, 1);
  const statuses = ['completed', 'partially_returned'];
  const period = async (from: Date) => {
    const agg = await tx.sale.aggregate({ where: { companyId, saleStatus: { in: statuses }, businessDate: { gte: from } }, _sum: { grandTotal: true }, _count: true });
    const collectedAgg = await tx.paymentAllocation.aggregate({ where: { companyId, saleId: { not: null }, payment: { paymentStatus: 'posted', businessDate: { gte: from } } }, _sum: { allocatedAmount: true } });
    return { sales: agg._count, total: money(agg._sum.grandTotal ?? 0), collected: money(collectedAgg._sum.allocatedAmount ?? 0) };
  };
  const balances = await installmentBalances(tx, companyId, {});
  const outstanding = balances.reduce((s, r) => s.plus(r.outstanding), ZERO);
  // Month-by-month for this year.
  const months = await tx.sale.findMany({ where: { companyId, saleStatus: { in: statuses }, businessDate: { gte: startYear } }, select: { businessDate: true, grandTotal: true } });
  const byMonth = Array.from({ length: 12 }, (_, m) => ({ month: m + 1, sales: 0, total: ZERO }));
  for (const s of months) { const m = byMonth[s.businessDate.getMonth()]; m.sales++; m.total = m.total.plus(s.grandTotal); }
  return {
    today: await period(startDay), month: await period(startMonth), year: await period(startYear),
    due_outstanding: money(outstanding),
    by_month: byMonth.map(m => ({ month: m.month, sales: m.sales, total: money(m.total) })),
  };
}

export interface DueCalendarEntry {
  sale_id: string; invoice_no: string; customer_name: string; customer_phone: string | null;
  due_type: 'one_time' | 'instalment'; installment_no: number; instalments: number; amount: string;
}

/**
 * Open dues by date for one month (YYYY-MM): for each day, the total still owed on
 * instalments falling due that day and who owes it. Also the whole outstanding total
 * and how much of it is past its date.
 */
export async function dueCalendar(tx: Tx, companyId: string, month?: string | null) {
  const now = new Date();
  const m = /^\d{4}-\d{2}$/.test(month ?? '') ? month! : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const balances = await installmentBalances(tx, companyId, {});
  const open = balances.filter(b => b.outstanding.gt(0));
  const counts = new Map<string, number>();
  for (const b of balances) counts.set(b.saleId, (counts.get(b.saleId) ?? 0) + 1);
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; // local date
  const inMonth = open.filter(b => iso(b.dueDate).startsWith(m));
  const sales = inMonth.length ? await tx.sale.findMany({
    where: { companyId, id: { in: [...new Set(inMonth.map(b => b.saleId))] } },
    select: { id: true, customerNameSnapshot: true, customerPhoneSnapshot: true, customer: { select: { name: true, phone: true } } },
  }) : [];
  const saleById = new Map(sales.map(s => [s.id, s]));
  const days: Record<string, { total: string; count: number; items: DueCalendarEntry[] }> = {};
  for (const b of inMonth.sort((a, c) => a.dueDate.getTime() - c.dueDate.getTime())) {
    const key = iso(b.dueDate);
    const s = saleById.get(b.saleId);
    const day = days[key] ?? { total: '0.00', count: 0, items: [] };
    day.items.push({
      sale_id: b.saleId, invoice_no: b.saleReferenceNo,
      customer_name: s?.customer?.name ?? s?.customerNameSnapshot ?? '', customer_phone: s?.customer?.phone ?? s?.customerPhoneSnapshot ?? null,
      due_type: (counts.get(b.saleId) ?? 1) > 1 ? 'instalment' : 'one_time', installment_no: b.installmentNo,
      instalments: counts.get(b.saleId) ?? 1, amount: money(b.outstanding),
    });
    day.count = day.items.length;
    day.total = money(new Prisma.Decimal(day.total).plus(b.outstanding));
    days[key] = day;
  }
  return {
    month: m, today,
    total_due: money(open.reduce((s, b) => s.plus(b.outstanding), ZERO)),
    overdue: money(open.filter(b => iso(b.dueDate) < today).reduce((s, b) => s.plus(b.outstanding), ZERO)),
    month_total: money(inMonth.reduce((s, b) => s.plus(b.outstanding), ZERO)),
    days,
  };
}
