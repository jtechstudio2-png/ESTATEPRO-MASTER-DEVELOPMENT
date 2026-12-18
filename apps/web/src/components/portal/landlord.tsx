'use client';

import { useQuery } from '@tanstack/react-query';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';

import { Ltr } from '@/components/crm/labels';
import { AgreementStatusLabel, type AgreementStatus, DepositStatusLabel, type DepositStatus, LeaseStatusLabel, type LeaseStatus, LEASE_STATUSES, RENT_FREQUENCIES, RentText, type RentFrequency, TermText } from '@/components/lettings/labels';
import { MoneyText } from '@/components/sales/sales-labels';
import { LinkButton } from '@/components/ui/button';
import { EmptyState, ErrorNotice, Notice, Skeleton } from '@/components/ui/feedback';
import { Facts, Page, PageHeader, Panel, Stack } from '@/components/ui/layout';
import type { LandlordListingsDto, LandlordPropertyDto, LandlordPropertySummaryDto } from '@/lib/api-schema';
import { bff } from '@/lib/bff';
import { useDocumentTitle } from '@/lib/hooks/document-title';
import { useFormat } from '@/lib/hooks/format';
import { ApiError } from '@/lib/problem';

import { useLandlordHome, usePortal } from './portal-context';
import { ApprovalsCard, OpenRepairsCard } from './repairs';
import styles from './portal.module.css';

const AGREEMENT_STATUSES: readonly AgreementStatus[] = ['draft', 'active', 'suspended', 'ended'];
const DEPOSIT_STATUSES: readonly DepositStatus[] = ['expected', 'held', 'protected', 'return_pending', 'partially_returned', 'returned', 'forfeited', 'disputed'];

function known<T extends string>(values: readonly T[], value: string): T | null {
  return (values as readonly string[]).includes(value) ? (value as T) : null;
}

/** "3 units · 2 let · 1 vacant · Rent this month: due …, received …, arrears …" per currency. */
function PropertyRow({ property }: { property: LandlordPropertySummaryDto }) {
  const t = useTranslations('portal');
  return (
    <li className={styles.row}>
      <div className={styles.grow}>
        <NextLink href={`/portal/landlord/properties/${property.id}`}>
          <bdi dir="auto">{property.name}</bdi>
        </NextLink>
        <p className={styles.meta}>{t('landlord.occupancy', { units: property.units, let: property.let, vacant: property.vacant })}</p>
        {property.rentThisMonth.length === 0 ? (
          <p className={styles.meta}>{t('landlord.noRentThisMonth')}</p>
        ) : (
          property.rentThisMonth.map((figure) => (
            <p key={figure.currency} className={styles.meta}>
              {t.rich('landlord.rentThisMonth', {
                due: () => <MoneyText money={figure.due} />,
                received: () => <MoneyText money={figure.received} />,
                arrears: () => <MoneyText money={figure.arrears} />,
              })}
              {Number(figure.arrears.amount) > 0 ? <span aria-hidden="true"> ⚠</span> : null}
            </p>
          ))
        )}
      </div>
    </li>
  );
}

/**
 * Sale and letting listings for the landlord (S4, #5), in reduced form. A
 * landlord without listing access in their portal role sees no panel.
 */
