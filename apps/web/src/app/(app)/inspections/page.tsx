import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { InspectionList } from '@/components/lettings/inspections';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('lettings'))('inspectionsTitle') };
}

export default function InspectionsPage() {
  return <InspectionList />;
}
