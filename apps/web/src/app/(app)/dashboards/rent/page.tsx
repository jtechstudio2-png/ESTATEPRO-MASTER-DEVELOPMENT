import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { RentDashboard } from '@/components/lettings/rent-dashboard';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('rentDashboard'))('title') };
}

export default function RentDashboardPage() {
  return <RentDashboard />;
}
