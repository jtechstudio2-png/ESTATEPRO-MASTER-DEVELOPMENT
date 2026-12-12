'use client';

import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import { Ltr } from '@/components/crm/labels';
import { ContactSearch } from '@/components/leads/new-lead';
import { useDeal } from '@/components/sales/use-sales';
import { Button, LinkButton } from '@/components/ui/button';
import { ErrorNotice, Notice, Skeleton } from '@/components/ui/feedback';
import { Checkbox, FieldRow, SelectField, TextField } from '@/components/ui/fields';
import { FormProblem, fieldErrorsOf } from '@/components/ui/form-problem';
import { Facts, formClass, Page, PageHeader, Panel } from '@/components/ui/layout';
import { UnsavedChangesGuard } from '@/components/ui/unsaved-guard';
import type { AgreementPageDto, ContactSummaryDto, CreateLeaseBody, LeaseDto, LeaseFromDealBody, LeasePartyInput, UpdateLeaseBody } from '@/lib/api-schema';
import { bff, query } from '@/lib/bff';
import { useCurrencies, useLocales } from '@/lib/hooks/reference';

import { AmountField, type PickedUnit, UnitPicker, useAmountError, useToday } from './fields';
import { RENT_FREQUENCIES } from './labels';
import styles from './lettings.module.css';
import { useMinorUnits } from './use-lettings';

type ExtraRole = 'co_tenant' | 'occupant' | 'guarantor';
const EXTRA_ROLES: readonly ExtraRole[] = ['co_tenant', 'occupant', 'guarantor'];
const NONE = '__none__';

interface Extra {
  key: string;
  contact: ContactSummaryDto | null;
  role: ExtraRole;
}

/**
 * LS-2 new lease, a lease from a letting deal at "terms agreed" (P7-D4,
 * `?dealId=`), or the terms of a draft. Parties of an existing lease change
 * on its Parties tab (LS-4). Amounts are decimal strings in the lease
 * currency; the API checks everything again (overlaps, agreement, rules).
 */
