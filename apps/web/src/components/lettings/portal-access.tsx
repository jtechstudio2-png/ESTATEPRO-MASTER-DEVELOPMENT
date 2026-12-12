'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Ltr } from '@/components/crm/labels';
import { useAction } from '@/components/sales/use-sales';
import { useSession } from '@/components/session';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { ErrorNotice, Skeleton, StatusLabel } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/fields';
import { FormProblem, fieldErrorsOf } from '@/components/ui/form-problem';
import { Facts, Panel } from '@/components/ui/layout';
import type { PortalAccessDto } from '@/lib/api-schema';
import { bff } from '@/lib/bff';
import { useFormat } from '@/lib/hooks/format';

import styles from './lettings.module.css';

type AccessState = 'member' | 'ended' | 'invited' | 'expired' | 'none';

/** One word for where the contact stands, from the membership and the latest invitation. */
export function accessState(access: Pick<PortalAccessDto, 'membership' | 'invitation'>, now = Date.now()): AccessState {
  if (access.membership && access.membership.endedAt === null && access.membership.status === 'active') return 'member';
  const invitation = access.invitation;
  if (invitation?.state === 'open') return Date.parse(invitation.expiresAt) > now ? 'invited' : 'expired';
  if (invitation?.state === 'expired') return 'expired';
  if (access.membership) return 'ended';
  return 'none';
}

const TONE = { member: 'success', invited: 'info', expired: 'warning', ended: 'neutral', none: 'neutral' } as const;

export function usePortalAccess(contactId: string) {
  return useQuery({ queryKey: ['record', 'portal-access', contactId], queryFn: ({ signal }) => bff<PortalAccessDto>(`contacts/${contactId}/portal-access`, { signal }) });
}

/**
 * PI-1 portal access for one contact (contact record X-C3, lease parties):
 * whether they can sign in, the open invitation, and exactly which leases
 * and properties the portal would show them. Inviting, resending and ending
 * access need `portal.invite`; the API decides which portal an invitation
 * opens and refuses when there is nothing to show (W7-D4).
 */
export function PortalAccessPanel({ contactId, contactName, headingLevel = 2 }: { contactId: string; contactName: string; portal?: 'tenant' | 'landlord'; headingLevel?: 2 | 3 }) {
  const t = useTranslations('portal');
  const format = useFormat();
  const { can, readOnly } = useSession();
  const access = usePortalAccess(contactId);
  const [dialog, setDialog] = useState<'invite' | 'resend' | 'remove' | null>(null);
  const manage = can('portal.invite') && !readOnly;
  const title = t('accessFor', { name: contactName });
  if (access.isPending) {
    return (
      <Panel title={title} headingLevel={headingLevel}>
        <Skeleton />
      </Panel>
    );
  }
  if (access.isError) {
    return (
      <Panel title={title} headingLevel={headingLevel}>
        <ErrorNotice error={access.error} onRetry={() => void access.refetch()} />
      </Panel>
    );
  }
  const data = access.data;
  const state = accessState(data);
  const close = () => setDialog(null);
  const invitation = data.invitation;
  const hasAccess = state === 'member' || state === 'invited';

  return (
    <Panel
      title={title}
      headingLevel={headingLevel}
      actions={
        manage ? (
          <>
            {(state === 'none' || state === 'ended' || state === 'expired') && data.invitablePortal ? <Button onPress={() => setDialog('invite')}>{t('invite')}</Button> : null}
            {state === 'invited' ? <Button onPress={() => setDialog('resend')}>{t('resend')}</Button> : null}
            {hasAccess ? (
              <Button variant="danger" onPress={() => setDialog('remove')}>
                {state === 'member' ? t('endAccess') : t('withdraw')}
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      <p>
        <StatusLabel tone={TONE[state]}>{t(`state.${state}`)}</StatusLabel>
      </p>
      <Facts
        items={[
          data.membership ? { label: t('portalName'), value: t(`portalKind.${data.membership.portal}`) } : null,
          data.membership?.joinedAt ? { label: t('joined'), value: format.date(data.membership.joinedAt) } : null,
          data.membership?.endedAt ? { label: t('ended'), value: format.date(data.membership.endedAt) } : null,
          data.membership ? { label: t('twoStep'), value: data.membership.mfaRequired ? t('required') : t('optional') } : null,
          invitation ? { label: t('invitedTo'), value: <Ltr>{invitation.email}</Ltr> } : null,
          invitation && state === 'invited' ? { label: t('expires'), value: format.dateTime(invitation.expiresAt) } : null,
          invitation?.acceptedAt ? { label: t('accepted'), value: format.date(invitation.acceptedAt) } : null,
        ]}
      />
      <p>
        <strong>{t('wouldSee')}</strong>
      </p>
      {data.leases.length === 0 && data.landlordProperties.length === 0 ? (
        <p>{t('nothingToShow')}</p>
      ) : (
        <ul className={styles.list}>
          {data.leases.map((lease) => (
            <li key={lease.id}>
              <Ltr>{lease.reference}</Ltr> · {t(`capacity.${lease.capacity}`)}
            </li>
          ))}
          {data.landlordProperties.map((property) => (
            <li key={property.id}>
              <bdi dir="auto">{property.name}</bdi> · {t('capacity.landlord')}
            </li>
          ))}
        </ul>
      )}
      {!data.invitablePortal && state !== 'member' ? <p className={styles.meta}>{t('cannotInvite')}</p> : null}
      {dialog === 'invite' && data.invitablePortal ? <InviteDialog contactId={contactId} contactName={contactName} portal={data.invitablePortal} onClose={close} /> : null}
      {dialog === 'resend' ? <SimpleAction contactId={contactId} kind="resend" onClose={close} /> : null}
      {dialog === 'remove' ? <SimpleAction contactId={contactId} kind="remove" onClose={close} /> : null}
    </Panel>
  );
}

function InviteDialog({ contactId, contactName, portal, onClose }: { contactId: string; contactName: string; portal: 'tenant' | 'landlord'; onClose: () => void }) {
  const t = useTranslations('portal');
  const action = useAction();
  const [email, setEmail] = useState('');
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('inviteTitle', { name: contactName, portal: t(`portalKind.${portal}`) })}
      consequence={t('inviteConsequence')}
      confirmLabel={t('sendInvitation')}
      busy={action.busy}
      onConfirm={() => void action.run(() => bff(`contacts/${contactId}/portal-invitations`, { method: 'POST', body: email.trim() ? { email: email.trim() } : {} }), t('invitationSent'), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
      <TextField label={t('email')} type="email" value={email} onChange={setEmail} dir="ltr" autoComplete="off" description={t('emailHelp')} error={fieldErrorsOf(action.error)['email']} />
    </ConfirmDialog>
  );
}

function SimpleAction({ contactId, kind, onClose }: { contactId: string; kind: 'resend' | 'remove'; onClose: () => void }) {
  const t = useTranslations('portal');
  const action = useAction();
  const remove = kind === 'remove';
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={remove ? t('endAccessTitle') : t('resend')}
      consequence={remove ? t('endAccessConsequence') : t('resendConsequence')}
      confirmLabel={remove ? t('endAccess') : t('resend')}
      danger={remove}
      busy={action.busy}
      onConfirm={() =>
        void action.run(
          () => (remove ? bff(`contacts/${contactId}/portal-access`, { method: 'DELETE' }) : bff(`contacts/${contactId}/portal-invitations/resend`, { method: 'POST', body: {} })),
          remove ? t('accessEnded') : t('invitationResent'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} fields={{}} />
    </ConfirmDialog>
  );
}
