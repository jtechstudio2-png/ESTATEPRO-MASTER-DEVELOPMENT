import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { InspectionRecord } from '@/components/lettings/inspections';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('lettings'))('inspection') };
}

export default async function InspectionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <InspectionRecord id={id} />;
}
