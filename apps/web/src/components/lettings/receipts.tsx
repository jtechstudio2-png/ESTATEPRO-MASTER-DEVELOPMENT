'use client';

import { useQuery } from '@tanstack/react-query';
import NextLink from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import { Ltr } from '@/components/crm/labels';
import { ContactSearch } from '@/components/leads/new-lead';
import { MoneyText } from '@/components/sales/sales-labels';
import { useAction } from '@/components/sales/use-sales';
import { useSession } from '@/components/session';
import { Button, LinkButton } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { ConfirmDialog } from '@/components/ui/dialog';
import { EmptyState, ErrorNotice, Notice, RefreshBar, Skeleton } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/fields';
import { FormProblem, fieldErrorsOf } from '@/components/ui/form-problem';
import { Facts, Page, PageHeader, Panel } from '@/components/ui/layout';
import { type Chip, FilterBar, FilterSelect, LoadMore } from '@/components/ui/list-controls';
import type { AllocationViewDto, ContactSummaryDto, LeaseSummaryDto, PaymentDto } from '@/lib/api-schema';
import { bff, newIdempotencyKey } from '@/lib/bff';
import { useDocumentTitle } from '@/lib/hooks/document-title';
import { useFormat } from '@/lib/hooks/format';
import { useListParams } from '@/lib/hooks/list-params';
import { usePagedList } from '@/lib/hooks/paged-list';
import { useOffices } from '@/lib/hooks/reference';
import { addDays, CHEQUE_WINDOW_DAYS, chequesQuery, compareAmounts, isAmount, scaled, sumTyped, unallocatedQuery } from '@/lib/lettings';
import { useNarrow } from '@/components/sales/use-sales';

import { AmountField, BankAccountSelect, LargerScreenNotice, LeaseSearch, PicklistSelect, useAmountError, usePicklistLabel, useToday } from './fields';
import { PAYMENT_STATUSES, PaymentStatusLabel } from './labels';
import styles from './lettings.module.css';
import { useBankAccounts, useLease, useMinorUnits, usePayment } from './use-lettings';

type Unwind = 'bounce' | 'refund' | 'void';

/** Which reversals a receipt allows (the API checks again): bounce for cheques, refund once cleared, void while pending or cleared. */
export function unwindActions(payment: Pick<PaymentDto, 'status' | 'methodCode'>): Unwind[] {
  if (payment.status !== 'pending' && payment.status !== 'cleared') return [];
  const actions: Unwind[] = [];
  if (payment.methodCode === 'cheque') actions.push('bounce');
  if (payment.status === 'cleared') actions.push('refund');
  actions.push('void');
  return actions;
}

function useReceiptColumns() {
  const t = useTranslations('rent');
  const format = useFormat();
  const methodLabel = usePicklistLabel('payment_method');
  return [
    { key: 'payer', header: t('payer'), onCard: true, cell: (row: PaymentDto) => <bdi dir="auto">{row.payer.name}</bdi> },
    { key: 'amount', header: t('amount'), align: 'end' as const, onCard: true, cell: (row: PaymentDto) => <MoneyText money={row.amount} /> },
    { key: 'unallocated', header: t('unallocated'), align: 'end' as const, cell: (row: PaymentDto) => <MoneyText money={row.unallocated} /> },
    { key: 'received', header: t('receivedOn'), cell: (row: PaymentDto) => format.date(row.receivedOn) },
    { key: 'method', header: t('method'), cell: (row: PaymentDto) => `${methodLabel(row.methodCode)}${row.instrumentDate ? ` · ${format.date(row.instrumentDate)}` : ''}` },
    { key: 'lease', header: t('lease'), cell: (row: PaymentDto) => (row.lease ? <Ltr>{row.lease.name}</Ltr> : '—') },
  ];
}

/**
 * RP-1 receipts (`rent.view`, in scope); this month unless a date, lease,
 * payer or unallocated filter is given. `?compose=1` opens RP-2.
 */
