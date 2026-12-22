'use client';
// "PDF" and "Excel" download buttons for a report table (src/lib/export/tableExport.ts).
import { FileSpreadsheet, FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { exportExcel, exportPdf, type ExportSpec } from '@/lib/export/tableExport';

export function ExportButtons<T>({ spec, disabled }: { spec: () => ExportSpec<T>; disabled?: boolean }) {
  return (
    <div className="flex gap-2 print:hidden">
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => exportPdf(spec())}><FileText aria-hidden="true" />PDF</Button>
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => exportExcel(spec())}><FileSpreadsheet aria-hidden="true" />Excel</Button>
    </div>
  );
}
