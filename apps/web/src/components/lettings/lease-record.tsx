'use client';

import dynamic from 'next/dynamic';
import NextLink from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { useAnnounce } from '@/components/announcer';
import { Ltr } from '@/components/crm/labels';
import { MoneyText } from '@/components/sales/sales-labels';
import { useSession } from '@/components/session';
import { hasMaintenance } from '@/components/shell/navigation';
import { Button, LinkButton } from '@/components/ui/button';
import { EmptyState, ErrorNotice, Notice, Skeleton } from '@/components/ui/feedback';
import { Facts, Page, PageHeader, Panel } from '@/components/ui/layout';
import { ActionsMenu, type MenuAction } from '@/components/ui/menu';
import type { LeaseDto, LeasePartyDto } from '@/lib/api-schema';
import { useDocumentTitle } from '@/lib/hooks/document-title';
import { useFormat } from '@/lib/hooks/format';
import { daysBetween, isLiveLease, leaseCancellable, leaseEditable, RENEWAL_WINDOW_DAYS } from '@/lib/lettings';
import { ApiError } from '@/lib/problem';

import { ArrearsTab } from './arrears';
import { DepositTab } from './deposit';
import { DocumentsPanel, RecordHistory } from './documents';
import { useToday } from './fields';
import { InspectionList } from './inspections';
import { DepositStatusLabel, LeaseStatusLabel, RentText, TermText } from './labels';
import {
  ActivateLeaseDialog,
  AddPartyDialog,
  CancelLeaseDialog,
  CloseLeaseDialog,
  EditPartyDialog,
  EndLeaseDialog,
  NoticeDialog,
  RemovePartyDialog,
  RenewalDialog,
  ReturnToDraftDialog,
  SendForSignatureDialog,
} from './lease-dialogs';
import { LedgerTab } from './ledger';
import styles from './lettings.module.css';
import { PortalAccessPanel } from './portal-access';
import { ReviewsTab } from './reviews';
import { useLease, useLeaseDeposit, useLedger } from './use-lettings';

/** The Maintenance tab's code loads with the tab (M6-R6: the lease record's script budget). */
const WorkOrderList = dynamic(() => import('@/components/maintenance/work-orders').then((module) => module.WorkOrderList), { loading: () => <Skeleton /> });

/** The lease record's tabs; each has a label at lettings.tab.<id> (checked in test/lib/lettings.test.ts). */
export const TABS = ['overview', 'parties', 'ledger', 'reviews', 'deposit', 'inspections', 'maintenance', 'arrears', 'documents', 'activity'] as const;
type Tab = (typeof TABS)[number];

type DialogState =
  | { kind: 'send' | 'draft' | 'activate' | 'cancel' | 'notice' | 'end' | 'close' | 'renewal' | 'addParty' }
  | { kind: 'editParty' | 'removeParty'; party: LeasePartyDto }
  | null;

/**
 * LS-3 lease record: terms, parties, money, deposit, inspections, renewal,
 * documents and history. Tabs the member may not see are not rendered; each
 * tab's endpoint enforces its own permission too. Terms are read-only once
 * the lease is active ("Active leases change through rent reviews, renewals or notice").
 */