export function ReceiptList() {
  const t = useTranslations('rent');
  const list = useTranslations('list');
  const { can, readOnly } = useSession();
  const params = useListParams();
  const columns = useReceiptColumns();
  const query = new URLSearchParams(params.apiQuery);
  if (!query.has('sort')) query.set('sort', '-receivedOn');
  const result = usePagedList<PaymentDto>('payments', query, { limit: 25 });
  const composing = params.get('compose') === '1' && can('payment.record') && !readOnly;
  const status = params.get('filter[status]');
  const from = params.get('filter[receivedOn][gte]');
  const to = params.get('filter[receivedOn][lte]');
  const chips: Chip[] = [];
  if (status) chips.push({ key: 'status', label: `${t('status')}: ${t(`paymentStatus.${status as 'pending'}`)}`, onRemove: () => params.set({ 'filter[status]': null }) });
  if (from) chips.push({ key: 'from', label: `${t('from')}: ${from}`, onRemove: () => params.set({ 'filter[receivedOn][gte]': null }) });
  if (to) chips.push({ key: 'to', label: `${t('to')}: ${to}`, onRemove: () => params.set({ 'filter[receivedOn][lte]': null }) });
  if (params.get('filter[unallocated]') === 'true') chips.push({ key: 'unallocated', label: t('unallocatedOnly'), onRemove: () => params.set({ 'filter[unallocated]': null }) });

  return (
    <Page>
      <PageHeader
        title={t('receiptsTitle')}
        subtitle={chips.length === 0 ? t('thisMonth') : undefined}
        actions={
          can('payment.record') && !readOnly ? (
            <>
              <Button variant="primary" onPress={() => params.set({ compose: '1' })}>
                {t('recordReceipt')}
              </Button>
              <LinkButton href="/rent/imports">{t('importBankFile')}</LinkButton>
            </>
          ) : undefined
        }
      />
      <FilterBar chips={chips} onClearAll={() => params.clear(['sort'])}>
        <FilterSelect label={t('status')} value={status} onChange={(value) => params.set({ 'filter[status]': value })} options={PAYMENT_STATUSES.map((id) => ({ id, label: t(`paymentStatus.${id}`) }))} />
        <TextField label={t('from')} type="date" value={from ?? ''} onChange={(value) => params.set({ 'filter[receivedOn][gte]': value || null })} />
        <TextField label={t('to')} type="date" value={to ?? ''} onChange={(value) => params.set({ 'filter[receivedOn][lte]': value || null })} />
        <FilterSelect label={t('allocation')} value={params.get('filter[unallocated]')} onChange={(value) => params.set({ 'filter[unallocated]': value })} options={[{ id: 'true', label: t('unallocatedOnly') }]} />
      </FilterBar>
      <RefreshBar active={result.isFetching && !result.isPending} />
      {result.isPending ? (
        <Skeleton />
      ) : result.isError ? (
        <ErrorNotice error={result.error} onRetry={() => void result.refetch()} />
      ) : result.rows.length === 0 ? (
        chips.length > 0 ? (
          <EmptyState title={list('emptyFiltered')} action={<Button onPress={() => params.clear(['sort'])}>{list('clearAll')}</Button>}>
            {list('emptyFilteredDetail')}
          </EmptyState>
        ) : (
          <EmptyState title={t('noReceipts')}>{t('noReceiptsDetail')}</EmptyState>
        )
      ) : (
        <DataTable
          caption={t('receiptsTitle')}
          rows={result.rows}
          rowKey={(row) => row.id}
          identifier={{ header: t('receipt'), href: (row) => `/rent/receipts/${row.id}`, label: (row) => <Ltr>{row.reference}</Ltr> }}
          status={{ header: t('status'), cell: (row) => <PaymentStatusLabel status={row.status} /> }}
          columns={columns}
          footer={<LoadMore hasMore={result.hasNextPage} loading={result.isFetchingNextPage} onLoad={result.loadMore} shown={result.rows.length} />}
        />
      )}
      {composing ? <RecordReceiptDialog leaseId={params.get('leaseId')} onClose={() => params.set({ compose: null, leaseId: null })} /> : null}
    </Page>
  );
}

/**
 * RP-2 record a receipt. One Idempotency-Key per attempt: a repeated
 * submit returns the first receipt instead of a second one.
 */
