import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { AgreementRecord } from '@/components/lettings/agreements';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('lettings'))('agreement') };
}

export default async function AgreementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AgreementRecord id={id} />;
}
