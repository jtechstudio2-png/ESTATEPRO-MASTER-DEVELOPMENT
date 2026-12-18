import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { RepairList } from '@/components/portal/repairs';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('maintenance'))('repairsTitle') };
}

export default function Page() {
  return <RepairList capacity="landlord" />;
}
