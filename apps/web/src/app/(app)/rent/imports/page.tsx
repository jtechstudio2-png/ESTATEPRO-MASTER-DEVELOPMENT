import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { BankImport } from '@/components/lettings/rent-screens';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('rent'))('importTitle') };
}

export default function Page() {
  return <BankImport />;
}
