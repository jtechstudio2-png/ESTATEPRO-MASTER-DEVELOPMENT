'use client';

import { useTranslations } from 'next-intl';

import { Ltr } from '@/components/crm/labels';
import { useSession } from '@/components/session';
import { Button, LinkButton } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { EmptyState, ErrorNotice, RefreshBar, Skeleton, StatusLabel } from '@/components/ui/feedback';
import { Page, PageHeader, Panel } from '@/components/ui/layout';
import { type Chip, FilterBar, FilterSelect, listStyles, LoadMore, MoreFilters, SearchBox, SortSelect } from '@/components/ui/list-controls';
import { When } from '@/components/ui/when';
import type { LeaseListItemDto, LeaseSummaryDto } from '@/lib/api-schema';
import { useFormat } from '@/lib/hooks/format';
import { useListParams } from '@/lib/hooks/list-params';
import { usePagedList } from '@/lib/hooks/paged-list';
import { useOffices } from '@/lib/hooks/reference';
import { addDays, daysBetween, renewalsQuery } from '@/lib/lettings';

import { useToday } from './fields';
import styles from './lettings.module.css';
import { LEASE_STATUSES, LeaseStatusLabel, RentText, TermText } from './labels';

const SORTS = ['-updatedAt', 'endDate', '-startDate'] as const;
const ENDING = ['30', '60', '90'] as const;
/** Open leases: the API's default leaves out closed and cancelled ones. */
const ALL_STATUSES = LEASE_STATUSES.join(',');

/** The arrears age band of a number of days past due (the ageing buckets of AR-1). */
function ageBand(days: number): '1-30' | '31-60' | '61-90' | '90+' {
  return days <= 30 ? '1-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+';
}

/** LS-1 arrears line: one per currency, never totalled across currencies; for `rent.view` holders only. */
function ArrearsLine({ arrears }: { arrears: LeaseListItemDto['arrears'] }) {
  const t = useTranslations('lettings');
  const rent = useTranslations('rent');
  const format = useFormat();
  if (!arrears || arrears.length === 0) return <span>{t('noArrears')}</span>;
  return (
    <span className={styles.arrearsLines}>
      {arrears.map((line) => (
        <span key={line.currency} className={styles.arrearsLine}>
          <span aria-hidden="true">⚠ </span>
          {t('arrearsLine', { amount: format.money(line.outstanding), age: rent(`bucket.${ageBand(line.daysPastDue)}`) })}
        </span>
      ))}
    </span>
  );
}

function useLeaseColumns(showUnit: boolean, showArrears: boolean) {
  const t = useTranslations('lettings');
  return [
    ...(showUnit
      ? [
          {
            key: 'unit',
            header: t('unit'),
            onCard: true,
            cell: (row: LeaseSummaryDto) => (
              <span>
                <bdi dir="auto">{row.unit.name}</bdi>, <bdi dir="auto">{row.property.name}</bdi>
              </span>
            ),
          },
        ]
      : []),
    { key: 'rent', header: t('rent'), onCard: true, cell: (row: LeaseSummaryDto) => <RentText rent={row.rent} frequency={row.rentFrequency} /> },
    { key: 'term', header: t('termLabel'), cell: (row: LeaseSummaryDto) => <TermText start={row.startDate} end={row.endDate} /> },
    ...(showArrears ? [{ key: 'arrears', header: t('arrearsHeader'), onCard: true, cell: (row: LeaseSummaryDto) => <ArrearsLine arrears={(row as LeaseListItemDto).arrears} /> }] : []),
    { key: 'updated', header: t('updated'), cell: (row: LeaseSummaryDto) => <When iso={row.updatedAt} /> },
  ];
}

/**
 * LS-1 leases list (`lease.view`, in scope), and the Leases panels of the
 * contact (X-C3) and property (X-U1) records with the record fixed.
 */
