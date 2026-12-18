'use client';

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
import { ConfirmDialog } from '@/components/ui/dialog';
import { EmptyState, ErrorNotice, Notice, RefreshBar, Skeleton } from '@/components/ui/feedback';
import { FieldRow, SelectField, TextField } from '@/components/ui/fields';
import { FormProblem, fieldErrorsOf } from '@/components/ui/form-problem';
import { Facts, formClass, Page, PageHeader, Panel } from '@/components/ui/layout';
import { DataTable } from '@/components/ui/data-table';
import { type Chip, FilterBar, FilterSelect, LoadMore, SearchBox } from '@/components/ui/list-controls';
import { ActionsMenu, type MenuAction } from '@/components/ui/menu';
import { UnsavedChangesGuard } from '@/components/ui/unsaved-guard';
import type { AgreementDto, ContactSummaryDto, CreateAgreementBody, LeaseSummaryDto, UpdateAgreementBody } from '@/lib/api-schema';
import { bff } from '@/lib/bff';
import { useDocumentTitle } from '@/lib/hooks/document-title';
import { useFormat } from '@/lib/hooks/format';
import { useListParams } from '@/lib/hooks/list-params';
import { usePagedList } from '@/lib/hooks/paged-list';
import { useCurrencies } from '@/lib/hooks/reference';
import { ApiError } from '@/lib/problem';

import { AmountField, DocumentUploader, type PickedUnit, PropertySearchField, UnitPicker, useAmountError, useToday } from './fields';
import { AGREEMENT_STATUSES, AgreementStatusLabel, LeaseStatusLabel, SERVICE_LEVELS } from './labels';
import { DocumentsPanel, RecordHistory } from './documents';
import styles from './lettings.module.css';
import { useAgreement, useMinorUnits } from './use-lettings';

const FEE_BASES = ['percent_of_rent_collected', 'percent_of_rent_due', 'fixed_per_period', 'one_off'] as const;
const PAYOUTS = ['on_receipt', 'weekly', 'monthly', 'quarterly'] as const;

/** "10 % of rent collected" or "GH₵500.00 per period": as recorded; fees are charged with Finance (P7-D2). */
export function FeeText({ fee }: { fee: AgreementDto['fee'] }) {
  const t = useTranslations('lettings');
  const format = useFormat();
  if (fee.percent !== null) return <span>{t(`feeBasis.${fee.basis}`, { value: format.number(fee.percent, { maximumFractionDigits: 2 }) })}</span>;
  return (
    <span>
      {fee.fixed ? <MoneyText money={fee.fixed} /> : '—'} {t(`feeFixedBasis.${fee.basis}`)}
    </span>
  );
}

