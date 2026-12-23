// GET /print/payment/{id}[?format=pdf] — payment receipt (টাকা জমার রসিদ) for any payment
// against sales: previous due, paid now, remaining due and the instalment schedule.
import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { runInTenantContext } from '@/lib/db/transaction';
import { authenticateRequest, requirePermission } from '@/lib/auth/middleware';
import { errorResponse } from '@/lib/errors/codes';
import { getCorrelationId } from '@/lib/http';
import { renderPdf } from '@/lib/pdf';
import { renderPaymentReceiptHtml, type PaymentReceiptData } from '@/lib/pdf/paymentReceipt';

const num = (d: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(d ?? 0).toNumber();

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const auth = await authenticateRequest();
    await requirePermission(auth, 'payment.read');
    const companyId = auth.companyId;
    const data = await runInTenantContext(auth.ctx, async (): Promise<PaymentReceiptData | null> => {
      const payment = await db.payment.findFirst({
        where: { id, companyId },
        include: {
          branch: { select: { name: true, address: true, phone: true } },
          customer: { select: { name: true, phone: true } },
          creator: { select: { name: true } },
          allocations: { where: { saleId: { not: null } }, select: { saleId: true, allocatedAmount: true, eventId: true } },
        },
      });
      if (!payment) return null;
      await requirePermission(auth, 'payment.read', payment.branchId);
      const company = await db.company.findFirst({ where: { id: companyId }, select: { displayName: true } });
      // Payments posted together for one sale (Cash + bKash) share a business event: one receipt for all.
      const eventId = payment.allocations[0]?.eventId;
      const group = eventId ? await db.payment.findMany({
        where: { companyId, paymentStatus: { not: 'reversed' }, allocations: { some: { eventId, saleId: { not: null } } } },
        select: { id: true, referenceNo: true, paymentMethod: true, createdAt: true, allocations: { where: { saleId: { not: null } }, select: { saleId: true, allocatedAmount: true } } },
        orderBy: { referenceNo: 'asc' },
      }) : [];
      const all = group.length ? group : [{ id: payment.id, referenceNo: payment.referenceNo, paymentMethod: payment.paymentMethod, createdAt: payment.createdAt, allocations: payment.allocations }];
      const groupIds = all.map(g => g.id);
      const firstCreated = all.reduce((t, g) => (g.createdAt < t ? g.createdAt : t), all[0].createdAt);
      const methodTotals: Record<string, number> = {};
      for (const g of all) methodTotals[g.paymentMethod] = (methodTotals[g.paymentMethod] ?? 0) + g.allocations.reduce((s, a) => s + num(a.allocatedAmount), 0);
      const allAllocations = all.flatMap(g => g.allocations);
      const invoices: PaymentReceiptData['invoices'] = [];
      for (const saleId of [...new Set(allAllocations.map(a => a.saleId!))]) {
        const sale = await db.sale.findFirst({
          where: { id: saleId, companyId },
          select: { referenceNo: true, businessDate: true, grandTotal: true, customerNameSnapshot: true, customerPhoneSnapshot: true,
            items: { select: { productNameSnapshot: true, qty: true }, orderBy: { lineNo: 'asc' } },
            installments: { where: { status: 'scheduled' }, orderBy: { installmentNo: 'asc' },
              select: { installmentNo: true, dueDate: true, amount: true,
                allocations: { where: { paymentAllocation: { payment: { paymentStatus: 'posted' } } }, select: { allocatedAmount: true } } } } },
        });
        if (!sale) continue;
        // Everything paid on this sale by posted payments made before this one.
        const earlier = await db.paymentAllocation.aggregate({
          where: { companyId, saleId, payment: { paymentStatus: 'posted', createdAt: { lt: firstCreated }, id: { notIn: groupIds } } },
          _sum: { allocatedAmount: true },
        });
        const paidNow = allAllocations.filter(a => a.saleId === saleId).reduce((s, a) => s + num(a.allocatedAmount), 0);
        const dueBefore = Math.max(0, num(sale.grandTotal) - num(earlier._sum.allocatedAmount));
        invoices.push({
          invoiceNo: sale.referenceNo, saleDate: sale.businessDate, total: num(sale.grandTotal),
          dueBefore, paidNow, dueAfter: Math.max(0, dueBefore - paidNow),
          items: sale.items.map(i => `${i.productNameSnapshot} × ${num(i.qty)}`),
          schedule: sale.installments.map(r => ({ no: r.installmentNo, dueDate: r.dueDate, amount: num(r.amount),
            paid: r.allocations.reduce((s, a) => s + num(a.allocatedAmount), 0) })),
        });
      }
      const first = invoices.length ? await db.sale.findFirst({ where: { companyId, referenceNo: invoices[0].invoiceNo }, select: { customerNameSnapshot: true, customerPhoneSnapshot: true } }) : null;
      return {
        companyName: company?.displayName ?? '', branchName: payment.branch.name, branchAddress: payment.branch.address ?? undefined,
        branchPhone: payment.branch.phone ?? undefined, receiptNo: all[0].referenceNo, date: payment.businessDate,
        method: Object.keys(methodTotals).join('+'), methods: Object.entries(methodTotals).map(([method, amount]) => ({ method, amount })), methodReference: payment.methodReference ?? undefined, receivedBy: payment.creator?.name ?? undefined,
        customerName: payment.customer?.name ?? first?.customerNameSnapshot ?? 'Customer', customerPhone: payment.customer?.phone ?? first?.customerPhoneSnapshot ?? undefined,
        amount: Object.values(methodTotals).reduce((a, b) => a + b, 0), invoices,
      };
    });
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const body = renderPaymentReceiptHtml(data);
    if (new URL(req.url).searchParams.get('format') === 'pdf') {
      const { bytes, contentType } = await renderPdf(body, { format: 'a4', margins: { top: 10, bottom: 10, left: 10, right: 10 } });
      return new NextResponse(new Uint8Array(bytes) as BodyInit, { headers: {
        'Content-Type': contentType, 'Content-Disposition': `attachment; filename="receipt-${data.receiptNo}.${contentType === 'application/pdf' ? 'pdf' : 'html'}"` } });
    }
    const html = `<!DOCTYPE html><html lang="bn"><head><meta charset="utf-8"><title>Receipt ${data.receiptNo}</title>
      <style>html,body{margin:0;padding:0}body{background:#e2e8f0}.page{width:210mm;min-height:148mm;box-sizing:border-box;background:#fff;margin:16px auto;box-shadow:0 10px 30px -10px rgba(15,23,42,.35)}
      .no-print{position:fixed;top:12px;right:12px;display:flex;gap:8px}.no-print a,.no-print button{min-height:44px;padding:10px 18px;background:#0f4c81;color:#fff;border:none;border-radius:8px;font-weight:600;cursor:pointer;text-decoration:none;font:600 14px 'Segoe UI',Arial}
      @page{size:A4;margin:10mm}@media print{.no-print{display:none}body{background:#fff}.page{width:auto;min-height:0;margin:0;box-shadow:none}}</style></head><body>
      <div class="page">${body}</div>
      <div class="no-print"><button onclick="window.print()">Print</button><button onclick="window.print()" title="প্রিন্ট উইন্ডোতে Destination: Save as PDF বাছাই করুন">Save PDF</button></div></body></html>`;
    return new NextResponse(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' } });
  } catch (error) { return errorResponse(error, getCorrelationId(req)); }
}
