'use client';

import NextLink from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import { Ltr } from '@/components/crm/labels';
import { openDocument } from '@/components/lettings/fields';
import { MoneyText } from '@/components/sales/sales-labels';
import { useAction, useNarrow } from '@/components/sales/use-sales';
import { useSession } from '@/components/session';
import { Button, LinkButton } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { EmptyState, ErrorNotice, Notice, Skeleton, StatusLabel } from '@/components/ui/feedback';
import { RadioGroupField, TextField } from '@/components/ui/fields';
import { FormProblem, fieldErrorsOf } from '@/components/ui/form-problem';
import { Facts, Page, PageHeader, Panel } from '@/components/ui/layout';
import { ActionsMenu, type MenuAction } from '@/components/ui/menu';
import type { WorkOrderDto } from '@/lib/api-schema';
import { bff } from '@/lib/bff';
import { useDocumentTitle } from '@/lib/hooks/document-title';
import { useFormat } from '@/lib/hooks/format';
import { ApiError } from '@/lib/problem';

import {
  AddPhotoDialog,
  AddQuoteDialog,
  AssignDialog,
  CloseDialog,
  CompleteDialog,
  DecisionDialog,
  ReasonDialog,
  RequestApprovalDialog,
  ScheduleDialog,
  StepDialog,
  TriageDialog,
  UnitAvailabilityDialog,
  WorkLogDialog,
} from './dialogs';
import { AUDIENCES, type Audience, AudienceText, DueText, PlaceText, StatusText, useCategoryLabel, VisitText, WorkOrderStatusLabel } from './labels';
import styles from './maintenance.module.css';
import { useWorkOrder, useWorkOrderAssignments, useWorkOrderHistory, useWorkOrderLogs, useWorkOrderPhotos, useWorkOrderQuotes, useWorkOrderUpdates } from './use-maintenance';
import { useNow } from './work-orders';

const TABS = ['overview', 'updates', 'quotes', 'work', 'photos', 'history'] as const;
type Tab = (typeof TABS)[number];
type DialogKind = 'triage' | 'triageAssign' | 'assign' | 'schedule' | 'quote' | 'approval' | 'decision' | 'hold' | 'resume' | 'cancel' | 'start' | 'complete' | 'reopen' | 'close' | 'unit' | 'photo' | 'log';
const FROM_URL: readonly DialogKind[] = ['triage', 'close', 'complete', 'assign'];

/**
 * MR-3 work order record: everything about one job, with the actions its
 * status and the member's permissions allow (the API's can* flags). Closed and
 * cancelled work is read-only. Dialogs MR-4 to MR-10 open from here; the
 * list's row actions open them with ?dialog=.
 */
