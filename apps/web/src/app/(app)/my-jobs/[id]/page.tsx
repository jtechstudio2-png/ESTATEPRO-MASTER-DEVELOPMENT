import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { JobDetail } from '@/components/maintenance/jobs';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('maintenance'))('job') };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <JobDetail id={id} />;
}
