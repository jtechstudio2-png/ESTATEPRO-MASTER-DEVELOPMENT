import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { MaintenanceDashboard } from '@/components/maintenance/dashboard';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('maintenance'))('dashboardTitle') };
}

export default function MaintenanceDashboardPage() {
  return <MaintenanceDashboard />;
}
