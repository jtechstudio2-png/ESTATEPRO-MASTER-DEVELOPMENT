import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { LeaseList } from '@/components/lettings/leases';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('lettings'))('leasesTitle') };
}

export default function LeasesPage() {
  return <LeaseList />;
}