export function LeaseList({ contactId, propertyId, unitId }: { contactId?: string; propertyId?: string; unitId?: string }) {
  const t = useTranslations('lettings');
  const list = useTranslations('list');
  const { can, readOnly } = useSession();
  const params = useListParams();
  const today = useToday();
  const { offices } = useOffices('lease.view');
  const format = useFormat();
  const embedded = contactId !== undefined || propertyId !== undefined || unitId !== undefined;
  const sort = params.get('sort') ?? '-updatedAt';
  const ending = params.get('ending');

  const query = new URLSearchParams(embedded ? '' : params.apiQuery);
  query.delete('ending');
  if (contactId) query.set('filter[contactId]', contactId);
  if (propertyId) query.set('filter[propertyId]', propertyId);
  if (unitId) query.set('filter[unitId]', unitId);
  if (embedded) query.set('filter[status]', ALL_STATUSES);
  if (!embedded && ending && (ENDING as readonly string[]).includes(ending)) {
    query.set('filter[endDate][gte]', today);
    query.set('filter[endDate][lte]', addDays(today, Number(ending)));
  }
  if (!query.has('sort')) query.set('sort', embedded ? '-startDate' : sort);
  const result = usePagedList<LeaseSummaryDto>('leases', query, { limit: embedded ? 10 : 25 });
  const columns = useLeaseColumns(!unitId, can('rent.view') !== undefined);

  const chips: Chip[] = [];
  const q = params.get('q');
  if (!embedded) {
    if (q) chips.push({ key: 'q', label: `${list('search')}: ${q}`, onRemove: () => params.set({ q: null }) });
    const status = params.get('filter[status]');
    if (status) chips.push({ key: 'status', label: `${t('status')}: ${status.split(',').map((id) => t(`leaseStatus.${id as 'draft'}`)).join(', ')}`, onRemove: () => params.set({ 'filter[status]': null }) });
    if (ending) chips.push({ key: 'ending', label: t('endingWithin', { days: Number(ending) }), onRemove: () => params.set({ ending: null }) });
    const office = params.get('filter[officeId]');
    if (office) chips.push({ key: 'office', label: `${t('office')}: ${offices.find((entry) => entry.id === office)?.name ?? office}`, onRemove: () => params.set({ 'filter[officeId]': null }) });
    const type = params.get('filter[leaseType]');
    if (type) chips.push({ key: 'type', label: `${t('leaseType')}: ${t(`leaseTypeName.${type as 'fixed_term'}`)}`, onRemove: () => params.set({ 'filter[leaseType]': null }) });
    // The filters the rent dashboard's figures open (RD-1).
    const range = (key: string, label: string) => {
      const from = params.get(`filter[${key}][gte]`);
      const to = params.get(`filter[${key}][lte]`);
      if (!from && !to) return;
      const text = from && to ? t('dateRange', { from: format.date(from), to: format.date(to) }) : from ? t('dateFrom', { date: format.date(from) }) : t('dateTo', { date: format.date(to!) });
      chips.push({ key, label: `${label}: ${text}`, onRemove: () => params.set({ [`filter[${key}][gte]`]: null, [`filter[${key}][lte]`]: null }) });
    };
    range('endDate', t('endDate'));
    range('rentReviewDate', t('rentReviewDate'));
    range('depositProtectionDeadline', t('depositProtectionDeadline'));
    const renewal = params.get('filter[renewalStatus]');
    if (renewal) chips.push({ key: 'renewal', label: `${t('renewalStatusLabel')}: ${renewal.split(',').map((id) => t(`renewal.${id as 'not_due'}`)).join(', ')}`, onRemove: () => params.set({ 'filter[renewalStatus]': null }) });
  }

  const body = result.isPending ? (
    <div role="status" aria-busy="true" aria-label={t('leasesTitle')}>
      <Skeleton />
      <Skeleton />
      <Skeleton />
    </div>
  ) : result.isError ? (
    <ErrorNotice error={result.error} onRetry={() => void result.refetch()} />
  ) : result.rows.length === 0 ? (
    chips.length > 0 ? (
      <EmptyState title={list('emptyFiltered')} action={<Button onPress={() => params.clear(['sort'])}>{list('clearAll')}</Button>}>
        {list('emptyFilteredDetail')}
      </EmptyState>
    ) : (
      <EmptyState headingLevel={embedded ? 3 : 2} title={embedded ? t('noLeasesHere') : t('noLeases')}>
        {t('noLeasesDetail')}
      </EmptyState>
    )
  ) : (
    <DataTable
      caption={t('leasesTitle')}
      rows={result.rows}
      rowKey={(row) => row.id}
      {...(embedded ? {} : { sortNote: list('sortedBy', { sort: t(`leaseSort.${sort as (typeof SORTS)[number]}`) }) })}
      identifier={{
        header: t('lease'),
        href: (row) => `/leases/${row.id}`,
        label: (row) => <Ltr>{row.reference}</Ltr>,
        secondary: (row) => (row.primaryTenant ? <bdi dir="auto">{row.primaryTenant.name}</bdi> : t('noTenantYet')),
      }}
      status={{ header: t('status'), cell: (row) => <LeaseStatusLabel status={row.status} /> }}
      columns={columns}
      footer={<LoadMore hasMore={result.hasNextPage} loading={result.isFetchingNextPage} onLoad={result.loadMore} shown={result.rows.length} />}
    />
  );

  if (embedded) {
    return (
      <Panel
        title={t('leasesTitle')}
        headingLevel={2}
        actions={
          can('lease.create') && !readOnly && unitId === undefined && contactId === undefined ? (
            <LinkButton href="/leases/new">{t('newLease')}</LinkButton>
          ) : undefined
        }
      >
        <RefreshBar active={result.isFetching && !result.isPending} />
        {body}
      </Panel>
    );
  }

  return (
    <Page>
      <PageHeader
        title={t('leasesTitle')}
        actions={
          can('lease.create') && !readOnly ? (
            <LinkButton variant="primary" href="/leases/new">
              {t('newLease')}
            </LinkButton>
          ) : undefined
        }
      />
      <FilterBar chips={chips} onClearAll={() => params.clear(['sort'])} search={<SearchBox label={t('leaseSearch')} value={q ?? ''} onChange={(value) => params.set({ q: value || null })} />}>
        <FilterSelect label={t('status')} value={params.get('filter[status]')} onChange={(value) => params.set({ 'filter[status]': value })} options={LEASE_STATUSES.map((id) => ({ id, label: t(`leaseStatus.${id}`) }))} />
        <FilterSelect label={t('ending')} value={ending} onChange={(value) => params.set({ ending: value })} options={ENDING.map((id) => ({ id, label: t('endingWithin', { days: Number(id) }) }))} />
        <MoreFilters activeCount={['filter[officeId]', 'filter[leaseType]'].filter((key) => params.get(key) !== null).length}>
          {offices.length > 1 ? <FilterSelect label={t('office')} value={params.get('filter[officeId]')} onChange={(value) => params.set({ 'filter[officeId]': value })} options={offices.map((office) => ({ id: office.id, label: office.name }))} /> : null}
          <FilterSelect label={t('leaseType')} value={params.get('filter[leaseType]')} onChange={(value) => params.set({ 'filter[leaseType]': value })} options={(['fixed_term', 'periodic'] as const).map((id) => ({ id, label: t(`leaseTypeName.${id}`) }))} />
        </MoreFilters>
      </FilterBar>
      <div className={listStyles.toolbar}>
        <SortSelect value={sort} onChange={(value) => params.set({ sort: value })} options={SORTS.map((id) => ({ id, label: t(`leaseSort.${id}`) }))} />
      </div>
      <RefreshBar active={result.isFetching && !result.isPending} />
      {body}
    </Page>
  );
}

