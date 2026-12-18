'use client';

import { useQuery } from '@tanstack/react-query';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';

import { Ltr } from '@/components/crm/labels';
import { useContact } from '@/components/crm/use-crm';
import { useSession } from '@/components/session';
import { DataTable } from '@/components/ui/data-table';
import { EmptyState, ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { Panel, Stack } from '@/components/ui/layout';
import { LoadMore } from '@/components/ui/list-controls';
import type { ContactRentBalancesDto, LeaseSummaryDto, MoneyDto, UnitDto } from '@/lib/api-schema';
import { bff } from '@/lib/bff';
import { useFormat } from '@/lib/hooks/format';
import { usePagedList } from '@/lib/hooks/paged-list';
import { LIVE_LEASE_STATUSES } from '@/lib/lettings';

import { LeaseList } from './leases';
import { PortalAccessPanel } from './portal-access';
import { LeaseStatusLabel, TermText } from './labels';
import styles from './lettings.module.css';

/** The current lease of each unit: the live lease (active, periodic or under notice) of the unit. */
export function currentLeaseByUnit(leases: readonly LeaseSummaryDto[]): Map<string, LeaseSummaryDto> {
  const byUnit = new Map<string, LeaseSummaryDto>();
  for (const lease of leases) {
    if ((LIVE_LEASE_STATUSES as readonly string[]).includes(lease.status) && !byUnit.has(lease.unit.id)) byUnit.set(lease.unit.id, lease);
  }
  return byUnit;
}

/** A balance worded by its sign: owed, in credit, or nothing owed. */
export function balanceKey(balance: MoneyDto): 'owes' | 'inCredit' | 'nothingOwed' {
  const value = Number(balance.amount);
  return value > 0 ? 'owes' : value < 0 ? 'inCredit' : 'nothingOwed';
}

/**
 * X-U1: each unit of the property with its current lease, or none, then
 * every lease of the property. Live leases are read in full (a property has
 * at most one live lease per unit), units a page at a time.
 */
export function PropertyLeasesTab({ propertyId }: { propertyId: string }) {
  return (
    <Stack>
      <UnitOccupancy propertyId={propertyId} />
      <LeaseList propertyId={propertyId} />
    </Stack>
  );
}

function UnitOccupancy({ propertyId }: { propertyId: string }) {
  const t = useTranslations('lettings');
  const units = usePagedList<UnitDto>(`properties/${propertyId}/units`, new URLSearchParams({ sort: 'unitLabel' }), { limit: 50 });
  const live = usePagedList<LeaseSummaryDto>('leases', new URLSearchParams({ 'filter[propertyId]': propertyId, 'filter[status]': LIVE_LEASE_STATUSES.join(','), sort: '-startDate' }), { limit: 100 });
  const { hasNextPage, isFetchingNextPage, loadMore } = live;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage) loadMore();
  }, [hasNextPage, isFetchingNextPage, loadMore]);

  const loading = units.isPending || live.isPending || live.hasNextPage;
  const current = currentLeaseByUnit(live.rows);
  return (
    <Panel title={t('occupancyTitle')} headingLevel={2}>
      {loading ? (
        <div role="status" aria-busy="true" aria-label={t('occupancyTitle')}>
          <Skeleton />
          <Skeleton />
        </div>
      ) : units.isError || live.isError ? (
        <ErrorNotice error={units.error ?? live.error} onRetry={() => void (units.isError ? units.refetch() : live.refetch())} />
      ) : units.rows.length === 0 ? (
        <EmptyState headingLevel={3} title={t('noUnits')} />
      ) : (
        <DataTable
          caption={t('occupancyTitle')}
          rows={units.rows}
          rowKey={(row) => row.id}
          identifier={{ header: t('unit'), label: (row) => <bdi dir="auto">{row.unitLabel}</bdi> }}
          status={{
            header: t('occupancy'),
            cell: (row) => {
              const lease = current.get(row.id);
              return lease ? <LeaseStatusLabel status={lease.status} /> : t('noCurrentLease');
            },
          }}
          columns={[
            {
              key: 'lease',
              header: t('currentLease'),
              onCard: true,
              cell: (row: UnitDto) => {
                const lease = current.get(row.id);
                if (!lease) return '—';
                return (
                  <span>
                    <NextLink href={`/leases/${lease.id}`}>
                      <Ltr>{lease.reference}</Ltr>
                    </NextLink>
                    {lease.primaryTenant ? (
                      <>
                        {' · '}
                        <bdi dir="auto">{lease.primaryTenant.name}</bdi>
                      </>
                    ) : null}
                  </span>
                );
              },
            },
            {
              key: 'term',
              header: t('termLabel'),
              cell: (row: UnitDto) => {
                const lease = current.get(row.id);
                return lease ? <TermText start={lease.startDate} end={lease.endDate} /> : '—';
              },
            },
          ]}
          footer={<LoadMore hasMore={units.hasNextPage} loading={units.isFetchingNextPage} onLoad={units.loadMore} shown={units.rows.length} />}
        />
      )}
    </Panel>
  );
}

/**
 * X-C3: the contact's rent balance (rent.view), portal access, and leases.
 * Portal access is shown to anyone who can see the contact (the API checks
 * contact.view); invite, resend and remove are offered only with portal.invite.
 */
export function ContactLettingsTab({ contactId }: { contactId: string }) {
  const { can } = useSession();
  const contact = useContact(contactId);
  return (
    <Stack>
      {can('rent.view') ? <ContactRentPanel contactId={contactId} /> : null}
      {contact.data ? <PortalAccessPanel contactId={contactId} contactName={contact.data.displayName} /> : null}
      {can('lease.view') ? <LeaseList contactId={contactId} /> : null}
    </Stack>
  );
}

function ContactRentPanel({ contactId }: { contactId: string }) {
  const t = useTranslations('lettings');
  const format = useFormat();
  const balance = useQuery({
    queryKey: ['contact-rent-balance', contactId],
    queryFn: ({ signal }) => bff<ContactRentBalancesDto>(`contacts/${contactId}/rent-balance`, { signal }),
  });
  return (
    <Panel title={t('rentBalanceTitle')} headingLevel={2}>
      {balance.isPending ? (
        <div role="status" aria-busy="true" aria-label={t('rentBalanceTitle')}>
          <Skeleton />
        </div>
      ) : balance.isError ? (
        <ErrorNotice error={balance.error} onRetry={() => void balance.refetch()} />
      ) : balance.data.balances.length === 0 ? (
        <EmptyState headingLevel={3} title={t('noRentBalance')} />
      ) : (
        <ul className={styles.list}>
          {balance.data.balances.map((line) => (
            <li key={line.currency}>
              <strong>{t(balanceKey(line.balance), { amount: format.money({ ...line.balance, amount: line.balance.amount.replace(/^-/, '') }) })}</strong>
              {' · '}
              {t('rentBalanceLeases', { count: line.leases })}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