export function WorkOrderRecord({ id }: { id: string }) {
  const t = useTranslations('maintenance');
  const errors = useTranslations('errors');
  const format = useFormat();
  const pathname = usePathname();
  const search = useSearchParams();
  const { can, readOnly } = useSession();
  const narrow = useNarrow();
  const workOrder = useWorkOrder(id);
  const category = useCategoryLabel();
  const now = useNow();
  const fromUrl = search.get('dialog') as DialogKind | null;
  const [dialog, setDialog] = useState<DialogKind | null>(fromUrl && FROM_URL.includes(fromUrl) ? fromUrl : null);
  const tab = (TABS as readonly string[]).includes(search.get('tab') ?? '') ? (search.get('tab') as Tab) : 'overview';
  useDocumentTitle(workOrder.data ? `${workOrder.data.reference} · ${t('workOrders')}` : t('workOrders'));

  if (workOrder.isPending) {
    return (
      <Page>
        <div aria-busy="true">
          <Skeleton width="40%" />
          <Skeleton />
        </div>
      </Page>
    );
  }
  if (workOrder.isError) {
    return (
      <Page>
        {workOrder.error instanceof ApiError && workOrder.error.status === 404 ? (
          <EmptyState title={t('notFound')} action={<LinkButton href="/work-orders">{t('workOrders')}</LinkButton>}>
            {errors('notFoundDetail')}
          </EmptyState>
        ) : (
          <ErrorNotice error={workOrder.error} onRetry={() => void workOrder.refetch()} />
        )}
      </Page>
    );
  }

  const record = workOrder.data;
  const write = !readOnly;
  const final = record.status === 'closed' || record.status === 'cancelled';
  const close = () => {
    setDialog(null);
    // Drop ?dialog= without a navigation (no server round trip, the title and focus stay).
    if (fromUrl) window.history.replaceState(null, '', pathname + (tab === 'overview' ? '' : `?tab=${tab}`));
  };
  const tabHref = (next: Tab) => (next === 'overview' ? pathname : `${pathname}?tab=${next}`);
  const canSchedule = write && record.activeAssignment !== null && (record.canAssign || record.canUpdate) && !final && record.status !== 'completed';

  // One primary button following the lifecycle (§10: it names the action).
  const primary: { label: string; kind: DialogKind } | null = !write
    ? null
    : record.canTriage && record.status === 'reported' && record.priority === null
      ? { label: t('triage'), kind: 'triage' }
      : record.canStart
        ? { label: t('startAction'), kind: 'start' }
        : record.canResume
          ? { label: t('resumeAction'), kind: 'resume' }
          : record.canComplete
            ? { label: t('markComplete'), kind: 'complete' }
            : record.canClose && !narrow
              ? { label: t('closeAction'), kind: 'close' }
              : record.canAssign && record.activeAssignment === null && !final && record.priority !== null
                ? { label: t('assign'), kind: 'assign' }
                : null;
  const menu: MenuAction[] = [];
  if (write && record.canAssign && !final && record.status !== 'completed' && primary?.kind !== 'assign' && record.priority !== null) menu.push({ id: 'assign', label: record.activeAssignment ? t('reassign') : t('assign'), onAction: () => setDialog('assign') });
  if (canSchedule) menu.push({ id: 'schedule', label: t('scheduleVisit'), onAction: () => setDialog('schedule') });
  if (write && record.canHold) menu.push({ id: 'hold', label: t('holdAction'), onAction: () => setDialog('hold') });
  if (write && record.canReopen) menu.push({ id: 'reopen', label: t('reopenAction'), onAction: () => setDialog('reopen') });
  if (write && record.canCancel) menu.push({ id: 'cancel', label: t('cancelAction'), onAction: () => setDialog('cancel'), danger: true });

  return (
    <Page>
      <PageHeader
        title={
          <>
            <Ltr>{record.reference}</Ltr> <WorkOrderStatusLabel status={record.status} />
          </>
        }
        back={{ href: '/work-orders', label: t('workOrders') }}
        subtitle={
          <>
            {record.priority ? <bdi dir="auto">{record.priority.name}</bdi> : t('notTriaged')} · {category(record.categoryCode)} · <bdi dir="auto">{record.title}</bdi>
          </>
        }
        actions={
          <>
            {primary ? (
              <Button variant="primary" onPress={() => setDialog(primary.kind)}>
                {primary.label}
              </Button>
            ) : null}
            {menu.length > 0 ? <ActionsMenu label={t('moreActions')} actions={menu} /> : null}
          </>
        }
      />
      <p>
        <PlaceText property={record.property} unit={record.unit} />
        {record.lease ? (
          <>
            {' · '}
            <NextLink href={`/leases/${record.lease.id}`}>
              <Ltr>{record.lease.name}</Ltr>
            </NextLink>
          </>
        ) : null}
        {' · '}
        {record.reportedBy ? t('reportedByAt', { name: record.reportedBy.name, source: t(`sourceName.${knownSource(record.source)}`), time: format.dateTime(record.reportedAt, record.timezone) }) : t('reportedAt', { time: format.dateTime(record.reportedAt, record.timezone) })}
      </p>
      {record.due ? (
        <p>
          <DueText due={record.due} timezone={record.timezone} now={now} />
        </p>
      ) : null}
      {final ? (
        <Notice tone="neutral" title={record.status === 'closed' ? t('closedReadOnly') : t('cancelledReadOnly')} action={can('maintenance.create') && write ? <LinkButton href={`/work-orders/new?propertyId=${record.property.id}${record.unit ? `&unitId=${record.unit.id}` : ''}`}>{t('reportNew')}</LinkButton> : undefined}>
          {record.cancelledReason ? <bdi dir="auto">{record.cancelledReason}</bdi> : null}
          {record.duplicateOf ? (
            <>
              {' '}
              <NextLink href={`/work-orders/${record.duplicateOf.id}`}>{t('duplicateOf', { reference: record.duplicateOf.name })}</NextLink>
            </>
          ) : null}
        </Notice>
      ) : null}
      {record.status === 'on_hold' && record.onHoldReason ? (
        <Notice tone="warning" title={t('onHoldBecause')}>
          <bdi dir="auto">{record.onHoldReason}</bdi> {t('holdClockRuns')}
        </Notice>
      ) : null}
      {record.status === 'awaiting_approval' ? <Notice tone="warning" title={t('awaitingDecision', { name: record.approval.landlord?.name ?? t('theLandlord') })} /> : null}
      {narrow && write && (record.canClose || record.canRecordDecision || record.canAssign) ? <Notice tone="info" title={t('largerScreen')}>{t('largerScreenDetail')}</Notice> : null}
      {record.status === 'completed' ? (
        <Notice tone={record.tenantConfirmedAt ? 'success' : 'info'} title={record.tenantConfirmedAt ? t('tenantConfirmedOn', { date: format.date(record.tenantConfirmedAt) }) : t('awaitingTenantConfirmation')} />
      ) : null}
      {record.reopenReason && !final && record.status !== 'completed' ? (
        <Notice tone="warning" title={t('reopenedBecause')}>
          <bdi dir="auto">{record.reopenReason}</bdi>
        </Notice>
      ) : null}
      <nav aria-label={t('sections')} className={styles.tabs}>
        {TABS.map((tabId) => (
          <NextLink key={tabId} href={tabHref(tabId)} className={styles.tabLink} aria-current={tab === tabId ? 'page' : undefined} replace scroll={false}>
            {t(`tab.${tabId}`)}
          </NextLink>
        ))}
      </nav>
      {tab === 'overview' ? (
        <Overview record={record} narrow={narrow} onUnit={() => setDialog('unit')} onApproval={() => setDialog('approval')} onDecision={() => setDialog('decision')} />
      ) : tab === 'updates' ? (
        <UpdatesTab record={record} />
      ) : tab === 'quotes' ? (
        <QuotesTab record={record} narrow={narrow} onAdd={() => setDialog('quote')} onApproval={() => setDialog('approval')} onDecision={() => setDialog('decision')} />
      ) : tab === 'work' ? (
        <WorkTab record={record} onLog={() => setDialog('log')} />
      ) : tab === 'photos' ? (
        <PhotosTab record={record} onAdd={() => setDialog('photo')} />
      ) : (
        <HistoryTab record={record} />
      )}
      {dialog === 'triage' ? <TriageDialog record={record} onClose={close} then={can('maintenance.assign') && record.activeAssignment === null ? () => setDialog('assign') : undefined} /> : null}
      {dialog === 'assign' ? <AssignDialog record={record} onClose={close} /> : null}
      {dialog === 'schedule' ? <ScheduleDialog record={record} onClose={close} /> : null}
      {dialog === 'quote' ? <AddQuoteDialog record={record} onClose={close} /> : null}
      {dialog === 'approval' ? <RequestApprovalDialog record={record} onClose={close} /> : null}
      {dialog === 'decision' ? <DecisionDialog record={record} onClose={close} /> : null}
      {dialog === 'hold' || dialog === 'cancel' || dialog === 'reopen' ? <ReasonDialog record={record} onClose={close} kind={dialog} /> : null}
      {dialog === 'start' || dialog === 'resume' ? <StepDialog record={record} onClose={close} kind={dialog} /> : null}
      {dialog === 'complete' ? <CompleteDialog record={record} onClose={close} photosHref={tabHref('photos')} supplierJob={record.activeAssignment?.kind === 'supplier'} invoiceId={record.supplierInvoice?.id ?? null} /> : null}
      {dialog === 'close' ? <CloseDialog record={record} onClose={close} /> : null}
      {dialog === 'unit' && record.unitState ? <UnitAvailabilityDialog record={record} onClose={close} /> : null}
      {dialog === 'photo' ? <AddPhotoDialog record={record} onClose={close} stage={record.status === 'in_progress' || record.status === 'on_hold' ? 'after' : 'before'} /> : null}
      {dialog === 'log' ? <WorkLogDialog record={record} currency={record.estimate?.currency ?? record.costSummary.acceptedQuote?.currency ?? record.costSummary.workLogged?.currency ?? ''} onClose={close} /> : null}
    </Page>
  );
}

