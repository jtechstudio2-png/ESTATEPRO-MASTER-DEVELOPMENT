import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { AgreementList } from '@/components/lettings/agreements';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('lettings'))('agreementsTitle') };
}

export default function AgreementsPage() {
  return <AgreementList />;
}
