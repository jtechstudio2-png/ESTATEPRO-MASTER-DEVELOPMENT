import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { PortalProvider } from '@/components/portal/portal-context';
import { PortalShell } from '@/components/portal/portal-shell';
import { buttonClass } from '@/components/ui/button-class';
import { Notice } from '@/components/ui/feedback';
import { pageContext } from '@/server/context';

import styles from '../../(public)/public.module.css';

/**
 * PS-1: portal pages need a session and a chosen portal membership. Staff are
 * sent to their own start page; a landlord without a second sign-in step is
 * asked for one first (P7-D12). Every portal request carries the contact for
 * contact-keyed row-level security (P7-D13), set by the API from the membership.
 */
export default async function PortalLayout({ children }: { children: ReactNode }) {
  const context = await pageContext();
  const path = (await headers()).get('x-pathname') ?? '/portal';
  if (!context.signedIn) redirect(`/sign-in?returnTo=${encodeURIComponent(path)}`);
  if (context.session !== null) redirect('/');
  if (context.portal === null) redirect(`/select-company?returnTo=${encodeURIComponent(path)}`);
  if (context.portal === 'mfa-required') {
    const t = await getTranslations('portal');
    return (
      <main className={styles.frame}>
        <div className={styles.card}>
          <p className={styles.brand}>EstatePro</p>
          <h1>{t('shell.mfaTitle')}</h1>
          <Notice tone="info" title={t('shell.mfaDetail')} />
          <div>
            <a className={buttonClass('primary')} href={`/auth/login?stepUp=1&returnTo=${encodeURIComponent(path)}`}>
              {t('shell.mfaAction')}
            </a>
          </div>
        </div>
      </main>
    );
  }
  return (
    <PortalProvider me={context.portal} locale={context.locale}>
      <PortalShell language={context.language}>{children}</PortalShell>
    </PortalProvider>
  );
}