/** MA-1 agreements list (`management_agreement.view`, in scope). */
export function AgreementList() {
  const t = useTranslations('lettings');
  const list = useTranslations('list');
  const format = useFormat();
  const { can, readOnly } = useSession();
  const params = useListParams();
  const query = new URLSearchParams(params.apiQuery);
  const result = usePagedList<AgreementDto>('management-agreements', query, { limit: 25 });

  const chips: Chip[] = [];
  const q = params.get('q');
  if (q) chips.push({ key: 'q', label: `${list('search')}: ${q}`, onRemove: () => params.set({ q: null }) });
  const status = params.get('filter[status]');
  if (status) chips.push({ key: 'status', label: `${t('status')}: ${status.split(',').map((id) => t(`agreementStatus.${id as 'draft'}`)).join(', ')}`, onRemove: () => params.set({ 'filter[status]': null }) });
  const level = params.get('filter[serviceLevel]');
  if (level) chips.push({ key: 'level', label: `${t('serviceLevel')}: ${level.split(',').map((id) => t(`service.${id as 'let_only'}`)).join(', ')}`, onRemove: () => params.set({ 'filter[serviceLevel]': null }) });

  return (
    <Page>
      <PageHeader
        title={t('agreementsTitle')}
        actions={
          can('management_agreement.manage') && !readOnly ? (
            <LinkButton variant="primary" href="/agreements/new">
              {t('newAgreement')}
            </LinkButton>
          ) : undefined
        }
      />
      <FilterBar chips={chips} onClearAll={() => params.clear()} search={<SearchBox label={t('agreementSearch')} value={q ?? ''} onChange={(value) => params.set({ q: value || null })} />}>
        <FilterSelect label={t('status')} value={status} onChange={(value) => params.set({ 'filter[status]': value })} options={AGREEMENT_STATUSES.map((id) => ({ id, label: t(`agreementStatus.${id}`) }))} />
        <FilterSelect label={t('serviceLevel')} value={level} onChange={(value) => params.set({ 'filter[serviceLevel]': value })} options={SERVICE_LEVELS.map((id) => ({ id, label: t(`service.${id}`) }))} />
      </FilterBar>
      <RefreshBar active={result.isFetching && !result.isPending} />
      {result.isPending ? (
        <div role="status" aria-busy="true" aria-label={t('agreementsTitle')}>
          <Skeleton />
          <Skeleton />
        </div>
      ) : result.isError ? (
        <ErrorNotice error={result.error} onRetry={() => void result.refetch()} />
      ) : result.rows.length === 0 ? (
        chips.length > 0 ? (
          <EmptyState title={list('emptyFiltered')} action={<Button onPress={() => params.clear()}>{list('clearAll')}</Button>}>
            {list('emptyFilteredDetail')}
          </EmptyState>
        ) : (
          <EmptyState title={t('noAgreements')}>{t('noAgreementsDetail')}</EmptyState>
        )
      ) : (
        <DataTable
          caption={t('agreementsTitle')}
          rows={result.rows}
          rowKey={(row) => row.id}
          identifier={{
            header: t('reference'),
            href: (row) => `/agreements/${row.id}`,
            label: (row) => <Ltr>{row.reference}</Ltr>,
            secondary: (row) => <bdi dir="auto">{row.landlord.name}</bdi>,
          }}
          status={{ header: t('status'), cell: (row) => <AgreementStatusLabel status={row.status} /> }}
          columns={[
            {
              key: 'property',
              header: t('propertyUnit'),
              onCard: true,
              cell: (row) => (
                <span>
                  <bdi dir="auto">{row.property.name}</bdi> · {row.unit ? <bdi dir="auto">{row.unit.name}</bdi> : t('wholeProperty')}
                </span>
              ),
            },
            { key: 'service', header: t('serviceLevel'), cell: (row) => t(`service.${row.serviceLevel}`), onCard: true },
            { key: 'fee', header: t('fee'), cell: (row) => <FeeText fee={row.fee} /> },
            { key: 'ends', header: t('ends'), cell: (row) => (row.endDate ? format.date(row.endDate) : '—') },
          ]}
          footer={<LoadMore hasMore={result.hasNextPage} loading={result.isFetchingNextPage} onLoad={result.loadMore} shown={result.rows.length} />}
        />
      )}
    </Page>
  );
}

type AgreementDialog = 'activate' | 'suspend' | 'end' | null;

