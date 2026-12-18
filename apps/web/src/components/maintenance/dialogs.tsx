'use client';

import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import { AmountField, DocumentUploader, useAmountError } from '@/components/lettings/fields';
import { useMinorUnits } from '@/components/lettings/use-lettings';
import { RecordSearch } from '@/components/sales/record-search';
import { MoneyText } from '@/components/sales/sales-labels';
import { useAction } from '@/components/sales/use-sales';
import { useSession } from '@/components/session';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Notice } from '@/components/ui/feedback';
import { Checkbox, RadioGroupField, SelectField, TextField } from '@/components/ui/fields';
import { FormProblem, fieldErrorsOf } from '@/components/ui/form-problem';
import { type PickedMember, PeoplePicker } from '@/components/ui/people-picker';
import type { SupplierDto, SupplierPageDto, WorkOrderDto } from '@/lib/api-schema';
import { bff, query } from '@/lib/bff';
import { instantToZoned, zonedToInstant } from '@/lib/time';

import { PHOTO_STAGES, type PhotoStage, RESPONSIBILITIES, type CostResponsibility, useDuration } from './labels';
import { useMaintenanceSettings, useSlaPolicies, useWorkOrderPhotos } from './use-maintenance';

type Props = { record: WorkOrderDto; onClose: () => void };
/** The fields a lifecycle step needs, so a technician's job (TJ-2) uses the same dialogs as the record. */
type StepRecord = Pick<WorkOrderDto, 'id' | 'reference' | 'version'>;

const closeOn = (onClose: () => void) => (open: boolean) => (open ? undefined : onClose());

/** A supplier in scope with their insurance status (P8-D7). */
export function SupplierSearch({ value, onChange, label, error, isRequired }: { value: { id: string; label: string } | null; onChange: (value: SupplierDto | null) => void; label: string; error?: string | undefined; isRequired?: boolean }) {
  const t = useTranslations('maintenance');
  return (
    <RecordSearch<SupplierDto>
      label={label}
      value={value}
      isRequired={isRequired ?? false}
      error={error}
      onChange={onChange}
      queryKey="maintenance-supplier-search"
      fetch={async (term) => (await bff<SupplierPageDto>(`suppliers${query({ q: term, limit: 10 })}`)).data}
      textOf={(item) => item.name}
      render={(item) => (
        <>
          <bdi dir="auto">{item.name}</bdi> · {t(`insurance.${item.insurance.status}`)}
        </>
      )}
    />
  );
}

/** Insurance in words with an icon, never colour alone. */
export function InsuranceText({ insurance }: { insurance: SupplierDto['insurance'] }) {
  const t = useTranslations('maintenance');
  return (
    <span>
      {insurance.status === 'valid' ? '✓ ' : insurance.status === 'missing' ? '' : '⚠ '}
      {t(`insurance.${insurance.status}`)}
    </span>
  );
}

