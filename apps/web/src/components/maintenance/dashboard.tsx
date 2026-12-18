'use client';

import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';

import { Ltr } from '@/components/crm/labels';
import dashboardStyles from '@/components/dashboard/dashboard.module.css';
import rentStyles from '@/components/lettings/rent-dashboard.module.css';
import { listHref } from '@/components/lettings/rent-dashboard';
import { useSession } from '@/components/session';
import { Button, LinkButton } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { EmptyState, ErrorNotice, Notice, RefreshBar, Skeleton } from '@/components/ui/feedback';
import { SelectField } from '@/components/ui/fields';
import { Cluster, Page, PageHeader, Panel } from '@/components/ui/layout';
import { When } from '@/components/ui/when';
import type { MaintenanceDashboardDto, SlaPerformanceRowDto, WorkOrderSummaryDto } from '@/lib/api-schema';
import { bff, query } from '@/lib/bff';
import { useFormat } from '@/lib/hooks/format';
import { useListParams } from '@/lib/hooks/list-params';
import { useOffices } from '@/lib/hooks/reference';

import { DueText, PlaceText, useCategoryLabel, useDuration, WorkOrderStatusLabel } from './labels';
import styles from './maintenance.module.css';
import { useSlaPolicies } from './use-maintenance';
import { useNow } from './work-orders';

const QUEUE_PANELS = [
  { key: 'unassigned', queue: 'unassigned' },
  { key: 'awaitingApproval', queue: 'awaiting_approval' },
  { key: 'onHold', queue: 'on_hold' },
  { key: 'toClose', queue: 'to_close' },
] as const;

/** "80 % (12 of 15)", or a dash when nothing was measured. */
export function share(met: number, measured: number): { percent: number; met: number; measured: number } | null {
  return measured === 0 ? null : { percent: met / measured, met, measured };
}

/**
 * MD-1 maintenance dashboard (Phase 3 06 §7; `maintenance.view` in an office
 * or the company): which jobs are breaching or about to breach their SLA,
 * and what is waiting on someone else. Every figure opens the work-order list
 * with the same queue, office and priority, and equals it; SLA performance
 * shows the last 90 days of closed work per priority (the full report is
 * Phase 11). Panels are action cards on a phone and columns on wider screens.
 */
