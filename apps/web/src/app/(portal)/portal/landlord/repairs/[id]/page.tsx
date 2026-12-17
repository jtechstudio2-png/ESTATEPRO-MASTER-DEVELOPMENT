import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { RepairRecord } from '@/components/portal/repairs';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('maintenance'))('repair') };
}

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ sent?: string }> }) {
  const { id } = await params;
  const { sent } = await searchParams;
  return <RepairRecord capacity="landlord" id={id} sent={sent === '1'} />;
}
