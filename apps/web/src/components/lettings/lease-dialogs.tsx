'use client';

import { useQuery } from '@tanstack/react-query';
import NextLink from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import { ContactSearch } from '@/components/leads/new-lead';
import { MoneyText } from '@/components/sales/sales-labels';
import { useAction } from '@/components/sales/use-sales';
import { useSession } from '@/components/session';
import { ConfirmDialog } from '@/components/ui/dialog';
import { ErrorNotice, Notice, Skeleton } from '@/components/ui/feedback';
import { Checkbox, RadioGroupField, SelectField, TextField } from '@/components/ui/fields';
import { FormProblem, fieldErrorsOf } from '@/components/ui/form-problem';
import type { CloseCheckDto, ContactSummaryDto, LeaseDto, LeasePartyDto, NoticeResultDto, RenewalLeaseBody } from '@/lib/api-schema';
import { bff } from '@/lib/bff';
import { useFormat } from '@/lib/hooks/format';
import { addDays, noticeEnds } from '@/lib/lettings';

import { AmountField, DocumentUploader, useAmountError, useToday } from './fields';
import { RENT_FREQUENCIES } from './labels';
import styles from './lettings.module.css';
import { useLettingsSettings, useMinorUnits } from './use-lettings';

type Close = () => void;
const PARTY_ROLES = ['tenant', 'co_tenant', 'occupant', 'guarantor', 'landlord', 'landlord_agent'] as const;
const SHARE_ROLES = new Set(['tenant', 'co_tenant']);

/** A lease state change that needs nothing but the current version. */
function StepDialog({ lease, path, title, consequence, confirm, done, onClose, danger = false }: { lease: LeaseDto; path: string; title: string; consequence: string; confirm: string; done: string; onClose: Close; danger?: boolean }) {
  const action = useAction();
  return (
    <ConfirmDialog isOpen onOpenChange={(open) => (open ? undefined : onClose())} title={title} consequence={consequence} confirmLabel={confirm} danger={danger} busy={action.busy} onConfirm={() => void action.run(() => bff(`leases/${lease.id}/${path}`, { method: 'POST', version: lease.version, body: {} }), done, onClose)}>
      <FormProblem error={action.error} fields={{}} />
    </ConfirmDialog>
  );
}

export function SendForSignatureDialog({ lease, onClose }: { lease: LeaseDto; onClose: Close }) {
  const t = useTranslations('lettings');
  return <StepDialog lease={lease} path="send-for-signature" title={t('sendTitle', { reference: lease.reference })} consequence={t('sendConsequence')} confirm={t('sendForSignature')} done={t('sentForSignature', { reference: lease.reference })} onClose={onClose} />;
}

export function ReturnToDraftDialog({ lease, onClose }: { lease: LeaseDto; onClose: Close }) {
  const t = useTranslations('lettings');
  return <StepDialog lease={lease} path="return-to-draft" title={t('returnTitle', { reference: lease.reference })} consequence={t('returnConsequence')} confirm={t('returnToDraft')} done={t('returnedToDraft', { reference: lease.reference })} onClose={onClose} />;
}