export function LeaseRecord({ id }: { id: string }) {
  const t = useTranslations('lettings');
  const common = useTranslations('common');
  const errors = useTranslations('errors');
  const announce = useAnnounce();
  const format = useFormat();
  const today = useToday();
  const { can, grant, readOnly } = useSession();
  const search = useSearchParams();
  const pathname = usePathname();
  const lease = useLease(id);
  const [dialog, setDialog] = useState<DialogState>(null);
  useDocumentTitle(lease.data ? `${lease.data.reference} · ${lease.data.unit.name}` : null);
  const rawTab = search.get('tab') === 'renewal' ? 'overview' : search.get('tab');

  if (lease.isPending) {
    return (
      <Page>
        <div aria-busy="true">
          <Skeleton width="40%" />
          <Skeleton />
        </div>
      </Page>
    );
  }
  if (lease.isError) {
    return (
      <Page>
        {lease.error instanceof ApiError && lease.error.status === 404 ? (
          <EmptyState title={t('leaseNotFound')} action={<LinkButton href="/leases">{t('backToLeases')}</LinkButton>}>
            {errors('notFoundDetail')}
          </EmptyState>
        ) : (
          <ErrorNotice error={lease.error} onRetry={() => void lease.refetch()} />
        )}
      </Page>
    );
  }

  const record = lease.data;
  const update = can('lease.update') && !readOnly;
  const visible: Record<Tab, boolean> = {
    overview: true,
    parties: true,
    ledger: can('rent.view'),
    reviews: can('rent.view'),
    deposit: can('deposit.view'),
    inspections: can('inspection.view'),
    maintenance: hasMaintenance(grant),
    arrears: can('rent.view'),
    documents: can('document.view'),
    activity: true,
  };
  const tab: Tab = TABS.includes(rawTab as Tab) && visible[rawTab as Tab] ? (rawTab as Tab) : 'overview';
  const tabHref = (tabId: Tab) => (tabId === 'overview' ? pathname : `${pathname}?tab=${tabId}`);
  const close = () => setDialog(null);
  const endsIn = record.endDate ? daysBetween(today, record.endDate) : null;
  const renewalOpen = update && isLiveLease(record.status) && record.endDate !== null && endsIn !== null && endsIn <= RENEWAL_WINDOW_DAYS && (record.renewalStatus === 'not_due' || record.renewalStatus === 'pending_decision');
  const endable = update && (record.status === 'notice_given' || ((record.status === 'active' || record.status === 'periodic') && record.endDate !== null && record.endDate <= today));

  const menu: MenuAction[] = [{ id: 'copy', label: common('copyReference'), onAction: () => void navigator.clipboard?.writeText(record.reference).then(() => announce(common('copied', { value: record.reference }))) }];
  if (update && record.status === 'pending_signature') menu.push({ id: 'draft', label: t('returnToDraft'), onAction: () => setDialog({ kind: 'draft' }) });
  if (update && isLiveLease(record.status) && record.status !== 'notice_given') menu.push({ id: 'notice', label: t('recordNotice'), onAction: () => setDialog({ kind: 'notice' }) });
  if (endable) menu.push({ id: 'end', label: t('endLease'), onAction: () => setDialog({ kind: 'end' }) });
  if (update && leaseCancellable(record.status)) menu.push({ id: 'cancel', label: t('cancelLease'), onAction: () => setDialog({ kind: 'cancel' }), danger: true });

  const primary =
    update && record.status === 'draft' ? (
      <Button variant="primary" onPress={() => setDialog({ kind: 'send' })}>
        {t('sendForSignature')}
      </Button>
    ) : record.status === 'pending_signature' && can('lease.activate') && !readOnly ? (
      <Button variant="primary" onPress={() => setDialog({ kind: 'activate' })}>
        {t('activate')}
      </Button>
    ) : renewalOpen ? (
      <Button variant="primary" onPress={() => setDialog({ kind: 'renewal' })}>
        {t('renewalHeading')}
      </Button>
    ) : update && record.status === 'ended' ? (
      <Button variant="primary" onPress={() => setDialog({ kind: 'close' })}>
        {t('closeLease')}
      </Button>
    ) : null;

  return (
    <Page>
      <PageHeader
        title={
          <>
            <Ltr>{record.reference}</Ltr> <LeaseStatusLabel status={record.status} />
          </>
        }
        back={{ href: '/leases', label: t('backToLeases') }}
        actions={
          <>
            {update && leaseEditable(record.status) ? <LinkButton href={`/leases/${id}/edit`}>{t('edit')}</LinkButton> : null}
            {primary}
            <ActionsMenu label={t('moreActions')} actions={menu} />
          </>
        }
      />
      <LeaseSummary lease={record} />
      {record.rulesNotReviewed ? <Notice tone="info" title={t('rulesNotReviewed', { country: record.jurisdictionCode })} /> : null}
      {record.status === 'closed' && record.listing ? (
        <Notice tone="info" title={t('relistHint')} action={<LinkButton href={`/listings/${record.listing.id}`}>{t('openListing')}</LinkButton>} />
      ) : null}
      {renewalOpen && endsIn !== null ? <Notice tone={endsIn <= 30 ? 'warning' : 'info'} title={t('renewalDue', { date: format.date(record.endDate!), days: endsIn })} /> : null}
      <nav aria-label={t('leaseSections')} className={styles.tabs}>
        {TABS.filter((tabId) => visible[tabId]).map((tabId) => (
          <NextLink key={tabId} href={tabHref(tabId)} className={styles.tabLink} aria-current={tab === tabId ? 'page' : undefined} replace scroll={false}>
            {t(`tab.${tabId}`)}
          </NextLink>
        ))}
      </nav>
      {tab === 'overview' ? (
        <LeaseOverview lease={record} />
      ) : tab === 'parties' ? (
        <PartiesTab lease={record} canEdit={update} onAdd={() => setDialog({ kind: 'addParty' })} onEdit={(party) => setDialog({ kind: 'editParty', party })} onRemove={(party) => setDialog({ kind: 'removeParty', party })} />
      ) : tab === 'ledger' ? (
        <LedgerTab lease={record} />
      ) : tab === 'reviews' ? (
        <ReviewsTab lease={record} />
      ) : tab === 'deposit' ? (
        <DepositTab lease={record} />
      ) : tab === 'inspections' ? (
        <InspectionList lease={record} />
      ) : tab === 'maintenance' ? (
        <WorkOrderList leaseId={record.id} />
      ) : tab === 'arrears' ? (
        <ArrearsTab lease={record} />
      ) : tab === 'documents' ? (
        <DocumentsPanel owner="leases" id={record.id} entityType="lease" documentTypeCode="lease" canUpload={update} />
      ) : (
        <RecordHistory path={`leases/${record.id}/history`} />
      )}
      {dialog?.kind === 'send' ? <SendForSignatureDialog lease={record} onClose={close} /> : null}
      {dialog?.kind === 'draft' ? <ReturnToDraftDialog lease={record} onClose={close} /> : null}
      {dialog?.kind === 'activate' ? <ActivateLeaseDialog lease={record} onClose={close} /> : null}
      {dialog?.kind === 'cancel' ? <CancelLeaseDialog lease={record} onClose={close} /> : null}
      {dialog?.kind === 'notice' ? <NoticeDialog lease={record} onClose={close} /> : null}
      {dialog?.kind === 'end' ? <EndLeaseDialog lease={record} onClose={close} /> : null}
      {dialog?.kind === 'close' ? <CloseLeaseDialog lease={record} onClose={close} /> : null}
      {dialog?.kind === 'renewal' ? <RenewalDialog lease={record} onClose={close} /> : null}
      {dialog?.kind === 'addParty' ? <AddPartyDialog lease={record} onClose={close} /> : null}
      {dialog?.kind === 'editParty' ? <EditPartyDialog lease={record} party={dialog.party} onClose={close} /> : null}
      {dialog?.kind === 'removeParty' ? <RemovePartyDialog lease={record} party={dialog.party} onClose={close} /> : null}
    </Page>
  );
}

