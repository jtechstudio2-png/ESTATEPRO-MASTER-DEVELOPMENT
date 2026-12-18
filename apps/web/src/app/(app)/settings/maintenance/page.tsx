import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { MaintenanceSettings } from '@/components/maintenance/settings';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('maintenance'))('settingsTitle') };
}

export default function Page() {
  return <MaintenanceSettings />;
}
