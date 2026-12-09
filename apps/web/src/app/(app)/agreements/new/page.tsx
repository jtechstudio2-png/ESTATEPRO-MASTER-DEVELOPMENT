import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { AgreementForm } from '@/components/lettings/agreements';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('lettings'))('newAgreement') };
}

export default function NewAgreementPage() {
  return <AgreementForm />;
}