/** The headline line of LS-3: unit, landlord and tenant, term and rent, balance, deposit and renewal. */
function LeaseSummary({ lease }: { lease: LeaseDto }) {
  const t = useTranslations('lettings');
  const { can } = useSession();
  const landlord = lease.parties.find((party) => party.partyRole === 'landlord');
  return (
    <Panel>
      <p>
        <NextLink href={`/properties/${lease.property.id}`}>
          <bdi dir="auto">{lease.unit.name}</bdi>, <bdi dir="auto">{lease.property.name}</bdi>
        </NextLink>
        {landlord ? (
          <>
            {' · '}
            <NextLink href={`/contacts/${landlord.contact.id}`}>
              <bdi dir="auto">{landlord.contact.name}</bdi>
            </NextLink>{' '}
            ({t('role.landlord')})
          </>
        ) : null}
        {lease.primaryTenant ? (
          <>
            {' · '}
            <NextLink href={`/contacts/${lease.primaryTenant.id}`}>
              <bdi dir="auto">{lease.primaryTenant.name}</bdi>
            </NextLink>{' '}
            ({t('role.tenant')})
          </>
        ) : null}
      </p>
      <dl className={styles.figures}>
        <div>
          <dt>{t('termLabel')}</dt>
          <dd>
            <TermText start={lease.startDate} end={lease.endDate} />
          </dd>
        </div>
        <div>
          <dt>{t('rent')}</dt>
          <dd>
            <RentText rent={lease.currentRent} frequency={lease.rentFrequency} />
          </dd>
        </div>
        {can('rent.view') && lease.status !== 'draft' && lease.status !== 'pending_signature' && lease.status !== 'cancelled' ? <BalanceFigure leaseId={lease.id} /> : null}
        {can('deposit.view') ? <DepositFigure leaseId={lease.id} /> : null}
        <div>
          <dt>{t('renewalStatusLabel')}</dt>
          <dd>{t(`renewal.${lease.renewalStatus as 'not_due'}`)}</dd>
        </div>
      </dl>
    </Panel>
  );
}