export function MaintenanceDashboard() {
  const t = useTranslations('maintenance');
  const client = useQueryClient();
  const params = useListParams();
  const format = useFormat();
  const now = useNow();
  const duration = useDuration();
  const category = useCategoryLabel();
  const { can, readOnly } = useSession();
  const { offices } = useOffices('maintenance.view');
  const policies = useSlaPolicies();
  const fetching = useIsFetching({ queryKey: ['dashboard', 'maintenance'] });
  const officeId = params.get('officeId');
  const priority = params.get('priority');
  const dashboard = useQuery({
    queryKey: ['dashboard', 'maintenance', officeId ?? '', priority ?? ''],
    queryFn: () => bff<MaintenanceDashboardDto>(`dashboards/maintenance${query({ officeId: officeId || undefined, priority: priority || undefined })}`),
    refetchInterval: 120_000,
  });
  const data = dashboard.data;
  const href = (queue: string) => listHref('/work-orders', { 'filter[queue]': queue, 'filter[priority]': priority || undefined }, officeId);
  const percent = (value: { percent: number; met: number; measured: number } | null) =>
    value ? t('metShare', { percent: format.number(value.percent, { style: 'percent', maximumFractionDigits: 0 }), met: format.number(value.met), measured: format.number(value.measured) }) : '—';

  return (
    <Page>
      <PageHeader
        title={t('dashboardTitle')}
        subtitle={t('dashboardQuestion')}
        actions={
          <Cluster>
            {dashboard.dataUpdatedAt > 0 ? <span className={dashboardStyles.updated}>{t.rich('updated', { time: () => <When iso={new Date(dashboard.dataUpdatedAt).toISOString()} /> })}</span> : null}
            <Button onPress={() => void client.invalidateQueries({ queryKey: ['dashboard', 'maintenance'] })} busy={fetching > 0}>
              {t('refresh')}
            </Button>
          </Cluster>
        }
      />
      <div className={dashboardStyles.filters}>
        {offices.length > 1 ? (
          <SelectField label={t('office')} value={officeId ?? ''} onChange={(value) => params.set({ officeId: value || null })} options={[{ id: '', label: t('allOffices') }, ...offices.map((office) => ({ id: office.id, label: office.name }))]} />
        ) : null}
        <SelectField label={t('priority')} value={priority ?? ''} onChange={(value) => params.set({ priority: value || null })} options={[{ id: '', label: t('allPriorities') }, ...(policies.data ?? []).map((policy) => ({ id: policy.priorityCode, label: policy.name }))]} />
      </div>
      <RefreshBar active={dashboard.isFetching && !dashboard.isPending} />
      {dashboard.isPending ? (
        <div role="status" aria-busy="true" aria-label={t('dashboardTitle')}>
          <Skeleton />
          <Skeleton />
        </div>
      ) : dashboard.isError ? (
        <ErrorNotice error={dashboard.error} onRetry={() => void dashboard.refetch()} />
      ) : (
        <>
          <Panel
            title={
              <>
                {t('slaRisk')}{' '}
                <NextLink className={rentStyles.figure} href={href('at_risk')} aria-label={`${t('slaRisk')}: ${format.number(data!.slaRisk.count)}`}>
                  {format.number(data!.slaRisk.count)}
                </NextLink>
              </>
            }
          >
            <p className={styles.meta}>{t('slaRiskHelp')}</p>
            {data!.slaRisk.rows.length === 0 ? (
              <EmptyState headingLevel={3} title={t('noRisk')}>
                {t('noRiskDetail')}
              </EmptyState>
            ) : (
              <DataTable
                caption={t('slaRisk')}
                rows={data!.slaRisk.rows}
                rowKey={(row) => row.id}
                identifier={{ header: t('workOrder'), href: (row) => `/work-orders/${row.id}`, label: (row) => <Ltr>{row.reference}</Ltr>, secondary: (row) => <bdi dir="auto">{row.title}</bdi> }}
                status={{ header: t('statusLabel'), cell: (row) => <WorkOrderStatusLabel status={row.status} /> }}
                columns={[
                  { key: 'priority', header: t('priority'), onCard: true, cell: (row: WorkOrderSummaryDto) => (row.priority ? <bdi dir="auto">{row.priority.name}</bdi> : t('notTriaged')) },
                  { key: 'place', header: t('place'), onCard: true, cell: (row: WorkOrderSummaryDto) => <PlaceText property={row.property} unit={row.unit} /> },
                  { key: 'category', header: t('category'), cell: (row: WorkOrderSummaryDto) => category(row.categoryCode) },
                  { key: 'due', header: t('due'), onCard: true, cell: (row: WorkOrderSummaryDto) => <DueText due={row.due} timezone={row.timezone} now={now} compact /> },
                  { key: 'assigned', header: t('assigned'), cell: (row: WorkOrderSummaryDto) => (row.assignee ? <bdi dir="auto">{row.assignee}</bdi> : '—') },
                ]}
                actions={
                  readOnly || !can('maintenance.assign')
                    ? undefined
                    : (row) =>
                        row.assignee === null && row.priority !== null ? (
                          <LinkButton size="small" href={`/work-orders/${row.id}?dialog=assign`} aria-label={t('assignNamed', { reference: row.reference })}>
                            {t('assign')}
                          </LinkButton>
                        ) : null
                }
                actionsHeader={t('actions')}
                footer={
                  data!.slaRisk.count > data!.slaRisk.rows.length ? (
                    <NextLink href={href('at_risk')}>{t('seeAllAtRisk', { count: data!.slaRisk.count })}</NextLink>
                  ) : undefined
                }
              />
            )}
          </Panel>
          <div className={rentStyles.grid}>
            {QUEUE_PANELS.map((panel) => (
              <Panel key={panel.key} title={t(`dashboardQueue.${panel.key}`)}>
                <ul className={rentStyles.lines}>
                  <li className={rentStyles.line}>
                    <span>{t(`dashboardQueueHelp.${panel.key}`)}</span>
                    {data!.queues[panel.key] === 0 ? (
                      <span className={rentStyles.zero}>{format.number(0)}</span>
                    ) : (
                      <NextLink className={rentStyles.figure} href={href(panel.queue)} aria-label={`${t(`dashboardQueue.${panel.key}`)}: ${format.number(data!.queues[panel.key])}`}>
                        {format.number(data!.queues[panel.key])}
                      </NextLink>
                    )}
                  </li>
                </ul>
              </Panel>
            ))}
          </div>
          <Panel title={t('slaPerformance', { days: data!.performance.days })}>
            <p className={styles.meta}>{t('slaPerformanceHelp', { date: format.date(data!.performance.from) })}</p>
            {data!.performance.publicHolidaysApplied ? null : <Notice tone="info" title={t('holidaysNotApplied')} />}
            {data!.performance.rows.length === 0 ? (
              <EmptyState headingLevel={3} title={t('noPerformance')}>
                {t('noPerformanceDetail')}
              </EmptyState>
            ) : (
              <div className={styles.tableWrap} role="region" aria-label={t('slaPerformance', { days: data!.performance.days })} tabIndex={0}>
                <table className={styles.table}>
                  <caption className="ep-visually-hidden">{t('slaPerformance', { days: data!.performance.days })}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('priority')}</th>
                      <th scope="col">{t('jobsClosed')}</th>
                      <th scope="col">{t('responseMet')}</th>
                      <th scope="col">{t('resolutionMet')}</th>
                      <th scope="col">{t('medianResolution')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data!.performance.rows.map((row: SlaPerformanceRowDto) => (
                      <tr key={row.priority.code}>
                        <th scope="row">
                          <bdi dir="auto">{row.priority.name}</bdi>
                        </th>
                        <td className="ep-num">{format.number(row.jobs)}</td>
                        <td className="ep-num">{percent(share(row.responseMet, row.responseMeasured))}</td>
                        <td className="ep-num">{percent(share(row.resolutionMet, row.resolutionMeasured))}</td>
                        <td className="ep-num">{row.medianResolutionMinutes === null ? '—' : duration(row.medianResolutionMinutes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className={styles.meta}>{t('fullReportLater')}</p>
          </Panel>
        </>
      )}
    </Page>
  );
}