/** MA-2 agreement record. Fee fields are recorded only: no charge is created in Phase 7 (P7-D2). */
export function AgreementRecord({ id }: { id: string }) {
  const t = useTranslations('lettings');
  const errors = useTranslations('errors');
  const format = useFormat();
  const { can, readOnly } = useSession();
  const agreement = useAgreement(id);
  const leases = usePagedList<LeaseSummaryDto>('leases', new URLSearchParams({ 'filter[managementAgreementId]': id, 'filter[status]': 'draft,pending_signature,active,periodic,notice_given,ended,closed,cancelled' }), { limit: 10, enabled: can('lease.view') });
  const [dialog, setDialog] = useState<AgreementDialog>(null);
  useDocumentTitle(agreement.data ? `${agreement.data.reference} · ${agreement.data.landlord.name}` : null);

  if (agreement.isPending) {
    return (
      <Page>
        <div aria-busy="true">
          <Skeleton width="40%" />
          <Skeleton />
        </div>
      </Page>
    );
  }
  if (agreement.isError) {
    return (
      <Page>
        {agreement.error instanceof ApiError && agreement.error.status === 404 ? (
          <EmptyState title={t('agreementNotFound')} action={<LinkButton href="/agreements">{t('backToAgreements')}</LinkButton>}>
            {errors('notFoundDetail')}
          </EmptyState>
        ) : (
          <ErrorNotice error={agreement.error} onRetry={() => void agreement.refetch()} />
        )}
      </Page>
    );
  }
  const record = agreement.data;
  const manage = can('management_agreement.manage') && !readOnly;
  const approve = can('management_agreement.approve') && !readOnly;
  const menu: MenuAction[] = [];
  if (manage && record.status === 'active') menu.push({ id: 'suspend', label: t('suspendAgreement'), onAction: () => setDialog('suspend') });
  if (manage && record.status !== 'ended') menu.push({ id: 'end', label: t('endAgreement'), onAction: () => setDialog('end'), danger: true });

  return (
    <Page>
      <PageHeader
        title={
          <>
            <Ltr>{record.reference}</Ltr> <AgreementStatusLabel status={record.status} />
          </>
        }
        back={{ href: '/agreements', label: t('backToAgreements') }}
        actions={
          <>
            {manage && record.status !== 'ended' ? <LinkButton href={`/agreements/${id}/edit`}>{t('edit')}</LinkButton> : null}
            {approve && (record.status === 'draft' || record.status === 'suspended') ? (
              <Button variant="primary" onPress={() => setDialog('activate')}>
                {record.status === 'suspended' ? t('reactivate') : t('activate')}
              </Button>
            ) : null}
            {menu.length > 0 ? <ActionsMenu label={t('moreActions')} actions={menu} /> : null}
          </>
        }
      />
      {record.status === 'draft' && !record.document ? <Notice tone="info" title={t('uploadSignedFirst')} /> : null}
      <Panel title={t('terms')}>
        <Facts
          items={[
            { label: t('landlord'), value: <LinkButtonText href={`/contacts/${record.landlord.id}`} text={record.landlord.name} /> },
            {
              label: t('propertyUnit'),
              value: (
                <span>
                  <LinkButtonText href={`/properties/${record.property.id}`} text={record.property.name} /> · {record.unit ? <bdi dir="auto">{record.unit.name}</bdi> : t('wholeProperty')}
                </span>
              ),
            },
            { label: t('serviceLevel'), value: t(`service.${record.serviceLevel}`) },
            { label: t('currency'), value: <Ltr>{record.currencyCode}</Ltr> },
            { label: t('fee'), value: <FeeText fee={record.fee} /> },
            { label: t('expenseLimit'), value: <MoneyText money={record.expenseApprovalLimit} /> },
            { label: t('float'), value: <MoneyText money={record.floatAmount} /> },
            { label: t('payouts'), value: record.payoutDay !== null ? t('payoutWithDay', { frequency: t(`payout.${record.payoutFrequency}`), day: record.payoutDay }) : t(`payout.${record.payoutFrequency}`) },
            { label: t('starts'), value: format.date(record.startDate) },
            { label: t('ends'), value: record.endDate ? format.date(record.endDate) : t('noEnd') },
            { label: t('notice'), value: record.noticePeriodDays !== null ? t('days', { count: record.noticePeriodDays }) : '—' },
          ]}
        />
        <p className={styles.meta}>{t('feesRecordedOnly')}</p>
      </Panel>
      <DocumentsPanel owner="management-agreements" id={id} entityType="management_agreement" documentTypeCode="management_agreement" canUpload={manage} />
      {can('lease.view') ? (
        <Panel title={t('leasesUnder', { count: record.liveLeases })}>
          {leases.isPending ? (
            <Skeleton />
          ) : leases.isError ? (
            <ErrorNotice error={leases.error} onRetry={() => void leases.refetch()} />
          ) : leases.rows.length === 0 ? (
            <p>{t('noLeasesUnder')}</p>
          ) : (
            <ul>
              {leases.rows.map((lease) => (
                <li key={lease.id}>
                  <LinkButtonText href={`/leases/${lease.id}`} text={lease.reference} ltr /> · <bdi dir="auto">{lease.unit.name}</bdi> · {lease.primaryTenant ? <bdi dir="auto">{lease.primaryTenant.name}</bdi> : null} <LeaseStatusLabel status={lease.status} />
                </li>
              ))}
            </ul>
          )}
        </Panel>
      ) : null}
      <RecordHistory path={`management-agreements/${id}/history`} />
      {dialog === 'activate' ? <ActivateAgreementDialog agreement={record} onClose={() => setDialog(null)} /> : null}
      {dialog === 'suspend' ? <SuspendAgreementDialog agreement={record} onClose={() => setDialog(null)} /> : null}
      {dialog === 'end' ? <EndAgreementDialog agreement={record} onClose={() => setDialog(null)} /> : null}
    </Page>
  );
}

