import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { ReceiptRecord } from '@/components/lettings/receipts';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('rent'))('receipt') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ReceiptRecord id={id} />;
}