/** LS-5: the signed lease (scanned clean, P7-D5), the signing and move-in dates. */
export function ActivateLeaseDialog({ lease, onClose }: { lease: LeaseDto; onClose: Close }) {
  const t = useTranslations('lettings');
  const today = useToday();
  const settings = useLettingsSettings();
  const action = useAction();
  const [documentId, setDocumentId] = useState<string | null>(lease.document?.id ?? null);
  const [signedOn, setSignedOn] = useState(today);
  const [moveIn, setMoveIn] = useState(lease.startDate);
  const ids = { signedOn: useId(), moveIn: useId() };
  const required = settings.data?.requireSignedLease ?? true;
  const errors = fieldErrorsOf(action.error);
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('activateTitle', { reference: lease.reference })}
      consequence={t('activateLeaseConsequence', { periods: lease.advancePeriods })}
      confirmLabel={t('activateLease')}
      busy={action.busy}
      canConfirm={signedOn !== '' && (!required || documentId !== null)}
      onConfirm={() =>
        void action.run(
          () => bff(`leases/${lease.id}/activate`, { method: 'POST', version: lease.version, body: { signedOn, ...(documentId ? { documentId } : {}), ...(moveIn ? { moveInDate: moveIn } : {}) } }),
          t('leaseActivated', { reference: lease.reference }),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} fields={{ signedOn: { label: t('signedOn'), id: ids.signedOn }, moveInDate: { label: t('moveIn'), id: ids.moveIn } }} />
      <ul className={styles.checklist}>
        {lease.listing ? <li>{t('onActivateListing', { listing: lease.listing.name })}</li> : null}
        <li>{t('onActivateCharges', { periods: lease.advancePeriods })}</li>
        <li>{t('onActivateInspection')}</li>
      </ul>
      <DocumentUploader
        label={required ? t('signedLeaseRequired') : t('signedLeaseOptional')}
        kind="pdf"
        target={{ entityType: 'lease', entityId: lease.id, title: t('signedLeaseTitle', { reference: lease.reference }), documentTypeCode: 'lease', isSigned: true }}
        onClean={(document) => setDocumentId(document.id)}
        {...(lease.document ? { description: t('signedOnFile', { name: lease.document.name }) } : {})}
      />
      <TextField id={ids.signedOn} label={t('signedOn')} type="date" value={signedOn} onChange={setSignedOn} isRequired error={errors['signedOn']} />
      <TextField id={ids.moveIn} label={t('moveIn')} type="date" value={moveIn} onChange={setMoveIn} error={errors['moveInDate']} />
    </ConfirmDialog>
  );
}

export function CancelLeaseDialog({ lease, onClose }: { lease: LeaseDto; onClose: Close }) {
  const t = useTranslations('lettings');
  const action = useAction();
  const [reason, setReason] = useState('');
  const id = useId();
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('cancelTitle', { reference: lease.reference })}
      consequence={t('cancelConsequence')}
      confirmLabel={t('cancelLease')}
      danger
      busy={action.busy}
      canConfirm={reason.trim().length > 0}
      onConfirm={() => void action.run(() => bff(`leases/${lease.id}/cancel`, { method: 'POST', version: lease.version, body: { reason: reason.trim() } }), t('leaseCancelled', { reference: lease.reference }), onClose)}
    >
      <FormProblem error={action.error} fields={{ reason: { label: t('reason'), id } }} />
      <TextField id={id} label={t('reason')} value={reason} onChange={setReason} multiline maxLength={500} isRequired dir="auto" description={t('noIdNumbers')} error={fieldErrorsOf(action.error)['reason']} />
    </ConfirmDialog>
  );
}