const SOURCES = ['staff', 'phone', 'email', 'inspection', 'tenant_portal', 'landlord_portal', 'planned'] as const;
function knownSource(source: string): (typeof SOURCES)[number] {
  return (SOURCES as readonly string[]).includes(source) ? (source as (typeof SOURCES)[number]) : 'staff';
}

/** Why landlord approval is or is not needed, in words (P8-D9). */
export function ApprovalText({ approval }: { approval: WorkOrderDto['approval'] }) {
  const t = useTranslations('maintenance');
  const format = useFormat();
  if (approval.status === 'approved' || approval.status === 'rejected') {
    return (
      <span>
        {t(`approvalStatus.${approval.status}`)}
        {approval.decidedAt ? ` · ${format.date(approval.decidedAt)}` : ''}
        {approval.landlord ? (
          <>
            {' · '}
            <bdi dir="auto">{approval.landlord.name}</bdi>
          </>
        ) : null}
        {approval.recordedBy ? <> · {t('recordedBy', { name: approval.recordedBy.name })}</> : <> · {t('decidedInPortal')}</>}
        {approval.decisionReason ? (
          <>
            {' — '}
            <bdi dir="auto">{approval.decisionReason}</bdi>
          </>
        ) : null}
      </span>
    );
  }
  if (approval.status === 'pending') return <span>{t('approvalStatus.pending')}</span>;
  return (
    <span>
      {t(`approvalReason.${approval.reason}`)}
      {approval.amount && approval.limit ? (
        <>
          {' '}
          (<MoneyText money={approval.amount} /> / <MoneyText money={approval.limit} />)
        </>
      ) : null}
    </span>
  );
}

