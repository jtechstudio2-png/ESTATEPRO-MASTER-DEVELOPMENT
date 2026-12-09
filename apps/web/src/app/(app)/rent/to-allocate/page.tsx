import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { UnallocatedList } from '@/components/lettings/receipts';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('rent'))('toAllocateTitle') };
}

export default function Page() {
  return <UnallocatedList />;
}
