'use client';

import { useQuery } from '@tanstack/react-query';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Ltr } from '@/components/crm/labels';
import {
  DepositStatusLabel,
  type DepositStatus,
  InspectionStatusLabel,
  type InspectionStatus,
  LeaseStatusLabel,
  type LeaseStatus,
  LEASE_STATUSES,
  PaymentStatusLabel,
  PAYMENT_STATUSES,
  type PaymentStatus,
  RENT_FREQUENCIES,
  RentText,
  type RentFrequency,
  TermText,
} from '@/components/lettings/labels';
import { MoneyText } from '@/components/sales/sales-labels';
import { Button, LinkButton } from '@/components/ui/button';
import { EmptyState, ErrorNotice, Notice, Skeleton } from '@/components/ui/feedback';
import { Facts, Page, PageHeader, Panel, Stack } from '@/components/ui/layout';
import type { PortalLeaseCardDto, PortalLedgerDto, PortalLedgerEntryDto, PortalReceiptDto, TenantLeaseDto } from '@/lib/api-schema';
import { bff } from '@/lib/bff';
import { useDocumentTitle } from '@/lib/hooks/document-title';
import { useFormat } from '@/lib/hooks/format';

import { methodKey, openPortalDocument, usePortal, useTenantHome } from './portal-context';
import { OpenRepairsCard } from './repairs';
import styles from './portal.module.css';

const DEPOSIT_STATUSES: readonly DepositStatus[] = ['expected', 'held', 'protected', 'return_pending', 'partially_returned', 'returned', 'forfeited', 'disputed'];
const INSPECTION_STATUSES: readonly InspectionStatus[] = ['scheduled', 'in_progress', 'completed', 'cancelled'];

function known<T extends string>(values: readonly T[], value: string): T | null {
  return (values as readonly string[]).includes(value) ? (value as T) : null;
}

/** A lease status from the portal API: the lettings label when known, the code otherwise. */
function LeaseStatus({ status }: { status: string }) {
  const value = known<LeaseStatus>(LEASE_STATUSES, status);
  return value ? <LeaseStatusLabel status={value} /> : <span>{status}</span>;
}

function Rent({ card }: { card: PortalLeaseCardDto }) {
  const frequency = known<RentFrequency>(RENT_FREQUENCIES, card.rentFrequency);
  return frequency ? <RentText rent={card.rent} frequency={frequency} /> : <MoneyText money={card.rent} />;
}

function PaymentStatusText({ status }: { status: string }) {
  const value = known<PaymentStatus>(PAYMENT_STATUSES, status);
  return value ? <PaymentStatusLabel status={value} /> : <span>{status}</span>;
}

/** A signed balance: what is owed, or a credit when negative. */
function BalanceText({ balance }: { balance: { amount: string; currency: string } }) {
  const t = useTranslations('portal');
  const credit = balance.amount.startsWith('-');
  if (!credit) return <MoneyText money={balance} />;
  return <span>{t.rich('tenant.inCredit', { amount: () => <MoneyText money={{ amount: balance.amount.slice(1), currency: balance.currency }} /> })}</span>;
}

function useTenantLease(id: string) {
  return useQuery({ queryKey: ['portal', 'tenant-lease', id], queryFn: ({ signal }) => bff<TenantLeaseDto>(`portal/tenant/leases/${id}`, { signal }) });
}

function ReadOnlyNotice({ card }: { card: PortalLeaseCardDto }) {
  const t = useTranslations('portal');
  const format = useFormat();
  if (!card.readOnly) return null;
  return <Notice tone="neutral" title={card.visibleUntil ? t('tenant.readOnlyUntil', { date: format.date(card.visibleUntil) }) : t('tenant.readOnly')} />;
}

