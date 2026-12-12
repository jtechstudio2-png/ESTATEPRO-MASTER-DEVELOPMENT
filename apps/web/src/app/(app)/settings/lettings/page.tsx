import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { LettingsSettings } from '@/components/lettings/rent-screens';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('rent'))('settingsTitle') };
}

export default function Page() {
  return <LettingsSettings />;
}