function ListingsPanel() {
  const t = useTranslations('portal');
  const listings = useQuery({
    queryKey: ['portal', 'landlord-listings'],
    queryFn: ({ signal }) => bff<LandlordListingsDto>('portal/landlord/listings', { signal }),
    retry: (count, error) => !(error instanceof ApiError && error.status === 403) && count < 2,
  });
  if (listings.isPending) return null;
  if (listings.isError) return listings.error instanceof ApiError && listings.error.status === 403 ? null : <ErrorNotice error={listings.error} onRetry={() => void listings.refetch()} />;
  if (listings.data.data.length === 0) return null;
  return (
    <Panel title={t('landlord.listings')}>
      <ul className={styles.list}>
        {listings.data.data.map((listing) => (
          <li key={listing.id} className={styles.row}>
            <span className={styles.grow}>
              <Ltr>{listing.reference}</Ltr> · <bdi dir="auto">{listing.title}</bdi>
            </span>
            <span className={styles.meta}>{t(`landlord.listingType.${listing.listingType}`)}</span>
            {listing.openOffers !== null ? <span>{t('landlord.offers', { count: listing.openOffers })}</span> : null}
            {listing.upcomingViewings !== null ? <span>{t('landlord.viewings', { count: listing.upcomingViewings })}</span> : null}
            {listing.openDeals !== null ? <span>{t('landlord.deals', { count: listing.openDeals })}</span> : null}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** PL-1 landlord home: properties, rent this month, sale activity and shared documents. No statements yet (readiness R6). */
export function LandlordHome() {
  const t = useTranslations('portal');
  const { me } = usePortal();
  const home = useLandlordHome();
  useDocumentTitle(t('landlord.homeTitle'));
  return (
    <Page>
      <PageHeader title={t('tenant.hello', { name: me.contact.displayName })} />
      {home.isPending ? (
        <Skeleton />
      ) : home.isError ? (
        <ErrorNotice error={home.error} onRetry={() => void home.refetch()} />
      ) : (
        <Stack>
          {home.data.properties.length > 0 ? (
            <>
              <ApprovalsCard />
              <OpenRepairsCard capacity="landlord" />
            </>
          ) : null}
          <Panel title={t('landlord.properties')}>
            {home.data.properties.length === 0 ? (
              <EmptyState headingLevel={3} title={t('landlord.noProperties')}>
                {t('landlord.noPropertiesDetail', { company: me.company.name })}
              </EmptyState>
            ) : (
              <ul className={styles.list}>
                {home.data.properties.map((property) => (
                  <PropertyRow key={property.id} property={property} />
                ))}
              </ul>
            )}
          </Panel>
          <ListingsPanel />
          {home.data.sharedDocuments > 0 ? (
            <Panel title={t('tenant.sharedDocuments', { count: home.data.sharedDocuments })}>
              <LinkButton href="/portal/landlord/documents">{t('tenant.openDocuments')}</LinkButton>
            </Panel>
          ) : null}
          {home.data.statementsAvailable ? null : <Notice tone="info" title={t('landlord.statementsLater')} />}
        </Stack>
      )}
    </Page>
  );
}

/** PL-2: per unit the current tenancy, rent due and received for the last 12 months, deposit, and the management agreement. */
export function LandlordProperty({ id }: { id: string }) {
  const t = useTranslations('portal');
  const lettings = useTranslations('lettings');
  const format = useFormat();
  const property = useQuery({ queryKey: ['portal', 'landlord-property', id], queryFn: ({ signal }) => bff<LandlordPropertyDto>(`portal/landlord/properties/${id}`, { signal }) });
  useDocumentTitle(property.data?.name ?? t('landlord.properties'));
  if (property.isPending) return <Skeleton />;
  if (property.isError) {
    return (
      <Page>
        <PageHeader title={t('landlord.properties')} back={{ href: '/portal/landlord', label: t('nav.home') }} />
        <ErrorNotice error={property.error} onRetry={() => void property.refetch()} />
      </Page>
    );
  }
  const record = property.data;
  return (
    <Page>
      <PageHeader title={<bdi dir="auto">{record.name}</bdi>} back={{ href: '/portal/landlord', label: t('nav.home') }} />
      <Stack>
        {record.agreements.length > 0 ? (
          <Panel title={t('landlord.agreements')}>
            <ul className={styles.list}>
              {record.agreements.map((agreement) => {
                const status = known<AgreementStatus>(AGREEMENT_STATUSES, agreement.status);
                return (
                  <li key={agreement.id} className={styles.row}>
                    <span className={styles.grow}>
                      <Ltr>{agreement.reference}</Ltr> · {lettings.has(`service.${agreement.serviceLevel}`) ? lettings(`service.${agreement.serviceLevel}`) : agreement.serviceLevel}
                      {agreement.unitLabel ? (
                        <>
                          {' '}
                          · <bdi dir="auto">{agreement.unitLabel}</bdi>
                        </>
                      ) : (
                        <> · {t('landlord.wholeProperty')}</>
                      )}
                      <br />
                      <span className={styles.meta}>
                        <TermText start={agreement.startDate} end={agreement.endDate} />
                      </span>
                    </span>
                    {status ? <AgreementStatusLabel status={status} /> : null}
                  </li>
                );
              })}
            </ul>
          </Panel>
        ) : null}
        {record.units.map((unit) => {
          const lease = unit.currentLease;
          const leaseStatus = lease ? known<LeaseStatus>(LEASE_STATUSES, lease.status) : null;
          const frequency = lease ? known<RentFrequency>(RENT_FREQUENCIES, lease.rentFrequency) : null;
          const depositStatus = lease?.deposit ? known<DepositStatus>(DEPOSIT_STATUSES, lease.deposit.status) : null;
          const captionId = `unit-${unit.id}-months`;
          return (
            <Panel key={unit.id} title={<bdi dir="auto">{unit.label}</bdi>} actions={leaseStatus ? <LeaseStatusLabel status={leaseStatus} /> : <span>{t('landlord.vacant')}</span>}>
              {lease ? (
                <Facts
                  items={[
                    { label: t('landlord.tenants'), value: lease.tenantNames.length > 0 ? <bdi dir="auto">{lease.tenantNames.join(', ')}</bdi> : '—' },
                    { label: t('landlord.lease'), value: <Ltr>{lease.reference}</Ltr> },
                    { label: t('tenant.term'), value: <TermText start={lease.startDate} end={lease.endDate} /> },
                    { label: t('tenant.rent'), value: frequency ? <RentText rent={lease.rent} frequency={frequency} /> : <MoneyText money={lease.rent} /> },
                    lease.deposit
                      ? {
                          label: t('tenant.deposit'),
                          value: (
                            <>
                              <MoneyText money={lease.deposit.amount} /> {depositStatus ? <DepositStatusLabel status={depositStatus} /> : lease.deposit.status}
                            </>
                          ),
                        }
                      : null,
                  ]}
                />
              ) : (
                <p className={styles.meta}>{t('landlord.noCurrentLease')}</p>
              )}
              {unit.months.length > 0 ? (
                <div className={styles.scroll} role="region" aria-labelledby={captionId} tabIndex={0}>
                  <table className={styles.money}>
                    <caption id={captionId}>{t('landlord.months')}</caption>
                    <thead>
                      <tr>
                        <th scope="col">{t('landlord.month')}</th>
                        <th scope="col" className={styles.num}>
                          {t('landlord.due')}
                        </th>
                        <th scope="col" className={styles.num}>
                          {t('landlord.received')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {unit.months.map((month) => (
                        <tr key={`${month.month}-${month.due.currency}`}>
                          <th scope="row" className="ep-num">
                            {format.month(month.month)}
                          </th>
                          <td className={styles.num}>
                            <MoneyText money={month.due} />
                          </td>
                          <td className={styles.num}>
                            <MoneyText money={month.received} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </Panel>
          );
        })}
        {record.units.length === 0 ? <EmptyState title={t('landlord.noUnits')} /> : null}
      </Stack>
    </Page>
  );
}