/** A link inside running text: names and references isolated for either direction. */
export function LinkButtonText({ href, text, ltr = false }: { href: string; text: string; ltr?: boolean }) {
  return <NextLink href={href}>{ltr ? <Ltr>{text}</Ltr> : <bdi dir="auto">{text}</bdi>}</NextLink>;
}

function ActivateAgreementDialog({ agreement, onClose }: { agreement: AgreementDto; onClose: () => void }) {
  const t = useTranslations('lettings');
  const action = useAction();
  const [documentId, setDocumentId] = useState<string | null>(agreement.document?.id ?? null);
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('activateTitle', { reference: agreement.reference })}
      consequence={t('activateAgreementConsequence')}
      confirmLabel={agreement.status === 'suspended' ? t('reactivate') : t('activate')}
      busy={action.busy}
      canConfirm={documentId !== null}
      onConfirm={() => void action.run(() => bff(`management-agreements/${agreement.id}/activate`, { method: 'POST', version: agreement.version, body: { documentId: documentId! } }), t('agreementActivated', { reference: agreement.reference }), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
      {agreement.document ? <p>{t('signedOnFile', { name: agreement.document.name })}</p> : null}
      <DocumentUploader
        label={agreement.document ? t('replaceSigned') : t('signedAgreement')}
        kind="pdf"
        target={{ entityType: 'management_agreement', entityId: agreement.id, title: t('signedAgreementTitle', { reference: agreement.reference }), documentTypeCode: 'management_agreement', isSigned: true }}
        onClean={(document) => setDocumentId(document.id)}
      />
    </ConfirmDialog>
  );
}

function SuspendAgreementDialog({ agreement, onClose }: { agreement: AgreementDto; onClose: () => void }) {
  const t = useTranslations('lettings');
  const action = useAction();
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('suspendTitle', { reference: agreement.reference })}
      consequence={t('suspendConsequence')}
      confirmLabel={t('suspendAgreement')}
      busy={action.busy}
      onConfirm={() => void action.run(() => bff(`management-agreements/${agreement.id}/suspend`, { method: 'POST', version: agreement.version, body: {} }), t('agreementSuspended', { reference: agreement.reference }), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
    </ConfirmDialog>
  );
}

function EndAgreementDialog({ agreement, onClose }: { agreement: AgreementDto; onClose: () => void }) {
  const t = useTranslations('lettings');
  const action = useAction();
  const today = useToday();
  const [endDate, setEndDate] = useState(today);
  const ids = { endDate: useId() };
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('endAgreementTitle', { reference: agreement.reference })}
      consequence={agreement.liveLeases > 0 ? t('endBlockedLive', { count: agreement.liveLeases }) : t('endAgreementConsequence')}
      confirmLabel={t('endAgreement')}
      danger
      busy={action.busy}
      canConfirm={endDate !== ''}
      onConfirm={() => void action.run(() => bff(`management-agreements/${agreement.id}/end`, { method: 'POST', version: agreement.version, body: { endDate } }), t('agreementEnded', { reference: agreement.reference }), onClose)}
    >
      <FormProblem error={action.error} fields={{ endDate: { label: t('endDate'), id: ids.endDate } }} />
      <TextField id={ids.endDate} label={t('endDate')} type="date" value={endDate} onChange={setEndDate} isRequired error={fieldErrorsOf(action.error)['endDate']} />
    </ConfirmDialog>
  );
}

/**
 * New agreement, or edit one. Once active only the approval limit, float,
 * payouts, end date and notice can change (the API refuses the rest).
 */
