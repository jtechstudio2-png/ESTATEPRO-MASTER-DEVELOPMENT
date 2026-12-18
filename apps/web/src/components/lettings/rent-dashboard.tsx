'use client';

import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

import dashboardStyles from '@/components/dashboard/dashboard.module.css';
import { useSession } from '@/components/session';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorNotice, RefreshBar, Skeleton } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/fields';
import { Cluster, Page, PageHeader, Panel } from '@/components/ui/layout';
import { When } from '@/components/ui/when';
import type { RentAgeingCellDto, RentAgeingRowDto, RentDashboardDto } from '@/lib/api-schema';
import { bff, query } from '@/lib/bff';
import { useFormat } from '@/lib/hooks/format';
import { useListParams } from '@/lib/hooks/list-params';
import { useOffices } from '@/lib/hooks/reference';
import { addDays } from '@/lib/lettings';
import { todayIn } from '@/lib/time';

import styles from './rent-dashboard.module.css';
import { SetupNotice } from './setup-notice';
import { useLettingsSettings } from './use-lettings';

const BANDS = [
  { cell: 'days1To30', bucket: '1-30' },
  { cell: 'days31To60', bucket: '31-60' },
  { cell: 'days61To90', bucket: '61-90' },
  { cell: 'daysOver90', bucket: '90+' },
] as const;

/** A list URL with the dashboard's office, so each figure opens the rows it counts (06 §1). */
export function listHref(path: string, filters: Record<string, string | undefined>, officeId: string | null): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value !== undefined) params.set(key, value);
  if (officeId) params.set('filter[officeId]', officeId);
  return `${path}?${params.toString().replace(/%5B/g, '[').replace(/%5D/g, ']').replace(/%2C/g, ',')}`;
}

/**
 * RD-1 rent dashboard (Phase 3 06 §6, `rent.view`): what money is due or
 * late, and which leases need a decision. Every figure opens the list that
 * produced it, with the same filters; money is shown per currency and never
 * summed across currencies; "As of" reproduces past arrears (month-end);
 * deposits to protect appear only where a deadline is known (P7-D11). Panels
 * are action cards on a phone and two columns on a tablet.
 */