function Overview({ record, narrow, onUnit, onApproval, onDecision }: { record: WorkOrderDto; narrow: boolean; onUnit: () => void; onApproval: () => void; onDecision: () => void }) {
  const t = useTranslations('maintenance');
  const enums = useTranslations('enums');
  const { can, readOnly } = useSession();
  const final = record.status === 'closed' || record.status === 'cancelled';
  return (
    <>
      <Panel title={t('problem')}>
        <p className={styles.preLine}>
          <bdi dir="auto">{record.description}</bdi>
        </p>
        {record.emergencyCategory ? <StatusLabel tone="danger" icon="⚠">{t('emergency')}</StatusLabel> : null}
        <Facts
          items={[
            { label: t('accessInstructions'), value: record.accessInstructions ? <bdi dir="auto">{record.accessInstructions}</bdi> : '—' },
            { label: t('availability'), value: record.tenantAvailability ? <bdi dir="auto">{record.tenantAvailability}</bdi> : '—' },
            { label: t('permissionToEnterShort'), value: record.permissionToEnter === null ? '—' : record.permissionToEnter ? t('yes') : t('no') },
            record.planned ? { label: t('plannedFrom'), value: <NextLink href={`/planned-maintenance?open=${record.planned.schedule.id}`}>{record.planned.schedule.name}</NextLink> } : null,
          ]}
        />
      </Panel>
      <Panel title={t('workPanel')}>
        <Facts
          items={[
            { label: t('assigned'), value: record.activeAssignment ? <bdi dir="auto">{record.activeAssignment.assignee.name}</bdi> : '—' },
            { label: t('visit'), value: <VisitText visit={record.activeAssignment ? { start: record.activeAssignment.scheduledStart, end: record.activeAssignment.scheduledEnd } : null} timezone={record.timezone} /> },
            record.activeAssignment?.insuranceOverride ? { label: t('insuranceOverride'), value: <bdi dir="auto">{record.activeAssignment.insuranceOverride.reason}</bdi> } : null,
            record.completionNote ? { label: t('whatWasDone'), value: <bdi dir="auto">{record.completionNote}</bdi> } : null,
            record.supplierInvoice ? { label: t('supplierInvoice'), value: <Button size="small" onPress={() => void openDocument(record.supplierInvoice!.id)}>{record.supplierInvoice.name}</Button> } : null,
          ]}
        />
      </Panel>
      <Panel title={t('costPanel')}>
        <Facts
          items={[
            { label: t('estimate'), value: <MoneyText money={record.estimate} /> },
            { label: t('acceptedQuote'), value: <MoneyText money={record.costSummary.acceptedQuote} /> },
            { label: t('workLogged'), value: <MoneyText money={record.costSummary.workLogged} /> },
            { label: t('actualCost'), value: <MoneyText money={record.actualCost} /> },
            { label: t('whoPays'), value: record.costResponsibility ? t(`responsibility.${record.costResponsibility}`) : '—' },
            record.recharge ? { label: t('recharge'), value: <><MoneyText money={record.recharge.amount} /> · {t(`rechargeStatus.${record.recharge.status}`)}</> } : null,
            { label: t('approval'), value: <ApprovalText approval={record.approval} /> },
          ]}
        />
        {!readOnly && !narrow && record.canAssign && record.approval.required && record.approval.status !== 'pending' && !record.approval.cleared && !final ? <Button onPress={onApproval}>{t('sendForApprovalTo', { name: record.approval.landlord?.name ?? t('theLandlord') })}</Button> : null}
        {!readOnly && !narrow && record.canRecordDecision ? <Button onPress={onDecision}>{t('recordDecision')}</Button> : null}
      </Panel>
      {record.unit && record.unitState ? (
        <Panel title={t('unitPanel')}>
          <p>
            {enums(`availability.${record.unitState.availability as 'available'}`)}
            {record.unitState.forWorkOrder && record.unitState.forWorkOrder.id !== record.id ? (
              <>
                {' · '}
                <NextLink href={`/work-orders/${record.unitState.forWorkOrder.id}`}>{record.unitState.forWorkOrder.name}</NextLink>
              </>
            ) : null}
          </p>
          {!readOnly && can('property.update') && !final && (record.unitState.availability === 'available' || record.unitState.forWorkOrder?.id === record.id) ? (
            <Button onPress={onUnit}>{record.unitState.availability === 'available' ? t('markUnderMaintenanceAction') : t('makeAvailableAction')}</Button>
          ) : null}
        </Panel>
      ) : null}
    </>
  );
}