/** LS-6 notice: the end date is computed from the lease's notice days and shown, not enforced as law (P7-D3). */
export function NoticeDialog({ lease, onClose }: { lease: LeaseDto; onClose: Close }) {
  const t = useTranslations('lettings');
  const format = useFormat();
  const today = useToday();
  const action = useAction();
  const [givenBy, setGivenBy] = useState('tenant');
  const [givenOn, setGivenOn] = useState(today);
  const [endsOn, setEndsOn] = useState('');
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<NoticeResultDto | null>(null);
  const ids = { givenOn: useId(), endsOn: useId(), reason: useId() };
  const computed = noticeEnds(givenOn, lease.noticePeriodDays);
  const errors = fieldErrorsOf(action.error);
  if (result) {
    return (
      <ConfirmDialog isOpen onOpenChange={(open) => (open ? undefined : onClose())} title={t('noticeRecorded')} consequence={t('noticeEnds', { date: format.date(result.lease.moveOutDate ?? result.lease.endDate ?? givenOn) })} confirmLabel={t('done')} onConfirm={onClose}>
        {result.chargesAfterEnd.length > 0 ? (
          <Notice tone="warning" title={t('chargesAfterEnd', { count: result.chargesAfterEnd.length })}>
            <ul>
              {result.chargesAfterEnd.map((charge) => (
                <li key={charge.id}>
                  <bdi dir="auto">{charge.description}</bdi> · {format.date(charge.dueDate)} · <MoneyText money={charge.total} />
                </li>
              ))}
            </ul>
          </Notice>
        ) : null}
        {result.agreedNoticeDays !== null && result.noticeDays < result.agreedNoticeDays ? <Notice tone="warning" title={t('shortNotice', { given: result.noticeDays, agreed: result.agreedNoticeDays })} /> : null}
      </ConfirmDialog>
    );
  }
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('noticeTitle', { reference: lease.reference })}
      consequence={t('noticeConsequence')}
      confirmLabel={t('recordNotice')}
      busy={action.busy}
      canConfirm={givenOn !== ''}
      onConfirm={() =>
        void action.run(
          () => bff<NoticeResultDto>(`leases/${lease.id}/notice`, { method: 'POST', version: lease.version, body: { givenBy: givenBy as 'tenant', givenOn, ...(endsOn ? { endsOn } : {}), ...(reason.trim() ? { reason: reason.trim() } : {}) } }),
          t('noticeRecorded'),
          setResult,
        )
      }
    >
      <FormProblem error={action.error} fields={{ givenOn: { label: t('givenOn'), id: ids.givenOn }, endsOn: { label: t('endsOn'), id: ids.endsOn }, reason: { label: t('reason'), id: ids.reason } }} />
      <RadioGroupField label={t('givenBy')} value={givenBy} onChange={setGivenBy} options={(['tenant', 'landlord', 'agent'] as const).map((id) => ({ id, label: t(`givenByName.${id}`) }))} />
      <TextField id={ids.givenOn} label={t('givenOn')} type="date" value={givenOn} onChange={setGivenOn} isRequired error={errors['givenOn']} />
      <TextField
        id={ids.endsOn}
        label={t('endsOn')}
        type="date"
        value={endsOn}
        onChange={setEndsOn}
        error={errors['endsOn']}
        description={computed ? t('endsOnDefault', { date: format.date(computed), days: lease.noticePeriodDays ?? 0 }) : t('endsOnNoTerms')}
      />
      <TextField id={ids.reason} label={t('reason')} value={reason} onChange={setReason} multiline maxLength={500} dir="auto" description={t('noIdNumbers')} error={errors['reason']} />
    </ConfirmDialog>
  );
}

export function EndLeaseDialog({ lease, onClose }: { lease: LeaseDto; onClose: Close }) {
  const t = useTranslations('lettings');
  const today = useToday();
  const action = useAction();
  const [moveOut, setMoveOut] = useState(lease.moveOutDate ?? today);
  const [reason, setReason] = useState('');
  const ids = { moveOut: useId(), reason: useId() };
  const errors = fieldErrorsOf(action.error);
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('endTitle', { reference: lease.reference })}
      consequence={t('endConsequence')}
      confirmLabel={t('endLease')}
      busy={action.busy}
      onConfirm={() => void action.run(() => bff(`leases/${lease.id}/end`, { method: 'POST', version: lease.version, body: { ...(moveOut ? { moveOutDate: moveOut } : {}), ...(reason.trim() ? { reason: reason.trim() } : {}) } }), t('leaseEnded', { reference: lease.reference }), onClose)}
    >
      <FormProblem error={action.error} fields={{ moveOutDate: { label: t('moveOut'), id: ids.moveOut }, reason: { label: t('reason'), id: ids.reason } }} />
      <TextField id={ids.moveOut} label={t('moveOut')} type="date" value={moveOut} onChange={setMoveOut} error={errors['moveOutDate']} />
      <TextField id={ids.reason} label={t('reason')} value={reason} onChange={setReason} multiline maxLength={500} dir="auto" description={t('noIdNumbers')} error={errors['reason']} />
    </ConfirmDialog>
  );
}

