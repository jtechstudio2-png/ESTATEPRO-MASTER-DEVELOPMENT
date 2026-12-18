import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { WorkOrderRecord } from '@/components/maintenance/record';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('maintenance'))('workOrder') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <WorkOrderRecord id={id} />;
}
