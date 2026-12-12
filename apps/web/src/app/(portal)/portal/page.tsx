import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { EmptyState } from '@/components/ui/feedback';
import { Page } from '@/components/ui/layout';
import { pageContext } from '@/server/context';

/** The portal start page: the tenant portal first when the person has both (PS-1). */
export default async function PortalStart() {
  const context = await pageContext();
  const me = context.portal !== null && context.portal !== 'mfa-required' ? context.portal : null;
  if (me?.portals.includes('tenant')) redirect('/portal/tenant');
  if (me?.portals.includes('landlord')) redirect('/portal/landlord');
  const t = await getTranslations('portal');
  return (
    <Page>
      <EmptyState title={t('shell.nothingTitle')}>{t('shell.nothingDetail', { company: me?.company.name ?? '' })}</EmptyState>
    </Page>
  );
}
