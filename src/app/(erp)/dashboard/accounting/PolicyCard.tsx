'use client';

// Accounting hub card that opens the accounting policy screen.

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Settings2 } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

export function PolicyCard() {
  const t = useTranslations('policy');
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Settings2 className="h-5 w-5" aria-hidden="true" /> {t('hub_title')}</CardTitle>
        <CardDescription>{t('hub_body')}</CardDescription>
      </CardHeader>
      <CardContent>
        <Button asChild><Link href="/dashboard/accounting/policies">{t('hub_link')}</Link></Button>
      </CardContent>
    </Card>
  );
}