export function LeaseForm({ lease, dealId }: { lease?: LeaseDto; dealId?: string }) {
  const t = useTranslations('lettings');
  const common = useTranslations('common');
  const router = useRouter();
  const today = useToday();
  const currencies = useCurrencies();
  const locales = useLocales();
  const minorUnits = useMinorUnits();
  const amountError = useAmountError();
  const deal = useDeal(dealId ?? '', dealId !== undefined);
  const editing = lease !== undefined;
  const fromDeal = dealId !== undefined;

  const [unit, setUnit] = useState<PickedUnit | null>(null);
  const [agreementId, setAgreementId] = useState<string>(lease?.managementAgreement?.id ?? NONE);
  const [tenant, setTenant] = useState<ContactSummaryDto | null>(null);
  const [extras, setExtras] = useState<Extra[]>([]);
  const [leaseType, setLeaseType] = useState<string>(lease?.leaseType ?? 'fixed_term');
  const [usage, setUsage] = useState<string>(lease?.usage ?? 'residential');
  const [startDate, setStartDate] = useState(lease?.startDate ?? today);
  const [endDate, setEndDate] = useState(lease?.endDate ?? '');
  const [notice, setNotice] = useState(lease?.noticePeriodDays != null ? String(lease.noticePeriodDays) : '');
  const [breakDate, setBreakDate] = useState(lease?.breakClauseDate ?? '');
  const [breakNotice, setBreakNotice] = useState(lease?.breakNoticeDays != null ? String(lease.breakNoticeDays) : '');
  const [currency, setCurrency] = useState(lease?.rent.currency ?? '');
  const [rent, setRent] = useState(lease?.rent.amount ?? '');
  const [frequency, setFrequency] = useState<string>(lease?.rentFrequency ?? 'monthly');
  const [dueDay, setDueDay] = useState(lease?.rentDueDay != null ? String(lease.rentDueDay) : '1');
  const [advance, setAdvance] = useState(lease ? String(lease.advancePeriods) : '1');
  const [prorate, setProrate] = useState(lease?.prorateFirstPeriod ?? true);
  const [reviewDate, setReviewDate] = useState(lease?.nextRentReviewDate ?? '');
  const [deposit, setDeposit] = useState(lease?.deposit?.amount ?? '');
  const [locale, setLocale] = useState(lease?.governingLocaleCode ?? NONE);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const ids = { unit: useId(), tenant: useId(), start: useId(), end: useId(), currency: useId(), rent: useId(), dueDay: useId(), advance: useId(), deposit: useId(), notice: useId(), breakDate: useId(), breakNotice: useId(), review: useId(), agreement: useId() };

  const propertyId = lease?.property.id ?? unit?.property.id ?? null;
  const unitIdForAgreement = lease?.unit.id ?? unit?.unit.id ?? null;
  // The active agreements covering the unit: its own and its whole property's (filter[unitId], L6-R3).
  const agreements = useQuery({
    queryKey: ['list', 'lease-form-agreements', unitIdForAgreement],
    queryFn: ({ signal }) => bff<AgreementPageDto>(`management-agreements${query({ 'filter[unitId]': unitIdForAgreement!, 'filter[status]': 'active', limit: 50 })}`, { signal }),
    enabled: unitIdForAgreement !== null,
  });
  const agreementOptions = agreements.data?.data ?? [];
  const leaseCurrency = fromDeal ? (deal.data?.expectedValue?.currency ?? currency) : currency;
  const decimals = minorUnits(leaseCurrency);
  const fieldError = (field: string) => clientErrors[field] ?? fieldErrorsOf(error)[field];
  const touch = () => setDirty(true);

  if (fromDeal && deal.isPending) {
    return (
      <Page>
        <Skeleton width="40%" />
        <Skeleton />
      </Page>
    );
  }
  if (fromDeal && deal.isError) {
    return (
      <Page>
        <ErrorNotice error={deal.error} onRetry={() => void deal.refetch()} />
      </Page>
    );
  }

  const validate = (): Record<string, string> => {
    const found: Record<string, string> = {};
    if (!editing && !fromDeal) {
      if (!unit) found['unitId'] = t('unitRequired');
      if (!tenant) found['parties'] = t('tenantRequired');
      if (currency === '') found['rent.currency'] = t('currencyRequired');
    }
    if (!fromDeal) {
      const problem = amountError(rent, decimals);
      if (problem) found['rent.amount'] = problem;
    }
    if (startDate === '') found['startDate'] = t('startRequired');
    if (leaseType === 'fixed_term' && endDate === '') found['endDate'] = t('endRequired');
    if (endDate !== '' && endDate <= startDate) found['endDate'] = t('endAfterStart');
    const day = Number(dueDay);
    if (dueDay.trim() !== '' && (!Number.isInteger(day) || day < 1 || day > 31)) found['rentDueDay'] = t('dueDayInvalid');
    const periods = Number(advance);
    if (advance.trim() === '' || !Number.isInteger(periods) || periods < 0) found['advancePeriods'] = t('advanceInvalid');
    const depositProblem = amountError(deposit, decimals, false);
    if (depositProblem) found['deposit.amount'] = depositProblem;
    if (extras.some((extra) => extra.contact === null)) found['parties'] = t('partyContactRequired');
    return found;
  };

  const numberOrUndefined = (value: string) => (value.trim() === '' ? undefined : Number(value));
  const terms = () => ({
    leaseType: leaseType as CreateLeaseBody['leaseType'],
    usage: usage as CreateLeaseBody['usage'],
    startDate,
    ...(leaseType === 'fixed_term' && endDate ? { endDate } : {}),
    ...(numberOrUndefined(dueDay) !== undefined ? { rentDueDay: Number(dueDay) } : {}),
    advancePeriods: Number(advance),
    prorateFirstPeriod: prorate,
    ...(deposit.trim() ? { deposit: { amount: deposit.trim(), currency: leaseCurrency } } : {}),
    ...(numberOrUndefined(notice) !== undefined ? { noticePeriodDays: Number(notice) } : {}),
    ...(breakDate ? { breakClauseDate: breakDate } : {}),
    ...(numberOrUndefined(breakNotice) !== undefined ? { breakNoticeDays: Number(breakNotice) } : {}),
    ...(reviewDate ? { nextRentReviewDate: reviewDate } : {}),
    ...(locale !== NONE ? { governingLocaleCode: locale } : {}),
    ...(agreementId !== NONE ? { managementAgreementId: agreementId } : {}),
  });
  const extraParties = (): LeasePartyInput[] => extras.filter((extra) => extra.contact).map((extra) => ({ contactId: extra.contact!.id, partyRole: extra.role, isPrimary: false, portalAccess: true }));

  const submit = async () => {
    const found = validate();
    setClientErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      let target: LeaseDto;
      if (editing) {
        const body: UpdateLeaseBody = {
          ...terms(),
          managementAgreementId: agreementId === NONE ? null : agreementId,
          endDate: leaseType === 'fixed_term' ? endDate || null : null,
          rentDueDay: numberOrUndefined(dueDay) ?? null,
          noticePeriodDays: numberOrUndefined(notice) ?? null,
          breakClauseDate: breakDate || null,
          breakNoticeDays: numberOrUndefined(breakNotice) ?? null,
          nextRentReviewDate: reviewDate || null,
          governingLocaleCode: locale === NONE ? null : locale,
          deposit: deposit.trim() ? { amount: deposit.trim(), currency: leaseCurrency } : null,
          rent: { amount: rent.trim(), currency: leaseCurrency },
          rentFrequency: frequency as UpdateLeaseBody['rentFrequency'],
        };
        target = await bff<LeaseDto>(`leases/${lease.id}`, { method: 'PATCH', version: lease.version, body });
      } else if (fromDeal) {
        const body: LeaseFromDealBody = { ...terms(), ...(extras.length > 0 ? { extraParties: extraParties() } : {}) };
        target = await bff<LeaseDto>(`deals/${dealId}/lease`, { method: 'POST', body, idempotencyKey: crypto.randomUUID() });
      } else {
        const body: CreateLeaseBody = {
          ...terms(),
          unitId: unit!.unit.id,
          rent: { amount: rent.trim(), currency },
          rentFrequency: frequency as CreateLeaseBody['rentFrequency'],
          parties: [{ contactId: tenant!.id, partyRole: 'tenant', isPrimary: true, portalAccess: true }, ...extraParties()],
        };
        target = await bff<LeaseDto>('leases', { method: 'POST', body, idempotencyKey: crypto.randomUUID() });
      }
      setDirty(false);
      router.push(`/leases/${target.id}`);
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  };

  const back = editing ? `/leases/${lease.id}` : fromDeal ? `/deals/${dealId}` : '/leases';
  return (
    <Page>
      <UnsavedChangesGuard dirty={dirty && !busy} />
      <PageHeader
        title={editing ? t('editLeaseTitle', { reference: lease.reference }) : t('newLease')}
        back={{ href: back, label: editing ? t('backToLease') : fromDeal ? t('backToDeal') : t('backToLeases') }}
      />
      <form
        className={formClass}
        noValidate
        onChange={touch}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <FormProblem
          error={error}
          clientErrors={clientErrors}
          fields={{
            unitId: { label: t('unit'), id: ids.unit },
            parties: { label: t('parties'), id: ids.tenant },
            managementAgreementId: { label: t('agreement'), id: ids.agreement },
            startDate: { label: t('starts'), id: ids.start },
            endDate: { label: t('endDate'), id: ids.end },
            'rent.currency': { label: t('currency'), id: ids.currency },
            'rent.amount': { label: t('rent'), id: ids.rent },
            rentDueDay: { label: t('dueDay'), id: ids.dueDay },
            advancePeriods: { label: t('advancePeriods'), id: ids.advance },
            'deposit.amount': { label: t('deposit'), id: ids.deposit },
            noticePeriodDays: { label: t('noticeDays'), id: ids.notice },
            breakClauseDate: { label: t('breakDate'), id: ids.breakDate },
            breakNoticeDays: { label: t('breakNotice'), id: ids.breakNotice },
            nextRentReviewDate: { label: t('nextReview'), id: ids.review },
          }}
        />
        {fromDeal && deal.data ? (
          <Notice tone="info" title={t('fromDeal', { reference: deal.data.reference })}>
            {t('fromDealDetail')}
          </Notice>
        ) : null}
        <Panel title={t('stepUnit')}>
          {editing ? (
            <Facts items={[{ label: t('unit'), value: <span><bdi dir="auto">{lease.unit.name}</bdi>, <bdi dir="auto">{lease.property.name}</bdi></span> }]} />
          ) : fromDeal ? (
            <Facts items={[{ label: t('listing'), value: deal.data?.listing ? <span><Ltr>{deal.data.listing.reference}</Ltr> <bdi dir="auto">{deal.data.listing.title}</bdi></span> : '—' }]} />
          ) : (
            <UnitPicker value={unit} onChange={(value) => { setUnit(value); setAgreementId(NONE); touch(); }} error={fieldError('unitId')} />
          )}
          {!fromDeal ? (
            <SelectField
              id={ids.agreement}
              label={t('agreement')}
              description={t('agreementHelp')}
              value={agreementId}
              onChange={setAgreementId}
              isDisabled={propertyId === null}
              error={fieldError('managementAgreementId')}
              options={[{ id: NONE, label: t('noAgreement') }, ...agreementOptions.map((entry) => ({ id: entry.id, label: `${entry.reference} · ${t(`service.${entry.serviceLevel}`)}` }))]}
            />
          ) : null}
        </Panel>
        {!editing ? (
          <Panel title={t('stepParties')}>
            {fromDeal ? (
              <p>{t('dealPartiesCopied', { name: deal.data?.primaryContact.name ?? '' })}</p>
            ) : (
              <ContactSearch labelId={ids.tenant} label={t('primaryTenant')} help={t('primaryTenantHelp')} value={tenant} onChange={(value) => { setTenant(value); touch(); }} {...(fieldError('parties') ? { error: fieldError('parties')! } : {})} />
            )}
            {extras.map((extra, index) => (
              <FieldRow key={extra.key}>
                <ContactSearch
                  labelId={`${ids.tenant}-${extra.key}`}
                  label={t('partyContact', { number: index + 1 })}
                  help={t('partyContactHelp')}
                  value={extra.contact}
                  onChange={(value) => setExtras((all) => all.map((entry) => (entry.key === extra.key ? { ...entry, contact: value } : entry)))}
                />
                <SelectField label={t('partyRole')} value={extra.role} onChange={(value) => setExtras((all) => all.map((entry) => (entry.key === extra.key ? { ...entry, role: value as ExtraRole } : entry)))} options={EXTRA_ROLES.map((id) => ({ id, label: t(`role.${id}`) }))} />
                <span className={styles.actions}>
                  <Button onPress={() => setExtras((all) => all.filter((entry) => entry.key !== extra.key))}>{t('removeParty')}</Button>
                </span>
              </FieldRow>
            ))}
            <span className={styles.actions}>
              {EXTRA_ROLES.map((role) => (
                <Button key={role} onPress={() => setExtras((all) => [...all, { key: crypto.randomUUID(), contact: null, role }])}>
                  {t(`addRole.${role}`)}
                </Button>
              ))}
            </span>
            <p className={styles.meta}>{t('landlordFromOwnership')}</p>
          </Panel>
        ) : null}
        <Panel title={t('stepTerm')}>
          <FieldRow>
            <SelectField label={t('leaseType')} value={leaseType} onChange={setLeaseType} options={(['fixed_term', 'periodic'] as const).map((id) => ({ id, label: t(`leaseTypeName.${id}`) }))} />
            <SelectField label={t('usage')} value={usage} onChange={setUsage} options={(['residential', 'commercial', 'mixed'] as const).map((id) => ({ id, label: t(`usageName.${id}`) }))} />
          </FieldRow>
          <FieldRow>
            <TextField id={ids.start} label={t('starts')} type="date" value={startDate} onChange={setStartDate} isRequired error={fieldError('startDate')} />
            {leaseType === 'fixed_term' ? <TextField id={ids.end} label={t('endDate')} type="date" value={endDate} onChange={setEndDate} isRequired error={fieldError('endDate')} /> : null}
            <TextField id={ids.notice} label={t('noticeDays')} value={notice} onChange={setNotice} inputMode="numeric" dir="ltr" error={fieldError('noticePeriodDays')} />
          </FieldRow>
          <FieldRow>
            <TextField id={ids.breakDate} label={t('breakDate')} type="date" value={breakDate} onChange={setBreakDate} error={fieldError('breakClauseDate')} />
            <TextField id={ids.breakNotice} label={t('breakNotice')} value={breakNotice} onChange={setBreakNotice} inputMode="numeric" dir="ltr" error={fieldError('breakNoticeDays')} />
          </FieldRow>
        </Panel>
        <Panel title={t('stepRent')}>
          {fromDeal ? (
            <p>{t('dealRentCopied')}</p>
          ) : (
            <FieldRow>
              {editing ? null : (
                <SelectField id={ids.currency} label={t('currency')} value={currency || null} onChange={setCurrency} isRequired error={fieldError('rent.currency')} placeholder={t('choose')} options={(currencies.data?.data ?? []).map((entry) => ({ id: entry.code, label: `${entry.code} · ${entry.name}` }))} />
              )}
              <AmountField id={ids.rent} label={t('rent')} currency={leaseCurrency || '—'} value={rent} onChange={setRent} isRequired error={fieldError('rent.amount')} />
              <SelectField label={t('frequencyLabel')} value={frequency} onChange={setFrequency} options={RENT_FREQUENCIES.map((id) => ({ id, label: t(`frequency.${id}`) }))} />
            </FieldRow>
          )}
          <FieldRow>
            <TextField id={ids.dueDay} label={t('dueDay')} value={dueDay} onChange={setDueDay} inputMode="numeric" dir="ltr" error={fieldError('rentDueDay')} description={t('dueDayHelp')} />
            <TextField id={ids.advance} label={t('advancePeriods')} value={advance} onChange={setAdvance} inputMode="numeric" dir="ltr" isRequired error={fieldError('advancePeriods')} description={t('advanceHelp')} />
          </FieldRow>
          <Checkbox isSelected={prorate} onChange={(value) => { setProrate(value); touch(); }}>
            {t('prorate')}
          </Checkbox>
          <p className={styles.meta}>{t('prorateHelp')}</p>
          <TextField id={ids.review} label={t('nextReview')} type="date" value={reviewDate} onChange={setReviewDate} error={fieldError('nextRentReviewDate')} />
        </Panel>
        <Panel title={t('stepDeposit')}>
          <AmountField id={ids.deposit} label={t('deposit')} currency={leaseCurrency || '—'} value={deposit} onChange={setDeposit} error={fieldError('deposit.amount')} description={t('depositHelp')} />
        </Panel>
        <Panel title={t('stepJurisdiction')}>
          <SelectField label={t('governingLanguage')} value={locale} onChange={setLocale} options={[{ id: NONE, label: t('notStated') }, ...(locales.data?.data ?? []).map((entry) => ({ id: entry.code, label: entry.name }))]} />
          <p className={styles.meta}>{t('rulesHelp')}</p>
        </Panel>
        <div>
          <Button type="submit" variant="primary" busy={busy}>
            {editing ? t('save') : t('saveDraftLease')}
          </Button>{' '}
          <LinkButton href={back}>{common('cancel')}</LinkButton>
        </div>
      </form>
    </Page>
  );
}
