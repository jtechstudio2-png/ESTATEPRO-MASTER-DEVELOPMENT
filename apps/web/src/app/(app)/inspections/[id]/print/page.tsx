import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { InspectionReport } from '@/components/lettings/inspections';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('lettings'))('report') };
}

/** IN-3 printable inspection report. */
export default async function InspectionReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <InspectionReport id={id} />;
}
