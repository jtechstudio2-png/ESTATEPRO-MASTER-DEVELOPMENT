'use client';

import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import { MoneyText } from '@/components/sales/sales-labels';
import { useAction } from '@/components/sales/use-sales';
import { useSession } from '@/components/session';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { EmptyState, ErrorNotice, Notice, Skeleton, StatusLabel } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/fields';
import { FormProblem, fieldErrorsOf } from '@/components/ui/form-problem';
import { Facts, Panel } from '@/components/ui/layout';
import type { DepositDto, LeaseDepositDto, LeaseDto } from '@/lib/api-schema';
import { bff } from '@/lib/bff';
import { useFormat } from '@/lib/hooks/format';

import { AmountField, BankAccountSelect, DocumentUploader, PicklistSelect, useAmountError, usePicklistLabel, useToday } from './fields';
import { DepositStatusLabel } from './labels';
import styles from './lettings.module.css';
import { useLeaseDeposit, useMinorUnits } from './use-lettings';

const HOLDERS = ['agent', 'landlord', 'protection_scheme', 'government_body', 'other'] as const;
const DEDUCTION_TONE = { proposed: 'info', agreed: 'success', disputed: 'danger', adjudicated: 'success', withdrawn: 'neutral' } as const;
type Deduction = DepositDto['deductions'][number];
type DepositDialog = { kind: 'register' | 'protect' | 'deduct' | 'return' } | { kind: 'decide'; deduction: Deduction } | null;

/**
 * DP-1 deposit tab: register, protect and return the deposit, with itemised,
 * evidenced deductions (LET-06). The protection deadline comes from a
 * reviewed jurisdiction rule where there is one; otherwise it is entered
 * (P7-D11). Deduction descriptions are erased with the tenant (ADR-009).
 */
