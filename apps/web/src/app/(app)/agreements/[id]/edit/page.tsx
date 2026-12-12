import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { EditAgreement } from '@/components/lettings/edit-screens';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('lettings'))('agreement') };
}

export default async function EditAgreementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EditAgreement id={id} />;
}
