import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { RenewalList } from '@/components/lettings/leases';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('lettings'))('renewalsTitle') };
}

export default function RenewalsPage() {
  return <RenewalList />;
}