/** Updates: every update shows its audience in text; the audience is chosen before posting, internal by default (§10, P8-D10). */
function UpdatesTab({ record }: { record: WorkOrderDto }) {
  const t = useTranslations('maintenance');
  const format = useFormat();
  const { readOnly } = useSession();
  const updates = useWorkOrderUpdates(record.id);
  const action = useAction();
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState<Audience>('internal');
  const id = useId();
  const final = record.status === 'closed' || record.status === 'cancelled';
  return (
    <Panel title={t('tab.updates')}>
      {updates.isPending ? <Skeleton /> : updates.isError ? <ErrorNotice error={updates.error} onRetry={() => void updates.refetch()} /> : updates.data.length === 0 ? <p>{t('noUpdates')}</p> : null}
      <ol className={styles.timeline}>
        {(updates.data ?? []).map((update) => (
          <li key={update.id}>
            <p className={styles.meta}>
              {format.dateTime(update.createdAt, record.timezone)} · <AudienceText audience={update.visibility} /> · <bdi dir="auto">{update.author.name}</bdi>
              {update.author.kind === 'contact' ? ` (${t('fromPortal')})` : ''}
            </p>
            <p className={styles.preLine}>
              <bdi dir="auto">{update.body}</bdi>
            </p>
          </li>
        ))}
      </ol>
      {record.canUpdate && !readOnly && !final ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (body.trim() === '') return;
            void action.run(() => bff(`work-orders/${record.id}/updates`, { method: 'POST', body: { body: body.trim(), visibility: audience } }), t('updatePosted'), () => setBody(''));
          }}
        >
          <FormProblem error={action.error} fields={{ body: { label: t('update'), id } }} />
          <RadioGroupField label={t('audienceLabel')} value={audience} onChange={(value) => setAudience(value as Audience)} options={AUDIENCES.map((value) => ({ id: value, label: t(`audience.${value}`) }))} isRequired />
          <TextField id={id} label={t('update')} value={body} onChange={setBody} multiline maxLength={4000} dir="auto" description={t(`audienceHelp.${audience}`)} error={fieldErrorsOf(action.error)['body']} />
          <Button type="submit" variant="primary" isDisabled={body.trim() === '' || action.busy}>
            {t('postUpdate')}
          </Button>
        </form>
      ) : null}
    </Panel>
  );
}

