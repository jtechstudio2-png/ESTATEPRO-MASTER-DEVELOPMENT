'use client';

import { useQuery } from '@tanstack/react-query';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import { Ltr } from '@/components/crm/labels';
import { MoneyText } from '@/components/sales/sales-labels';
import { useAction } from '@/components/sales/use-sales';
import { useSession } from '@/components/session';
import { Button, LinkButton } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { EmptyState, ErrorNotice, Notice, RefreshBar, Skeleton } from '@/components/ui/feedback';
import { RadioGroupField, SelectField, TextField } from '@/components/ui/fields';
import { FormProblem, fieldErrorsOf } from '@/components/ui/form-problem';
import { Panel } from '@/components/ui/layout';
import { type PickedMember, PeoplePicker } from '@/components/ui/people-picker';
import type { AdjustmentPreviewDto, ExportJobDto, LeaseDto, LedgerEntryDto, RentChargeDto } from '@/lib/api-schema';
import { bff } from '@/lib/bff';
import { useFormat } from '@/lib/hooks/format';
import { ledgerWording } from '@/lib/lettings';
import { useNarrow } from '@/components/sales/use-sales';

import { AmountField, LargerScreenNotice, useAmountError, useToday } from './fields';
import { ChargeStatusLabel } from './labels';
import styles from './lettings.module.css';
import { useLedger, useMinorUnits } from './use-lettings';

const MANUAL_TYPES = ['service_charge', 'utility', 'repair_recharge', 'fee', 'late_fee', 'other'] as const;

/** An entry worded in the reader's language from its parts (L6: chargeDescription, paymentReference, reason). */
export function LedgerEntryText({ entry }: { entry: Pick<LedgerEntryDto, 'kind' | 'description' | 'chargeDescription' | 'paymentReference' | 'paymentStatus' | 'reason'> }) {
  const t = useTranslations('rent');
  const wording = ledgerWording(entry);
  if (wording.key === 'charge') return <bdi dir="auto">{wording.values['description']}</bdi>;
  if (wording.key === 'adjustment') {
    return (
      <span>
        {t('entry.adjustment')} <bdi dir="auto">{wording.values['charge']}</bdi>
        {wording.values['reason'] ? (
          <>
            {' · '}
            <bdi dir="auto">{wording.values['reason']}</bdi>
          </>
        ) : null}
      </span>
    );
  }
  return (
    <span>
      {wording.key === 'reversal' ? <span aria-hidden="true">↺ </span> : null}
      {t(`entry.${wording.key}`, { status: t(`paymentStatus.${(wording.values['status'] ?? 'other') as 'bounced'}`) })} <Ltr>{wording.values['reference']!}</Ltr>
      {wording.values['charge'] ? (
        <>
          {' → '}
          <bdi dir="auto">{wording.values['charge']}</bdi>
        </>
      ) : null}
    </span>
  );
}

type ChargeDialog = { kind: 'add' } | { kind: 'adjust' | 'waive' | 'cancel'; chargeId: string } | { kind: 'export' } | null;

/**
 * RL-1 ledger tab: charges, receipts, reversals and adjustments in date
 * order in the lease currency, with the running balance and ageing from the
 * server. Nothing is edited in place (ADR-009): corrections are adjustments,
 * reversals or waivers, each its own entry.
 */
