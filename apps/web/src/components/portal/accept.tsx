'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { ErrorNotice, Notice } from '@/components/ui/feedback';
import type { AcceptedInvitationDto } from '@/lib/api-schema';
import { bff, bffRequest } from '@/lib/bff';

/**
 * PI-1 accepting an invitation: the person is signed in with the invited,
 * verified email address. The API links or creates their user and the portal
 * membership; the company is then chosen and the portal opens. Landlords are
 * asked for a second step at their next sign-in (P7-D12).
 */
export function AcceptInvitation({ token, email }: { token: string; email: string }) {
  const t = useTranslations('portal');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [accepted, setAccepted] = useState<AcceptedInvitationDto | null>(null);

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await bff<AcceptedInvitationDto>('portal-invitations/accept', { method: 'POST', body: { token } });
      setAccepted(result);
      await bffRequest('../auth/company', { method: 'POST', body: { companyId: result.companyId, portal: true } }).catch(() => null);
      // A full load: the portal starts from its own context (PS-1). A landlord without a second step signs in again first.
      window.location.assign(result.mfaRequired ? `/auth/login?stepUp=1&returnTo=${encodeURIComponent(`/portal/${result.portal}`)}` : `/portal/${result.portal}`);
    } catch (caught) {
      setError(caught);
      setBusy(false);
    }
  };

  if (accepted) return <Notice tone="success" title={t('accept.done', { company: accepted.companyName })} />;
  return (
    <>
      {error ? <ErrorNotice error={error} /> : null}
      <p>{t('accept.intro', { email })}</p>
      <p>{t('accept.notYou')}</p>
      <div>
        <Button variant="primary" busy={busy} onPress={() => void accept()}>
          {t('accept.action')}
        </Button>
      </div>
    </>
  );
}
