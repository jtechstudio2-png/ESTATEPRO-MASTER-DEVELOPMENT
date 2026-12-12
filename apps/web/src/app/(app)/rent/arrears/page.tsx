import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { ArrearsList } from '@/components/lettings/arrears';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('rent'))('arrearsTitle') };
}

export default function ArrearsPage() {
  return <ArrearsList />;
}