export function RentDashboard() {
  const t = useTranslations('rentDashboard');
  const rent = useTranslations('rent');
  const client = useQueryClient();
  const params = useListParams();
  const format = useFormat();
  const { can } = useSession();
  const { offices } = useOffices('rent.view');
  // W7-R3: those who can set up the rent schedule are told when it is off (the settings page needs lease.view too).
  const settings = useLettingsSettings(can('settings.manage') && can('lease.view'));
  const fetching = useIsFetching({ queryKey: ['dashboard', 'rent'] });
  const officeId = params.get('officeId');
  const asOfParam = params.get('asOf');
  const dashboard = useQuery({
    queryKey: ['dashboard', 'rent', officeId ?? '', asOfParam ?? ''],
    queryFn: () => bff<RentDashboardDto>(`dashboards/rent${query({ officeId: officeId || undefined, asOf: asOfParam || undefined })}`),
  });
  const data = dashboard.data;
  const today = todayIn(data?.timezone ?? format.timeZone);
  const asOf = data?.asOf ?? asOfParam ?? today;
  const href = (path: string, filters: Record<string, string | undefined>) => listHref(path, filters, officeId);

  const count = (value: number, link: string, label: string) => (
    <NextLink className={styles.figure} href={link} aria-label={`${label}: ${format.number(value)}`}>
      {format.number(value)}
    </NextLink>
  );
  const line = (label: ReactNode, value: ReactNode, key?: string) => (
    <li key={key} className={styles.line}>
      <span>{label}</span>
      {value}
    </li>
  );
  const cell = (row: RentAgeingRowDto, value: RentAgeingCellDto, bucket: string, label: string) =>
    value.leases === 0 ? (
      <span className={styles.zero}>{format.money(value.amount)}</span>
    ) : (
      <NextLink
        className={styles.figure}
        href={href('/rent/arrears', { asOf, 'filter[currency]': row.currency, 'filter[owedIn]': bucket })}
        aria-label={t('cellLabel', { band: label, currency: row.currency, amount: format.money(value.amount), leases: value.leases })}
      >
        {format.money(value.amount)}
      </NextLink>
    );

  const scope = data?.office ? data.office.name : t('allOffices');
  const ending = data?.leasesEnding;
  const endingHref = (from: string, to: string, noDecision = false) =>
    href('/leases', { 'filter[status]': 'active,notice_given', 'filter[endDate][gte]': from, 'filter[endDate][lte]': to, ...(noDecision ? { 'filter[renewalStatus]': 'not_due,pending_decision' } : {}) });

  return (
    <Page>
      <PageHeader
        title={t('title')}
        subtitle={data ? t('scope', { scope, date: format.date(data.asOf, data.timezone), zone: data.timezone }) : undefined}
        actions={
          <Cluster>
            {dashboard.dataUpdatedAt > 0 ? <span className={dashboardStyles.updated}>{t.rich('updated', { time: () => <When iso={new Date(dashboard.dataUpdatedAt).toISOString()} /> })}</span> : null}
            <Button onPress={() => void client.invalidateQueries({ queryKey: ['dashboard', 'rent'] })} busy={fetching > 0}>
              {t('refresh')}
            </Button>
          </Cluster>
        }
      />
      <div className={dashboardStyles.filters}>
        {offices.length > 1 ? (
          <SelectField label={t('office')} value={officeId ?? ''} onChange={(value) => params.set({ officeId: value || null })} options={[{ id: '', label: t('allOffices') }, ...offices.map((office) => ({ id: office.id, label: office.name }))]} />
        ) : null}
        <TextField label={t('asOf')} description={t('asOfHelp')} type="date" value={asOfParam ?? ''} max={today} onChange={(value) => params.set({ asOf: value || null })} />
      </div>
      <RefreshBar active={fetching > 0 && dashboard.dataUpdatedAt > 0} />
      {settings.data ? <SetupNotice settings={settings.data} link /> : null}
      {dashboard.isPending ? (
        <div role="status" aria-busy="true" aria-label={t('title')}>
          <Skeleton />
          <Skeleton />
          <Skeleton />
        </div>
      ) : dashboard.isError ? (
        <ErrorNotice error={dashboard.error} onRetry={() => void dashboard.refetch()} />
      ) : (
        <>
          <Panel title={t('ageingTitle')}>
            {data!.arrears.length === 0 ? (
              <EmptyState headingLevel={3} title={t('noArrears')}>
                {t('noArrearsDetail', { date: format.date(data!.asOf, data!.timezone) })}
              </EmptyState>
            ) : (
              <>
                <div className={`${dashboardStyles.tableRegion} ${styles.wide}`} role="region" aria-label={t('ageingCaption')} tabIndex={0}>
                  <table className={dashboardStyles.table}>
                    <caption className="ep-visually-hidden">{t('ageingCaption')}</caption>
                    <thead>
                      <tr>
                        <th scope="col">{t('currency')}</th>
                        {BANDS.map((band) => (
                          <th key={band.bucket} scope="col" className="ep-num">
                            {rent(`bucket.${band.bucket}`)}
                          </th>
                        ))}
                        <th scope="col" className="ep-num">{t('total')}</th>
                        <th scope="col" className="ep-num">{t('leases')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data!.arrears.map((row) => (
                        <tr key={row.currency}>
                          <th scope="row">{row.currency}</th>
                          {BANDS.map((band) => (
                            <td key={band.bucket} className="ep-num">
                              {cell(row, row[band.cell], band.bucket, rent(`bucket.${band.bucket}`))}
                            </td>
                          ))}
                          <td className="ep-num">
                            <NextLink className={styles.figure} href={href('/rent/arrears', { asOf, 'filter[currency]': row.currency })}>
                              {format.money(row.outstanding)}
                            </NextLink>
                          </td>
                          <td className="ep-num">{count(row.leases, href('/rent/arrears', { asOf, 'filter[currency]': row.currency }), t('leasesIn', { currency: row.currency }))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <ul className={`${styles.cards} ${styles.narrow}`}>
                  {data!.arrears.map((row) => (
                    <li key={row.currency} className={styles.card}>
                      <h3 className={styles.cardTitle}>
                        {t('currencyArrears', { currency: row.currency })}{' '}
                        <NextLink href={href('/rent/arrears', { asOf, 'filter[currency]': row.currency })}>{t('totalLine', { amount: format.money(row.outstanding), leases: row.leases })}</NextLink>
                      </h3>
                      <ul className={styles.lines}>{BANDS.map((band) => line(rent(`bucket.${band.bucket}`), cell(row, row[band.cell], band.bucket, rent(`bucket.${band.bucket}`)), band.bucket))}</ul>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Panel>
          <div className={styles.grid}>
            <Panel title={t('dueTitle')}>
              {data!.dueNext7Days.currencies.length === 0 ? (
                <p>{t('nothingDue', { from: format.date(data!.dueNext7Days.from, data!.timezone), to: format.date(data!.dueNext7Days.to, data!.timezone) })}</p>
              ) : (
                <ul className={styles.lines}>
                  {data!.dueNext7Days.currencies.map((row) =>
                    line(
                      t('charges', { count: row.charges }),
                      <NextLink className={styles.figure} href={href('/rent/charges', { 'filter[status]': 'posted', 'filter[currency]': row.currency, 'filter[dueDate][gte]': data!.dueNext7Days.from, 'filter[dueDate][lte]': data!.dueNext7Days.to })}>
                        {format.money(row.amount)}
                      </NextLink>,
                      row.currency,
                    ),
                  )}
                </ul>
              )}
            </Panel>
            <Panel title={t('endingTitle')}>
              <ul className={styles.lines}>
                {line(t('within30'), count(ending!.within30, endingHref(ending!.from, ending!.to30), t('within30')))}
                {line(t('noDecision'), count(ending!.within30NoDecision, endingHref(ending!.from, ending!.to30, true), t('noDecision')))}
                {line(t('within31To60'), count(ending!.within31To60, endingHref(addDays(ending!.to30, 1), ending!.to60), t('within31To60')))}
                {line(t('within61To90'), count(ending!.within61To90, endingHref(addDays(ending!.to60, 1), ending!.to90), t('within61To90')))}
              </ul>
            </Panel>
            <Panel title={t('chequesTitle')}>
              <ul className={styles.lines}>
                {line(
                  t('chequesDue', { date: format.date(data!.chequesToBank.dueBy, data!.timezone) }),
                  count(data!.chequesToBank.count, href('/rent/cheques', { 'filter[instrumentDate][lte]': data!.chequesToBank.dueBy }), t('chequesTitle')),
                )}
              </ul>
            </Panel>
            {data!.depositsToProtect ? (
              <Panel title={t('depositsTitle')}>
                <ul className={styles.lines}>
                  {line(
                    t('depositsDue', { date: format.date(data!.depositsToProtect.dueBy, data!.timezone) }),
                    count(data!.depositsToProtect.count, href('/leases', { 'filter[depositProtectionDeadline][lte]': data!.depositsToProtect.dueBy }), t('depositsTitle')),
                  )}
                </ul>
              </Panel>
            ) : null}
            <Panel title={t('unallocatedTitle')}>
              {data!.unallocatedReceipts.length === 0 ? (
                <p>{t('allAllocated')}</p>
              ) : (
                <ul className={styles.lines}>
                  {data!.unallocatedReceipts.map((row) =>
                    line(
                      t('receipts', { count: row.receipts }),
                      <NextLink
                        className={styles.figure}
                        href={
                          can('payment.allocate')
                            ? href('/rent/to-allocate', { 'filter[currency]': row.currency })
                            : href('/rent/receipts', { 'filter[status]': 'cleared', 'filter[unallocated]': 'true', 'filter[currency]': row.currency })
                        }
                      >
                        {format.money(row.amount)}
                      </NextLink>,
                      row.currency,
                    ),
                  )}
                </ul>
              )}
            </Panel>
            <Panel title={t('reviewsTitle')}>
              <ul className={styles.lines}>
                {line(
                  t('reviewsDue', { date: format.date(data!.rentReviewsDue.dueBy, data!.timezone) }),
                  count(data!.rentReviewsDue.count, href('/leases', { 'filter[rentReviewDate][lte]': data!.rentReviewsDue.dueBy }), t('reviewsTitle')),
                )}
              </ul>
            </Panel>
            <Panel title={t('actionsTitle')}>
              <ul className={styles.lines}>
                {line(
                  t('actionsDue', { date: format.date(data!.asOf, data!.timezone) }),
                  count(data!.arrearsActionsDue, href('/rent/arrears', { asOf, 'filter[nextActionDue]': 'true' }), t('actionsTitle')),
                )}
              </ul>
            </Panel>
          </div>
          <p className={dashboardStyles.quiet}>{t(data!.depositsToProtect ? 'note' : 'noteNoDeposits')}</p>
        </>
      )}
    </Page>
  );
}