/** MR-6 quotes and the landlord approval route. */
function QuotesTab({ record, narrow, onAdd, onApproval, onDecision }: { record: WorkOrderDto; narrow: boolean; onAdd: () => void; onApproval: () => void; onDecision: () => void }) {
  const t = useTranslations('maintenance');
  const format = useFormat();
  const { readOnly } = useSession();
  const quotes = useWorkOrderQuotes(record.id);
  const action = useAction();
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const editable = record.canAssign && !readOnly && !narrow && ['reported', 'assigned', 'awaiting_approval'].includes(record.status);
  const final = record.status === 'closed' || record.status === 'cancelled';
  return (
    <Panel title={t('tab.quotes')} actions={editable ? <Button onPress={onAdd}>{t('addQuote')}</Button> : undefined}>
      <FormProblem error={action.error} fields={{}} />
      {quotes.isPending ? <Skeleton /> : quotes.isError ? <ErrorNotice error={quotes.error} onRetry={() => void quotes.refetch()} /> : quotes.data.length === 0 ? <p>{t('noQuotes')}</p> : null}
      {(quotes.data ?? []).length > 0 ? (
        <div className={styles.tableWrap} role="region" aria-label={t('tab.quotes')} tabIndex={0}>
          <table className={styles.table}>
            <caption className="ep-visually-hidden">{t('tab.quotes')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('supplier')}</th>
                <th scope="col">{t('quoteAmount')}</th>
                <th scope="col">{t('tax')}</th>
                <th scope="col">{t('total')}</th>
                <th scope="col">{t('validUntil')}</th>
                <th scope="col">{t('quoteDocument')}</th>
                <th scope="col">{t('statusLabel')}</th>
                {editable ? <th scope="col">{t('actions')}</th> : null}
              </tr>
            </thead>
            <tbody>
              {quotes.data!.map((quote) => (
                <tr key={quote.id}>
                  <td>
                    <bdi dir="auto">{quote.supplier.name}</bdi>
                  </td>
                  <td>
                    <MoneyText money={quote.amount} />
                  </td>
                  <td>
                    <MoneyText money={quote.tax} />
                  </td>
                  <td>
                    <MoneyText money={quote.total} />
                  </td>
                  <td>{quote.validUntil ? format.date(quote.validUntil) : '—'}</td>
                  <td>{quote.document ? <Button size="small" onPress={() => void openDocument(quote.document!.id)}>{quote.document.name}</Button> : '—'}</td>
                  <td>{t(`quoteStatus.${quote.status}`)}</td>
                  {editable ? (
                    <td>
                      {quote.status === 'submitted' || quote.status === 'requested' ? (
                        <>
                          <Button size="small" onPress={() => void action.run(() => bff(`work-orders/${record.id}/quotes/${quote.id}/accept`, { method: 'POST', body: {} }), t('quoteAccepted'))} aria-label={t('acceptQuoteNamed', { supplier: quote.supplier.name })}>
                            {t('accept')}
                          </Button>{' '}
                          <Button size="small" variant="danger" onPress={() => setRejecting(quote.id)} aria-label={t('rejectQuoteNamed', { supplier: quote.supplier.name })}>
                            {t('reject')}
                          </Button>
                        </>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <h3>{t('landlordApproval')}</h3>
      <p>
        <ApprovalText approval={record.approval} />
      </p>
      {record.approval.reason === 'no-agreement' ? <p>{t('noApprovalRoute')}</p> : null}
      {!readOnly && !narrow && record.canAssign && record.approval.required && record.approval.status !== 'pending' && !record.approval.cleared && !final ? <Button onPress={onApproval}>{t('sendForApprovalTo', { name: record.approval.landlord?.name ?? t('theLandlord') })}</Button> : null}{' '}
      {!readOnly && !narrow && record.canRecordDecision ? <Button onPress={onDecision}>{t('recordDecision')}</Button> : null}
      {rejecting ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => (open ? undefined : setRejecting(null))}
          title={t('rejectQuote')}
          consequence={t('rejectQuoteConsequence')}
          confirmLabel={t('reject')}
          danger
          busy={action.busy}
          onConfirm={() => void action.run(() => bff(`work-orders/${record.id}/quotes/${rejecting}/reject`, { method: 'POST', body: reason.trim() ? { reason: reason.trim() } : {} }), t('quoteRejected'), () => setRejecting(null))}
        >
          <TextField label={t('reason')} value={reason} onChange={setReason} multiline maxLength={1000} dir="auto" />
        </ConfirmDialog>
      ) : null}
    </Panel>
  );
}

/** Work: assignments (who did it, overrides), time, labour and materials. */
function WorkTab({ record, onLog }: { record: WorkOrderDto; onLog: () => void }) {
  const t = useTranslations('maintenance');
  const format = useFormat();
  const { readOnly } = useSession();
  const logs = useWorkOrderLogs(record.id);
  const assignments = useWorkOrderAssignments(record.id);
  const canLog = record.canUpdate && !readOnly && (record.status === 'in_progress' || record.status === 'on_hold');
  return (
    <>
      <Panel title={t('assignments')}>
        {assignments.isPending ? <Skeleton /> : assignments.isError ? <ErrorNotice error={assignments.error} /> : assignments.data.length === 0 ? <p>{t('noAssignments')}</p> : null}
        <ol className={styles.timeline}>
          {(assignments.data ?? []).map((assignment) => (
            <li key={assignment.id}>
              <bdi dir="auto">{assignment.assignee.name}</bdi> · {t(`assignmentKind.${assignment.kind}`)} · {t(`assignmentStatus.${assignment.status}`)} · {format.dateTime(assignment.assignedAt, record.timezone)}
              {assignment.insuranceOverride ? (
                <p className={styles.meta}>
                  {t('insuranceOverride')}: <bdi dir="auto">{assignment.insuranceOverride.reason}</bdi> · <bdi dir="auto">{assignment.insuranceOverride.by.name}</bdi>
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      </Panel>
      <Panel title={t('workLogs')} actions={canLog ? <Button onPress={onLog}>{t('recordWork')}</Button> : undefined}>
        {logs.isPending ? <Skeleton /> : logs.isError ? <ErrorNotice error={logs.error} /> : logs.data.length === 0 ? <p>{t('noWork')}</p> : null}
        <ol className={styles.timeline}>
          {(logs.data ?? []).map((log) => (
            <li key={log.id}>
              <p className={styles.meta}>
                {format.dateTime(log.createdAt, record.timezone)}
                {log.recordedBy ? (
                  <>
                    {' · '}
                    <bdi dir="auto">{log.recordedBy.name}</bdi>
                  </>
                ) : null}
              </p>
              <p>
                {log.labourMinutes !== null ? t('minutesLogged', { minutes: log.labourMinutes }) : null}
                {log.labourCost ? (
                  <>
                    {' · '}
                    {t('labourCost')} <MoneyText money={log.labourCost} />
                  </>
                ) : null}
                {log.cost ? (
                  <>
                    {' · '}
                    {t('total')} <MoneyText money={log.cost} />
                  </>
                ) : null}
              </p>
              {log.materials.length > 0 ? (
                <ul>
                  {log.materials.map((material, index) => (
                    <li key={index}>
                      <bdi dir="auto">{material.description}</bdi> × <span className="ep-num">{material.quantity}</span> · <MoneyText money={material.total} />
                    </li>
                  ))}
                </ul>
              ) : null}
              {log.notes ? (
                <p>
                  <bdi dir="auto">{log.notes}</bdi>
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      </Panel>
    </>
  );
}

/** Photos with their stage and caption (W8-S1); captions are the alt text, else "Photo n of …" (§10). Removable while the work is open. */
function PhotosTab({ record, onAdd }: { record: WorkOrderDto; onAdd: () => void }) {
  const t = useTranslations('maintenance');
  const format = useFormat();
  const { readOnly } = useSession();
  const photos = useWorkOrderPhotos(record.id);
  const action = useAction();
  const open = !['completed', 'closed', 'cancelled'].includes(record.status);
  const canAdd = record.canUpdate && !readOnly && record.status !== 'closed' && record.status !== 'cancelled';
  return (
    <Panel title={t('tab.photos')} actions={canAdd ? <Button onPress={onAdd} aria-label={t('addPhotoFor', { reference: record.reference })}>{t('addPhoto')}</Button> : undefined}>
      <FormProblem error={action.error} fields={{}} />
      {record.photosRequired ? <p>{t('photosRequiredHere')}</p> : null}
      {photos.isPending ? <Skeleton /> : photos.isError ? <ErrorNotice error={photos.error} /> : photos.data.length === 0 ? <p>{t('noPhotos')}</p> : null}
      <ul className={styles.photos}>
        {(photos.data ?? []).map((photo, index) => (
          <li key={photo.document.id}>
            <Button onPress={() => void openDocument(photo.document.id)} aria-label={photo.caption ?? t('photoNumber', { number: index + 1, reference: record.reference })}>
              {t(`stage.${photo.stage}`)} · {photo.caption ? <bdi dir="auto">{photo.caption}</bdi> : t('photoNumber', { number: index + 1, reference: record.reference })}
            </Button>
            <p className={styles.meta}>
              {format.dateTime(photo.createdAt, record.timezone)}
              {photo.addedBy ? (
                <>
                  {' · '}
                  <bdi dir="auto">{photo.addedBy.name}</bdi>
                </>
              ) : null}
            </p>
            {open && record.canUpdate && !readOnly ? (
              <Button size="small" variant="danger" onPress={() => void action.run(() => bff(`work-orders/${record.id}/photos/${photo.document.id}`, { method: 'DELETE' }), t('photoRemoved'))} aria-label={t('removePhotoNamed', { number: index + 1 })}>
                {t('removePhoto')}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function HistoryTab({ record }: { record: WorkOrderDto }) {
  const t = useTranslations('maintenance');
  const format = useFormat();
  const history = useWorkOrderHistory(record.id);
  return (
    <Panel title={t('tab.history')}>
      {history.isPending ? <Skeleton /> : history.isError ? <ErrorNotice error={history.error} onRetry={() => void history.refetch()} /> : null}
      <ol className={styles.timeline}>
        {(history.data ?? []).map((entry, index) => (
          <li key={index}>
            <p className={styles.meta}>
              {format.dateTime(entry.changedAt, record.timezone)}
              {entry.changedBy ? (
                <>
                  {' · '}
                  <bdi dir="auto">{entry.changedBy.name}</bdi>
                </>
              ) : null}
            </p>
            <p>
              {entry.fromStatus ? (
                <>
                  <StatusText status={entry.fromStatus} /> →{' '}
                </>
              ) : null}
              <StatusText status={entry.toStatus} />
              {entry.note ? (
                <>
                  {' — '}
                  <bdi dir="auto">{entry.note}</bdi>
                </>
              ) : null}
            </p>
          </li>
        ))}
      </ol>
    </Panel>
  );
}
