import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { runInTenantContext } from '@/lib/db/transaction';
import { authenticateRequest, requirePermission } from '@/lib/auth/middleware';
import { errorResponse } from '@/lib/errors/codes';
import { getCorrelationId } from '@/lib/http';
import { renderReceiptHtml, renderPdf, type ReceiptTemplateData } from '@/lib/pdf';
import { buildReceiptBytes } from '@/lib/escpos';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
  const { id } = await params;
  const auth = await authenticateRequest();
  await requirePermission(auth, 'sale.read');
  const companyId = auth.companyId;
  const sale = await runInTenantContext(auth.ctx, async () => {
    return db.sale.findFirst({
      where: { id, companyId },
      include: {
        items: { include: { product: { select: { name: true, code: true } } } },
        branch: { select: { name: true, phone: true, address: true } },
        company: { select: { displayName: true, bin: true, tin: true } },
        payments: { include: { payment: { select: { paymentMethod: true, paymentStatus: true } } } },
        biller: { select: { name: true } },
        customer: { select: { name: true, phone: true } },
      },
    });
  });
  if (!sale) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  await requirePermission(auth, 'sale.read', sale.branchId);

  // Check for format query param: ?format=pdf|html|escpos
  const format = new URL(req.url).searchParams.get('format') ?? 'html';

  const data: ReceiptTemplateData = {
    branchName: sale.branch.name,
    branchAddress: sale.branch.address ?? undefined,
    branchPhone: sale.branch.phone ?? undefined,
    vatRegistrationNo: sale.company.bin ?? sale.company.tin ?? undefined,
    referenceNo: sale.referenceNo,
    businessDate: new Date(sale.businessDate),
    cashierName: sale.biller?.name ?? '—',
    items: sale.items.map(item => ({
      name: item.deviceNumbers ? `${item.product.name} (IMEI: ${item.deviceNumbers})` : item.product.name,
      qty: parseFloat(String(item.qty)),
      unitPrice: parseFloat(String(item.unitPriceSnapshot)),
      lineTotal: parseFloat(String(item.lineTotal)),
      discount: parseFloat(String(item.discountAmount)),
    })),
    subtotal: parseFloat(String(sale.subtotal)),
    discountTotal: parseFloat(String(sale.discountTotal)),
    taxTotal: parseFloat(String(sale.taxTotal)),
    grandTotal: parseFloat(String(sale.grandTotal)),
    paidAmount: sale.payments.filter(p => p.payment.paymentStatus === 'posted').reduce((sum, p) => sum + Number(p.allocatedAmount), 0),
    changeAmount: 0, // computed below
    paymentMethod: sale.payments.filter(p => p.payment.paymentStatus === 'posted').map(p => p.payment.paymentMethod).join(', ') || 'Unpaid',
    customerName: sale.customer?.name,
    customerPhone: sale.customer?.phone ?? undefined,
    isReturn: false,
  };
  data.changeAmount = Math.max(0, data.paidAmount - data.grandTotal);

  // ── ESC/POS raw bytes (for thermal printers) ──
  if (format === 'escpos') {
    const bytes = buildReceiptBytes(data);
    const printerHost = new URL(req.url).searchParams.get('printer');
    if (printerHost) {
      return NextResponse.json({ error: { message: 'Direct network printing requires a configured printer workflow. Download the receipt instead.' } }, { status: 400 });
    }
    return new NextResponse(new Uint8Array(bytes) as BodyInit, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `inline; filename="receipt-${sale.referenceNo}.bin"`,
      },
    });
  }

  // ── PDF (falls back to HTML if Puppeteer not installed) ──
  if (format === 'pdf') {
    const htmlBody = renderReceiptHtml(data);
    const { bytes, contentType } = await renderPdf(htmlBody, { format: '80mm' });
    return new NextResponse(new Uint8Array(bytes) as BodyInit, {
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `inline; filename="receipt-${sale.referenceNo}.pdf"`,
      },
    });
  }

  // ── HTML (default — opens print dialog) ──
  const htmlBody = renderReceiptHtml(data);
  const fullHtml = `<!DOCTYPE html><html lang="bn"><head><meta charset="utf-8"><title>Receipt ${sale.referenceNo}</title>
    <style>
      @font-face { font-family: 'Noto Sans Bengali'; src: local('Noto Sans Bengali'), url('https://fonts.gstatic.com/s/notosansbengali/v20/Cm-SnFtvmXjPCtiCZtmCmifVd7JkXrjWZKbeXw') format('woff2'); font-display: swap; }
      body { font-family: 'Noto Sans Bengali', 'Hind Siliguri', sans-serif; margin: 0; padding: 8px; background: #f1f5f9; }
      .no-print { display: block; position: fixed; top: 12px; right: 12px; }
      @media print { .no-print { display: none; } body { background: white; padding: 0; } }
    </style></head><body>
    ${htmlBody}
    <div class="no-print"><button onclick="window.print()" style="padding:8px 16px;background:#0f172a;color:white;border:none;border-radius:6px;cursor:pointer;">Print</button></div>
    </body></html>`;
  return new NextResponse(fullHtml, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store' } });
  } catch (error) { return errorResponse(error, getCorrelationId(req)); }
}
