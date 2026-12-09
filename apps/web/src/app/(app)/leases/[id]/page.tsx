import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { LeaseRecord } from '@/components/lettings/lease-record';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('lettings'))('lease') };
}

export default async function LeasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LeaseRecord id={id} />;
}