export function DepositTab({ lease }: { lease: LeaseDto }) {
  const t = useTranslations('lettings');
  const format = useFormat();
  const { can, readOnly } = useSession();
  const deposit = useLeaseDeposit(lease.id);
  const reasonLabel = usePicklistLabel('deposit_deduction_reason');
  const [dialog, setDialog] = useState<DepositDialog>(null);
  const manage = can('deposit.manage') && !readOnly;
  const close = () => setDialog(null);
  if (deposit.isPending) return <Skeleton />;
  if (deposit.isError) return <ErrorNotice error={deposit.error} onRetry={() => void deposit.refetch()} />;
  const data = deposit.data;
  const held = data.deposit;
  const settled = held ? ['returned', 'forfeited'].includes(held.status) : false;
  const afterNotice = ['notice_given', 'ended', 'closed'].includes(lease.status);

  return (
    <>
      <Panel
        title={held ? t('depositTitle', { amount: format.money(held.amount) }) : t('deposit')}
        actions={
          manage && !settled ? (
            <Button onPress={() => setDialog({ kind: 'register' })}>{held ? t('changeHolding') : t('registerDeposit')}</Button>
          ) : undefined
        }
      >
        {!held ? (
          <EmptyState headingLevel={3} title={data.agreed ? t('depositExpected', { amount: format.money(data.agreed) }) : t('noDeposit')}>
            {data.agreed ? t('depositExpectedDetail') : t('noDepositDetail')}
          </EmptyState>
        ) : (
          <>
            <p>
              <DepositStatusLabel status={held.status} />
              {held.protectionOverdue ? (
                <>
                  {' '}
                  <StatusLabel tone="danger" icon="⚠">
                    {t('protectionOverdue')}
                  </StatusLabel>
                </>
              ) : null}
            </p>
            <Facts
              items={[
                { label: t('holder'), value: t(`holderName.${held.holderType}`) },
                held.holdingAccount ? { label: t('holdingAccount'), value: <bdi dir="auto">{held.holdingAccount.name}</bdi> } : null,
                { label: t('collected'), value: held.collected ? t('yes') : held.chargeOutstanding ? t('collectedOwing', { amount: format.money(held.chargeOutstanding) }) : t('no') },
                held.receivedOn ? { label: t('receivedOn'), value: format.date(held.receivedOn) } : null,
                held.receivedPayment ? { label: t('receivedWith'), value: <NextLink href={`/rent/receipts/${held.receivedPayment.id}`}>{held.receivedPayment.name}</NextLink> } : null,
                { label: t('scheme'), value: held.schemeName ? <bdi dir="auto">{held.schemeName}</bdi> : '—' },
                { label: t('schemeReference'), value: held.schemeReference ? <bdi dir="ltr">{held.schemeReference}</bdi> : '—' },
                {
                  label: t('protectionDeadline'),
                  value: held.protectionDeadline ? `${format.date(held.protectionDeadline)} (${t(`deadlineSource.${held.protectionDeadlineSource ?? 'entered'}`)})` : '—',
                },
                held.protectedAt ? { label: t('protectedOn'), value: format.date(held.protectedAt) } : null,
              ]}
            />
            <ProtectionRuleNote rule={data.protectionRule} />
            {manage && (held.status === 'held' || (held.status !== 'protected' && !held.schemeReference && !settled)) ? <Button onPress={() => setDialog({ kind: 'protect' })}>{t('recordProtection')}</Button> : null}
          </>
        )}
      </Panel>
      {held ? (
        <Panel title={t('returnTitle')} actions={manage && afterNotice && !settled ? <Button onPress={() => setDialog({ kind: 'deduct' })}>{t('proposeDeduction')}</Button> : undefined}>
          {held.deductions.length === 0 ? (
            <p>{t('noDeductions')}</p>
          ) : (
            <ul className={styles.list}>
              {held.deductions.map((deduction) => (
                <li key={deduction.id} className={styles.row}>
                  <span>
                    {reasonLabel(deduction.reasonCode)} · <bdi dir="auto">{deduction.description}</bdi>
                    {deduction.evidenceDocument ? <span className={styles.meta}> · {t('evidence', { name: deduction.evidenceDocument.name })}</span> : null}
                  </span>
                  <MoneyText money={deduction.settledAmount ?? deduction.amount} />
                  <StatusLabel tone={DEDUCTION_TONE[deduction.status]}>{t(`deductionStatus.${deduction.status}`)}</StatusLabel>
                  {manage && !settled && ['proposed', 'disputed'].includes(deduction.status) ? (
                    <Button size="small" onPress={() => setDialog({ kind: 'decide', deduction })}>
                      {t('decide')}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <p>
            {held.returnDueBy ? `${t('returnDueBy', { date: format.date(held.returnDueBy) })} · ` : ''}
            {t('toReturn')} <MoneyText money={held.toReturn} /> {t('ofAmount')} <MoneyText money={held.amount} />
            {held.returnedAt ? (
              <>
                {' · '}
                {t('returnedOn', { date: format.date(held.returnedAt) })} <MoneyText money={held.returnedAmount} />
              </>
            ) : null}
          </p>
          {manage && afterNotice && !settled ? (
            <Button variant="primary" onPress={() => setDialog({ kind: 'return' })}>
              {t('recordReturn')}
            </Button>
          ) : null}
        </Panel>
      ) : null}
      {dialog?.kind === 'register' ? <RegisterDialog lease={lease} data={data} onClose={close} /> : null}
      {dialog?.kind === 'protect' && held ? <ProtectDialog deposit={held} onClose={close} /> : null}
      {dialog?.kind === 'deduct' && held ? <DeductionDialog lease={lease} deposit={held} onClose={close} /> : null}
      {dialog?.kind === 'decide' && held ? <DecideDialog deposit={held} deduction={dialog.deduction} onClose={close} /> : null}
      {dialog?.kind === 'return' && held ? <ReturnDialog deposit={held} onClose={close} /> : null}
    </>
  );
}

function ProtectionRuleNote({ rule }: { rule: LeaseDepositDto['protectionRule'] }) {
  const t = useTranslations('lettings');
  if (!rule.reviewed) return <Notice tone="info" title={t('noDepositRule')} />;
  if (rule.required === false) return <p className={styles.meta}>{t('protectionNotRequired')}</p>;
  return <p className={styles.meta}>{rule.days !== null ? t('protectionRule', { days: rule.days, source: rule.source ?? '' }) : null}</p>;
}

function RegisterDialog({ lease, data, onClose }: { lease: LeaseDto; data: LeaseDepositDto; onClose: () => void }) {
  const t = useTranslations('lettings');
  const action = useAction();
  const current = data.deposit;
  const [holder, setHolder] = useState<string>(current?.holderType ?? 'agent');
  const [account, setAccount] = useState<string | null>(current?.holdingAccount?.id ?? null);
  const [scheme, setScheme] = useState(current?.schemeName ?? '');
  const [deadline, setDeadline] = useState(current?.protectionDeadline ?? '');
  const [receivedOn, setReceivedOn] = useState(current?.receivedOn ?? '');
  const [returnDue, setReturnDue] = useState(current?.returnDueBy ?? '');
  const errors = fieldErrorsOf(action.error);
  const ids = { account: useId(), deadline: useId(), received: useId() };
  const currency = data.agreed?.currency ?? current?.amount.currency ?? lease.rent.currency;
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={current ? t('changeHolding') : t('registerDeposit')}
      consequence={t('registerConsequence')}
      confirmLabel={t('save')}
      busy={action.busy}
      onConfirm={() =>
        void action.run(
          () =>
            bff(`leases/${lease.id}/deposit`, {
              method: 'PUT',
              ...(current ? { version: current.version } : {}),
              body: {
                holderType: holder as (typeof HOLDERS)[number],
                holdingAccountId: account,
                schemeName: scheme.trim() || null,
                ...(data.protectionRule.reviewed ? {} : { protectionDeadline: deadline || null }),
                ...(receivedOn ? { receivedOn } : {}),
                returnDueBy: returnDue || null,
              },
            }),
          t('depositSaved'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} fields={{ holdingAccountId: { label: t('holdingAccount'), id: ids.account }, protectionDeadline: { label: t('protectionDeadline'), id: ids.deadline }, receivedOn: { label: t('receivedOn'), id: ids.received } }} />
      <SelectField label={t('holder')} value={holder} onChange={setHolder} options={HOLDERS.map((id) => ({ id, label: t(`holderName.${id}`) }))} isRequired />
      {holder === 'agent' ? <BankAccountSelect id={ids.account} label={t('holdingAccount')} purpose="deposit_holding" currency={currency} value={account} onChange={setAccount} error={errors['holdingAccountId']} /> : null}
      <TextField label={t('scheme')} value={scheme} onChange={setScheme} maxLength={200} dir="auto" />
      {!data.protectionRule.reviewed ? <TextField id={ids.deadline} label={t('protectionDeadline')} type="date" value={deadline} onChange={setDeadline} description={t('deadlineEntered')} error={errors['protectionDeadline']} /> : null}
      <TextField id={ids.received} label={t('receivedOn')} type="date" value={receivedOn} onChange={setReceivedOn} description={t('receivedOnHelp')} error={errors['receivedOn']} />
      <TextField label={t('returnDueByLabel')} type="date" value={returnDue} onChange={setReturnDue} error={errors['returnDueBy']} />
    </ConfirmDialog>
  );
}

function ProtectDialog({ deposit, onClose }: { deposit: DepositDto; onClose: () => void }) {
  const t = useTranslations('lettings');
  const today = useToday();
  const action = useAction();
  const [scheme, setScheme] = useState(deposit.schemeName ?? '');
  const [reference, setReference] = useState('');
  const [on, setOn] = useState(today);
  const errors = fieldErrorsOf(action.error);
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('recordProtection')}
      consequence={t('protectConsequence')}
      confirmLabel={t('recordProtection')}
      busy={action.busy}
      canConfirm={scheme.trim() !== '' && reference.trim() !== '' && on !== ''}
      onConfirm={() => void action.run(() => bff(`deposits/${deposit.id}/protection`, { method: 'POST', version: deposit.version, body: { schemeName: scheme.trim(), schemeReference: reference.trim(), protectedOn: on } }), t('protectionRecorded'), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
      <TextField label={t('scheme')} value={scheme} onChange={setScheme} isRequired maxLength={200} dir="auto" error={errors['schemeName']} />
      <TextField label={t('schemeReference')} value={reference} onChange={setReference} isRequired maxLength={100} dir="ltr" error={errors['schemeReference']} />
      <TextField label={t('protectedOn')} type="date" value={on} onChange={setOn} isRequired error={errors['protectedOn']} />
    </ConfirmDialog>
  );
}

function DeductionDialog({ lease, deposit, onClose }: { lease: LeaseDto; deposit: DepositDto; onClose: () => void }) {
  const t = useTranslations('lettings');
  const minorUnits = useMinorUnits();
  const amountError = useAmountError();
  const action = useAction();
  const [reason, setReason] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [evidence, setEvidence] = useState<string | null>(null);
  const currency = deposit.amount.currency;
  const problem = amount ? amountError(amount, minorUnits(currency)) : undefined;
  const errors = fieldErrorsOf(action.error);
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('proposeDeduction')}
      consequence={t('deductionConsequence')}
      confirmLabel={t('proposeDeduction')}
      busy={action.busy}
      canConfirm={reason !== null && description.trim() !== '' && amount !== '' && problem === undefined}
      onConfirm={() =>
        void action.run(
          () => bff(`deposits/${deposit.id}/deductions`, { method: 'POST', version: deposit.version, body: { reasonCode: reason!, description: description.trim(), amount: { amount: amount.trim(), currency }, ...(evidence ? { evidenceDocumentId: evidence } : {}) } }),
          t('deductionProposed'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} fields={{}} />
      <PicklistSelect listKey="deposit_deduction_reason" label={t('deductionReason')} value={reason} onChange={setReason} isRequired error={errors['reasonCode']} />
      <TextField label={t('description')} value={description} onChange={setDescription} isRequired multiline maxLength={500} dir="auto" description={t('noIdNumbers')} error={errors['description']} />
      <AmountField label={t('amount')} currency={currency} value={amount} onChange={setAmount} isRequired error={problem ?? errors['amount.amount']} />
      <DocumentUploader label={t('evidenceOptional')} kind="photo" target={{ entityType: 'lease', entityId: lease.id, title: t('evidenceTitle'), documentTypeCode: 'inspection_photo' }} onClean={(document) => setEvidence(document.id)} />
    </ConfirmDialog>
  );
}

function DecideDialog({ deposit, deduction, onClose }: { deposit: DepositDto; deduction: Deduction; onClose: () => void }) {
  const t = useTranslations('lettings');
  const minorUnits = useMinorUnits();
  const amountError = useAmountError();
  const action = useAction();
  const [decision, setDecision] = useState<'agree' | 'dispute' | 'adjudicate' | 'withdraw'>(deduction.status === 'disputed' ? 'adjudicate' : 'agree');
  const [settled, setSettled] = useState(deduction.amount.amount);
  const currency = deduction.amount.currency;
  // The API takes an amount only when adjudicating; agreeing settles the full claim.
  const needsAmount = decision === 'adjudicate';
  const problem = needsAmount ? amountError(settled, minorUnits(currency)) : undefined;
  const options = (deduction.status === 'disputed' ? (['agree', 'adjudicate', 'withdraw'] as const) : (['agree', 'dispute', 'withdraw'] as const)).map((id) => ({ id, label: t(`deductionAction.${id}`) }));
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('decideTitle', { description: deduction.description })}
      consequence={t('decideConsequence')}
      confirmLabel={t('save')}
      busy={action.busy}
      canConfirm={problem === undefined}
      onConfirm={() =>
        void action.run(
          () => bff(`deposits/${deposit.id}/deductions/${deduction.id}`, { method: 'PATCH', version: deduction.version, body: { action: decision, ...(needsAmount ? { settledAmount: { amount: settled.trim(), currency } } : {}) } }),
          t('deductionUpdated'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} fields={{}} />
      <SelectField label={t('decision')} value={decision} onChange={(value) => setDecision(value as typeof decision)} options={options} />
      {needsAmount ? <AmountField label={t('settledAmount')} currency={currency} value={settled} onChange={setSettled} isRequired error={problem ?? fieldErrorsOf(action.error)['settledAmount.amount']} /> : null}
    </ConfirmDialog>
  );
}

function ReturnDialog({ deposit, onClose }: { deposit: DepositDto; onClose: () => void }) {
  const t = useTranslations('lettings');
  const today = useToday();
  const action = useAction();
  const [on, setOn] = useState(today);
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('recordReturn')}
      consequence={t('returnConsequenceAmount', { amount: deposit.toReturn.amount, currency: deposit.toReturn.currency })}
      confirmLabel={t('recordReturn')}
      busy={action.busy}
      canConfirm={on !== ''}
      onConfirm={() => void action.run(() => bff(`deposits/${deposit.id}/return`, { method: 'POST', version: deposit.version, body: { returnedOn: on } }), t('returnRecorded'), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
      <TextField label={t('returnedOnLabel')} type="date" value={on} onChange={setOn} isRequired error={fieldErrorsOf(action.error)['returnedOn']} />
    </ConfirmDialog>
  );
}