function BalanceFigure({ leaseId }: { leaseId: string }) {
  const t = useTranslations('lettings');
  const ledger = useLedger(leaseId, null);
  const last = ledger.data?.entries.at(-1);
  return (
    <div>
      <dt>{t('balance')}</dt>
      <dd>{ledger.isPending ? '…' : ledger.isError ? '—' : <MoneyText money={last?.balance ?? { amount: '0', currency: ledger.data.currency }} />}</dd>
    </div>
  );
}

function DepositFigure({ leaseId }: { leaseId: string }) {
  const t = useTranslations('lettings');
  const deposit = useLeaseDeposit(leaseId);
  return (
    <div>
      <dt>{t('deposit')}</dt>
      <dd>{deposit.isPending ? '…' : deposit.isError ? '—' : deposit.data.deposit ? <DepositStatusLabel status={deposit.data.deposit.status} /> : deposit.data.agreed ? t('depositNotRegistered') : t('noDeposit')}</dd>
    </div>
  );
}

function LeaseOverview({ lease }: { lease: LeaseDto }) {
  const t = useTranslations('lettings');
  const format = useFormat();
  const date = (value: string | null) => (value ? format.date(value) : '—');
  return (
    <>
      {!leaseEditable(lease.status) ? <p className={styles.meta}>{t('activeTermsReadOnly')}</p> : null}
      <Panel title={t('terms')}>
        <Facts
          items={[
            { label: t('leaseType'), value: t(`leaseTypeName.${lease.leaseType}`) },
            { label: t('usage'), value: t(`usageName.${lease.usage}`) },
            { label: t('rent'), value: <RentText rent={lease.currentRent} frequency={lease.rentFrequency} /> },
            lease.currentRent.amount !== lease.rent.amount ? { label: t('rentAtStart'), value: <MoneyText money={lease.rent} /> } : null,
            { label: t('dueDay'), value: lease.rentDueDay ?? '—' },
            { label: t('advancePeriods'), value: lease.advancePeriods },
            { label: t('prorate'), value: lease.prorateFirstPeriod ? t('yes') : t('no') },
            { label: t('deposit'), value: <MoneyText money={lease.deposit} /> },
            { label: t('notice'), value: lease.noticePeriodDays !== null ? t('days', { count: lease.noticePeriodDays }) : '—' },
            lease.breakClauseDate ? { label: t('breakDate'), value: `${date(lease.breakClauseDate)}${lease.breakNoticeDays !== null ? ` · ${t('days', { count: lease.breakNoticeDays })}` : ''}` } : null,
            { label: t('nextReview'), value: date(lease.nextRentReviewDate) },
            { label: t('jurisdiction'), value: <Ltr>{lease.jurisdictionCode}</Ltr> },
            lease.signedAt ? { label: t('signedOn'), value: date(lease.signedAt) } : null,
            lease.moveInDate ? { label: t('moveIn'), value: date(lease.moveInDate) } : null,
            lease.noticeGivenOn ? { label: t('noticeGiven'), value: `${date(lease.noticeGivenOn)}${lease.noticeGivenBy ? ` · ${t(`givenByName.${lease.noticeGivenBy}`)}` : ''}` } : null,
            lease.moveOutDate ? { label: t('moveOut'), value: date(lease.moveOutDate) } : null,
            lease.endedReason ? { label: t('reason'), value: <bdi dir="auto">{lease.endedReason}</bdi> } : null,
          ]}
        />
      </Panel>
      <Panel title={t('links')}>
        <Facts
          items={[
            lease.managementAgreement ? { label: t('agreement'), value: <NextLink href={`/agreements/${lease.managementAgreement.id}`}><Ltr>{lease.managementAgreement.name}</Ltr></NextLink> } : { label: t('agreement'), value: t('noAgreement') },
            lease.listing ? { label: t('listing'), value: <NextLink href={`/listings/${lease.listing.id}`}><bdi dir="auto">{lease.listing.name}</bdi></NextLink> } : null,
            lease.deal ? { label: t('deal'), value: <NextLink href={`/deals/${lease.deal.id}`}><Ltr>{lease.deal.name}</Ltr></NextLink> } : null,
            lease.previousLease ? { label: t('previousLease'), value: <NextLink href={`/leases/${lease.previousLease.id}`}><Ltr>{lease.previousLease.name}</Ltr></NextLink> } : null,
            lease.renewalLease ? { label: t('renewalLease'), value: <NextLink href={`/leases/${lease.renewalLease.id}`}><Ltr>{lease.renewalLease.name}</Ltr></NextLink> } : null,
            lease.document ? { label: t('signedLease'), value: <bdi dir="auto">{lease.document.name}</bdi> } : null,
          ]}
        />
      </Panel>
    </>
  );
}