/** MR-4 triage: priority (starts the SLA clock, P8-D5), duplicates, unit availability. */
export function TriageDialog({ record, onClose, then }: Props & { then?: () => void }) {
  const t = useTranslations('maintenance');
  const { can } = useSession();
  const action = useAction();
  const policies = useSlaPolicies();
  const settings = useMaintenanceSettings();
  const duration = useDuration();
  const [priority, setPriority] = useState<string | null>(record.priority?.code ?? null);
  const [duplicate, setDuplicate] = useState<string>('none');
  const [underMaintenance, setUnderMaintenance] = useState(false);
  const chosen = policies.data?.find((policy) => policy.priorityCode === priority) ?? null;
  const officeHours = settings.data?.workingHours.find((hours) => hours.office.id === record.officeId);
  const noHours = chosen?.businessHoursOnly === true && !officeHours;
  const isDuplicate = duplicate !== 'none';
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={closeOn(onClose)}
      title={t('triageTitle', { reference: record.reference })}
      consequence={isDuplicate ? t('duplicateConsequence') : t('triageConsequence')}
      confirmLabel={isDuplicate ? t('cancelAsDuplicate') : then ? t('saveAndAssign') : t('save')}
      danger={isDuplicate}
      busy={action.busy}
      canConfirm={isDuplicate || priority !== null}
      onConfirm={() =>
        void action.run(
          () =>
            bff(`work-orders/${record.id}/triage`, {
              method: 'POST',
              version: record.version,
              body: isDuplicate ? { duplicateOfId: duplicate } : { priorityCode: priority!, ...(underMaintenance ? { unitUnderMaintenance: true } : {}) },
            }),
          isDuplicate ? t('cancelledDuplicate') : t('triaged'),
          () => {
            onClose();
            if (!isDuplicate) then?.();
          },
        )
      }
    >
      <FormProblem error={action.error} fields={{}} />
      {record.possibleDuplicates.length > 0 ? (
        <RadioGroupField
          label={t('possibleDuplicates')}
          value={duplicate}
          onChange={setDuplicate}
          options={[{ id: 'none', label: t('notDuplicate') }, ...record.possibleDuplicates.map((other) => ({ id: other.id, label: t('duplicateOf', { reference: other.name }) }))]}
        />
      ) : null}
      {isDuplicate ? null : (
        <>
          <RadioGroupField
            label={t('priority')}
            value={priority ?? ''}
            onChange={setPriority}
            isRequired
            options={(policies.data ?? []).map((policy) => ({
              id: policy.priorityCode,
              label: `${policy.name} — ${t('targets', { response: duration(policy.responseMinutes), resolution: duration(policy.resolutionMinutes) })} · ${policy.businessHoursOnly ? t('businessHours') : t('onTheClock')}`,
            }))}
            error={fieldErrorsOf(action.error)['priorityCode']}
          />
          {noHours ? <Notice tone="info" title={t('noWorkingHours')} /> : null}
          {settings.data && !settings.data.publicHolidaysApplied ? <p>{t('holidaysNotApplied')}</p> : null}
          {record.unit && record.unitState?.availability === 'available' && can('property.update') ? (
            <Checkbox isSelected={underMaintenance} onChange={setUnderMaintenance}>
              {t('markUnderMaintenance', { unit: record.unit.name })}
            </Checkbox>
          ) : null}
        </>
      )}
    </ConfirmDialog>
  );
}

/** Visit times in the property's time zone (MR-5). */
function VisitFields({ timezone, start, end, onStart, onEnd, errors }: { timezone: string; start: string; end: string; onStart: (value: string) => void; onEnd: (value: string) => void; errors: Record<string, string> }) {
  const t = useTranslations('maintenance');
  return (
    <>
      <TextField label={t('visitStart')} type="datetime-local" value={start} onChange={onStart} description={t('inZone', { zone: timezone })} error={errors['scheduledStart']} />
      <TextField label={t('visitEnd')} type="datetime-local" value={end} onChange={onEnd} description={t('inZone', { zone: timezone })} error={errors['scheduledEnd']} />
    </>
  );
}

