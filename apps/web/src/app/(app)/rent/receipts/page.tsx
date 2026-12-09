import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { ReceiptList } from '@/components/lettings/receipts';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('rent'))('receiptsTitle') };
}

export default function Page() {
  return <ReceiptList />;
}
