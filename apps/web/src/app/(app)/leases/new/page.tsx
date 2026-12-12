import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { LeaseForm } from '@/components/lettings/lease-form';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('lettings'))('newLease') };
}

/** LS-2 new lease, or from an agreed deal (X-D9: `?dealId=`). */
export default async function NewLeasePage({ searchParams }: { searchParams: Promise<{ dealId?: string | string[] }> }) {
  const { dealId } = await searchParams;
  const deal = typeof dealId === 'string' && UUID.test(dealId) ? dealId : undefined;
  return deal ? <LeaseForm dealId={deal} /> : <LeaseForm />;
}