/** MR-5 assign and schedule: a staff member or an insured supplier; an uninsured supplier needs an audited override (P8-D7). */
export function AssignDialog({ record, onClose }: Props) {
  const t = useTranslations('maintenance');
  const { can } = useSession();
  const action = useAction();
  const [kind, setKind] = useState<'member' | 'supplier'>(record.activeAssignment?.kind ?? 'member');
  const [member, setMember] = useState<PickedMember | null>(null);
  const [supplier, setSupplier] = useState<SupplierDto | null>(null);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [override, setOverride] = useState('');
  const [tellTenant, setTellTenant] = useState(false);
  const errors = fieldErrorsOf(action.error);
  const uninsured = kind === 'supplier' && supplier !== null && supplier.insurance.status !== 'valid' && supplier.insurance.status !== 'expiring';
  const canOverride = can('maintenance.approve') !== undefined;
  const scheduledStart = start ? zonedToInstant(start, record.timezone) : null;
  const scheduledEnd = end ? zonedToInstant(end, record.timezone) : null;
  const ready = (kind === 'member' ? member !== null : supplier !== null && (!uninsured || (canOverride && override.trim() !== ''))) && (start === '') === (end === '');
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={closeOn(onClose)}
      title={t('assignTitle', { reference: record.reference })}
      consequence={record.activeAssignment ? t('reassignConsequence', { name: record.activeAssignment.assignee.name }) : t('assignConsequence')}
      confirmLabel={t('assign')}
      busy={action.busy}
      canConfirm={ready}
      onConfirm={() =>
        void action.run(
          async () => {
            const assigned = await bff<WorkOrderDto>(`work-orders/${record.id}/assignments`, {
              method: 'POST',
              version: record.version,
              body: {
                ...(kind === 'member' ? { membershipId: member!.membershipId } : { supplierContactId: supplier!.id }),
                ...(scheduledStart && scheduledEnd ? { scheduledStart, scheduledEnd } : {}),
                ...(uninsured ? { insuranceOverrideReason: override.trim() } : {}),
              },
            });
            if (tellTenant && scheduledStart && scheduledEnd && record.lease) {
              await bff(`work-orders/${record.id}/updates`, { method: 'POST', body: { body: t('visitMessage', { start: start.replace('T', ' '), end: end.replace('T', ' '), zone: record.timezone }), visibility: 'tenant' } });
            }
            return assigned;
          },
          t('assigned'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} fields={{}} />
      <RadioGroupField label={t('assignTo')} value={kind} onChange={(value) => setKind(value as 'member' | 'supplier')} options={[{ id: 'member', label: t('staffMember') }, { id: 'supplier', label: t('supplier') }]} />
      {kind === 'member' ? (
        <PeoplePicker label={t('staffMember')} value={member} onChange={setMember} permission="maintenance.update" officeId={record.officeId} isRequired error={errors['membershipId']} description={t('memberHelp')} />
      ) : (
        <>
          <SupplierSearch label={t('supplier')} value={supplier ? { id: supplier.id, label: supplier.name } : null} onChange={setSupplier} isRequired error={errors['supplierContactId']} />
          {supplier ? (
            <p>
              {t('insuranceLabel')}: <InsuranceText insurance={supplier.insurance} />
            </p>
          ) : null}
          {uninsured ? (
            canOverride ? (
              <>
                <Notice tone="warning" title={t('uninsured', { name: supplier.name })} />
                <TextField label={t('overrideReason')} value={override} onChange={setOverride} isRequired multiline maxLength={500} dir="auto" description={t('overrideHelp')} error={errors['insuranceOverrideReason']} />
              </>
            ) : (
              <Notice tone="warning" title={t('uninsuredNoOverride', { name: supplier.name })} />
            )
          ) : null}
        </>
      )}
      <VisitFields timezone={record.timezone} start={start} end={end} onStart={setStart} onEnd={setEnd} errors={errors} />
      {record.lease && start && end ? (
        <Checkbox isSelected={tellTenant} onChange={setTellTenant}>
          {t('tellTenantVisit')}
        </Checkbox>
      ) : null}
    </ConfirmDialog>
  );
}

/** Book or move the visit of the active assignment (MR-5, TJ-2). */
export function ScheduleDialog({ record, onClose }: Props) {
  const t = useTranslations('maintenance');
  const action = useAction();
  const active = record.activeAssignment;
  const [start, setStart] = useState(active?.scheduledStart ? instantToZoned(active.scheduledStart, record.timezone) : '');
  const [end, setEnd] = useState(active?.scheduledEnd ? instantToZoned(active.scheduledEnd, record.timezone) : '');
  const scheduledStart = start ? zonedToInstant(start, record.timezone) : null;
  const scheduledEnd = end ? zonedToInstant(end, record.timezone) : null;
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={closeOn(onClose)}
      title={t('scheduleTitle', { reference: record.reference })}
      consequence={t('scheduleConsequence')}
      confirmLabel={t('save')}
      busy={action.busy}
      canConfirm={scheduledStart !== null && scheduledEnd !== null}
      onConfirm={() => void action.run(() => bff(`work-orders/${record.id}/schedule`, { method: 'POST', body: { scheduledStart: scheduledStart!, scheduledEnd: scheduledEnd! } }), t('visitBooked'), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
      <VisitFields timezone={record.timezone} start={start} end={end} onStart={setStart} onEnd={setEnd} errors={fieldErrorsOf(action.error)} />
    </ConfirmDialog>
  );
}

/** MR-6 add a supplier's quote, with its document uploaded to the work order. */
export function AddQuoteDialog({ record, onClose }: Props) {
  const t = useTranslations('maintenance');
  const { session } = useSession();
  const action = useAction();
  const minor = useMinorUnits();
  const amountError = useAmountError();
  const currency = record.estimate?.currency ?? record.costSummary.acceptedQuote?.currency ?? session.company.baseCurrencyCode;
  const [supplier, setSupplier] = useState<SupplierDto | null>(null);
  const [amount, setAmount] = useState('');
  const [tax, setTax] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const errors = fieldErrorsOf(action.error);
  const amountProblem = amount ? amountError(amount, minor(currency)) : undefined;
  const taxProblem = tax ? amountError(tax, minor(currency), false) : undefined;
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={closeOn(onClose)}
      title={t('addQuoteTitle', { reference: record.reference })}
      consequence={t('addQuoteConsequence')}
      confirmLabel={t('addQuote')}
      busy={action.busy}
      canConfirm={supplier !== null && amount !== '' && !amountProblem && !taxProblem}
      onConfirm={() =>
        void action.run(
          () =>
            bff(`work-orders/${record.id}/quotes`, {
              method: 'POST',
              body: {
                supplierContactId: supplier!.id,
                amount: { amount: amount.trim(), currency },
                ...(tax.trim() ? { taxAmount: tax.trim() } : {}),
                ...(validUntil ? { validUntil } : {}),
                ...(documentId ? { documentId } : {}),
                ...(notes.trim() ? { notes: notes.trim() } : {}),
              },
            }),
          t('quoteAdded'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} fields={{}} />
      <SupplierSearch label={t('supplier')} value={supplier ? { id: supplier.id, label: supplier.name } : null} onChange={setSupplier} isRequired error={errors['supplierContactId']} />
      <AmountField label={t('quoteAmount')} currency={currency} value={amount} onChange={setAmount} isRequired error={amountProblem ?? errors['amount.amount'] ?? errors['amount']} />
      <AmountField label={t('tax')} currency={currency} value={tax} onChange={setTax} error={taxProblem ?? errors['taxAmount']} />
      <TextField label={t('validUntil')} type="date" value={validUntil} onChange={setValidUntil} error={errors['validUntil']} />
      <DocumentUploader label={t('quoteDocument')} kind="pdf" target={{ entityType: 'maintenance_request', entityId: record.id, title: t('quoteDocumentTitle', { reference: record.reference }), documentTypeCode: 'quote' }} onClean={(document) => setDocumentId(document.id)} />
      <TextField label={t('notes')} value={notes} onChange={setNotes} multiline maxLength={2000} dir="auto" />
    </ConfirmDialog>
  );
}

/** MR-6 send to the landlord for approval: the accepted quote, or an estimate without one (P8-D9). */
export function RequestApprovalDialog({ record, onClose }: Props) {
  const t = useTranslations('maintenance');
  const { session } = useSession();
  const action = useAction();
  const minor = useMinorUnits();
  const amountError = useAmountError();
  const accepted = record.costSummary.acceptedQuote;
  const currency = record.estimate?.currency ?? session.company.baseCurrencyCode;
  const [estimate, setEstimate] = useState(record.estimate?.amount ?? '');
  const problem = accepted ? undefined : amountError(estimate, minor(currency));
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={closeOn(onClose)}
      title={t('requestApprovalTitle', { name: record.approval.landlord?.name ?? '' })}
      consequence={t('requestApprovalConsequence')}
      confirmLabel={t('sendForApproval')}
      busy={action.busy}
      canConfirm={!problem}
      onConfirm={() => void action.run(() => bff(`work-orders/${record.id}/approval-requests`, { method: 'POST', version: record.version, body: accepted ? {} : { estimate: { amount: estimate.trim(), currency } } }), t('approvalRequested'), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
      {accepted ? (
        <p>
          {t('acceptedQuoteAmount')}: <MoneyText money={accepted} />
        </p>
      ) : (
        <AmountField label={t('estimate')} currency={currency} value={estimate} onChange={setEstimate} isRequired error={problem ?? fieldErrorsOf(action.error)['estimate']} />
      )}
      {record.approval.limit ? (
        <p>
          {t('limitOf', { reference: record.approval.agreement?.name ?? '' })}: <MoneyText money={record.approval.limit} />
        </p>
      ) : null}
    </ConfirmDialog>
  );
}

/** MR-7 a landlord's decision given outside the portal, with its evidence (`maintenance.approve`). */
export function DecisionDialog({ record, onClose }: Props) {
  const t = useTranslations('maintenance');
  const action = useAction();
  const [decision, setDecision] = useState<'approved' | 'rejected'>('approved');
  const [reason, setReason] = useState('');
  const [documentId, setDocumentId] = useState<string | null>(null);
  const errors = fieldErrorsOf(action.error);
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={closeOn(onClose)}
      title={t('decisionTitle', { name: record.approval.landlord?.name ?? '' })}
      consequence={t('decisionConsequence')}
      confirmLabel={t('recordDecision')}
      busy={action.busy}
      danger={decision === 'rejected'}
      canConfirm={documentId !== null && (decision === 'approved' || reason.trim() !== '')}
      onConfirm={() =>
        void action.run(
          () => bff(`work-orders/${record.id}/approval`, { method: 'POST', version: record.version, body: { decision, ...(reason.trim() ? { reason: reason.trim() } : {}), documentId: documentId! } }),
          t('decisionRecorded'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} fields={{}} />
      {record.approval.asked ? (
        <p>
          {t('askedAbout')}: <MoneyText money={record.approval.asked} />
        </p>
      ) : null}
      <RadioGroupField label={t('decision')} value={decision} onChange={(value) => setDecision(value as 'approved' | 'rejected')} options={[{ id: 'approved', label: t('approved') }, { id: 'rejected', label: t('rejected') }]} />
      <TextField label={t('reason')} value={reason} onChange={setReason} isRequired={decision === 'rejected'} multiline maxLength={1000} dir="auto" description={t('reasonToReject')} error={errors['reason']} />
      <DocumentUploader label={t('evidence')} kind="pdf" target={{ entityType: 'maintenance_request', entityId: record.id, title: t('evidenceTitle', { reference: record.reference }), documentTypeCode: 'approval_evidence' }} onClean={(document) => setDocumentId(document.id)} description={t('evidenceHelp')} />
    </ConfirmDialog>
  );
}

/** A reason dialog for hold (MR-8; the SLA keeps running, P8-D5), cancel (final) and reopen ("not fixed", P8-D4). */
export function ReasonDialog({ record, onClose, kind }: { record: StepRecord; onClose: () => void; kind: 'hold' | 'cancel' | 'reopen' }) {
  const t = useTranslations('maintenance');
  const action = useAction();
  const [reason, setReason] = useState('');
  const id = useId();
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={closeOn(onClose)}
      title={t(`${kind}Title`, { reference: record.reference })}
      consequence={t(`${kind}Consequence`)}
      confirmLabel={t(`${kind}Action`)}
      danger={kind === 'cancel'}
      busy={action.busy}
      canConfirm={reason.trim() !== ''}
      onConfirm={() => void action.run(() => bff(`work-orders/${record.id}/${kind}`, { method: 'POST', version: record.version, body: { reason: reason.trim() } }), t(`${kind}Done`), onClose)}
    >
      <FormProblem error={action.error} fields={{ reason: { label: t('reason'), id } }} />
      <TextField id={id} label={t('reason')} value={reason} onChange={setReason} isRequired multiline maxLength={1000} dir="auto" error={fieldErrorsOf(action.error)['reason']} />
    </ConfirmDialog>
  );
}

/** Start and resume: a confirmation that names the effect (§10). */
export function StepDialog({ record, onClose, kind }: { record: StepRecord; onClose: () => void; kind: 'start' | 'resume' }) {
  const t = useTranslations('maintenance');
  const action = useAction();
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={closeOn(onClose)}
      title={t(`${kind}Title`, { reference: record.reference })}
      consequence={t(`${kind}Consequence`)}
      confirmLabel={t(`${kind}Action`)}
      busy={action.busy}
      onConfirm={() => void action.run(() => bff(`work-orders/${record.id}/${kind}`, { method: 'POST', version: record.version, body: {} }), t(`${kind}Done`), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
    </ConfirmDialog>
  );
}

/** MR-9 complete with evidence: what was done, the "after" photo where required, the supplier's invoice (P8-D16). */
export function CompleteDialog({ record, onClose, photosHref, supplierJob = false, invoiceId = null }: { record: StepRecord & { photosRequired: boolean }; onClose: () => void; photosHref?: string; supplierJob?: boolean; invoiceId?: string | null }) {
  const t = useTranslations('maintenance');
  const action = useAction();
  const photos = useWorkOrderPhotos(record.id);
  const [note, setNote] = useState('');
  const [minutes, setMinutes] = useState('');
  const [invoice, setInvoice] = useState<string | null>(invoiceId);
  const id = useId();
  const hasAfter = (photos.data ?? []).some((photo) => photo.stage === 'after');
  const blockers = [record.photosRequired && !hasAfter ? t('needAfterPhoto') : null, supplierJob && !invoice ? t('needInvoice') : null].filter((entry): entry is string => entry !== null);
  const minutesValue = minutes.trim() === '' ? null : Number(minutes);
  const minutesProblem = minutesValue !== null && (!Number.isInteger(minutesValue) || minutesValue < 1 || minutesValue > 10_000) ? t('minutesInvalid') : undefined;
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={closeOn(onClose)}
      title={t('completeTitle', { reference: record.reference })}
      consequence={t('completeConsequence')}
      confirmLabel={t('markComplete')}
      busy={action.busy}
      canConfirm={note.trim() !== '' && blockers.length === 0 && !minutesProblem}
      onConfirm={() =>
        void action.run(
          async () => {
            if (minutesValue !== null) await bff(`work-orders/${record.id}/work-logs`, { method: 'POST', body: { labourMinutes: minutesValue } });
            const current = minutesValue !== null ? await bff<{ version: number }>(`work-orders/${record.id}`) : record;
            return bff(`work-orders/${record.id}/complete`, { method: 'POST', version: current.version, body: { note: note.trim(), ...(invoice ? { invoiceDocumentId: invoice } : {}) } });
          },
          t('completeDone'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} fields={{ note: { label: t('whatWasDone'), id } }} />
      {blockers.length > 0 ? (
        <Notice tone="warning" title={t('notYet')}>
          <ul>
            {blockers.map((blocker) => (
              <li key={blocker}>{blocker}</li>
            ))}
          </ul>
          {photosHref && record.photosRequired && !hasAfter ? <a href={photosHref}>{t('goToPhotos')}</a> : null}
        </Notice>
      ) : null}
      <TextField id={id} label={t('whatWasDone')} value={note} onChange={setNote} isRequired multiline maxLength={4000} dir="auto" description={t('noIdNumbers')} error={fieldErrorsOf(action.error)['note']} />
      <TextField label={t('timeMinutes')} value={minutes} onChange={setMinutes} inputMode="numeric" dir="ltr" description={t('timeHelp')} error={minutesProblem} />
      {supplierJob ? (
        <DocumentUploader label={t('supplierInvoice')} kind="pdf" target={{ entityType: 'maintenance_request', entityId: record.id, title: t('invoiceTitle', { reference: record.reference }), documentTypeCode: 'invoice' }} onClean={(document) => setInvoice(document.id)} />
      ) : null}
    </ConfirmDialog>
  );
}

/** MR-10 close: actual cost (0 for nil), who pays, the tenant's recharge (`rent.manage`), the unit made available. Closing is final. */
export function CloseDialog({ record, onClose }: Props) {
  const t = useTranslations('maintenance');
  const { session, can } = useSession();
  const action = useAction();
  const minor = useMinorUnits();
  const amountError = useAmountError();
  const suggested = record.costSummary.acceptedQuote ?? record.costSummary.workLogged ?? record.estimate;
  const currency = suggested?.currency ?? session.company.baseCurrencyCode;
  const [cost, setCost] = useState(suggested?.amount ?? '');
  const [who, setWho] = useState<CostResponsibility | ''>(record.costResponsibility ?? '');
  const [recharge, setRecharge] = useState(false);
  const [rechargeAmount, setRechargeAmount] = useState('');
  const [makeAvailable, setMakeAvailable] = useState(record.unitState?.forWorkOrder?.id === record.id);
  const nil = who === 'none';
  const costValue = nil ? '0' : cost;
  const costProblem = nil ? undefined : amountError(cost, minor(currency));
  const canRecharge = who === 'tenant' && record.lease !== null && can('rent.manage') !== undefined;
  const rechargeProblem = recharge ? amountError(rechargeAmount, minor(currency)) : undefined;
  const errors = fieldErrorsOf(action.error);
  const format = useFormatDate();
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={closeOn(onClose)}
      title={t('closeTitle', { reference: record.reference })}
      consequence={t('closeConsequence')}
      confirmLabel={t('closeAction')}
      busy={action.busy}
      canConfirm={who !== '' && !costProblem && !rechargeProblem}
      onConfirm={() =>
        void action.run(
          () =>
            bff(`work-orders/${record.id}/close`, {
              method: 'POST',
              version: record.version,
              body: {
                actualCost: { amount: costValue.trim(), currency },
                costResponsibility: who as CostResponsibility,
                ...(canRecharge && recharge ? { recharge: { amount: rechargeAmount.trim() } } : {}),
                ...(makeAvailable ? { makeUnitAvailable: true } : {}),
              },
            }),
          t('closed'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} fields={{}} />
      <RadioGroupField label={t('whoPays')} value={who} onChange={(value) => setWho(value as CostResponsibility)} isRequired options={RESPONSIBILITIES.map((id) => ({ id, label: t(`responsibility.${id}`) }))} error={errors['costResponsibility']} />
      {nil ? (
        <p>{t('nilCost')}</p>
      ) : (
        <AmountField label={t('actualCost')} currency={currency} value={cost} onChange={setCost} isRequired error={costProblem ?? errors['actualCost.amount'] ?? errors['actualCost']} description={suggested ? t('costSuggestion') : undefined} />
      )}
      {who === 'tenant' ? (
        canRecharge ? (
          <>
            <Checkbox isSelected={recharge} onChange={setRecharge}>
              {t('addRecharge', { reference: record.lease!.name })}
            </Checkbox>
            {recharge ? <AmountField label={t('rechargeAmount')} currency={currency} value={rechargeAmount} onChange={setRechargeAmount} isRequired error={rechargeProblem ?? errors['recharge.amount']} /> : null}
          </>
        ) : (
          <p>{record.lease ? t('rechargeNeedsRent') : t('rechargeNeedsLease')}</p>
        )
      ) : null}
      {who === 'landlord' ? <Notice tone="info" title={t('landlordPostingLater')} /> : null}
      {record.unitState?.availability === 'under_maintenance' && record.unit ? (
        <Checkbox isSelected={makeAvailable} onChange={setMakeAvailable}>
          {t('makeAvailable', { unit: record.unit.name })}
        </Checkbox>
      ) : null}
      {record.tenantConfirmedAt ? <p>{t('tenantConfirmedOn', { date: format(record.tenantConfirmedAt) })}</p> : null}
    </ConfirmDialog>
  );
}

function useFormatDate(): (iso: string) => string {
  const { session } = useSession();
  return (iso) => new Intl.DateTimeFormat(session.locale, { dateStyle: 'medium', timeZone: session.timezone }).format(new Date(iso));
}

/** X-U2 / MR-3: mark the unit "Under maintenance" for this work order, or available again (P8-D14, `property.update`). */
export function UnitAvailabilityDialog({ record, onClose }: Props) {
  const t = useTranslations('maintenance');
  const action = useAction();
  const state = record.unitState!;
  const marking = state.availability !== 'under_maintenance';
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={closeOn(onClose)}
      title={marking ? t('markUnderMaintenanceTitle', { unit: record.unit?.name ?? '' }) : t('makeAvailableTitle', { unit: record.unit?.name ?? '' })}
      consequence={marking ? t('underMaintenanceConsequence') : t('availableConsequence')}
      confirmLabel={marking ? t('markUnderMaintenanceAction') : t('makeAvailableAction')}
      busy={action.busy}
      onConfirm={() =>
        void action.run(
          () => bff(`units/${record.unit!.id}/availability`, { method: 'POST', version: state.version, body: marking ? { availability: 'under_maintenance', workOrderId: record.id } : { availability: 'available' } }),
          marking ? t('unitUnderMaintenance') : t('unitAvailable'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} fields={{}} />
    </ConfirmDialog>
  );
}

/** Add a photo to a work order with its stage and caption (W8-S1); the photo links once its scan is clean. */
export function AddPhotoDialog({ record, onClose, stage: initial = 'before' }: { record: { id: string; reference: string }; onClose: () => void; stage?: PhotoStage }) {
  const t = useTranslations('maintenance');
  const action = useAction();
  const [stage, setStage] = useState<PhotoStage>(initial);
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={closeOn(onClose)}
      title={t('addPhotoTitle', { stage: t(`stage.${stage}`), reference: record.reference })}
      consequence={t('addPhotoConsequence')}
      confirmLabel={t('addPhoto')}
      busy={action.busy}
      canConfirm={documentId !== null}
      onConfirm={() => void action.run(() => bff(`work-orders/${record.id}/photos`, { method: 'POST', body: { documentId: documentId!, stage, ...(caption.trim() ? { caption: caption.trim() } : {}) } }), t('photoAdded'), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
      <SelectField label={t('stageLabel')} value={stage} onChange={(value) => setStage(value as PhotoStage)} options={PHOTO_STAGES.map((id) => ({ id, label: t(`stage.${id}`) }))} isRequired />
      <DocumentUploader label={t('photo')} kind="photo" target={{ entityType: 'maintenance_request', entityId: record.id, title: t('photoTitle', { stage: t(`stage.${stage}`), reference: record.reference }), documentTypeCode: 'maintenance_photo' }} onClean={(document) => setDocumentId(document.id)} />
      <TextField label={t('caption')} value={caption} onChange={setCaption} maxLength={200} dir="auto" description={t('captionHelp')} />
    </ConfirmDialog>
  );
}

type MaterialDraft = { key: string; description: string; quantity: string; unitCost: string };

/** Record time, labour and materials on started work (corrections are further entries). */
export function WorkLogDialog({ record, currency: given, onClose }: { record: { id: string; reference: string }; currency?: string; onClose: () => void }) {
  const t = useTranslations('maintenance');
  const { session } = useSession();
  const currency = given || session.company.baseCurrencyCode;
  const action = useAction();
  const minor = useMinorUnits();
  const amountError = useAmountError();
  const [minutes, setMinutes] = useState('');
  const [labourCost, setLabourCost] = useState('');
  const [materials, setMaterials] = useState<MaterialDraft[]>([]);
  const [notes, setNotes] = useState('');
  const minutesValue = minutes.trim() === '' ? null : Number(minutes);
  const minutesProblem = minutesValue !== null && (!Number.isInteger(minutesValue) || minutesValue < 1 || minutesValue > 10_000) ? t('minutesInvalid') : undefined;
  const labourProblem = labourCost ? amountError(labourCost, minor(currency), false) : undefined;
  const materialProblem = materials.some((row) => row.description.trim() === '' || !/^\d{1,6}(\.\d{1,3})?$/.test(row.quantity.trim()) || amountError(row.unitCost, minor(currency)) !== undefined);
  const empty = minutesValue === null && labourCost === '' && materials.length === 0 && notes.trim() === '';
  const update = (key: string, change: Partial<MaterialDraft>) => setMaterials(materials.map((row) => (row.key === key ? { ...row, ...change } : row)));
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={closeOn(onClose)}
      title={t('workLogTitle', { reference: record.reference })}
      consequence={t('workLogConsequence')}
      confirmLabel={t('saveWork')}
      busy={action.busy}
      canConfirm={!empty && !minutesProblem && !labourProblem && !materialProblem}
      onConfirm={() =>
        void action.run(
          () =>
            bff(`work-orders/${record.id}/work-logs`, {
              method: 'POST',
              body: {
                ...(minutesValue !== null ? { labourMinutes: minutesValue } : {}),
                ...(labourCost.trim() ? { labourCost: labourCost.trim() } : {}),
                ...(materials.length > 0 ? { materials: materials.map((row) => ({ description: row.description.trim(), quantity: row.quantity.trim(), unitCost: row.unitCost.trim() })) } : {}),
                ...(labourCost.trim() || materials.length > 0 ? { currency } : {}),
                ...(notes.trim() ? { notes: notes.trim() } : {}),
              },
            }),
          t('workSaved'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} fields={{}} />
      <TextField label={t('timeMinutes')} value={minutes} onChange={setMinutes} inputMode="numeric" dir="ltr" error={minutesProblem} />
      <AmountField label={t('labourCost')} currency={currency} value={labourCost} onChange={setLabourCost} error={labourProblem} />
      {materials.map((row, index) => (
        <fieldset key={row.key}>
          <legend>{t('materialNumber', { number: index + 1 })}</legend>
          <TextField label={t('materialDescription')} value={row.description} onChange={(value) => update(row.key, { description: value })} isRequired maxLength={200} dir="auto" />
          <TextField label={t('quantity')} value={row.quantity} onChange={(value) => update(row.key, { quantity: value })} isRequired inputMode="decimal" dir="ltr" />
          <AmountField label={t('unitCost')} currency={currency} value={row.unitCost} onChange={(value) => update(row.key, { unitCost: value })} isRequired />
          <Button size="small" variant="danger" onPress={() => setMaterials(materials.filter((other) => other.key !== row.key))}>
            {t('removeMaterial')}
          </Button>
        </fieldset>
      ))}
      <Button size="small" onPress={() => setMaterials([...materials, { key: `m-${Date.now()}-${materials.length}`, description: '', quantity: '1', unitCost: '' }])}>
        {t('addMaterial')}
      </Button>
      <TextField label={t('notes')} value={notes} onChange={setNotes} multiline maxLength={2000} dir="auto" />
    </ConfirmDialog>
  );
}