/** LS-4 parties: shares as entered (no 100 % check, W7-D5); portal access starts an invitation (PI-1). */
function PartiesTab({ lease, canEdit, onAdd, onEdit, onRemove }: { lease: LeaseDto; canEdit: boolean; onAdd: () => void; onEdit: (party: LeasePartyDto) => void; onRemove: (party: LeasePartyDto) => void }) {
  const t = useTranslations('lettings');
  const format = useFormat();
  const { can } = useSession();
  const before = leaseEditable(lease.status);
  return (
    <>
      <Panel title={t('parties')} actions={canEdit && before ? <Button onPress={onAdd}>{t('addParty')}</Button> : undefined}>
        <ul className={styles.list}>
          {lease.parties.map((party) => (
            <li key={`${party.contact.id}-${party.partyRole}`} className={styles.row}>
              <span>
                <NextLink href={`/contacts/${party.contact.id}`}>
                  <bdi dir="auto">{party.contact.name}</bdi>
                </NextLink>{' '}
                · {t(`role.${party.partyRole}`)}
                {party.isPrimary ? ` · ${t('primary')}` : ''}
                {party.liabilityShare !== null ? ` · ${t('shareValue', { value: format.number(party.liabilityShare, { maximumFractionDigits: 2 }) })}` : ''}
                {party.portalAccess ? ` · ${t('portalOn')}` : ''}
              </span>
              {canEdit ? (
                <span className={styles.actions}>
                  <Button size="small" onPress={() => onEdit(party)}>
                    {t('edit')}
                  </Button>
                  {before && !party.isPrimary ? (
                    <Button size="small" onPress={() => onRemove(party)}>
                      {t('removeParty')}
                    </Button>
                  ) : null}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
        <p className={styles.meta}>{t('sharesAsEntered')}</p>
      </Panel>
      {can('portal.invite') ? (
        <>
          {lease.parties
            .filter((party) => party.portalAccess && party.partyRole !== 'occupant' && party.partyRole !== 'landlord_agent')
            .map((party) => (
              <PortalAccessPanel key={`${party.contact.id}-${party.partyRole}`} contactId={party.contact.id} contactName={party.contact.name} portal={party.partyRole === 'landlord' ? 'landlord' : 'tenant'} headingLevel={3} />
            ))}
        </>
      ) : null}
    </>
  );
}
