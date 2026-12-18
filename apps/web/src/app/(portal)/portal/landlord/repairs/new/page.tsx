import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { ReportRepair } from '@/components/portal/repairs';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('maintenance'))('reportProblem') };
}

export default function Page() {
  return <ReportRepair capacity="landlord" />;
}
