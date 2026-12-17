import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { ReportWorkOrder } from '@/components/maintenance/report';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('maintenance'))('reportProblem') };
}

export default function Page() {
  return <ReportWorkOrder />;
}
