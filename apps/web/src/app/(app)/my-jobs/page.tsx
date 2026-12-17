import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { MyJobs } from '@/components/maintenance/jobs';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('maintenance'))('myJobs') };
}

export default function Page() {
  return <MyJobs />;
}
