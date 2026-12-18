import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { LandlordApprovals } from '@/components/portal/repairs';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('maintenance'))('approvalsTitle') };
}

export default function Page() {
  return <LandlordApprovals />;
}