function RecordReceiptDialog({ leaseId, onClose }: { leaseId: string | null; onClose: () => void }) {
  const t = useTranslations('rent');
  const router = useRouter();
  const today = useToday();
  const minorUnits = useMinorUnits();
  const amountError = useAmountError();
  const action = useAction();
  const accounts = useBankAccounts();
  const prefill = useLease(leaseId ?? '', leaseId !== null);
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [payer, setPayer] = useState<ContactSummaryDto | null>(null);
  const [lease, setLease] = useState<{ id: string; label: string } | null>(null);
  const [account, setAccount] = useState<string | null>(null);
  const [method, setMethod] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [receivedOn, setReceivedOn] = useState(today);
  const [chequeNo, setChequeNo] = useState('');
  const [chequeDate, setChequeDate] = useState('');
  const [chequeBank, setChequeBank] = useState('');
  const [notes, setNotes] = useState('');
  const ids = { payer: useId(), account: useId(), amount: useId(), received: useId(), cheque: useId() };
  const errors = fieldErrorsOf(action.error);
  const chosenLease = lease ?? (prefill.data ? { id: prefill.data.id, label: prefill.data.reference } : null);
  const payerId = payer?.id ?? (lease === null ? prefill.data?.primaryTenant?.id : undefined);
  const payerName = payer?.displayName ?? (lease === null ? prefill.data?.primaryTenant?.name : undefined);
  const currency = accounts.data?.data.find((entry) => entry.id === account)?.currency ?? prefill.data?.rent.currency ?? null;
  const cheque = method === 'cheque';
  const problem = amount && currency ? amountError(amount, minorUnits(currency)) : undefined;
  const ready = payerId !== undefined && account !== null && method !== null && currency !== null && amount !== '' && problem === undefined && receivedOn !== '' && (!cheque || chequeNo.trim() !== '');

  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('recordReceipt')}
      consequence={cheque && chequeDate > today ? t('postDatedConsequence') : t('recordConsequence')}
      confirmLabel={t('recordReceipt')}
      busy={action.busy}
      canConfirm={ready}
      onConfirm={() =>
        void action.run(
          () =>
            bff<PaymentDto>('payments', {
              method: 'POST',
              idempotencyKey,
              body: {
                payerContactId: payerId!,
                leaseId: chosenLease?.id ?? null,
                bankAccountId: account!,
                methodCode: method!,
                amount: { amount: amount.trim(), currency: currency! },
                receivedOn,
                ...(cheque ? { instrumentNumber: chequeNo.trim(), instrumentDate: chequeDate || null, instrumentBank: chequeBank.trim() || null } : {}),
                notes: notes.trim() || null,
              },
            }),
          t('receiptRecorded'),
          (payment) => router.push(`/rent/receipts/${payment.id}`),
        )
      }
    >
      <FormProblem
        error={action.error}
        fields={{
          payerContactId: { label: t('payer'), id: ids.payer },
          bankAccountId: { label: t('bankAccount'), id: ids.account },
          'amount.amount': { label: t('amount'), id: ids.amount },
          receivedOn: { label: t('receivedOn'), id: ids.received },
          instrumentNumber: { label: t('chequeNumber'), id: ids.cheque },
        }}
      />
      <LeaseSearch label={t('lease')} help={t('leaseHelp')} value={chosenLease} onChange={(item: LeaseSummaryDto | null) => setLease(item ? { id: item.id, label: item.reference } : null)} error={errors['leaseId']} />
      {payerName && !payer ? (
        <p>
          {t('payerFromLease')} <bdi dir="auto">{payerName}</bdi>
        </p>
      ) : null}
      <ContactSearch value={payer} onChange={setPayer} labelId={ids.payer} label={payerName && !payer ? t('otherPayer') : t('payer')} error={errors['payerContactId']} />
      <BankAccountSelect id={ids.account} label={t('bankAccount')} value={account} onChange={setAccount} isRequired error={errors['bankAccountId']} />
      <PicklistSelect listKey="payment_method" label={t('method')} value={method} onChange={setMethod} isRequired error={errors['methodCode']} />
      {currency ? <AmountField id={ids.amount} label={t('amount')} currency={currency} value={amount} onChange={setAmount} isRequired error={(amount ? problem : undefined) ?? errors['amount.amount']} /> : <p className={styles.meta}>{t('chooseAccountFirst')}</p>}
      <TextField id={ids.received} label={t('receivedOn')} type="date" value={receivedOn} onChange={setReceivedOn} isRequired max={today} error={errors['receivedOn']} />
      {cheque ? (
        <>
          <TextField id={ids.cheque} label={t('chequeNumber')} value={chequeNo} onChange={setChequeNo} isRequired maxLength={50} dir="ltr" error={errors['instrumentNumber']} />
          <TextField label={t('chequeDate')} type="date" value={chequeDate} onChange={setChequeDate} description={t('chequeDateHelp')} error={errors['instrumentDate']} />
          <TextField label={t('chequeBank')} value={chequeBank} onChange={setChequeBank} maxLength={100} dir="auto" />
        </>
      ) : null}
      <TextField label={t('notes')} value={notes} onChange={setNotes} multiline maxLength={2000} dir="auto" description={t('noIdNumbers')} />
    </ConfirmDialog>
  );
}