/** LS-6 close: each unmet condition with a link to where it is settled (§12.5). */
export function CloseLeaseDialog({ lease, onClose }: { lease: LeaseDto; onClose: Close }) {
  const t = useTranslations('lettings');
  const action = useAction();
  const check = useQuery({ queryKey: ['record', 'close-check', lease.id], queryFn: ({ signal }) => bff<CloseCheckDto>(`leases/${lease.id}/close-check`, { signal }) });
  const tab: Record<CloseCheckDto['conditions'][number]['code'], string> = { balance: 'ledger', receipts: 'ledger', deposit: 'deposit', move_out_inspection: 'inspections' };
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('closeTitle', { reference: lease.reference })}
      consequence={t('closeConsequence')}
      confirmLabel={t('closeLease')}
      busy={action.busy}
      canConfirm={check.data?.canClose ?? false}
      onConfirm={() => void action.run(() => bff(`leases/${lease.id}/close`, { method: 'POST', version: lease.version, body: {} }), t('leaseClosed', { reference: lease.reference }), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
      {check.isPending ? (
        <Skeleton />
      ) : check.isError ? (
        <ErrorNotice error={check.error} onRetry={() => void check.refetch()} />
      ) : (
        <ul className={styles.checklist}>
          {check.data.conditions.map((condition) => (
            <li key={condition.code}>
              <span aria-hidden="true">{condition.met ? '✓ ' : condition.required ? '✗ ' : '– '}</span>
              {t(`close.${condition.code}.${condition.met ? 'met' : 'unmet'}`)}
              {condition.amount ? (
                <>
                  {' '}
                  <MoneyText money={condition.amount} />
                </>
              ) : null}
              {!condition.met && condition.required ? (
                <>
                  {' · '}
                  <NextLink href={`/leases/${lease.id}?tab=${tab[condition.code]}`} onClick={onClose}>
                    {t(`closeLink.${condition.code}`)}
                  </NextLink>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {check.data && !check.data.canClose ? <p className={styles.meta}>{t('closeNeeds')}</p> : null}
    </ConfirmDialog>
  );
}

/** LS-7: the decision, and the renewal lease drawn up from the current terms (opens as a draft). */
export function RenewalDialog({ lease, onClose }: { lease: LeaseDto; onClose: Close }) {
  const t = useTranslations('lettings');
  const format = useFormat();
  const router = useRouter();
  const { can } = useSession();
  const minorUnits = useMinorUnits();
  const amountError = useAmountError();
  const action = useAction();
  const [decision, setDecision] = useState<'renew' | 'not_renewing' | 'later'>('renew');
  const start = lease.endDate ? addDays(lease.endDate, 1) : null;
  const [endDate, setEndDate] = useState(start ? addDays(addDays(lease.endDate!, 1), 364) : '');
  const [rent, setRent] = useState(lease.currentRent.amount);
  const [frequency, setFrequency] = useState<string>(lease.rentFrequency);
  const ids = { endDate: useId(), rent: useId() };
  const errors = fieldErrorsOf(action.error);
  const rentProblem = decision === 'renew' ? amountError(rent, minorUnits(lease.rent.currency)) : undefined;
  const drawUp = decision === 'renew' && can('lease.create');
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={lease.endDate ? t('renewalTitle', { reference: lease.reference, date: format.date(lease.endDate) }) : t('renewalTitleNoEnd', { reference: lease.reference })}
      consequence={drawUp ? t('renewalConsequenceDraft') : t('renewalConsequence')}
      confirmLabel={drawUp ? t('createRenewal') : t('recordDecision')}
      busy={action.busy}
      canConfirm={rentProblem === undefined}
      onConfirm={() =>
        void action.run(
          async () => {
            const decided = await bff<LeaseDto>(`leases/${lease.id}/renewal-decision`, { method: 'POST', version: lease.version, body: { decision } });
            if (!drawUp) return null;
            const body: RenewalLeaseBody = { ...(endDate ? { endDate } : {}), rent: { amount: rent.trim(), currency: lease.rent.currency }, rentFrequency: frequency as RenewalLeaseBody['rentFrequency'] };
            return bff<LeaseDto>(`leases/${lease.id}/renewal`, { method: 'POST', version: decided.version, body, idempotencyKey: crypto.randomUUID() });
          },
          drawUp ? t('renewalDrawnUp') : t('decisionRecorded'),
          (renewal) => {
            onClose();
            if (renewal) router.push(`/leases/${renewal.id}`);
          },
        )
      }
    >
      <FormProblem error={action.error} clientErrors={rentProblem ? { 'rent.amount': rentProblem } : {}} fields={{ endDate: { label: t('endDate'), id: ids.endDate }, 'rent.amount': { label: t('rent'), id: ids.rent } }} />
      <RadioGroupField label={t('decision')} value={decision} onChange={(value) => setDecision(value as typeof decision)} options={(['renew', 'not_renewing', 'later'] as const).map((id) => ({ id, label: t(`decisionName.${id}`) }))} />
      {drawUp ? (
        <>
          <p>{start ? t('renewalStarts', { date: format.date(start) }) : null}</p>
          <TextField id={ids.endDate} label={t('endDate')} type="date" value={endDate} onChange={setEndDate} error={errors['endDate']} />
          <AmountField id={ids.rent} label={t('rent')} currency={lease.rent.currency} value={rent} onChange={setRent} isRequired error={rentProblem ?? errors['rent.amount']} />
          <SelectField label={t('frequencyLabel')} value={frequency} onChange={setFrequency} options={RENT_FREQUENCIES.map((id) => ({ id, label: t(`frequency.${id}`) }))} />
        </>
      ) : null}
    </ConfirmDialog>
  );
}

/** LS-4 add a party (before activation; portal access later through an invitation, PI-1). */
export function AddPartyDialog({ lease, onClose }: { lease: LeaseDto; onClose: Close }) {
  const t = useTranslations('lettings');
  const action = useAction();
  const [contact, setContact] = useState<ContactSummaryDto | null>(null);
  const [role, setRole] = useState<string>('co_tenant');
  const [share, setShare] = useState('');
  const [portal, setPortal] = useState(true);
  const ids = { contact: useId(), share: useId() };
  const errors = fieldErrorsOf(action.error);
  const shareValue = share.trim() === '' ? undefined : Number(share);
  const shareProblem = shareValue !== undefined && (!Number.isFinite(shareValue) || shareValue <= 0 || shareValue > 100) ? t('shareInvalid') : undefined;
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('addPartyTitle', { reference: lease.reference })}
      consequence={t('addPartyConsequence')}
      confirmLabel={t('addParty')}
      busy={action.busy}
      canConfirm={contact !== null && shareProblem === undefined}
      onConfirm={() =>
        void action.run(
          () => bff(`leases/${lease.id}/parties`, { method: 'POST', version: lease.version, body: { contactId: contact!.id, partyRole: role, isPrimary: false, portalAccess: portal, ...(SHARE_ROLES.has(role) && shareValue !== undefined ? { liabilityShare: shareValue } : {}) } }),
          t('partyAdded'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} clientErrors={shareProblem ? { liabilityShare: shareProblem } : {}} fields={{ contactId: { label: t('contact'), id: ids.contact }, liabilityShare: { label: t('share'), id: ids.share } }} />
      <ContactSearch labelId={ids.contact} label={t('contact')} help={t('partyContactHelp')} value={contact} onChange={setContact} {...(errors['contactId'] ? { error: errors['contactId'] } : {})} />
      <RadioGroupField label={t('partyRole')} value={role} onChange={setRole} options={PARTY_ROLES.filter((id) => id !== 'tenant').map((id) => ({ id, label: t(`role.${id}`) }))} />
      {SHARE_ROLES.has(role) ? <TextField id={ids.share} label={t('share')} value={share} onChange={setShare} inputMode="decimal" dir="ltr" description={t('shareHelp')} error={shareProblem ?? errors['liabilityShare']} /> : null}
      <Checkbox isSelected={portal} onChange={setPortal}>
        {t('portalAccess')}
      </Checkbox>
      <p className={styles.meta}>{t('portalAccessHelp')}</p>
    </ConfirmDialog>
  );
}

/** Share and primary flag before activation; portal access at any time (LS-4). */
export function EditPartyDialog({ lease, party, onClose }: { lease: LeaseDto; party: LeasePartyDto; onClose: Close }) {
  const t = useTranslations('lettings');
  const action = useAction();
  const [share, setShare] = useState(party.liabilityShare !== null ? String(party.liabilityShare) : '');
  const [portal, setPortal] = useState(party.portalAccess);
  const [primary, setPrimary] = useState(party.isPrimary);
  const id = useId();
  const editable = lease.status === 'draft' || lease.status === 'pending_signature';
  const shareValue = share.trim() === '' ? null : Number(share);
  const shareProblem = shareValue !== null && (!Number.isFinite(shareValue) || shareValue <= 0 || shareValue > 100) ? t('shareInvalid') : undefined;
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('editPartyTitle', { name: party.contact.name })}
      consequence={editable ? t('editPartyConsequence') : t('editPartyActive')}
      confirmLabel={t('save')}
      busy={action.busy}
      canConfirm={shareProblem === undefined}
      onConfirm={() =>
        void action.run(
          () =>
            bff(`leases/${lease.id}/parties/${party.contact.id}/${party.partyRole}`, {
              method: 'PATCH',
              version: lease.version,
              body: { portalAccess: portal, ...(editable ? { ...(SHARE_ROLES.has(party.partyRole) ? { liabilityShare: shareValue } : {}), ...(party.partyRole === 'tenant' && primary !== party.isPrimary ? { isPrimary: primary } : {}) } : {}) },
            }),
          t('partyUpdated'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} clientErrors={shareProblem ? { liabilityShare: shareProblem } : {}} fields={{ liabilityShare: { label: t('share'), id } }} />
      {editable && SHARE_ROLES.has(party.partyRole) ? <TextField id={id} label={t('share')} value={share} onChange={setShare} inputMode="decimal" dir="ltr" description={t('shareHelp')} error={shareProblem ?? fieldErrorsOf(action.error)['liabilityShare']} /> : null}
      {editable && party.partyRole === 'tenant' ? (
        <Checkbox isSelected={primary} onChange={setPrimary}>
          {t('primaryTenant')}
        </Checkbox>
      ) : null}
      <Checkbox isSelected={portal} onChange={setPortal}>
        {t('portalAccess')}
      </Checkbox>
      <p className={styles.meta}>{t('portalAccessHelp')}</p>
    </ConfirmDialog>
  );
}

export function RemovePartyDialog({ lease, party, onClose }: { lease: LeaseDto; party: LeasePartyDto; onClose: Close }) {
  const t = useTranslations('lettings');
  const action = useAction();
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('removePartyTitle', { name: party.contact.name })}
      consequence={t('removePartyConsequence', { role: t(`role.${party.partyRole}`) })}
      confirmLabel={t('removeParty')}
      danger
      busy={action.busy}
      onConfirm={() => void action.run(() => bff(`leases/${lease.id}/parties/${party.contact.id}/${party.partyRole}`, { method: 'DELETE', version: lease.version }), t('partyRemoved'), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
    </ConfirmDialog>
  );
}
