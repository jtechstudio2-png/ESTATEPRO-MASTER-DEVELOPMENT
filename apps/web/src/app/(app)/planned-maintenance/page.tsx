import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { PlannedList } from '@/components/maintenance/planned';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('maintenance'))('plannedTitle') };
}

export default function Page() {
  return <PlannedList />;
}
