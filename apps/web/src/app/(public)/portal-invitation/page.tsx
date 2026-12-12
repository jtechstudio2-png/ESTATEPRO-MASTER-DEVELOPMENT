import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

import { AcceptInvitation } from '@/components/portal/accept';
import { buttonClass } from '@/components/ui/button-class';
import { Notice } from '@/components/ui/feedback';
import { isApiError } from '@/server/api';
import { myMemberships, pageContext } from '@/server/context';

import styles from '../public.module.css';

export const metadata: Metadata = { title: 'Portal invitation', referrer: 'no-referrer' };

/** Invitation tokens are 32 random bytes in base64url (L5). */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * PI-1 invitation link: sign in (or create the sign-in at the identity
 * provider) with the invited email address, then accept. The token stays in
 * the address only; it is sent once, to the API, on acceptance.
 */
export default async function PortalInvitationPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const token = params['token'] ?? '';
  const t = await getTranslations('portal');
  const context = await pageContext();
  const valid = TOKEN.test(token);
  const here = `/portal-invitation?token=${encodeURIComponent(token)}`;
  let email: string | null = null;
  if (valid && context.signedIn) {
    // A first sign-in has no EstatePro user yet: acceptance creates it.
    email = await myMemberships()
      .then((me) => me.email)
      .catch((error: unknown) => {
        if (isApiError(error, 403)) return null;
        throw error;
      });
  }
  return (
    <main className={styles.frame}>
      <div className={styles.card}>
        <p className={styles.brand}>EstatePro</p>
        <h1>{t('accept.title')}</h1>
        {!valid ? (
          <Notice tone="danger" title={t('accept.invalid')}>
            {t('accept.invalidDetail')}
          </Notice>
        ) : !context.signedIn ? (
          <>
            <p>{t('accept.signInFirst')}</p>
            <div>
              <a className={buttonClass('primary')} href={`/auth/login?returnTo=${encodeURIComponent(here)}`}>
                {t('accept.signIn')}
              </a>
            </div>
          </>
        ) : (
          <AcceptInvitation token={token} email={email ?? t('accept.thisAccount')} />
        )}
      </div>
    </main>
  );
}