/** LS-7 renewals queue (SH-3 badge): leases ending within 90 days with no decision, oldest end first. */
export function RenewalList() {
  const t = useTranslations('lettings');
  const format = useFormat();
  const today = useToday();
  const result = usePagedList<LeaseSummaryDto>('leases', renewalsQuery(today), { limit: 25 });
  return (
    <Page>
      <PageHeader title={t('renewalsTitle')} subtitle={t('renewalsSubtitle')} />
      <RefreshBar active={result.isFetching && !result.isPending} />
      {result.isPending ? (
        <div role="status" aria-busy="true" aria-label={t('renewalsTitle')}>
          <Skeleton />
          <Skeleton />
        </div>
      ) : result.isError ? (
        <ErrorNotice error={result.error} onRetry={() => void result.refetch()} />
      ) : result.rows.length === 0 ? (
        <EmptyState title={t('noRenewals')}>{t('noRenewalsDetail')}</EmptyState>
      ) : (
        <DataTable
          caption={t('renewalsTitle')}
          rows={result.rows}
          rowKey={(row) => row.id}
          identifier={{
            header: t('lease'),
            href: (row) => `/leases/${row.id}?tab=renewal`,
            label: (row) => <Ltr>{row.reference}</Ltr>,
            secondary: (row) => (row.primaryTenant ? <bdi dir="auto">{row.primaryTenant.name}</bdi> : t('noTenantYet')),
          }}
          status={{
            header: t('ends'),
            cell: (row) => {
              const days = row.endDate ? daysBetween(today, row.endDate) : 0;
              return (
                <StatusLabel tone={days <= 30 ? 'warning' : 'info'} {...(days <= 30 ? { icon: '⚠' } : {})}>
                  {row.endDate ? t('endsIn', { date: format.date(row.endDate), days }) : '—'}
                </StatusLabel>
              );
            },
          }}
          columns={[
            {
              key: 'unit',
              header: t('unit'),
              onCard: true,
              cell: (row) => (
                <span>
                  <bdi dir="auto">{row.unit.name}</bdi>, <bdi dir="auto">{row.property.name}</bdi>
                </span>
              ),
            },
            { key: 'rent', header: t('rent'), cell: (row) => <RentText rent={row.rent} frequency={row.rentFrequency} /> },
            { key: 'decision', header: t('renewalStatusLabel'), cell: (row) => t(`renewal.${row.renewalStatus as 'not_due'}`), onCard: true },
          ]}
          footer={<LoadMore hasMore={result.hasNextPage} loading={result.isFetchingNextPage} onLoad={result.loadMore} shown={result.rows.length} />}
        />
      )}
    </Page>
  );
}
