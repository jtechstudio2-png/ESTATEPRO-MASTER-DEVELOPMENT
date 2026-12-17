import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { WorkOrderList } from '@/components/maintenance/work-orders';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('maintenance'))('workOrders') };
}

export default function Page() {
  return <WorkOrderList />;
}
