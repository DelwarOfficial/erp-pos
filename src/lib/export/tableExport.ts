// Download a report table as Excel (UTF-8 CSV with BOM, opens in Excel with Bangla
// intact) or as PDF (a clean printable page; the browser's "Save as PDF" makes the file).
// No server PDF engine is installed, so PDF goes through the browser's print dialog.

export interface ExportColumn<T> {
  label: string;
  value: (row: T) => string | number | null | undefined;
  /** Right-aligned and written to Excel as a plain number. */
  numeric?: boolean;
}

export interface ExportSpec<T> {
  filename: string;            // without extension
  title: string;
  subtitle?: string;           // e.g. the date range
  summary?: [string, string][]; // label/value pairs shown above the table
  columns: ExportColumn<T>[];
  rows: T[];
  footer?: (string | number | null)[]; // a totals row, one cell per column
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const fmt = (v: unknown, numeric?: boolean) =>
  numeric && v !== '' && v !== null && v !== undefined && Number.isFinite(Number(v))
    ? Number(v).toLocaleString('en-BD', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) : String(v ?? '');

export function exportExcel<T>(spec: ExportSpec<T>): void {
  const lines: string[] = [csvCell(spec.title)];
  if (spec.subtitle) lines.push(csvCell(spec.subtitle));
  for (const [k, v] of spec.summary ?? []) lines.push(`${csvCell(k)},${csvCell(v)}`);
  lines.push('');
  lines.push(spec.columns.map(c => csvCell(c.label)).join(','));
  for (const row of spec.rows) {
    lines.push(spec.columns.map(c => {
      const v = c.value(row);
      return c.numeric && v !== '' && v !== null && v !== undefined && Number.isFinite(Number(v)) ? String(Number(v)) : csvCell(v);
    }).join(','));
  }
  if (spec.footer) lines.push(spec.footer.map(v => csvCell(v)).join(','));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${spec.filename}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

export function exportPdf<T>(spec: ExportSpec<T>): void {
  const win = window.open('', '_blank');
  if (!win) { alert('পপআপ বন্ধ আছে। এই সাইটের জন্য পপআপ চালু করুন।'); return; }
  const head = spec.columns.map(c => `<th${c.numeric ? ' class="n"' : ''}>${esc(c.label)}</th>`).join('');
  const body = spec.rows.map(r => `<tr>${spec.columns.map(c => `<td${c.numeric ? ' class="n"' : ''}>${esc(fmt(c.value(r), c.numeric))}</td>`).join('')}</tr>`).join('');
  const foot = spec.footer ? `<tfoot><tr>${spec.footer.map((v, i) => `<td${spec.columns[i]?.numeric ? ' class="n"' : ''}>${esc(fmt(v, spec.columns[i]?.numeric))}</td>`).join('')}</tr></tfoot>` : '';
  const summary = spec.summary?.length ? `<div class="sum">${spec.summary.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>` : '';
  win.document.write(`<!DOCTYPE html><html lang="bn"><head><meta charset="utf-8"><title>${esc(spec.filename)}</title>
<style>
  body{font-family:'Segoe UI','Noto Sans Bengali','Hind Siliguri',Arial,sans-serif;color:#0f172a;margin:24px;font-size:12px}
  h1{font-size:18px;margin:0}.sub{color:#475569;margin:4px 0 12px}
  .sum{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}.sum div{border:1px solid #cbd5e1;border-radius:6px;padding:6px 10px}.sum span{display:block;color:#64748b;font-size:11px}.sum b{font-size:14px}
  table{width:100%;border-collapse:collapse}th,td{border:1px solid #cbd5e1;padding:5px 7px;text-align:left}th{background:#0f4c81;color:#fff}
  .n{text-align:right;font-variant-numeric:tabular-nums}tfoot td{font-weight:700;background:#f1f5f9}tr:nth-child(even) td{background:#f8fafc}
  .bar{position:fixed;top:10px;right:10px}.bar button{padding:8px 14px;background:#0f4c81;color:#fff;border:0;border-radius:6px;font-weight:600;cursor:pointer}
  @page{size:A4 landscape;margin:10mm}@media print{.bar{display:none}body{margin:0}}
</style></head><body>
<div class="bar"><button onclick="window.print()">Save PDF / Print</button></div>
<h1>${esc(spec.title)}</h1>${spec.subtitle ? `<div class="sub">${esc(spec.subtitle)}</div>` : ''}${summary}
<table><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="${spec.columns.length}">কোনো তথ্য নেই</td></tr>`}</tbody>${foot}</table>
<div class="sub" style="margin-top:10px">Generated ${esc(new Date().toLocaleString('en-GB'))}</div>
<script>setTimeout(function(){window.print()},300)</script>
</body></html>`);
  win.document.close();
}
