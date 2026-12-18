'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { Ltr } from '@/components/crm/labels';
import { useNarrow } from '@/components/sales/use-sales';
import { useSession } from '@/components/session';
import { Button, LinkButton } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { EmptyState, ErrorNotice, RefreshBar, Skeleton } from '@/components/ui/feedback';
import { Page, PageHeader, Panel } from '@/components/ui/layout';
import { type Chip, FilterBar, FilterSelect, LoadMore, SearchBox, SortSelect } from '@/components/ui/list-controls';
import type { WorkOrderSummaryDto } from '@/lib/api-schema';
import { useListParams } from '@/lib/hooks/list-params';
import { usePagedList } from '@/lib/hooks/paged-list';
import { useOffices } from '@/lib/hooks/reference';

import { DueText, PlaceText, QUEUES, type Queue, useCategoryLabel, WORK_ORDER_STATUSES, WorkOrderStatusLabel, type WorkOrderStatus } from './labels';
import { useSlaPolicies } from './use-maintenance';

const SORTS = ['due', '-reportedAt', 'reportedAt'] as const;
const SHOW = ['open', 'closed', 'all'] as const;

/** The clock for SLA wording: re-rendered every minute so "Due in" stays true. */
export function useNow(intervalMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** The API query of MR-1's controls: closed and cancelled hidden unless asked for (MR-1 states). */
export function workOrderQuery(get: (key: string) => string | null, fixed: Record<string, string> = {}): URLSearchParams {
  const query = new URLSearchParams();
  for (const key of ['q', 'filter[status]', 'filter[priority]', 'filter[queue]', 'filter[officeId]', 'filter[categoryCode]']) {
    const value = get(key);
    if (value) query.set(key, value);
  }
  const show = get('show') ?? 'open';
  if (!query.has('filter[status]') && !query.has('filter[queue]') && show !== 'all') query.set('filter[open]', show === 'closed' ? 'false' : 'true');
  query.set('sort', get('sort') ?? 'due');
  for (const [key, value] of Object.entries(fixed)) query.set(key, value);
  return query;
}

/**
 * MR-1 work orders (`maintenance.view` in scope): search, filters and queues,
 * the running SLA clock in words, row actions by permission. Embedded as the
 * Maintenance tab of a property (X-P4) or lease (X-L8) with that record fixed.
 */
export function WorkOrderList({ propertyId, leaseId, unitId }: { propertyId?: string; leaseId?: string; unitId?: string }) {
  const t = useTranslations('maintenance');
  const list = useTranslations('list');
  const { can, readOnly } = useSession();
  const params = useListParams();
  const category = useCategoryLabel();
  const policies = useSlaPolicies();
  const offices = useOffices('maintenance.view');
  const now = useNow();
  const narrow = useNarrow();
  const fixed: Record<string, string> = {};
  if (propertyId) fixed['filter[propertyId]'] = propertyId;
  if (leaseId) fixed['filter[leaseId]'] = leaseId;
  if (unitId) fixed['filter[unitId]'] = unitId;
  const embedded = Object.keys(fixed).length > 0;
  // Embedded tabs show every work order of the record, newest first; the register keeps its own controls in the URL.
  const query = embedded ? new URLSearchParams({ ...fixed, sort: '-reportedAt' }) : workOrderQuery(params.get, fixed);
  const result = usePagedList<WorkOrderSummaryDto>('work-orders', query, { limit: embedded ? 10 : 25 });
  const sort = params.get('sort') ?? 'due';

  const chips: Chip[] = [];
  if (!embedded) {
    const q = params.get('q');
    if (q) chips.push({ key: 'q', label: `${list('search')}: ${q}`, onRemove: () => params.set({ q: null }) });
    const status = params.get('filter[status]');
    if (status) chips.push({ key: 'status', label: `${t('statusLabel')}: ${t(`status.${status as WorkOrderStatus}`)}`, onRemove: () => params.set({ 'filter[status]': null }) });
    const priority = params.get('filter[priority]');
    if (priority) chips.push({ key: 'priority', label: `${t('priority')}: ${policies.data?.find((p) => p.priorityCode === priority)?.name ?? priority}`, onRemove: () => params.set({ 'filter[priority]': null }) });
    const queue = params.get('filter[queue]');
    if (queue) chips.push({ key: 'queue', label: `${t('queue')}: ${t(`queueName.${queue as Queue}`)}`, onRemove: () => params.set({ 'filter[queue]': null }) });
    const office = params.get('filter[officeId]');
    if (office) chips.push({ key: 'office', label: `${t('office')}: ${offices.offices.find((o) => o.id === office)?.name ?? ''}`, onRemove: () => params.set({ 'filter[officeId]': null }) });
    const show = params.get('show');
    if (show) chips.push({ key: 'show', label: `${t('show')}: ${t(`showOption.${show as (typeof SHOW)[number]}`)}`, onRemove: () => params.set({ show: null }) });
  }
  const queue = params.get('filter[queue]') as Queue | null;
  const title = embedded ? t('maintenanceTab') : queue === 'awaiting_approval' ? t('queueName.awaiting_approval') : t('workOrders');
  const canReport = can('maintenance.create') && !readOnly;
  const reportHref = `/work-orders/new${propertyId ? `?propertyId=${propertyId}${unitId ? `&unitId=${unitId}` : ''}` : leaseId ? `?leaseId=${leaseId}` : ''}`;
  const reportButton = canReport ? (
    <LinkButton href={reportHref} variant={embedded ? 'secondary' : 'primary'}>
      {t('reportProblem')}
    </LinkButton>
  ) : undefined;

  const body = result.isPending ? (
    <div role="status" aria-busy="true" aria-label={title}>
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
      <EmptyState headingLevel={embedded ? 3 : 2} title={t('noWorkOrders')}>
        {t('noWorkOrdersDetail')}
      </EmptyState>
    )
  ) : (
    <DataTable
      caption={title}
      rows={result.rows}
      rowKey={(row) => row.id}
      {...(embedded ? {} : { sortNote: list('sortedBy', { sort: t(`sort.${sort as (typeof SORTS)[number]}`) }) })}
      identifier={{
        header: t('workOrder'),
        href: (row) => `/work-orders/${row.id}`,
        label: (row) => <Ltr>{row.reference}</Ltr>,
        secondary: (row) => <bdi dir="auto">{row.title}</bdi>,
      }}
      status={{ header: t('statusLabel'), cell: (row) => <WorkOrderStatusLabel status={row.status} /> }}
      columns={[
        { key: 'priority', header: t('priority'), onCard: true, cell: (row) => (row.priority ? <bdi dir="auto">{row.priority.name}</bdi> : t('notTriaged')) },
        ...(embedded && !leaseId ? [] : [{ key: 'place', header: t('place'), onCard: true, cell: (row: WorkOrderSummaryDto) => <PlaceText property={row.property} unit={row.unit} /> }]),
        { key: 'category', header: t('category'), cell: (row) => category(row.categoryCode) },
        { key: 'due', header: t('due'), onCard: true, cell: (row) => <DueText due={row.due} timezone={row.timezone} now={now} compact /> },
        { key: 'assigned', header: t('assigned'), cell: (row) => (row.assignee ? <bdi dir="auto">{row.assignee}</bdi> : '—') },
      ]}
      actions={
        embedded || readOnly
          ? undefined
          : (row) =>
              row.status === 'reported' && can('maintenance.assign') ? (
                <LinkButton size="small" href={`/work-orders/${row.id}?dialog=triage`} aria-label={t('triageNamed', { reference: row.reference })}>
                  {t('triage')}
                </LinkButton>
              ) : row.status === 'completed' && can('maintenance.close') && !narrow ? (
                <LinkButton size="small" href={`/work-orders/${row.id}?dialog=close`} aria-label={t('closeNamed', { reference: row.reference })}>
                  {t('close')}
                </LinkButton>
              ) : null
      }
      actionsHeader={t('actions')}
      footer={<LoadMore hasMore={result.hasNextPage} loading={result.isFetchingNextPage} onLoad={result.loadMore} shown={result.rows.length} />}
    />
  );

  if (embedded) {
    return (
      <Panel title={title} actions={reportButton}>
        <RefreshBar active={result.isFetching && !result.isPending} />
        {body}
      </Panel>
    );
  }
  return (
    <Page>
      <PageHeader title={title} actions={reportButton} />
      <FilterBar search={<SearchBox label={t('searchWorkOrders')} value={params.get('q') ?? ''} onChange={(value) => params.set({ q: value || null })} />} chips={chips} onClearAll={() => params.clear(['sort'])}>
        <FilterSelect label={t('queue')} value={params.get('filter[queue]')} onChange={(value) => params.set({ 'filter[queue]': value })} options={QUEUES.map((id) => ({ id, label: t(`queueName.${id}`) }))} />
        <FilterSelect label={t('statusLabel')} value={params.get('filter[status]')} onChange={(value) => params.set({ 'filter[status]': value })} options={WORK_ORDER_STATUSES.map((id) => ({ id, label: t(`status.${id}`) }))} />
        <FilterSelect label={t('priority')} value={params.get('filter[priority]')} onChange={(value) => params.set({ 'filter[priority]': value })} options={(policies.data ?? []).map((policy) => ({ id: policy.priorityCode, label: policy.name }))} />
        {offices.offices.length > 1 ? (
          <FilterSelect label={t('office')} value={params.get('filter[officeId]')} onChange={(value) => params.set({ 'filter[officeId]': value })} options={offices.offices.map((office) => ({ id: office.id, label: office.name }))} />
        ) : null}
        <FilterSelect label={t('show')} value={params.get('show')} onChange={(value) => params.set({ show: value })} options={SHOW.map((id) => ({ id, label: t(`showOption.${id}`) }))} />
        <SortSelect value={sort} onChange={(value) => params.set({ sort: value })} options={SORTS.map((id) => ({ id, label: t(`sort.${id}`) }))} />
      </FilterBar>
      <RefreshBar active={result.isFetching && !result.isPending} />
      {body}
    </Page>
  );
}
