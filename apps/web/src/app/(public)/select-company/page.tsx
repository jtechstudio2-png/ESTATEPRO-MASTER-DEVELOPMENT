import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { EmptyState } from '@/components/ui/feedback';
import { isApiError, serverApi } from '@/server/api';
import { myMemberships, pageContext } from '@/server/context';
import { safeReturnTo } from '@/server/return-to';
import { sessionId, sessionStore } from '@/server/session';

import styles from '../public.module.css';
import { CompanyPicker, type PickerCompany } from './picker';

export const metadata: Metadata = { title: 'Choose a company' };

const BLOCKED = new Set(['suspended', 'cancelled']);

/**
 * S-1 company picker. Lists the user's memberships, staff and portal (PS-1);
 * with exactly one membership in an open company it is chosen without asking.
 */
export default async function SelectCompanyPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const returnTo = safeReturnTo(params['returnTo']);
  const context = await pageContext();
  if (!context.signedIn) redirect(`/sign-in?returnTo=${encodeURIComponent(`/select-company?returnTo=${encodeURIComponent(returnTo)}`)}`);
  const me = await myMemberships();
  const companies: PickerCompany[] = me.memberships.map((membership) => ({
    companyId: membership.companyId,
    companyName: membership.companyName,
    roleName: membership.roleName,
    status: membership.companyStatus,
    openable: !BLOCKED.has(membership.companyStatus),
    portal: membership.membershipType === 'portal',
  }));
  const openable = companies.filter((company) => company.openable);
  if (openable.length === 1 && companies.length === 1 && context.session === null && context.portal === null) {
    const only = openable[0]!;
    const id = await sessionId();
    let chosen = false;
    try {
      await serverApi(only.portal ? '/api/v1/portal/me' : '/api/v1/me/context', { companyId: only.companyId });
      if (id !== null) await sessionStore().selectCompany(id, only.companyId);
      chosen = id !== null;
    } catch (error) {
      if (!isApiError(error)) throw error;
    }
    // A portal user starts in the portal whatever page they asked for (PS-1).
    if (chosen) redirect(only.portal ? '/portal' : returnTo);
  }
  const t = await getTranslations('auth');
  return (
    <main className={styles.frame}>
      <div className={styles.card}>
        <p className={styles.brand}>EstatePro</p>
        <h1>{t('chooseTitle')}</h1>
        {companies.length === 0 ? (
          <EmptyState title={t('noCompanies')}>{t('noCompaniesDetail')}</EmptyState>
        ) : (
          <>
            <p>{t('chooseIntro')}</p>
            <CompanyPicker companies={companies} currentCompanyId={context.companyId} returnTo={returnTo} email={me.email} />
          </>
        )}
      </div>
    </main>
  );
}
