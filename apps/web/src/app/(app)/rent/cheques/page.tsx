import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { ChequeList } from '@/components/lettings/receipts';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('rent'))('chequesTitle') };
}

export default function Page() {
  return <ChequeList />;
}