export function AgreementForm({ agreement }: { agreement?: AgreementDto }) {
  const t = useTranslations('lettings');
  const common = useTranslations('common');
  const router = useRouter();
  const currencies = useCurrencies();
  const minorUnits = useMinorUnits();
  const amountError = useAmountError();
  const today = useToday();
  const editing = agreement !== undefined;
  const termsLocked = editing && agreement.status !== 'draft';
  const [landlord, setLandlord] = useState<ContactSummaryDto | null>(null);
  const [unit, setUnit] = useState<PickedUnit | null>(null);
  const [wholeProperty, setWholeProperty] = useState<{ id: string; label: string } | null>(null);
  const [serviceLevel, setServiceLevel] = useState<string>(agreement?.serviceLevel ?? 'rent_collection');
  const [currency, setCurrency] = useState<string>(agreement?.currencyCode ?? '');
  const [feeBasis, setFeeBasis] = useState<string>(agreement?.fee.basis ?? 'percent_of_rent_collected');
  const [feePercent, setFeePercent] = useState(agreement?.fee.percent !== null && agreement?.fee.percent !== undefined ? String(agreement.fee.percent) : '');
  const [feeFixed, setFeeFixed] = useState(agreement?.fee.fixed?.amount ?? '');
  const [limit, setLimit] = useState(agreement?.expenseApprovalLimit?.amount ?? '');
  const [float, setFloat] = useState(agreement?.floatAmount.amount ?? '');
  const [payout, setPayout] = useState<string>(agreement?.payoutFrequency ?? 'monthly');
  const [payoutDay, setPayoutDay] = useState(agreement?.payoutDay !== null && agreement?.payoutDay !== undefined ? String(agreement.payoutDay) : '');
  const [startDate, setStartDate] = useState(agreement?.startDate ?? today);
  const [endDate, setEndDate] = useState(agreement?.endDate ?? '');
  const [notice, setNotice] = useState(agreement?.noticePeriodDays !== null && agreement?.noticePeriodDays !== undefined ? String(agreement.noticePeriodDays) : '');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const ids = { landlord: useId(), unit: useId(), currency: useId(), feePercent: useId(), feeFixed: useId(), limit: useId(), float: useId(), start: useId(), end: useId(), notice: useId(), payoutDay: useId() };
  const percentBasis = feeBasis === 'percent_of_rent_collected' || feeBasis === 'percent_of_rent_due';
  const decimals = minorUnits(currency);
  const fieldError = (field: string) => clientErrors[field] ?? fieldErrorsOf(error)[field];

  const validate = (): Record<string, string> => {
    const found: Record<string, string> = {};
    if (!editing && !landlord) found['landlordContactId'] = t('landlordRequired');
    if (!editing && !unit && !wholeProperty) found['propertyId'] = t('propertyRequired');
    if (currency === '') found['currencyCode'] = t('currencyRequired');
    if (percentBasis) {
      const value = Number(feePercent);
      if (feePercent.trim() === '' || !Number.isFinite(value) || value < 0 || value > 100) found['feePercent'] = t('percentInvalid');
    } else {
      const problem = amountError(feeFixed, decimals);
      if (problem) found['feeFixed.amount'] = problem;
    }
    const limitProblem = amountError(limit, decimals, false);
    if (limitProblem) found['expenseApprovalLimit.amount'] = limitProblem;
    const floatProblem = amountError(float, decimals, false);
    if (floatProblem) found['floatAmount.amount'] = floatProblem;
    if (startDate === '') found['startDate'] = t('startRequired');
    if (endDate !== '' && endDate < startDate) found['endDate'] = t('endAfterStart');
    return found;
  };

  const submit = async () => {
    const found = validate();
    setClientErrors(found);
    if (Object.keys(found).length > 0) return;
    const money = (amount: string) => ({ amount: amount.trim(), currency });
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        const body: UpdateAgreementBody = {
          expenseApprovalLimit: limit.trim() ? money(limit) : null,
          ...(float.trim() ? { floatAmount: money(float) } : {}),
          payoutFrequency: payout as UpdateAgreementBody['payoutFrequency'],
          payoutDay: payoutDay.trim() ? Number(payoutDay) : null,
          endDate: endDate || null,
          noticePeriodDays: notice.trim() ? Number(notice) : null,
          ...(termsLocked
            ? {}
            : {
                ...(landlord ? { landlordContactId: landlord.id } : {}),
                serviceLevel: serviceLevel as UpdateAgreementBody['serviceLevel'],
                currencyCode: currency,
                feeBasis: feeBasis as UpdateAgreementBody['feeBasis'],
                feePercent: percentBasis ? Number(feePercent) : null,
                feeFixed: percentBasis ? null : money(feeFixed),
                startDate,
              }),
        };
        await bff(`management-agreements/${agreement.id}`, { method: 'PATCH', version: agreement.version, body });
        router.push(`/agreements/${agreement.id}`);
      } else {
        const body: CreateAgreementBody = {
          landlordContactId: landlord!.id,
          propertyId: unit?.property.id ?? wholeProperty!.id,
          ...(unit ? { unitId: unit.unit.id } : {}),
          serviceLevel: serviceLevel as CreateAgreementBody['serviceLevel'],
          currencyCode: currency,
          feeBasis: feeBasis as CreateAgreementBody['feeBasis'],
          ...(percentBasis ? { feePercent: Number(feePercent) } : { feeFixed: money(feeFixed) }),
          ...(limit.trim() ? { expenseApprovalLimit: money(limit) } : {}),
          ...(float.trim() ? { floatAmount: money(float) } : {}),
          payoutFrequency: payout as CreateAgreementBody['payoutFrequency'],
          ...(payoutDay.trim() ? { payoutDay: Number(payoutDay) } : {}),
          startDate,
          ...(endDate ? { endDate } : {}),
          ...(notice.trim() ? { noticePeriodDays: Number(notice) } : {}),
        };
        const created = await bff<AgreementDto>('management-agreements', { method: 'POST', body, idempotencyKey: crypto.randomUUID() });
        router.push(`/agreements/${created.id}`);
      }
      setDirty(false);
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  };

  const back = editing ? `/agreements/${agreement.id}` : '/agreements';
  return (
    <Page>
      <UnsavedChangesGuard dirty={dirty && !busy} />
      <PageHeader title={editing ? t('editAgreementTitle', { reference: agreement.reference }) : t('newAgreement')} back={{ href: back, label: editing ? t('backToAgreement') : t('backToAgreements') }} />
      <form
        className={formClass}
        noValidate
        onChange={() => setDirty(true)}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <FormProblem
          error={error}
          clientErrors={clientErrors}
          fields={{
            landlordContactId: { label: t('landlord'), id: ids.landlord },
            propertyId: { label: t('property'), id: ids.unit },
            unitId: { label: t('unit'), id: ids.unit },
            currencyCode: { label: t('currency'), id: ids.currency },
            feePercent: { label: t('feePercent'), id: ids.feePercent },
            'feeFixed.amount': { label: t('feeFixed'), id: ids.feeFixed },
            'expenseApprovalLimit.amount': { label: t('expenseLimit'), id: ids.limit },
            'floatAmount.amount': { label: t('float'), id: ids.float },
            startDate: { label: t('starts'), id: ids.start },
            endDate: { label: t('endDate'), id: ids.end },
            noticePeriodDays: { label: t('notice'), id: ids.notice },
            payoutDay: { label: t('payoutDay'), id: ids.payoutDay },
          }}
        />
        {termsLocked ? <Notice tone="info" title={t('activeAgreementLimits')} /> : null}
        <Panel title={t('landlordAndProperty')}>
          {editing ? (
            <Facts
              items={[
                { label: t('landlord'), value: <bdi dir="auto">{agreement.landlord.name}</bdi> },
                { label: t('propertyUnit'), value: <span><bdi dir="auto">{agreement.property.name}</bdi> · {agreement.unit ? <bdi dir="auto">{agreement.unit.name}</bdi> : t('wholeProperty')}</span> },
              ]}
            />
          ) : null}
          {!termsLocked ? (
            <ContactSearch labelId={ids.landlord} label={editing ? t('changeLandlord') : t('landlord')} help={t('landlordHelp')} value={landlord} onChange={(value) => { setLandlord(value); setDirty(true); }} {...(fieldError('landlordContactId') ? { error: fieldError('landlordContactId')! } : {})} />
          ) : null}
          {!editing ? (
            <WholeOrUnit unit={unit} setUnit={setUnit} whole={wholeProperty} setWhole={setWholeProperty} error={fieldError('propertyId') ?? fieldError('unitId')} />
          ) : null}
        </Panel>
        <Panel title={t('servicePanel')}>
          <FieldRow>
            <SelectField label={t('serviceLevel')} value={serviceLevel} onChange={setServiceLevel} isDisabled={termsLocked} options={SERVICE_LEVELS.map((id) => ({ id, label: t(`service.${id}`) }))} isRequired />
            <SelectField id={ids.currency} label={t('currency')} value={currency || null} onChange={setCurrency} isDisabled={termsLocked} isRequired error={fieldError('currencyCode')} placeholder={t('choose')} options={(currencies.data?.data ?? []).map((entry) => ({ id: entry.code, label: `${entry.code} · ${entry.name}` }))} />
          </FieldRow>
          <FieldRow>
            <SelectField label={t('feeBasisLabel')} value={feeBasis} onChange={setFeeBasis} isDisabled={termsLocked} options={FEE_BASES.map((id) => ({ id, label: t(`feeBasisName.${id}`) }))} isRequired />
            {percentBasis ? (
              <TextField id={ids.feePercent} label={t('feePercent')} value={feePercent} onChange={setFeePercent} inputMode="decimal" dir="ltr" isDisabled={termsLocked} isRequired error={fieldError('feePercent')} />
            ) : (
              <AmountField id={ids.feeFixed} label={t('feeFixed')} currency={currency || '—'} value={feeFixed} onChange={setFeeFixed} isDisabled={termsLocked} isRequired error={fieldError('feeFixed.amount')} />
            )}
          </FieldRow>
          <p className={styles.meta}>{t('feesRecordedOnly')}</p>
          <FieldRow>
            <AmountField id={ids.limit} label={t('expenseLimit')} currency={currency || '—'} value={limit} onChange={setLimit} error={fieldError('expenseApprovalLimit.amount')} description={t('expenseLimitHelp')} />
            <AmountField id={ids.float} label={t('float')} currency={currency || '—'} value={float} onChange={setFloat} error={fieldError('floatAmount.amount')} />
          </FieldRow>
          <FieldRow>
            <SelectField label={t('payouts')} value={payout} onChange={setPayout} options={PAYOUTS.map((id) => ({ id, label: t(`payout.${id}`) }))} />
            {payout === 'on_receipt' ? null : <TextField id={ids.payoutDay} label={t('payoutDay')} value={payoutDay} onChange={setPayoutDay} inputMode="numeric" dir="ltr" description={t('payoutDayHelp')} error={fieldError('payoutDay')} />}
          </FieldRow>
        </Panel>
        <Panel title={t('dates')}>
          <FieldRow>
            <TextField id={ids.start} label={t('starts')} type="date" value={startDate} onChange={setStartDate} isDisabled={termsLocked} isRequired error={fieldError('startDate')} />
            <TextField id={ids.end} label={t('endDate')} type="date" value={endDate} onChange={setEndDate} description={t('endBlank')} error={fieldError('endDate')} />
            <TextField id={ids.notice} label={t('noticeDays')} value={notice} onChange={setNotice} inputMode="numeric" dir="ltr" error={fieldError('noticePeriodDays')} />
          </FieldRow>
        </Panel>
        <div>
          <Button type="submit" variant="primary" busy={busy}>
            {editing ? t('save') : t('createAgreement')}
          </Button>{' '}
          <LinkButton href={back}>{common('cancel')}</LinkButton>
        </div>
      </form>
    </Page>
  );
}

/** A whole property or one unit of it (MA-2: "blank = whole"). */
function WholeOrUnit({
  unit,
  setUnit,
  whole,
  setWhole,
  error,
}: {
  unit: PickedUnit | null;
  setUnit: (value: PickedUnit | null) => void;
  whole: { id: string; label: string } | null;
  setWhole: (value: { id: string; label: string } | null) => void;
  error: string | undefined;
}) {
  const t = useTranslations('lettings');
  const [scope, setScope] = useState<'whole' | 'unit'>('whole');
  return (
    <>
      <SelectField
        label={t('covers')}
        value={scope}
        onChange={(value) => {
          setScope(value as 'whole' | 'unit');
          setUnit(null);
        }}
        options={[
          { id: 'whole', label: t('coversWhole') },
          { id: 'unit', label: t('coversUnit') },
        ]}
      />
      {scope === 'unit' ? (
        <UnitPicker value={unit} onChange={setUnit} error={error} />
      ) : (
        <PropertySearchField value={whole} onChange={setWhole} error={error} />
      )}
    </>
  );
}
