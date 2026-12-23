// src/app/(erp)/dashboard/reports/page.tsx
// Reports: sales overview (today / month / year) and the sales & due report
// (period, products, customers, due sold, due collected). The old report
// catalogue (inventory, accounting, tax, HR, service, delivery) is not shown.

'use client';

import { FileBarChart } from 'lucide-react';
import { SalesOverview } from '@/components/reports/SalesOverview';
import { SalesAnalysisPanel } from '@/components/reports/SalesAnalysisPanel';

export default function ReportsPage() {
  return (
    <div className="space-y-6 max-w-7xl mx-auto p-6">
      <h1 className="text-2xl font-bold flex items-center gap-2">
        <FileBarChart className="h-6 w-6" aria-hidden="true" /> রিপোর্ট (Reports)
      </h1>
      <SalesOverview />
      <SalesAnalysisPanel />
    </div>
  );
}
