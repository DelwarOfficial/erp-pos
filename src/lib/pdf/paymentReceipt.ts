// Payment receipt (টাকা জমার রসিদ): one payment, for a due collected later or the
// money taken at the sale. Shows, per invoice: due before, paid now, due after,
// and the instalment schedule with the next payment date.

export interface PaymentReceiptData {
  companyName: string;
  branchName?: string;
  branchAddress?: string;
  branchPhone?: string;
  receiptNo: string;
  date: Date;
  method: string;
  /** Each method's share when the customer paid by more than one (Cash + bKash). */
  methods?: { method: string; amount: number }[];
  methodReference?: string;
  receivedBy?: string;
  customerName: string;
  customerPhone?: string;
  amount: number;
  invoices: Array<{
    invoiceNo: string;
    saleDate: Date;
    total: number;
    dueBefore: number;
    paidNow: number;
    dueAfter: number;
    items: string[];
    schedule: Array<{ no: number; dueDate: Date; amount: number; paid: number }>;
  }>;
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const tk = (n: number) => `৳ ${n.toLocaleString('en-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d: Date) => d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
const METHOD: Record<string, string> = { cash: 'Cash', card: 'Card', cheque: 'Cheque', bkash: 'bKash', nagad: 'Nagad', rocket: 'Rocket', bank_transfer: 'Bank transfer', other: 'Other' };

export function renderPaymentReceiptHtml(d: PaymentReceiptData): string {
  const accent = '#0f4c81';
  const blocks = d.invoices.map(inv => {
    const next = inv.schedule.find(r => r.amount - r.paid > 0.004);
    const rows = inv.schedule.map(r => {
      const left = Math.max(0, r.amount - r.paid);
      const isNext = r === next;
      return `<tr style="border-top:1px solid #e2e8f0;${isNext ? 'background:#fff7ed;font-weight:700;' : ''}">
        <td style="padding:5px 8px;">Payment ${r.no}</td><td style="padding:5px 8px;">${day(r.dueDate)}${isNext ? ' ← next' : ''}</td>
        <td style="padding:5px 8px;text-align:right;">${tk(r.amount)}</td><td style="padding:5px 8px;text-align:right;">${tk(r.paid)}</td>
        <td style="padding:5px 8px;text-align:right;">${left > 0 ? tk(left) : 'Paid ✓'}</td></tr>`;
    }).join('');
    return `
    <div style="margin:16px 28px 0;border:1px solid #dbe4ee;border-radius:8px;overflow:hidden;page-break-inside:avoid;">
      <div style="background:#f1f5f9;padding:8px 12px;display:flex;justify-content:space-between;font-size:12px;">
        <strong>Invoice ${esc(inv.invoiceNo)}</strong><span>Bought ${day(inv.saleDate)} · Total ${tk(inv.total)}</span>
      </div>
      ${inv.items.length ? `<div style="padding:6px 12px;font-size:11.5px;color:#475569;">${inv.items.map(esc).join(' · ')}</div>` : ''}
      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <tr><td style="padding:6px 12px;color:#475569;">Previous due (আগের বাকি)</td><td style="padding:6px 12px;text-align:right;">${tk(inv.dueBefore)}</td></tr>
        <tr style="background:#ecfdf5;"><td style="padding:8px 12px;font-weight:800;color:#166534;">Paid now (এখন জমা)</td><td style="padding:8px 12px;text-align:right;font-weight:800;color:#166534;font-size:15px;">${tk(inv.paidNow)}</td></tr>
        <tr><td style="padding:6px 12px;font-weight:700;color:${inv.dueAfter > 0 ? '#b45309' : '#166534'};">Remaining due (বাকি রইল)</td><td style="padding:6px 12px;text-align:right;font-weight:700;color:${inv.dueAfter > 0 ? '#b45309' : '#166534'};">${inv.dueAfter > 0 ? tk(inv.dueAfter) : 'Fully paid ✓'}</td></tr>
        ${next ? `<tr><td style="padding:6px 12px;font-weight:700;color:#9a3412;">Next Payment Date</td><td style="padding:6px 12px;text-align:right;font-weight:700;color:#9a3412;">${day(next.dueDate)} — ${tk(next.amount - next.paid)}</td></tr>` : ''}
      </table>
      ${rows ? `<table style="width:100%;border-collapse:collapse;font-size:11.5px;border-top:1px solid #dbe4ee;">
        <thead><tr style="background:#fff7ed;color:#7c2d12;text-align:left;"><th style="padding:5px 8px;">#</th><th style="padding:5px 8px;">Due date</th><th style="padding:5px 8px;text-align:right;">Amount</th><th style="padding:5px 8px;text-align:right;">Paid</th><th style="padding:5px 8px;text-align:right;">Remaining</th></tr></thead>
        <tbody>${rows}</tbody></table>` : ''}
    </div>`;
  }).join('');

  return `
  <div style="font-family:'Segoe UI','Noto Sans Bengali',Arial,sans-serif;color:#0f172a;padding-bottom:20px;">
    <div style="background:${accent};color:#fff;padding:18px 28px;display:flex;justify-content:space-between;align-items:flex-start;">
      <div><div style="font-size:20px;font-weight:800;">${esc(d.companyName)}</div>
        ${d.branchName ? `<div style="font-size:12px;opacity:.9;">${esc(d.branchName)}${d.branchAddress ? ` · ${esc(d.branchAddress)}` : ''}${d.branchPhone ? ` · ${esc(d.branchPhone)}` : ''}</div>` : ''}</div>
      <div style="text-align:right;"><div style="font-size:18px;font-weight:800;letter-spacing:2px;">PAYMENT RECEIPT</div>
        <div style="font-size:12px;opacity:.9;">টাকা জমার রসিদ</div>
        <div style="margin-top:6px;background:#fbbf24;color:#0f172a;padding:2px 8px;border-radius:4px;font-weight:700;font-size:12px;display:inline-block;">${esc(d.receiptNo)}</div></div>
    </div>
    <div style="padding:16px 28px 0;display:grid;grid-template-columns:1.3fr 1fr;gap:16px;font-size:13px;">
      <div style="background:#eef4fb;border-radius:8px;padding:10px 14px;">
        <div style="font-size:10px;font-weight:700;letter-spacing:1.2px;color:${accent};">RECEIVED FROM</div>
        <div style="font-size:15px;font-weight:700;">${esc(d.customerName)}</div>
        ${d.customerPhone ? `<div>Phone: ${esc(d.customerPhone)}</div>` : ''}
      </div>
      <div style="border:1px solid #dbe4ee;border-radius:8px;padding:10px 14px;">
        <div>Date: <strong>${day(d.date)}</strong></div>
        <div>Method: <strong>${d.methods && d.methods.length > 1 ? d.methods.map(m => `${esc(METHOD[m.method] ?? m.method)} ${tk(m.amount)}`).join(' + ') : esc(METHOD[d.method] ?? d.method)}</strong>${d.methodReference ? ` (${esc(d.methodReference)})` : ''}</div>
        ${d.receivedBy ? `<div>Received by: <strong>${esc(d.receivedBy)}</strong></div>` : ''}
      </div>
    </div>
    <div style="margin:16px 28px 0;padding:12px 16px;background:${accent};color:#fff;border-radius:8px;display:flex;justify-content:space-between;font-size:18px;font-weight:800;">
      <span>Amount received</span><span>${tk(d.amount)}</span>
    </div>
    ${blocks}
    <div style="margin:36px 28px 0;display:flex;justify-content:space-between;font-size:11px;color:#475569;">
      <div style="width:40%;border-top:1px solid #94a3b8;padding-top:6px;text-align:center;">Customer signature</div>
      <div style="width:40%;border-top:1px solid #94a3b8;padding-top:6px;text-align:center;">Authorised signature</div>
    </div>
    <div style="margin:18px 28px 0;text-align:center;font-size:11px;color:${accent};">Thank you. This receipt is computer-generated.</div>
  </div>`;
}