/** The amount due and how to pay (PT-1). No online payment (P7-D7): instructions are the company's text. */
function AmountDue({ card }: { card: PortalLeaseCardDto }) {
  const t = useTranslations('portal');
  const format = useFormat();
  const { me } = usePortal();
  return (
    <Panel title={t('tenant.amountDue')} headingLevel={3}>
      {card.nextDue ? (
        <p className={styles.figure}>
          {t.rich('tenant.dueOn', { amount: () => <MoneyText money={card.nextDue!.amount} />, date: format.date(card.nextDue.date) })}
        </p>
      ) : (
        <p>{t('tenant.nothingDue')}</p>
      )}
      <p className={styles.meta}>{t.rich('tenant.balanceToday', { amount: () => <BalanceText balance={card.balance} /> })}</p>
      {card.readOnly ? null : card.paymentInstructions.length === 0 ? (
        <p className={styles.meta}>{t('tenant.askHowToPay', { company: me.company.name })}</p>
      ) : (
        <ul className={styles.list}>
          {card.paymentInstructions.map((instruction, index) => (
            <li key={`${instruction.bankAccountName}-${index}`} className={styles.row}>
              <div className={styles.grow}>
                <p>
                  {t.rich('tenant.payTo', { account: () => <bdi dir="auto">{instruction.bankAccountName}</bdi> })}
                </p>
                <p className={styles.instruction} dir="auto">
                  {instruction.text}
                </p>
                <p>
                  {t.rich('tenant.reference', { reference: () => <Ltr>{instruction.reference}</Ltr> })}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function LeaseSummary({ card }: { card: PortalLeaseCardDto }) {
  const t = useTranslations('portal');
  const lettings = useTranslations('lettings');
  return (
    <Panel title={t('tenant.yourLease')} headingLevel={3}>
      <Facts
        items={[
          { label: t('tenant.term'), value: <TermText start={card.startDate} end={card.endDate} /> },
          { label: t('tenant.rent'), value: <Rent card={card} /> },
          card.noticePeriodDays !== null ? { label: t('tenant.noticePeriod'), value: t('tenant.days', { count: card.noticePeriodDays }) } : null,
          { label: t('tenant.renewal'), value: lettings.has(`renewal.${card.renewalStatus}`) ? lettings(`renewal.${card.renewalStatus}`) : card.renewalStatus },
        ]}
      />
    </Panel>
  );
}

function RecentPayments({ card }: { card: PortalLeaseCardDto }) {
  const t = useTranslations('portal');
  const format = useFormat();
  return (
    <Panel title={t('tenant.recentPayments')} headingLevel={3}>
      {card.recentPayments.length === 0 ? (
        <p className={styles.meta}>{t('tenant.noPayments')}</p>
      ) : (
        <ul className={styles.list}>
          {card.recentPayments.map((payment) => (
            <li key={payment.id} className={styles.row}>
              <span className="ep-num">{format.date(payment.receivedOn)}</span>
              <span className={styles.grow}>
                <MoneyText money={payment.amount} />
              </span>
              <PaymentStatusText status={payment.status} />
              <NextLink href={`/portal/tenant/receipts/${payment.id}`} aria-label={t('tenant.receiptFor', { reference: payment.reference })}>
                {t('tenant.receipt')}
              </NextLink>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** One tenancy on the home page (PT-1), or the guaranteed lease (PT-4) for a guarantor. */
function LeaseCard({ card }: { card: PortalLeaseCardDto }) {
  const t = useTranslations('portal');
  const title = (
    <>
      <bdi dir="auto">{card.propertyName}</bdi> · <bdi dir="auto">{card.unitLabel}</bdi>
    </>
  );
  if (card.capacity === 'guarantor') {
    return (
      <Panel title={<>{t('tenant.guaranteeTitle')} · {title}</>} actions={<LeaseStatus status={card.status} />}>
        <ReadOnlyNotice card={card} />
        <Facts
          items={[
            { label: t('tenant.tenants'), value: card.tenantNames.length > 0 ? <bdi dir="auto">{card.tenantNames.join(', ')}</bdi> : '—' },
            { label: t('tenant.term'), value: <TermText start={card.startDate} end={card.endDate} /> },
            { label: t('tenant.outstanding'), value: <BalanceText balance={card.balance} /> },
          ]}
        />
        <p className={styles.meta}>{t('tenant.guarantorNote')}</p>
        <LinkButton href={`/portal/tenant/leases/${card.id}`}>{t('tenant.leaseDetails')}</LinkButton>
      </Panel>
    );
  }
  return (
    <Panel title={title} actions={<LeaseStatus status={card.status} />}>
      <ReadOnlyNotice card={card} />
      <div className={styles.cards}>
        <AmountDue card={card} />
        <LeaseSummary card={card} />
      </div>
      <RecentPayments card={card} />
      <p>
        <LinkButton href={`/portal/tenant/leases/${card.id}`}>{t('tenant.leaseDetails')}</LinkButton>{' '}
        <LinkButton href={`/portal/tenant/leases/${card.id}/payments`}>{t('tenant.paymentsAndStatement')}</LinkButton>
      </p>
    </Panel>
  );
}

/** PT-1 tenant home, with PT-4 cards for leases the person guarantees. */
export function TenantHome() {
  const t = useTranslations('portal');
  const { me } = usePortal();
  const home = useTenantHome();
  useDocumentTitle(t('tenant.homeTitle'));
  return (
    <Page>
      <PageHeader title={t('tenant.hello', { name: me.contact.displayName })} />
      {home.isPending ? (
        <Skeleton />
      ) : home.isError ? (
        <ErrorNotice error={home.error} onRetry={() => void home.refetch()} />
      ) : (
        <Stack>
          {home.data.leases.length === 0 ? <EmptyState title={t('tenant.noLeases')}>{t('tenant.noLeasesDetail', { company: me.company.name })}</EmptyState> : null}
          {home.data.leases.map((card) => (
            <LeaseCard key={card.id} card={card} />
          ))}
          {home.data.leases.length > 0 ? <OpenRepairsCard capacity="tenant" /> : null}
          {home.data.sharedDocuments > 0 ? (
            <Panel title={t('tenant.sharedDocuments', { count: home.data.sharedDocuments })}>
              <LinkButton href="/portal/tenant/documents">{t('tenant.openDocuments')}</LinkButton>
            </Panel>
          ) : null}
        </Stack>
      )}
    </Page>
  );
}

/** PT-2: lease terms, the parties' names (never their contact details), deposit and inspections. */
export function TenantLease({ id }: { id: string }) {
  const t = useTranslations('portal');
  const lettings = useTranslations('lettings');
  const format = useFormat();
  const lease = useTenantLease(id);
  const [failed, setFailed] = useState(false);
  useDocumentTitle(lease.data ? t('tenant.leaseTitle', { reference: lease.data.reference }) : t('tenant.leaseHeading'));
  if (lease.isPending) return <Skeleton />;
  if (lease.isError) {
    return (
      <Page>
        <PageHeader title={t('tenant.leaseHeading')} back={{ href: '/portal/tenant', label: t('nav.home') }} />
        <ErrorNotice error={lease.error} onRetry={() => void lease.refetch()} />
      </Page>
    );
  }
  const record = lease.data;
  const date = (value: string | null) => (value ? format.date(value) : null);
  return (
    <Page>
      <PageHeader
        title={
          <>
            <bdi dir="auto">{record.propertyName}</bdi> · <bdi dir="auto">{record.unitLabel}</bdi>
          </>
        }
        subtitle={<Ltr>{record.reference}</Ltr>}
        back={{ href: '/portal/tenant', label: t('nav.home') }}
        actions={record.capacity === 'tenant' ? <LinkButton href={`/portal/tenant/leases/${record.id}/payments`}>{t('tenant.paymentsAndStatement')}</LinkButton> : undefined}
      />
      <Stack>
        <ReadOnlyNotice card={record} />
        <Panel title={t('tenant.terms')} actions={<LeaseStatus status={record.status} />}>
          <Facts
            items={[
              { label: t('tenant.term'), value: <TermText start={record.startDate} end={record.endDate} /> },
              { label: t('tenant.rent'), value: <Rent card={record} /> },
              record.noticePeriodDays !== null ? { label: t('tenant.noticePeriod'), value: t('tenant.days', { count: record.noticePeriodDays }) } : null,
              record.breakClauseDate ? { label: t('tenant.breakClause'), value: date(record.breakClauseDate) } : null,
              record.moveInDate ? { label: t('tenant.moveIn'), value: date(record.moveInDate) } : null,
              record.noticeGivenOn ? { label: t('tenant.noticeGiven'), value: date(record.noticeGivenOn) } : null,
              record.moveOutDate ? { label: t('tenant.moveOut'), value: date(record.moveOutDate) } : null,
              { label: t('tenant.renewal'), value: lettings.has(`renewal.${record.renewalStatus}`) ? lettings(`renewal.${record.renewalStatus}`) : record.renewalStatus },
              { label: t('tenant.balanceLabel'), value: <BalanceText balance={record.balance} /> },
            ]}
          />
          {record.capacity === 'guarantor' ? <p className={styles.meta}>{t('tenant.guarantorNote')}</p> : null}
        </Panel>
        <Panel title={t('tenant.parties')}>
          <ul className={styles.list}>
            {record.parties.map((party, index) => (
              <li key={`${party.displayName}-${party.role}-${index}`} className={styles.row}>
                <bdi dir="auto" className={styles.grow}>
                  {party.displayName}
                </bdi>
                <span>{lettings.has(`role.${party.role}`) ? lettings(`role.${party.role}`) : party.role}</span>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title={t('tenant.deposit')}>
          {record.deposits.length === 0 ? (
            <p className={styles.meta}>{t('tenant.noDeposit')}</p>
          ) : (
            record.deposits.map((deposit, index) => {
              const status = known<DepositStatus>(DEPOSIT_STATUSES, deposit.status);
              return (
                <Facts
                  key={index}
                  items={[
                    { label: t('tenant.depositStatus'), value: status ? <DepositStatusLabel status={status} /> : deposit.status },
                    { label: t('tenant.depositAmount'), value: <MoneyText money={deposit.amount} /> },
                    deposit.receivedOn ? { label: t('tenant.depositReceived'), value: date(deposit.receivedOn) } : null,
                    deposit.protectedAt ? { label: t('tenant.depositProtected'), value: format.date(deposit.protectedAt) } : null,
                    deposit.schemeReference ? { label: t('tenant.schemeReference'), value: <Ltr>{deposit.schemeReference}</Ltr> } : null,
                    deposit.returnedAmount ? { label: t('tenant.depositReturned'), value: <MoneyText money={deposit.returnedAmount} /> } : null,
                  ]}
                />
              );
            })
          )}
        </Panel>
        <Panel title={t('tenant.inspections')}>
          {failed ? <Notice tone="danger" title={t('documents.failed')} /> : null}
          {record.inspections.length === 0 ? (
            <p className={styles.meta}>{t('tenant.noInspections')}</p>
          ) : (
            <ul className={styles.list}>
              {record.inspections.map((inspection) => {
                const status = known<InspectionStatus>(INSPECTION_STATUSES, inspection.status);
                const when = inspection.completedAt ?? inspection.scheduledAt;
                return (
                  <li key={inspection.id} className={styles.row}>
                    <span className={styles.grow}>
                      {lettings.has(`inspectionTypeName.${inspection.inspectionType}`) ? lettings(`inspectionTypeName.${inspection.inspectionType}`) : inspection.inspectionType}
                      {when ? <> · {format.date(when)}</> : null}
                      {inspection.overallCondition && lettings.has(`conditionName.${inspection.overallCondition}`) ? <> · {lettings(`conditionName.${inspection.overallCondition}`)}</> : null}
                    </span>
                    {status ? <InspectionStatusLabel status={status} /> : null}
                    {inspection.reportDocumentId ? (
                      <Button
                        size="small"
                        onPress={() => {
                          setFailed(false);
                          openPortalDocument(inspection.reportDocumentId!).catch(() => setFailed(true));
                        }}
                      >
                        {t('tenant.inspectionReport')}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </Stack>
    </Page>
  );
}

function entryDescription(entry: PortalLedgerEntryDto, t: ReturnType<typeof useTranslations<'portal'>>): string {
  if (entry.kind === 'payment') return entry.paymentReference ? t('ledger.payment', { reference: entry.paymentReference }) : t('ledger.paymentPlain');
  if (entry.kind === 'reversal') return entry.paymentReference ? t('ledger.reversal', { reference: entry.paymentReference }) : t('ledger.reversalPlain');
  return entry.chargeDescription ?? entry.description;
}

/**
 * PT-3: the tenancy's statement up to today with a running balance, and a
 * receipt for each payment. Bounced payments appear with their reversal, as
 * in RL-1. The statement prints to PDF from the browser (L6-D9).
 */
export function TenantPayments({ id }: { id: string }) {
  const t = useTranslations('portal');
  const format = useFormat();
  const { me } = usePortal();
  const ledger = useQuery({ queryKey: ['portal', 'tenant-ledger', id], queryFn: ({ signal }) => bff<PortalLedgerDto>(`portal/tenant/leases/${id}/ledger`, { signal }) });
  useDocumentTitle(ledger.data ? t('ledger.title', { reference: ledger.data.reference }) : t('ledger.heading'));
  if (ledger.isPending) return <Skeleton />;
  if (ledger.isError) {
    return (
      <Page>
        <PageHeader title={t('ledger.heading')} back={{ href: `/portal/tenant/leases/${id}`, label: t('tenant.leaseHeading') }} />
        <ErrorNotice error={ledger.error} onRetry={() => void ledger.refetch()} />
      </Page>
    );
  }
  const data: PortalLedgerDto = ledger.data;
  return (
    <Page>
      <div className={styles.noPrint}>
        <PageHeader
          title={t('ledger.title', { reference: data.reference })}
          subtitle={t('ledger.asOf', { date: format.date(data.asOf) })}
          back={{ href: `/portal/tenant/leases/${id}`, label: t('tenant.leaseHeading') }}
          actions={<Button onPress={() => window.print()}>{t('ledger.print')}</Button>}
        />
      </div>
      <article aria-labelledby="statement-title">
        <header className={styles.printHead}>
          <div>
            <p>
              <bdi dir="auto">{me.company.name}</bdi>
            </p>
            <h2 id="statement-title">{t('ledger.statementOf', { name: me.contact.displayName })}</h2>
          </div>
          <p className={styles.meta}>
            <Ltr>{data.reference}</Ltr> · {t('ledger.asOf', { date: format.date(data.asOf) })}
          </p>
        </header>
        {data.entries.length === 0 ? (
          <EmptyState title={t('ledger.empty')} />
        ) : (
          <div className={styles.scroll} role="region" aria-labelledby="statement-title" tabIndex={0}>
            <table className={styles.money}>
              <caption className="ep-visually-hidden">{t('ledger.caption', { reference: data.reference })}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('ledger.date')}</th>
                  <th scope="col">{t('ledger.description')}</th>
                  <th scope="col" className={styles.num}>
                    {t('ledger.charge')}
                  </th>
                  <th scope="col" className={styles.num}>
                    {t('ledger.paid')}
                  </th>
                  <th scope="col" className={styles.num}>
                    {t('ledger.balance')}
                  </th>
                  <th scope="col" className={styles.noPrint}>
                    <span className="ep-visually-hidden">{t('tenant.receipt')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.entries.map((entry, index) => (
                  <tr key={`${entry.date}-${index}`} className={entry.counted ? undefined : styles.uncounted}>
                    <td className="ep-num">{format.date(entry.date)}</td>
                    <th scope="row">
                      <bdi dir="auto">{entryDescription(entry, t)}</bdi>
                      {entry.paymentStatus && entry.paymentStatus !== 'cleared' ? (
                        <>
                          {' '}
                          <PaymentStatusText status={entry.paymentStatus} />
                        </>
                      ) : null}
                      {entry.counted ? null : <span className="ep-visually-hidden"> {t('ledger.notCounted')}</span>}
                    </th>
                    <td className={styles.num}>{entry.charge ? <MoneyText money={entry.charge} /> : entry.adjustment ? <MoneyText money={entry.adjustment} /> : null}</td>
                    <td className={styles.num}>{entry.paid ? <MoneyText money={entry.paid} /> : null}</td>
                    <td className={styles.num}>
                      <BalanceText balance={entry.balance} />
                    </td>
                    <td className={styles.noPrint}>
                      {entry.kind === 'payment' && entry.paymentId ? (
                        <NextLink href={`/portal/tenant/receipts/${entry.paymentId}`} aria-label={t('tenant.receiptFor', { reference: entry.paymentReference ?? '' })}>
                          {t('tenant.receipt')}
                        </NextLink>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={4}>
                    {t('ledger.closingBalance')}
                  </th>
                  <td className={styles.num}>
                    <BalanceText balance={data.balance} />
                  </td>
                  <td className={styles.noPrint} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </article>
    </Page>
  );
}

/** A receipt for one payment (PT-3); opening it is audited by the API. Prints to PDF from the browser. */
export function TenantReceipt({ id }: { id: string }) {
  const t = useTranslations('portal');
  const rent = useTranslations('rent');
  const format = useFormat();
  const receipt = useQuery({ queryKey: ['portal', 'receipt', id], queryFn: ({ signal }) => bff<PortalReceiptDto>(`portal/tenant/payments/${id}/receipt`, { signal }) });
  useDocumentTitle(receipt.data ? t('receipt.title', { reference: receipt.data.reference }) : t('receipt.heading'));
  if (receipt.isPending) return <Skeleton />;
  if (receipt.isError) {
    return (
      <Page>
        <PageHeader title={t('receipt.heading')} back={{ href: '/portal/tenant', label: t('nav.home') }} />
        <ErrorNotice error={receipt.error} onRetry={() => void receipt.refetch()} />
      </Page>
    );
  }
  const record = receipt.data;
  return (
    <article className={styles.print} aria-labelledby="receipt-title">
      <div className={styles.noPrint}>
        <p>
          <LinkButton href="/portal/tenant">{t('nav.home')}</LinkButton> <Button onPress={() => window.print()}>{t('receipt.print')}</Button>
        </p>
        {record.status !== 'cleared' ? <Notice tone="warning" title={t('receipt.notCleared', { status: rent.has(`paymentStatus.${record.status}`) ? rent(`paymentStatus.${record.status}`) : record.status })} /> : null}
      </div>
      <header className={styles.printHead}>
        <div>
          <p>
            <bdi dir="auto">{record.companyName}</bdi>
          </p>
          <h1 id="receipt-title">{t('receipt.title', { reference: record.reference })}</h1>
        </div>
        <PaymentStatusText status={record.status} />
      </header>
      <Facts
        items={[
          record.payerName ? { label: t('receipt.receivedFrom'), value: <bdi dir="auto">{record.payerName}</bdi> } : null,
          { label: t('receipt.amount'), value: <MoneyText money={record.amount} /> },
          { label: t('receipt.receivedOn'), value: format.date(record.receivedOn) },
          { label: t('receipt.method'), value: t(methodKey(record.method)) },
          record.leaseReference ? { label: t('receipt.lease'), value: <Ltr>{record.leaseReference}</Ltr> } : null,
          record.propertyName ? { label: t('receipt.property'), value: <bdi dir="auto">{[record.propertyName, record.unitLabel].filter(Boolean).join(' · ')}</bdi> } : null,
        ]}
      />
      <section aria-labelledby="applied-title">
        <h2 id="applied-title">{t('receipt.appliedTo')}</h2>
        {record.allocations.length === 0 ? (
          <p>{t('receipt.notYetApplied')}</p>
        ) : (
          <table className={styles.money}>
            <thead>
              <tr>
                <th scope="col">{t('receipt.charge')}</th>
                <th scope="col">{t('receipt.due')}</th>
                <th scope="col" className={styles.num}>
                  {t('receipt.amount')}
                </th>
              </tr>
            </thead>
            <tbody>
              {record.allocations.map((line, index) => (
                <tr key={`${line.dueDate}-${index}`}>
                  <th scope="row">
                    <bdi dir="auto">{line.description}</bdi>
                  </th>
                  <td className="ep-num">{format.date(line.dueDate)}</td>
                  <td className={styles.num}>
                    <MoneyText money={line.amount} />
                  </td>
                </tr>
              ))}
            </tbody>
            {Number(record.unallocated.amount) !== 0 ? (
              <tfoot>
                <tr>
                  <th scope="row" colSpan={2}>
                    {t('receipt.unallocated')}
                  </th>
                  <td className={styles.num}>
                    <MoneyText money={record.unallocated} />
                  </td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        )}
      </section>
    </article>
  );
}