/** RP-3 and RP-4: the receipt, its allocations and allocating it (the oldest-first suggestion is offered, never applied for you; P7-D8). */
export function ReceiptRecord({ id }: { id: string }) {
  const t = useTranslations('rent');
  const format = useFormat();
  const { can, readOnly } = useSession();
  const payment = usePayment(id);
  const methodLabel = usePicklistLabel('payment_method');
  const [dialog, setDialog] = useState<'clear' | Unwind | null>(null);
  useDocumentTitle(payment.data ? `${payment.data.reference} · ${t('receiptsTitle')}` : t('receiptsTitle'));
  if (payment.isPending) {
    return (
      <Page>
        <Skeleton />
      </Page>
    );
  }
  if (payment.isError) {
    return (
      <Page>
        <ErrorNotice error={payment.error} onRetry={() => void payment.refetch()} />
      </Page>
    );
  }
  const record = payment.data;
  const record_ = can('payment.record') && !readOnly;
  const close = () => setDialog(null);
  return (
    <Page>
      <PageHeader
        title={<Ltr>{record.reference}</Ltr>}
        back={{ href: '/rent/receipts', label: t('receiptsTitle') }}
        subtitle={<PaymentStatusLabel status={record.status} />}
        actions={
          <>
            {record_ && record.status === 'pending' ? (
              <Button variant="primary" onPress={() => setDialog('clear')}>
                {t('markCleared')}
              </Button>
            ) : null}
            {record.status === 'cleared' ? <LinkButton href={`/rent/receipts/${record.id}/print`}>{t('printReceipt')}</LinkButton> : null}
            {record_
              ? unwindActions(record).map((kind) => (
                  <Button key={kind} variant="danger" onPress={() => setDialog(kind)}>
                    {t(`unwind.${kind}`)}
                  </Button>
                ))
              : null}
          </>
        }
      />
      {record.statusReason ? (
        <Notice tone="neutral" title={t(`paymentStatus.${record.status}`)}>
          <bdi dir="auto">{record.statusReason}</bdi>
        </Notice>
      ) : null}
      <Panel title={t('details')}>
        <Facts
          items={[
            { label: t('payer'), value: <bdi dir="auto">{record.payer.name}</bdi> },
            { label: t('lease'), value: record.lease ? <NextLink href={`/leases/${record.lease.id}?tab=ledger`}>{record.lease.name}</NextLink> : t('noLease') },
            { label: t('amount'), value: <MoneyText money={record.amount} /> },
            { label: t('allocated'), value: <MoneyText money={record.allocated} /> },
            { label: t('unallocated'), value: <MoneyText money={record.unallocated} /> },
            { label: t('method'), value: methodLabel(record.methodCode) },
            { label: t('bankAccount'), value: <bdi dir="auto">{record.bankAccount.name}</bdi> },
            { label: t('receivedOn'), value: format.date(record.receivedOn) },
            record.valueDate ? { label: t('valueDate'), value: format.date(record.valueDate) } : null,
            record.instrumentNumber ? { label: t('chequeNumber'), value: <Ltr>{record.instrumentNumber}</Ltr> } : null,
            record.instrumentDate ? { label: t('chequeDate'), value: format.date(record.instrumentDate) } : null,
            record.instrumentBank ? { label: t('chequeBank'), value: <bdi dir="auto">{record.instrumentBank}</bdi> } : null,
            record.imported ? { label: t('source'), value: t('fromBankFile') } : null,
          ]}
        />
        {record.notes ? (
          <p>
            <bdi dir="auto">{record.notes}</bdi>
          </p>
        ) : null}
      </Panel>
      <AllocationPanel payment={record} />
      {dialog === 'clear' ? <ClearDialog payment={record} onClose={close} /> : null}
      {dialog === 'bounce' || dialog === 'refund' || dialog === 'void' ? <UnwindDialog payment={record} kind={dialog} onClose={close} /> : null}
    </Page>
  );
}

