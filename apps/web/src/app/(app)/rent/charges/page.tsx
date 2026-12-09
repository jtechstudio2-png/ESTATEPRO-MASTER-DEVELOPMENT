import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { ChargeList } from '@/components/lettings/rent-screens';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('rent'))('chargesTitle') };
}

export default function Page() {
  return <ChargeList />;
}
