import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { EditLease } from '@/components/lettings/edit-screens';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('lettings'))('lease') };
}

export default async function EditLeasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EditLease id={id} />;
}