export function LedgerTab({ lease }: { lease: LeaseDto }) {
  const t = useTranslations('rent');
  const format = useFormat();
  const { can, readOnly } = useSession();
  const [asOf, setAsOf] = useState('');
  const ledger = useLedger(lease.id, asOf || null);
  const [dialog, setDialog] = useState<ChargeDialog>(null);
  const manage = can('rent.manage') && !readOnly;
  // W7-D3: corrections (adjust, waive, cancel) on a tablet or computer only.
  const narrow = useNarrow();
  const correct = manage && !narrow;
  const close = () => setDialog(null);

  return (
    <Panel
      title={ledger.data ? t('ledgerTitle', { currency: ledger.data.currency }) : t('ledger')}
      actions={
        <span className={styles.actions}>
          {manage ? <Button onPress={() => setDialog({ kind: 'add' })}>{t('addCharge')}</Button> : null}
          {can('payment.record') && !readOnly ? <LinkButton href={`/rent/receipts?compose=1&leaseId=${lease.id}`}>{t('recordReceipt')}</LinkButton> : null}
          {can('lease.export') && !readOnly ? <Button onPress={() => setDialog({ kind: 'export' })}>{t('exportCsv')}</Button> : null}
        </span>
      }
    >
      <TextField label={t('asOf')} type="date" value={asOf} onChange={setAsOf} description={t('asOfHelp')} />
      <RefreshBar active={ledger.isFetching && !ledger.isPending} />
      {ledger.isPending ? (
        <Skeleton />
      ) : ledger.isError ? (
        <ErrorNotice error={ledger.error} onRetry={() => void ledger.refetch()} />
      ) : ledger.data.entries.length === 0 ? (
        <EmptyState headingLevel={3} title={t('noEntries')}>
          {t('noEntriesDetail')}
        </EmptyState>
      ) : (
        <>
          <div className={styles.tableWrap} role="region" aria-label={t('ledgerCaption', { reference: lease.reference, date: format.date(ledger.data.asOf) })} tabIndex={0}>
            <table className={styles.money}>
              <caption className="ep-visually-hidden">{t('ledgerCaption', { reference: lease.reference, date: format.date(ledger.data.asOf) })}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('date')}</th>
                  <th scope="col">{t('entryLabel')}</th>
                  <th scope="col" className={styles.num}>
                    {t('charge')}
                  </th>
                  <th scope="col" className={styles.num}>
                    {t('paid')}
                  </th>
                  <th scope="col" className={styles.num}>
                    {t('adjustment')}
                  </th>
                  <th scope="col" className={styles.num}>
                    {t('balance')}
                  </th>
                  {correct ? <th scope="col">{t('actions')}</th> : null}
                </tr>
              </thead>
              <tbody>
                {ledger.data.entries.map((entry, index) => (
                  <tr key={`${entry.kind}-${entry.rentChargeId ?? ''}-${entry.paymentId ?? ''}-${entry.adjustmentId ?? ''}-${index}`} className={entry.counted ? undefined : styles.muted}>
                    <td className="ep-num">{format.date(entry.date)}</td>
                    <td>
                      <LedgerEntryText entry={entry} />
                      {entry.paymentId ? (
                        <>
                          {' '}
                          <NextLink href={`/rent/receipts/${entry.paymentId}`}>{t('openReceipt')}</NextLink>
                        </>
                      ) : null}
                      {entry.chargeStatus && entry.chargeStatus !== 'posted' ? (
                        <>
                          {' '}
                          <ChargeStatusLabel status={entry.chargeStatus} />
                        </>
                      ) : null}
                      {entry.approvedByName ? <span className={styles.meta}> · {t('approvedBy', { name: entry.approvedByName })}</span> : null}
                      {!entry.counted ? <span className={styles.meta}> · {t('notCounted')}</span> : null}
                    </td>
                    <td className={styles.num}>{entry.charge ? <MoneyText money={entry.charge} /> : ''}</td>
                    <td className={styles.num}>{entry.paid ? <MoneyText money={entry.paid} /> : ''}</td>
                    <td className={styles.num}>{entry.adjustment ? <MoneyText money={entry.adjustment} /> : ''}</td>
                    <td className={styles.num}>
                      <MoneyText money={entry.balance} />
                    </td>
                    {correct ? (
                      <td>
                        {entry.kind === 'charge' && entry.rentChargeId && entry.chargeStatus === 'posted' ? (
                          <span className={styles.actions}>
                            <Button size="small" onPress={() => setDialog({ kind: 'adjust', chargeId: entry.rentChargeId! })}>
                              {t('adjust')}
                            </Button>
                            <Button size="small" onPress={() => setDialog({ kind: 'waive', chargeId: entry.rentChargeId! })}>
                              {t('waive')}
                            </Button>
                          </span>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {manage && narrow ? <LargerScreenNotice task="correct" /> : null}
          <p>
            <strong>
              {t('outstanding')} <MoneyText money={ledger.data.ageing.outstanding} />
            </strong>{' '}
            · {t('ageCurrent')} <MoneyText money={ledger.data.ageing.current} /> · {t('age1to30')} <MoneyText money={ledger.data.ageing.days1To30} /> · {t('age31to60')} <MoneyText money={ledger.data.ageing.days31To60} /> · {t('age61to90')} <MoneyText money={ledger.data.ageing.days61To90} /> · {t('age90plus')}{' '}
            <MoneyText money={ledger.data.ageing.daysOver90} />
          </p>
        </>
      )}
      {ledger.data && ledger.data.upcoming.length > 0 ? (
        <>
          <h3>{t('upcoming')}</h3>
          <ul className={styles.list}>
            {ledger.data.upcoming.map((charge) => (
              <li key={charge.id} className={styles.row}>
                <span>
                  {format.date(charge.dueDate)} · <bdi dir="auto">{charge.description}</bdi> · <MoneyText money={charge.balance.total} />
                </span>
                {correct && charge.status === 'scheduled' ? (
                  <Button size="small" onPress={() => setDialog({ kind: 'cancel', chargeId: charge.id })}>
                    {t('cancelCharge')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {dialog?.kind === 'add' ? <AddChargeDialog lease={lease} onClose={close} /> : null}
      {dialog?.kind === 'adjust' ? <AdjustChargeDialog chargeId={dialog.chargeId} onClose={close} /> : null}
      {dialog?.kind === 'waive' || dialog?.kind === 'cancel' ? <WaiveChargeDialog chargeId={dialog.chargeId} mode={dialog.kind} onClose={close} /> : null}
      {dialog?.kind === 'export' ? <LedgerExportDialog lease={lease} asOf={asOf} onClose={close} /> : null}
    </Panel>
  );
}

/** RC-2: a charge the schedule does not create, in the lease currency. */
export function AddChargeDialog({ lease, onClose }: { lease: LeaseDto; onClose: () => void }) {
  const t = useTranslations('rent');
  const today = useToday();
  const minorUnits = useMinorUnits();
  const amountError = useAmountError();
  const action = useAction();
  const [type, setType] = useState<string>('service_charge');
  const [description, setDescription] = useState('');
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [due, setDue] = useState(today);
  const [amount, setAmount] = useState('');
  const [when, setWhen] = useState<'post' | 'schedule'>('post');
  const ids = { description: useId(), due: useId(), amount: useId(), periodEnd: useId() };
  const currency = lease.rent.currency;
  const errors = fieldErrorsOf(action.error);
  const amountProblem = amount ? amountError(amount, minorUnits(currency)) : undefined;
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('addChargeTitle', { reference: lease.reference })}
      consequence={when === 'post' ? t('addChargePost') : t('addChargeSchedule')}
      confirmLabel={t('addCharge')}
      busy={action.busy}
      canConfirm={description.trim().length > 0 && amount !== '' && amountProblem === undefined && due !== ''}
      onConfirm={() =>
        void action.run(
          () =>
            bff(`leases/${lease.id}/charges`, {
              method: 'POST',
              idempotencyKey: crypto.randomUUID(),
              body: { chargeType: type as (typeof MANUAL_TYPES)[number], description: description.trim(), periodStart: periodStart || null, periodEnd: periodEnd || null, dueDate: due, amount: { amount: amount.trim(), currency }, when },
            }),
          t('chargeAdded'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} clientErrors={amountProblem ? { 'amount.amount': amountProblem } : {}} fields={{ description: { label: t('description'), id: ids.description }, dueDate: { label: t('due'), id: ids.due }, 'amount.amount': { label: t('amount'), id: ids.amount }, periodEnd: { label: t('periodEnd'), id: ids.periodEnd } }} />
      <SelectField label={t('chargeType')} value={type} onChange={setType} options={MANUAL_TYPES.map((id) => ({ id, label: t(`chargeTypeName.${id}`) }))} isRequired />
      <TextField id={ids.description} label={t('description')} value={description} onChange={setDescription} isRequired maxLength={200} dir="auto" description={t('noPersonalDetails')} error={errors['description']} />
      <TextField label={t('periodStart')} type="date" value={periodStart} onChange={setPeriodStart} error={errors['periodStart']} />
      <TextField id={ids.periodEnd} label={t('periodEnd')} type="date" value={periodEnd} onChange={setPeriodEnd} error={errors['periodEnd']} />
      <TextField id={ids.due} label={t('due')} type="date" value={due} onChange={setDue} isRequired error={errors['dueDate']} />
      <AmountField id={ids.amount} label={t('amount')} currency={currency} value={amount} onChange={setAmount} isRequired error={amountProblem ?? errors['amount.amount']} />
      <RadioGroupField label={t('when')} value={when} onChange={(value) => setWhen(value as 'post' | 'schedule')} options={[{ id: 'post', label: t('postNow') }, { id: 'schedule', label: t('scheduleForDue') }]} />
    </ConfirmDialog>
  );
}

function useCharge(id: string) {
  return useQuery({ queryKey: ['record', 'charge', id], queryFn: ({ signal }) => bff<RentChargeDto>(`rent-charges/${id}`, { signal }) });
}

/** RC-3: a credit or debit against a posted charge, approved by a member with rent.manage; the preview is the server's. */
export function AdjustChargeDialog({ chargeId, onClose }: { chargeId: string; onClose: () => void }) {
  const t = useTranslations('rent');
  const today = useToday();
  const minorUnits = useMinorUnits();
  const amountError = useAmountError();
  const charge = useCharge(chargeId);
  const action = useAction();
  const [direction, setDirection] = useState<'credit' | 'debit'>('credit');
  const [amount, setAmount] = useState('');
  const [on, setOn] = useState(today);
  const [reason, setReason] = useState('');
  const [approver, setApprover] = useState<PickedMember | null>(null);
  const ids = { amount: useId(), on: useId(), reason: useId() };
  const currency = charge.data?.amount.currency ?? '';
  const amountProblem = amount ? amountError(amount, minorUnits(currency)) : undefined;
  const ready = charge.data !== undefined && amount !== '' && amountProblem === undefined && reason.trim().length >= 3 && approver !== null && on !== '';
  const body = () => ({ direction, amount: { amount: amount.trim(), currency }, adjustedOn: on, reason: reason.trim(), approvedBy: approver!.membershipId });
  const preview = useQuery({
    queryKey: ['preview', 'adjustment', chargeId, direction, amount, on, reason, approver?.membershipId],
    queryFn: ({ signal }) => bff<AdjustmentPreviewDto>(`rent-charges/${chargeId}/adjustments/preview`, { method: 'POST', body: body(), signal }),
    enabled: ready,
    retry: false,
  });
  const errors = fieldErrorsOf(action.error ?? preview.error);
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={charge.data ? t('adjustTitle', { description: charge.data.description }) : t('adjust')}
      consequence={t('adjustConsequence')}
      confirmLabel={t('recordAdjustment')}
      busy={action.busy}
      canConfirm={ready && preview.isSuccess}
      onConfirm={() => void action.run(() => bff(`rent-charges/${chargeId}/adjustments`, { method: 'POST', body: body(), idempotencyKey: crypto.randomUUID() }), t('adjustmentRecorded'), onClose)}
    >
      {charge.isPending ? <Skeleton /> : charge.isError ? <ErrorNotice error={charge.error} /> : (
        <p>
          <MoneyText money={charge.data.balance.total} /> · {t('paidAmount')} <MoneyText money={charge.data.balance.paid} /> · {t('outstanding')} <MoneyText money={charge.data.balance.outstanding} />
        </p>
      )}
      <FormProblem error={action.error} clientErrors={amountProblem ? { 'amount.amount': amountProblem } : {}} fields={{ 'amount.amount': { label: t('amount'), id: ids.amount }, adjustedOn: { label: t('date'), id: ids.on }, reason: { label: t('reason'), id: ids.reason } }} />
      <RadioGroupField label={t('adjustmentKind')} value={direction} onChange={(value) => setDirection(value as 'credit' | 'debit')} options={[{ id: 'credit', label: t('credit') }, { id: 'debit', label: t('debit') }]} />
      <AmountField id={ids.amount} label={t('amount')} currency={currency || '—'} value={amount} onChange={setAmount} isRequired error={amountProblem ?? errors['amount.amount']} />
      <TextField id={ids.on} label={t('date')} type="date" value={on} onChange={setOn} isRequired error={errors['adjustedOn']} />
      <TextField id={ids.reason} label={t('reason')} value={reason} onChange={setReason} multiline maxLength={500} isRequired dir="auto" description={t('reasonHelp')} error={errors['reason']} />
      <PeoplePicker label={t('approvedByLabel')} value={approver} onChange={setApprover} permission="rent.manage" isRequired />
      {preview.isSuccess ? (
        <p role="status">
          {t('after')} <MoneyText money={preview.data.after.total} /> · {t('paidAmount')} <MoneyText money={preview.data.after.paid} /> · {t('outstanding')} <MoneyText money={preview.data.after.outstanding} />
        </p>
      ) : preview.isError ? (
        <FormProblem error={preview.error} fields={{}} />
      ) : null}
    </ConfirmDialog>
  );
}

/** RC-4: waive (with reason) or cancel; refused while money is allocated, with that said beside the button. */
export function WaiveChargeDialog({ chargeId, mode, onClose }: { chargeId: string; mode: 'waive' | 'cancel'; onClose: () => void }) {
  const t = useTranslations('rent');
  const charge = useCharge(chargeId);
  const action = useAction();
  const [reason, setReason] = useState('');
  const [cancel, setCancel] = useState(mode === 'cancel');
  const id = useId();
  const allocated = charge.data ? Number(charge.data.balance.paid.amount) !== 0 : false;
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={charge.data ? t(cancel ? 'cancelChargeTitle' : 'waiveTitle', { description: charge.data.description }) : t('waive')}
      consequence={allocated ? t('reverseAllocationsFirst') : cancel ? t('cancelChargeConsequence') : t('waiveConsequence')}
      confirmLabel={cancel ? t('cancelCharge') : t('waive')}
      danger
      busy={action.busy}
      canConfirm={charge.data !== undefined && !allocated && (cancel || reason.trim().length > 0)}
      onConfirm={() =>
        void action.run(
          () => (cancel ? bff(`rent-charges/${chargeId}/cancel`, { method: 'POST', version: charge.data!.version, body: {} }) : bff(`rent-charges/${chargeId}/waive`, { method: 'POST', version: charge.data!.version, body: { reason: reason.trim() } })),
          cancel ? t('chargeCancelled') : t('chargeWaived'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} fields={{ reason: { label: t('reason'), id } }} />
      {charge.data?.status === 'posted' && mode === 'waive' ? (
        <RadioGroupField label={t('waiveOrCancel')} value={cancel ? 'cancel' : 'waive'} onChange={(value) => setCancel(value === 'cancel')} options={[{ id: 'waive', label: t('waive') }, { id: 'cancel', label: t('cancelCharge') }]} />
      ) : null}
      {!cancel ? <TextField id={id} label={t('reason')} value={reason} onChange={setReason} multiline maxLength={500} isRequired dir="auto" description={t('reasonHelp')} error={fieldErrorsOf(action.error)['reason']} /> : null}
      {allocated ? <Notice tone="warning" title={t('reverseAllocationsFirst')} /> : null}
    </ConfirmDialog>
  );
}

/** The ledger as a CSV (lease.export): a stated purpose, audited; only the requester downloads it (L6 decision). */
function LedgerExportDialog({ lease, asOf, onClose }: { lease: LeaseDto; asOf: string; onClose: () => void }) {
  const t = useTranslations('rent');
  const action = useAction();
  const [purpose, setPurpose] = useState('');
  const [job, setJob] = useState<ExportJobDto | null>(null);
  const [failed, setFailed] = useState(false);
  const id = useId();
  if (job) {
    return (
      <ConfirmDialog
        isOpen
        onOpenChange={(open) => (open ? undefined : onClose())}
        title={t('exportReady')}
        consequence={t('exportReadyDetail', { rows: job.rowCount ?? 0 })}
        confirmLabel={t('download')}
        onConfirm={() => {
          setFailed(false);
          bff<{ url: string }>(`exports/${job.id}/download`, { method: 'POST', body: {} })
            .then((link) => window.location.assign(link.url))
            .catch(() => setFailed(true));
        }}
      >
        {failed ? <Notice tone="danger" title={t('downloadFailed')} /> : null}
        <p>
          <NextLink href="/exports">{t('allExports')}</NextLink>
        </p>
      </ConfirmDialog>
    );
  }
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('exportTitle', { reference: lease.reference })}
      consequence={t('exportConsequence')}
      confirmLabel={t('export')}
      busy={action.busy}
      canConfirm={purpose.trim().length >= 5}
      onConfirm={() => void action.run(() => bff<ExportJobDto>(`leases/${lease.id}/ledger/exports`, { method: 'POST', body: { purpose: purpose.trim(), ...(asOf ? { asOf } : {}) } }), t('exportCreated'), setJob)}
    >
      <FormProblem error={action.error} fields={{ purpose: { label: t('purpose'), id } }} />
      <TextField id={id} label={t('purpose')} value={purpose} onChange={setPurpose} isRequired maxLength={300} dir="auto" description={t('purposeHelp')} error={fieldErrorsOf(action.error)['purpose']} />
    </ConfirmDialog>
  );
}