function AllocationPanel({ payment }: { payment: PaymentDto }) {
  const t = useTranslations('rent');
  const format = useFormat();
  const today = useToday();
  const minorUnits = useMinorUnits();
  const { can, readOnly } = useSession();
  const action = useAction();
  const view = useQuery({ queryKey: ['record', 'allocations', payment.id, payment.version], queryFn: ({ signal }) => bff<AllocationViewDto>(`payments/${payment.id}/allocations`, { signal }) });
  const [amounts, setAmounts] = useState<Record<string, string> | null>(null);
  const [on, setOn] = useState(today);
  const allocate = can('payment.allocate') && !readOnly && payment.status === 'cleared';
  // W7-D3: allocation on a tablet or computer only.
  const narrow = useNarrow();
  if (view.isPending) return <Skeleton />;
  if (view.isError) return <ErrorNotice error={view.error} onRetry={() => void view.refetch()} />;
  const data = view.data;
  const units = minorUnits(payment.amount.currency);
  const typed = amounts ?? Object.fromEntries(data.suggestion.map((line) => [line.rentChargeId, line.suggested.amount]));
  const entered = Object.values(typed).filter((value) => value.trim() !== '' && Number(value) !== 0);
  const invalid = Object.values(typed).some((value) => value.trim() !== '' && !isAmount(value.trim(), units));
  const total = invalid ? null : sumTyped(entered, units);
  const over = total !== null && compareAmounts(total, payment.unallocated.amount) > 0;
  const lineOver = data.suggestion.some((line) => {
    const value = typed[line.rentChargeId]?.trim();
    return value && isAmount(value, units) && compareAmounts(value, line.outstanding.amount) > 0;
  });
  const lines = data.suggestion
    .map((line) => ({ rentChargeId: line.rentChargeId, amount: { amount: typed[line.rentChargeId]?.trim() ?? '', currency: payment.amount.currency } }))
    .filter((line) => line.amount.amount !== '' && scaled(line.amount.amount) > 0n);

  return (
    <Panel title={t('allocations')}>
      {data.allocations.length === 0 ? (
        <p>{t('noAllocations')}</p>
      ) : (
        <div className={styles.tableWrap} role="region" aria-label={t('allocations')} tabIndex={0}>
          <table className={styles.money}>
            <caption className="ep-visually-hidden">{t('allocations')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('charge')}</th>
                <th scope="col">{t('date')}</th>
                <th scope="col" className={styles.num}>
                  {t('amount')}
                </th>
                <th scope="col">
                  <span className="ep-visually-hidden">{t('actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.allocations.map((allocation) => (
                <tr key={allocation.id} className={allocation.reversed || allocation.reversalOfId ? styles.struck : undefined}>
                  <th scope="row">
                    <bdi dir="auto">{allocation.chargeDescription}</bdi>
                    {allocation.reversalOfId ? ` · ${t('reversal')}` : ''}
                  </th>
                  <td>{format.date(allocation.allocatedOn)}</td>
                  <td className={styles.num}>
                    <MoneyText money={allocation.amount} />
                  </td>
                  <td>{can('payment.allocate') && !readOnly && !narrow && !allocation.reversed && !allocation.reversalOfId ? <ReverseAllocation paymentId={payment.id} allocationId={allocation.id} description={allocation.chargeDescription} /> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {allocate && narrow && scaled(payment.unallocated.amount) > 0n ? (
        <LargerScreenNotice task="allocate" />
      ) : allocate && scaled(payment.unallocated.amount) > 0n ? (
        data.suggestion.length === 0 ? (
          <p>{payment.lease ? t('nothingOwed') : t('noLeaseToAllocate')}</p>
        ) : (
          <form
            className={styles.choice}
            onSubmit={(event) => {
              event.preventDefault();
              void action.run(() => bff(`payments/${payment.id}/allocations`, { method: 'POST', body: { lines, allocatedOn: on } }), t('allocated'), () => setAmounts(null));
            }}
          >
            <h3>{t('allocate')}</h3>
            <p className={styles.meta}>{t('suggestionNote')}</p>
            <FormProblem error={action.error} fields={{}} />
            {data.suggestion.map((line) => (
              <AmountField
                key={line.rentChargeId}
                label={`${line.description} · ${format.date(line.dueDate)}`}
                description={
                  <>
                    {t('outstanding')} <MoneyText money={line.outstanding} />
                  </>
                }
                currency={payment.amount.currency}
                value={typed[line.rentChargeId] ?? ''}
                onChange={(value) => setAmounts({ ...typed, [line.rentChargeId]: value })}
              />
            ))}
            <TextField label={t('allocatedOn')} type="date" value={on} onChange={setOn} isRequired min={payment.receivedOn} max={today} />
            <p role="status">
              {t('allocating')} {total !== null ? <MoneyText money={{ amount: total, currency: payment.amount.currency }} /> : '—'} · {t('available')} <MoneyText money={payment.unallocated} />
            </p>
            {over ? <Notice tone="danger" title={t('overAllocated')} /> : null}
            {lineOver ? <Notice tone="danger" title={t('overCharge')} /> : null}
            <span className={styles.actions}>
              <Button type="submit" variant="primary" isDisabled={action.busy || invalid || over || lineOver || lines.length === 0 || on === ''}>
                {t('allocate')}
              </Button>
              <Button onPress={() => setAmounts(Object.fromEntries(data.suggestion.map((line) => [line.rentChargeId, ''])))}>{t('clearAmounts')}</Button>
            </span>
          </form>
        )
      ) : null}
    </Panel>
  );
}

function ReverseAllocation({ paymentId, allocationId, description }: { paymentId: string; allocationId: string; description: string }) {
  const t = useTranslations('rent');
  const today = useToday();
  const action = useAction();
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(today);
  return (
    <>
      <Button size="small" onPress={() => setOpen(true)}>
        {t('reverse')}
        <span className="ep-visually-hidden"> {description}</span>
      </Button>
      {open ? (
        <ConfirmDialog
          isOpen
          onOpenChange={setOpen}
          title={t('reverseTitle', { description })}
          consequence={t('reverseConsequence')}
          confirmLabel={t('reverse')}
          danger
          busy={action.busy}
          canConfirm={on !== ''}
          onConfirm={() => void action.run(() => bff(`payments/${paymentId}/allocations/${allocationId}/reverse`, { method: 'POST', body: { on } }), t('allocationReversed'), () => setOpen(false))}
        >
          <FormProblem error={action.error} fields={{}} />
          <TextField label={t('reversedOn')} type="date" value={on} onChange={setOn} isRequired max={today} />
        </ConfirmDialog>
      ) : null}
    </>
  );
}

function ClearDialog({ payment, onClose }: { payment: PaymentDto; onClose: () => void }) {
  const t = useTranslations('rent');
  const today = useToday();
  const action = useAction();
  const [valueDate, setValueDate] = useState(today);
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('markCleared')}
      consequence={t('clearConsequence')}
      confirmLabel={t('markCleared')}
      busy={action.busy}
      canConfirm={valueDate !== ''}
      onConfirm={() => void action.run(() => bff(`payments/${payment.id}/clear`, { method: 'POST', version: payment.version, body: { valueDate } }), t('receiptCleared'), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
      <TextField label={t('valueDate')} type="date" value={valueDate} onChange={setValueDate} isRequired min={payment.receivedOn} max={today} error={fieldErrorsOf(action.error)['valueDate']} />
    </ConfirmDialog>
  );
}

/** RP-7: bounce, refund or void. Every allocation is reversed first, in the same transaction; the rent is owed again. */
function UnwindDialog({ payment, kind, onClose }: { payment: PaymentDto; kind: Unwind; onClose: () => void }) {
  const t = useTranslations('rent');
  const today = useToday();
  const action = useAction();
  const [reason, setReason] = useState('');
  const [on, setOn] = useState(today);
  const errors = fieldErrorsOf(action.error);
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t(`unwind.${kind}`)}
      consequence={t(`unwindConsequence.${kind}`)}
      confirmLabel={t(`unwind.${kind}`)}
      danger
      busy={action.busy}
      canConfirm={reason.trim().length >= 3 && on !== ''}
      onConfirm={() => void action.run(() => bff(`payments/${payment.id}/${kind}`, { method: 'POST', version: payment.version, body: { reason: reason.trim(), on } }), t(`unwound.${kind}`), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
      {scaled(payment.allocated.amount) > 0n ? (
        <Notice tone="warning" title={t('allocationsReversed')}>
          <MoneyText money={payment.allocated} />
        </Notice>
      ) : null}
      <TextField label={t('reason')} value={reason} onChange={setReason} isRequired multiline maxLength={500} dir="auto" description={t('noIdNumbers')} error={errors['reason']} />
      <TextField label={t('effectiveOn')} type="date" value={on} onChange={setOn} isRequired min={payment.receivedOn} max={today} error={errors['on']} />
    </ConfirmDialog>
  );
}

/** RP-5 cleared receipts with money not yet allocated, oldest first. */
export function UnallocatedList() {
  const t = useTranslations('rent');
  const columns = useReceiptColumns();
  const params = useListParams();
  const { offices } = useOffices('rent.view');
  // The rent dashboard opens this list for one office and currency (RD-1).
  const office = params.get('filter[officeId]');
  const currency = params.get('filter[currency]');
  const query = unallocatedQuery();
  if (office) query.set('filter[officeId]', office);
  if (currency) query.set('filter[currency]', currency);
  const result = usePagedList<PaymentDto>('payments', query, { limit: 25 });
  const chips: Chip[] = [];
  if (office) chips.push({ key: 'office', label: `${t('office')}: ${offices.find((entry) => entry.id === office)?.name ?? office}`, onRemove: () => params.set({ 'filter[officeId]': null }) });
  if (currency) chips.push({ key: 'currency', label: `${t('currencyFilter')}: ${currency}`, onRemove: () => params.set({ 'filter[currency]': null }) });
  return (
    <Page>
      <PageHeader title={t('toAllocateTitle')} subtitle={t('toAllocateSubtitle')} />
      {chips.length > 0 ? <FilterBar chips={chips} onClearAll={() => params.set({ 'filter[officeId]': null, 'filter[currency]': null })} /> : null}
      <RefreshBar active={result.isFetching && !result.isPending} />
      {result.isPending ? (
        <Skeleton />
      ) : result.isError ? (
        <ErrorNotice error={result.error} onRetry={() => void result.refetch()} />
      ) : result.rows.length === 0 ? (
        <EmptyState title={t('allAllocated')}>{t('allAllocatedDetail')}</EmptyState>
      ) : (
        <DataTable
          caption={t('toAllocateTitle')}
          rows={result.rows}
          rowKey={(row) => row.id}
          identifier={{ header: t('receipt'), href: (row) => `/rent/receipts/${row.id}`, label: (row) => <Ltr>{row.reference}</Ltr> }}
          status={{ header: t('status'), cell: (row) => <PaymentStatusLabel status={row.status} /> }}
          columns={columns}
          footer={<LoadMore hasMore={result.hasNextPage} loading={result.isFetchingNextPage} onLoad={result.loadMore} shown={result.rows.length} />}
        />
      )}
    </Page>
  );
}

const CHEQUE_WINDOWS = ['3', '7', '30'] as const;

/** RP-6 post-dated cheques waiting to be banked, earliest first. */
export function ChequeList() {
  const t = useTranslations('rent');
  const format = useFormat();
  const today = useToday();
  const params = useListParams();
  const columns = useReceiptColumns();
  const { offices } = useOffices('rent.view');
  const window = (CHEQUE_WINDOWS as readonly string[]).includes(params.get('within') ?? '') ? Number(params.get('within')) : CHEQUE_WINDOW_DAYS;
  // The rent dashboard opens this list with its own date and office (RD-1); otherwise the window from today.
  const until = params.get('filter[instrumentDate][lte]');
  const office = params.get('filter[officeId]');
  const query = chequesQuery(today, window);
  if (until && /^\d{4}-\d{2}-\d{2}$/.test(until)) query.set('filter[instrumentDate][lte]', until);
  if (office) query.set('filter[officeId]', office);
  const result = usePagedList<PaymentDto>('payments', query, { limit: 50 });
  const chips: Chip[] = [];
  if (until) chips.push({ key: 'until', label: t('chequesUntil', { date: format.date(until) }), onRemove: () => params.set({ 'filter[instrumentDate][lte]': null }) });
  if (office) chips.push({ key: 'office', label: `${t('office')}: ${offices.find((entry) => entry.id === office)?.name ?? office}`, onRemove: () => params.set({ 'filter[officeId]': null }) });
  return (
    <Page>
      <PageHeader title={t('chequesTitle')} subtitle={t('chequesSubtitle', { date: format.date(until ?? addDays(today, window)) })} />
      <FilterBar chips={chips} onClearAll={() => params.set({ within: null, 'filter[instrumentDate][lte]': null, 'filter[officeId]': null })}>
        <SelectField label={t('dueWithin')} value={String(window)} onChange={(value) => params.set({ within: value })} options={CHEQUE_WINDOWS.map((id) => ({ id, label: t('withinDays', { days: Number(id) }) }))} />
      </FilterBar>
      <RefreshBar active={result.isFetching && !result.isPending} />
      {result.isPending ? (
        <Skeleton />
      ) : result.isError ? (
        <ErrorNotice error={result.error} onRetry={() => void result.refetch()} />
      ) : result.rows.length === 0 ? (
        <EmptyState title={t('noCheques')}>{t('noChequesDetail')}</EmptyState>
      ) : (
        <DataTable
          caption={t('chequesTitle')}
          rows={result.rows}
          rowKey={(row) => row.id}
          identifier={{ header: t('receipt'), href: (row) => `/rent/receipts/${row.id}`, label: (row) => <Ltr>{row.instrumentNumber ?? row.reference}</Ltr>, secondary: (row) => <Ltr>{row.reference}</Ltr> }}
          status={{ header: t('chequeDate'), cell: (row) => (row.instrumentDate ? <span className={row.instrumentDate <= today ? styles.overdue : undefined}>{format.date(row.instrumentDate)}</span> : '—') }}
          columns={columns}
          footer={<LoadMore hasMore={result.hasNextPage} loading={result.isFetchingNextPage} onLoad={result.loadMore} shown={result.rows.length} />}
        />
      )}
    </Page>
  );
}

/**
 * Printable receipt for a cleared payment: what was received, from whom,
 * and what it paid. Only figures the API returned are shown.
 */
export function ReceiptPrint({ id }: { id: string }) {
  const t = useTranslations('rent');
  const format = useFormat();
  const { session } = useSession();
  const payment = usePayment(id);
  const methodLabel = usePicklistLabel('payment_method');
  const view = useQuery({ queryKey: ['record', 'allocations', id], queryFn: ({ signal }) => bff<AllocationViewDto>(`payments/${id}/allocations`, { signal }), enabled: payment.isSuccess });
  useDocumentTitle(payment.data ? t('receiptTitle', { reference: payment.data.reference }) : t('receiptsTitle'));
  if (payment.isPending || (payment.isSuccess && view.isPending)) return <Skeleton />;
  if (payment.isError) return <ErrorNotice error={payment.error} onRetry={() => void payment.refetch()} />;
  if (view.isError) return <ErrorNotice error={view.error} onRetry={() => void view.refetch()} />;
  const record = payment.data;
  const live = view.data?.allocations.filter((allocation) => !allocation.reversed && !allocation.reversalOfId) ?? [];
  return (
    <article className={styles.print} aria-labelledby="receipt-title">
      <div className={styles.noPrint}>
        <LinkButton href={`/rent/receipts/${record.id}`}>{t('backToReceipt')}</LinkButton> <Button onPress={() => window.print()}>{t('print')}</Button>
        {record.status !== 'cleared' ? <Notice tone="warning" title={t('notClearedPrint', { status: t(`paymentStatus.${record.status}`) })} /> : null}
      </div>
      <header className={styles.printHead}>
        <div>
          <p>
            <bdi dir="auto">{session.company.name}</bdi>
          </p>
          <h1 id="receipt-title">{t('receiptTitle', { reference: record.reference })}</h1>
        </div>
      </header>
      <Facts
        items={[
          { label: t('receivedFrom'), value: <bdi dir="auto">{record.payer.name}</bdi> },
          { label: t('amount'), value: <MoneyText money={record.amount} /> },
          { label: t('receivedOn'), value: format.date(record.receivedOn) },
          { label: t('method'), value: methodLabel(record.methodCode) },
          record.instrumentNumber ? { label: t('chequeNumber'), value: <Ltr>{record.instrumentNumber}</Ltr> } : null,
          record.lease ? { label: t('lease'), value: <Ltr>{record.lease.name}</Ltr> } : null,
        ]}
      />
      <section>
        <h2>{t('appliedTo')}</h2>
        {live.length === 0 ? (
          <p>{t('notYetApplied')}</p>
        ) : (
          <table className={styles.money}>
            <thead>
              <tr>
                <th scope="col">{t('charge')}</th>
                <th scope="col" className={styles.num}>
                  {t('amount')}
                </th>
              </tr>
            </thead>
            <tbody>
              {live.map((allocation) => (
                <tr key={allocation.id}>
                  <th scope="row">
                    <bdi dir="auto">{allocation.chargeDescription}</bdi>
                  </th>
                  <td className={styles.num}>
                    <MoneyText money={allocation.amount} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {scaled(record.unallocated.amount) > 0n ? (
          <p>
            {t('heldOnAccount')} <MoneyText money={record.unallocated} />
          </p>
        ) : null}
      </section>
      <p className={styles.meta}>{t('printedOn', { date: format.dateTime(new Date().toISOString()) })}</p>
    </article>
  );
}
