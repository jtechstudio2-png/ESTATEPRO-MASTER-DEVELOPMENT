'use client';

import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import { Ltr } from '@/components/crm/labels';
import { useAction } from '@/components/sales/use-sales';
import { useSession } from '@/components/session';
import { hasMaintenance } from '@/components/shell/navigation';
import { Button, LinkButton } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { ConfirmDialog } from '@/components/ui/dialog';
import { EmptyState, ErrorNotice, Notice, RefreshBar, Skeleton, StatusLabel } from '@/components/ui/feedback';
import { Checkbox, SelectField, TextField } from '@/components/ui/fields';
import { FormProblem, fieldErrorsOf } from '@/components/ui/form-problem';
import { Facts, Page, PageHeader, Panel } from '@/components/ui/layout';
import { type Chip, FilterBar, FilterSelect, LoadMore, SortSelect } from '@/components/ui/list-controls';
import { type PickedMember, PeoplePicker } from '@/components/ui/people-picker';
import type { InspectionDto, InspectionItemDto, InspectionItemInput, InspectionSummaryDto, LeaseDto } from '@/lib/api-schema';
import { bff } from '@/lib/bff';
import { useDocumentTitle } from '@/lib/hooks/document-title';
import { useFormat } from '@/lib/hooks/format';
import { useListParams } from '@/lib/hooks/list-params';
import { usePagedList } from '@/lib/hooks/paged-list';
import { zonedToInstant } from '@/lib/time';

import { DocumentsPanel } from './documents';
import { DocumentUploader, openDocument, type PickedUnit, UnitPicker } from './fields';
import { INSPECTION_STATUSES, INSPECTION_TYPES, InspectionStatusLabel } from './labels';
import styles from './lettings.module.css';
import { useInspection } from './use-lettings';

type InspectionType = InspectionDto['inspectionType'];
type Condition = NonNullable<InspectionItemDto['conditionCode']>;
type Cleanliness = NonNullable<InspectionItemDto['cleanliness']>;
type Overall = NonNullable<InspectionDto['overallCondition']>;

const CONDITIONS: readonly Condition[] = ['new', 'good', 'fair', 'poor', 'damaged', 'missing', 'not_applicable'];
const CLEANLINESS: readonly Cleanliness[] = ['clean', 'acceptable', 'dirty'];
const OVERALL: readonly Overall[] = ['excellent', 'good', 'fair', 'poor'];
const SORTS = ['-scheduledAt', 'scheduledAt', '-completedAt'] as const;
/** The API's limit on items per inspection (MAX_INSPECTION_ITEMS). */
const MAX_ITEMS = 300;
/** Conditions worse at move-out than at move-in are flagged (IN-2 comparison). */
const RANK: Record<Condition, number> = { new: 0, good: 1, fair: 2, poor: 3, damaged: 4, missing: 5, not_applicable: -1 };

export function worseThanMoveIn(now: Condition | null, moveIn: Condition | null): boolean {
  if (!now || !moveIn || RANK[now] < 0 || RANK[moveIn] < 0) return false;
  return RANK[now] > RANK[moveIn];
}

/**
 * IN-1 inspections list (`inspection.view`, in scope), and the Inspections
 * tab of a lease with the lease fixed.
 */
export function InspectionList({ lease }: { lease?: LeaseDto }) {
  const t = useTranslations('lettings');
  const list = useTranslations('list');
  const format = useFormat();
  const { can, readOnly } = useSession();
  const params = useListParams();
  const [scheduling, setScheduling] = useState(false);
  const embedded = lease !== undefined;
  const sort = params.get('sort') ?? '-scheduledAt';
  const query = new URLSearchParams(embedded ? '' : params.apiQuery);
  if (lease) query.set('filter[leaseId]', lease.id);
  if (!query.has('sort')) query.set('sort', embedded ? '-scheduledAt' : sort);
  const result = usePagedList<InspectionSummaryDto>('inspections', query, { limit: embedded ? 10 : 25 });

  const chips: Chip[] = [];
  if (!embedded) {
    const status = params.get('filter[status]');
    if (status) chips.push({ key: 'status', label: `${t('status')}: ${t(`inspectionStatus.${status as 'scheduled'}`)}`, onRemove: () => params.set({ 'filter[status]': null }) });
    const type = params.get('filter[inspectionType]');
    if (type) chips.push({ key: 'type', label: `${t('inspectionType')}: ${t(`inspectionTypeName.${type as 'move_in'}`)}`, onRemove: () => params.set({ 'filter[inspectionType]': null }) });
  }
  const canSchedule = can('inspection.manage') && !readOnly;
  const scheduleButton = canSchedule ? <Button onPress={() => setScheduling(true)}>{t('scheduleInspection')}</Button> : undefined;

  const body = result.isPending ? (
    <div role="status" aria-busy="true" aria-label={t('inspectionsTitle')}>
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
      <EmptyState headingLevel={embedded ? 3 : 2} title={t('noInspections')}>
        {t('noInspectionsDetail')}
      </EmptyState>
    )
  ) : (
    <DataTable
      caption={t('inspectionsTitle')}
      rows={result.rows}
      rowKey={(row) => row.id}
      {...(embedded ? {} : { sortNote: list('sortedBy', { sort: t(`inspectionSort.${sort as (typeof SORTS)[number]}`) }) })}
      identifier={{
        header: t('inspection'),
        href: (row) => `/inspections/${row.id}`,
        label: (row) => <Ltr>{row.reference}</Ltr>,
        secondary: (row) => t(`inspectionTypeName.${row.inspectionType}`),
      }}
      status={{ header: t('status'), cell: (row) => <InspectionStatusLabel status={row.status} /> }}
      columns={[
        ...(embedded
          ? []
          : [
              {
                key: 'where',
                header: t('property'),
                onCard: true,
                cell: (row: InspectionSummaryDto) => (
                  <span>
                    {row.unit ? (
                      <>
                        <bdi dir="auto">{row.unit.name}</bdi>,{' '}
                      </>
                    ) : null}
                    <bdi dir="auto">{row.property.name}</bdi>
                  </span>
                ),
              },
            ]),
        { key: 'when', header: t('scheduledAt'), onCard: true, cell: (row: InspectionSummaryDto) => (row.completedAt ? t('completedOn', { date: format.date(row.completedAt) }) : row.scheduledAt ? format.dateTime(row.scheduledAt) : '—') },
        { key: 'inspector', header: t('inspector'), cell: (row: InspectionSummaryDto) => (row.inspector ? <bdi dir="auto">{row.inspector.name}</bdi> : t('unassigned')) },
        { key: 'overall', header: t('overallCondition'), cell: (row: InspectionSummaryDto) => (row.overallCondition ? t(`overall.${row.overallCondition}`) : '—') },
      ]}
      footer={<LoadMore hasMore={result.hasNextPage} loading={result.isFetchingNextPage} onLoad={result.loadMore} shown={result.rows.length} />}
    />
  );

  const dialog = scheduling ? <ScheduleDialog lease={lease} onClose={() => setScheduling(false)} /> : null;
  if (embedded) {
    return (
      <Panel title={t('inspectionsTitle')} actions={scheduleButton}>
        <RefreshBar active={result.isFetching && !result.isPending} />
        {body}
        {dialog}
      </Panel>
    );
  }
  return (
    <Page>
      <PageHeader title={t('inspectionsTitle')} actions={scheduleButton} />
      <FilterBar chips={chips} onClearAll={() => params.clear(['sort'])}>
        <FilterSelect label={t('status')} value={params.get('filter[status]')} onChange={(value) => params.set({ 'filter[status]': value })} options={INSPECTION_STATUSES.map((id) => ({ id, label: t(`inspectionStatus.${id}`) }))} />
        <FilterSelect label={t('inspectionType')} value={params.get('filter[inspectionType]')} onChange={(value) => params.set({ 'filter[inspectionType]': value })} options={INSPECTION_TYPES.map((id) => ({ id, label: t(`inspectionTypeName.${id}`) }))} />
        <SortSelect value={sort} onChange={(value) => params.set({ sort: value })} options={SORTS.map((id) => ({ id, label: t(`inspectionSort.${id}`) }))} />
      </FilterBar>
      <RefreshBar active={result.isFetching && !result.isPending} />
      {body}
      {dialog}
    </Page>
  );
}

function ScheduleDialog({ lease, onClose }: { lease: LeaseDto | undefined; onClose: () => void }) {
  const t = useTranslations('lettings');
  const { session } = useSession();
  const action = useAction();
  const [type, setType] = useState<InspectionType>(lease ? (lease.status === 'notice_given' || lease.status === 'ended' ? 'move_out' : lease.moveInDate ? 'periodic' : 'move_in') : 'periodic');
  const [unit, setUnit] = useState<PickedUnit | null>(null);
  const [when, setWhen] = useState('');
  const [inspector, setInspector] = useState<PickedMember | null>(null);
  const ids = { when: useId() };
  const scheduledAt = when ? zonedToInstant(when, session.timezone) : null;
  const errors = fieldErrorsOf(action.error);
  const propertyId = lease ? lease.property.id : unit?.property.id;
  const unitId = lease ? lease.unit.id : unit?.unit.id;
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('scheduleInspection')}
      consequence={t('scheduleConsequence')}
      confirmLabel={t('scheduleInspection')}
      busy={action.busy}
      canConfirm={propertyId !== undefined && scheduledAt !== null}
      onConfirm={() =>
        void action.run(
          () =>
            bff<InspectionDto>('inspections', {
              method: 'POST',
              body: {
                propertyId: propertyId!,
                ...(unitId ? { unitId } : {}),
                ...(lease ? { leaseId: lease.id } : {}),
                inspectionType: type,
                scheduledAt: scheduledAt!,
                ...(inspector ? { inspectorMembershipId: inspector.membershipId } : {}),
              },
            }),
          t('inspectionScheduled'),
          (created) => window.location.assign(`/inspections/${created.id}`),
        )
      }
    >
      <FormProblem error={action.error} fields={{ scheduledAt: { label: t('scheduledAt'), id: ids.when } }} />
      {lease ? (
        <p>
          <bdi dir="auto">{lease.unit.name}</bdi>, <bdi dir="auto">{lease.property.name}</bdi> · <Ltr>{lease.reference}</Ltr>
        </p>
      ) : (
        <UnitPicker value={unit} onChange={setUnit} error={errors['propertyId'] ?? errors['unitId']} />
      )}
      <SelectField label={t('inspectionType')} value={type} onChange={(value) => setType(value as InspectionType)} options={INSPECTION_TYPES.map((id) => ({ id, label: t(`inspectionTypeName.${id}`) }))} isRequired error={errors['inspectionType'] ?? errors['leaseId']} />
      <TextField id={ids.when} label={t('scheduledAt')} type="datetime-local" value={when} onChange={setWhen} isRequired description={t('inZone', { zone: session.timezone })} error={errors['scheduledAt']} />
      <PeoplePicker label={t('inspector')} value={inspector} onChange={setInspector} permission="inspection.manage" description={t('inspectorHelp')} />
      <p className={styles.meta}>{t('itemsFromLast')}</p>
    </ConfirmDialog>
  );
}

type Draft = InspectionItemInput & { key: string };

function toDraft(item: InspectionItemDto): Draft {
  return { key: item.id, id: item.id, area: item.area, item: item.item, conditionCode: item.conditionCode, cleanliness: item.cleanliness, notes: item.notes, actionRequired: item.actionRequired };
}

/**
 * IN-2 inspection record: start, record each item (condition, cleanliness,
 * notes and photos, compared with move-in), complete, then the tenant's
 * acknowledgement. Photos link only once their scan is clean (P7-D5).
 */
export function InspectionRecord({ id }: { id: string }) {
  const t = useTranslations('lettings');
  const format = useFormat();
  const { can, readOnly } = useSession();
  const inspection = useInspection(id);
  const action = useAction();
  const [dialog, setDialog] = useState<'start' | 'complete' | 'acknowledge' | 'cancel' | 'overall' | null>(null);
  useDocumentTitle(inspection.data ? `${inspection.data.reference} · ${t('inspectionsTitle')}` : t('inspectionsTitle'));
  if (inspection.isPending) {
    return (
      <Page>
        <Skeleton />
        <Skeleton />
      </Page>
    );
  }
  if (inspection.isError) {
    return (
      <Page>
        <ErrorNotice error={inspection.error} onRetry={() => void inspection.refetch()} />
      </Page>
    );
  }
  const record = inspection.data;
  const manage = can('inspection.manage') && !readOnly;
  const close = () => setDialog(null);
  const open = record.status === 'scheduled' || record.status === 'in_progress';

  return (
    <Page>
      <PageHeader
        title={<Ltr>{record.reference}</Ltr>}
        back={{ href: '/inspections', label: t('inspectionsTitle') }}
        subtitle={
          <>
            {t(`inspectionTypeName.${record.inspectionType}`)} · <InspectionStatusLabel status={record.status} />
          </>
        }
        actions={
          <>
            {manage && record.canEdit && record.status === 'scheduled' ? (
              <Button variant="primary" onPress={() => setDialog('start')}>
                {t('startInspection')}
              </Button>
            ) : null}
            {manage && record.canEdit && record.status === 'in_progress' ? (
              <Button variant="primary" onPress={() => setDialog('complete')}>
                {t('completeInspection')}
              </Button>
            ) : null}
            {manage && record.status === 'completed' && record.lease && !record.tenantSignedAt ? <Button onPress={() => setDialog('acknowledge')}>{t('recordAcknowledgement')}</Button> : null}
            {record.status === 'completed' ? <LinkButton href={`/inspections/${record.id}/print`}>{t('printReport')}</LinkButton> : null}
            {manage && record.canEdit && open ? (
              <Button variant="danger" onPress={() => setDialog('cancel')}>
                {t('cancelInspection')}
              </Button>
            ) : null}
          </>
        }
      />
      {record.cancelledReason ? <Notice tone="neutral" title={t('cancelledBecause')}>{<bdi dir="auto">{record.cancelledReason}</bdi>}</Notice> : null}
      <Panel title={t('details')}>
        <Facts
          items={[
            { label: t('property'), value: <bdi dir="auto">{record.property.name}</bdi> },
            record.unit ? { label: t('unit'), value: <bdi dir="auto">{record.unit.name}</bdi> } : null,
            record.lease ? { label: t('lease'), value: <NextLink href={`/leases/${record.lease.id}?tab=inspections`}>{record.lease.name}</NextLink> } : null,
            { label: t('scheduledAt'), value: record.scheduledAt ? format.dateTime(record.scheduledAt) : '—' },
            record.startedAt ? { label: t('startedAt'), value: format.dateTime(record.startedAt) } : null,
            record.completedAt ? { label: t('completedAt'), value: format.dateTime(record.completedAt) } : null,
            { label: t('inspector'), value: record.inspector ? <bdi dir="auto">{record.inspector.name}</bdi> : t('unassigned') },
            record.moveIn ? { label: t('comparedWith'), value: <NextLink href={`/inspections/${record.moveIn.id}`}>{record.moveIn.name}</NextLink> } : null,
            record.tenantSignedAt ? { label: t('tenantAcknowledged'), value: format.dateTime(record.tenantSignedAt) } : null,
            record.reportDocument ? { label: t('report'), value: <Button size="small" onPress={() => void openDocument(record.reportDocument!.id)}>{record.reportDocument.name}</Button> } : null,
          ]}
        />
        {manage && record.canEdit && record.status === 'scheduled' ? <RescheduleForm record={record} /> : null}
      </Panel>
      <Panel title={t('overallCondition')} actions={manage && record.canEdit && open ? <Button onPress={() => setDialog('overall')}>{t('edit')}</Button> : undefined}>
        <p>{record.overallCondition ? t(`overall.${record.overallCondition}`) : t('notRecorded')}</p>
        {record.summary ? (
          <p>
            <bdi dir="auto">{record.summary}</bdi>
          </p>
        ) : null}
      </Panel>
      <ItemsPanel record={record} editable={manage && record.canEdit && open} />
      <DocumentsPanel owner="inspections" id={record.id} entityType="inspection" documentTypeCode="inspection_report" canUpload={manage && record.canEdit} />
      {action.error ? <ErrorNotice error={action.error} /> : null}
      {dialog === 'start' ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(value) => (value ? undefined : close())}
          title={t('startInspection')}
          consequence={t('startConsequence')}
          confirmLabel={t('startInspection')}
          busy={action.busy}
          onConfirm={() => void action.run(() => bff(`inspections/${record.id}`, { method: 'PATCH', version: record.version, body: { action: 'start' } }), t('inspectionStarted'), close)}
        >
          <FormProblem error={action.error} fields={{}} />
        </ConfirmDialog>
      ) : null}
      {dialog === 'overall' ? <OverallDialog record={record} onClose={close} /> : null}
      {dialog === 'complete' ? <CompleteDialog record={record} onClose={close} /> : null}
      {dialog === 'acknowledge' ? <AcknowledgeDialog record={record} onClose={close} /> : null}
      {dialog === 'cancel' ? <CancelInspectionDialog record={record} onClose={close} /> : null}
    </Page>
  );
}

function RescheduleForm({ record }: { record: InspectionDto }) {
  const t = useTranslations('lettings');
  const { session } = useSession();
  const action = useAction();
  const [editing, setEditing] = useState(false);
  const [when, setWhen] = useState('');
  const [inspector, setInspector] = useState<PickedMember | null>(record.inspector ? { membershipId: record.inspector.id, displayName: record.inspector.name } : null);
  if (!editing) return <Button onPress={() => setEditing(true)}>{t('reschedule')}</Button>;
  const scheduledAt = when ? zonedToInstant(when, session.timezone) : null;
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : setEditing(false))}
      title={t('reschedule')}
      consequence={t('rescheduleConsequence')}
      confirmLabel={t('save')}
      busy={action.busy}
      canConfirm={when === '' || scheduledAt !== null}
      onConfirm={() =>
        void action.run(
          () => bff(`inspections/${record.id}`, { method: 'PATCH', version: record.version, body: { ...(scheduledAt ? { scheduledAt } : {}), inspectorMembershipId: inspector?.membershipId ?? null } }),
          t('inspectionUpdated'),
          () => setEditing(false),
        )
      }
    >
      <FormProblem error={action.error} fields={{}} />
      <TextField label={t('newTime')} type="datetime-local" value={when} onChange={setWhen} description={t('inZone', { zone: session.timezone })} error={fieldErrorsOf(action.error)['scheduledAt']} />
      <PeoplePicker label={t('inspector')} value={inspector} onChange={setInspector} permission="inspection.manage" error={fieldErrorsOf(action.error)['inspectorMembershipId']} />
    </ConfirmDialog>
  );
}

function OverallDialog({ record, onClose }: { record: InspectionDto; onClose: () => void }) {
  const t = useTranslations('lettings');
  const action = useAction();
  const [overall, setOverall] = useState<Overall | null>(record.overallCondition);
  const [summary, setSummary] = useState(record.summary ?? '');
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('overallCondition')}
      consequence={t('overallConsequence')}
      confirmLabel={t('save')}
      busy={action.busy}
      onConfirm={() => void action.run(() => bff(`inspections/${record.id}`, { method: 'PATCH', version: record.version, body: { overallCondition: overall, summary: summary.trim() || null } }), t('inspectionUpdated'), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
      <SelectField label={t('overallCondition')} value={overall} onChange={(value) => setOverall(value as Overall)} options={OVERALL.map((id) => ({ id, label: t(`overall.${id}`) }))} placeholder={t('choose')} />
      <TextField label={t('summary')} value={summary} onChange={setSummary} multiline maxLength={4000} dir="auto" description={t('noIdNumbers')} />
    </ConfirmDialog>
  );
}

function ItemsPanel({ record, editable }: { record: InspectionDto; editable: boolean }) {
  const t = useTranslations('lettings');
  const { can, grant, readOnly } = useSession();
  // X-I4: staff who report maintenance create a work order from a poor, damaged or missing item.
  const canCreateWorkOrder = can('maintenance.create') && hasMaintenance(grant) && !readOnly;
  const action = useAction();
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [photoFor, setPhotoFor] = useState<InspectionItemDto | null>(null);
  const editing = drafts !== null;
  const rows = drafts ?? record.items.map(toDraft);
  const update = (key: string, change: Partial<Draft>) => setDrafts(rows.map((row) => (row.key === key ? { ...row, ...change } : row)));
  const invalid = rows.some((row) => row.area.trim() === '' || row.item.trim() === '');
  const save = () =>
    void action.run(
      () =>
        bff(`inspections/${record.id}/items`, {
          method: 'PUT',
          version: record.version,
          body: {
            items: rows.map(({ key: _key, ...row }) => ({
              ...(row.id ? { id: row.id } : {}),
              area: row.area.trim(),
              item: row.item.trim(),
              conditionCode: row.conditionCode ?? null,
              cleanliness: row.cleanliness ?? null,
              notes: row.notes?.trim() || null,
              actionRequired: row.actionRequired ?? false,
            })),
          },
        }),
      t('itemsSaved'),
      () => setDrafts(null),
    );

  return (
    <Panel
      title={t('items', { count: record.items.length })}
      actions={
        editable ? (
          editing ? (
            <>
              <Button variant="primary" onPress={save} isDisabled={action.busy || invalid}>
                {t('saveItems')}
              </Button>
              <Button onPress={() => setDrafts(null)}>{t('discard')}</Button>
            </>
          ) : (
            <Button onPress={() => setDrafts(record.items.map(toDraft))}>{t('editItems')}</Button>
          )
        ) : undefined
      }
    >
      <FormProblem error={action.error} fields={{}} />
      {record.pendingPhotos > 0 ? <Notice tone="info" title={t('photosScanning', { count: record.pendingPhotos })} /> : null}
      {rows.length === 0 ? <p>{t('noItems')}</p> : null}
      {editing ? (
        <ol className={styles.list}>
          {rows.map((row, index) => (
            <li key={row.key}>
              <fieldset className={styles.choice}>
                <legend>{t('itemNumber', { number: index + 1 })}</legend>
                <TextField label={t('area')} value={row.area} onChange={(value) => update(row.key, { area: value })} isRequired maxLength={100} dir="auto" />
                <TextField label={t('itemName')} value={row.item} onChange={(value) => update(row.key, { item: value })} isRequired maxLength={100} dir="auto" />
                <SelectField label={t('condition')} value={row.conditionCode ?? null} onChange={(value) => update(row.key, { conditionCode: value as Condition })} options={CONDITIONS.map((id) => ({ id, label: t(`conditionName.${id}`) }))} placeholder={t('choose')} />
                <SelectField label={t('cleanliness')} value={row.cleanliness ?? null} onChange={(value) => update(row.key, { cleanliness: value as Cleanliness })} options={CLEANLINESS.map((id) => ({ id, label: t(`cleanlinessName.${id}`) }))} placeholder={t('choose')} />
                <TextField label={t('notes')} value={row.notes ?? ''} onChange={(value) => update(row.key, { notes: value })} multiline maxLength={2000} dir="auto" description={t('noIdNumbers')} />
                <Checkbox isSelected={row.actionRequired ?? false} onChange={(value) => update(row.key, { actionRequired: value })}>
                  {t('actionRequired')}
                </Checkbox>
                <Button size="small" variant="danger" onPress={() => setDrafts(rows.filter((other) => other.key !== row.key))}>
                  {t('removeItem')}
                </Button>
              </fieldset>
            </li>
          ))}
        </ol>
      ) : (
        <ItemTable record={record} onPhoto={editable ? setPhotoFor : undefined} workOrders={canCreateWorkOrder} />
      )}
      {editing && rows.length < MAX_ITEMS ? (
        <Button onPress={() => setDrafts([...rows, { key: `new-${rows.length}-${Date.now()}`, area: rows.at(-1)?.area ?? '', item: '', actionRequired: false }])}>{t('addItem')}</Button>
      ) : null}
      {photoFor ? <PhotoDialog record={record} item={photoFor} onClose={() => setPhotoFor(null)} /> : null}
    </Panel>
  );
}

/** The items as recorded; with a move-in to compare, worse conditions are flagged. Used on screen and in the printed report. */
function ItemTable({ record, onPhoto, workOrders = false }: { record: InspectionDto; onPhoto?: ((item: InspectionItemDto) => void) | undefined; workOrders?: boolean }) {
  const t = useTranslations('lettings');
  const maintenance = useTranslations('maintenance');
  const compare = record.moveIn !== null;
  if (record.items.length === 0) return null;
  return (
    <div className={styles.tableWrap} role="region" aria-label={t('items', { count: record.items.length })} tabIndex={0}>
      <table className={styles.money}>
        <caption className="ep-visually-hidden">{t('items', { count: record.items.length })}</caption>
        <thead>
          <tr>
            <th scope="col">{t('area')}</th>
            <th scope="col">{t('itemName')}</th>
            {compare ? <th scope="col">{t('atMoveIn')}</th> : null}
            <th scope="col">{t('condition')}</th>
            <th scope="col">{t('cleanliness')}</th>
            <th scope="col">{t('notes')}</th>
            <th scope="col">{t('photos')}</th>
          </tr>
        </thead>
        <tbody>
          {record.items.map((item) => {
            const worse = worseThanMoveIn(item.conditionCode, item.moveInCondition);
            return (
              <tr key={item.id}>
                <td>
                  <bdi dir="auto">{item.area}</bdi>
                </td>
                <th scope="row">
                  <bdi dir="auto">{item.item}</bdi>
                  {item.actionRequired ? (
                    <>
                      {' '}
                      <StatusLabel tone="warning">{t('actionRequired')}</StatusLabel>
                    </>
                  ) : null}
                  {workOrders && (item.actionRequired || item.conditionCode === 'poor' || item.conditionCode === 'damaged' || item.conditionCode === 'missing') ? (
                    <>
                      {' '}
                      <NextLink href={`/work-orders/new?inspectionId=${record.id}&itemId=${item.id}`} aria-label={maintenance('createWorkOrderFor', { item: `${item.area} · ${item.item}` })}>
                        {maintenance('createWorkOrder')}
                      </NextLink>
                    </>
                  ) : null}
                </th>
                {compare ? <td>{item.moveInCondition ? t(`conditionName.${item.moveInCondition}`) : '—'}</td> : null}
                <td>
                  {item.conditionCode ? t(`conditionName.${item.conditionCode}`) : <span className={styles.muted}>{t('notRecorded')}</span>}
                  {worse ? (
                    <>
                      {' '}
                      <StatusLabel tone="danger" icon="⚠">
                        {t('worseThanMoveIn')}
                      </StatusLabel>
                    </>
                  ) : null}
                </td>
                <td>{item.cleanliness ? t(`cleanlinessName.${item.cleanliness}`) : '—'}</td>
                <td>{item.notes ? <bdi dir="auto">{item.notes}</bdi> : '—'}</td>
                <td>
                  <ul className={styles.photos}>
                    {item.photos.map((photo) => (
                      <li key={photo.document.id}>
                        {photo.scanStatus === 'clean' ? (
                          <Button size="small" onPress={() => void openDocument(photo.document.id)}>
                            {photo.caption ?? photo.document.name}
                          </Button>
                        ) : (
                          <span className={styles.muted}>{t(`scanStatus.${photo.scanStatus}`)}</span>
                        )}
                        {onPhoto ? <RemovePhotoButton record={record} item={item} documentId={photo.document.id} /> : null}
                      </li>
                    ))}
                  </ul>
                  {onPhoto ? (
                    <Button size="small" onPress={() => onPhoto(item)}>
                      {t('addPhoto')}
                    </Button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function RemovePhotoButton({ record, item, documentId }: { record: InspectionDto; item: InspectionItemDto; documentId: string }) {
  const t = useTranslations('lettings');
  const action = useAction();
  return (
    <Button
      size="small"
      isDisabled={action.busy}
      onPress={() => void action.run(() => bff(`inspections/${record.id}/items/${item.id}/photos/${documentId}`, { method: 'DELETE', version: record.version }), t('photoRemoved'))}
    >
      <span aria-hidden="true">×</span>
      <span className="ep-visually-hidden">{t('removePhotoOf', { item: item.item })}</span>
    </Button>
  );
}

function PhotoDialog({ record, item, onClose }: { record: InspectionDto; item: InspectionItemDto; onClose: () => void }) {
  const t = useTranslations('lettings');
  const action = useAction();
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('addPhotoTo', { item: item.item })}
      consequence={t('photoConsequence')}
      confirmLabel={t('addPhoto')}
      busy={action.busy}
      canConfirm={documentId !== null}
      onConfirm={() =>
        void action.run(
          () => bff(`inspections/${record.id}/items/${item.id}/photos`, { method: 'POST', version: record.version, body: { documentId: documentId!, ...(caption.trim() ? { caption: caption.trim() } : {}) } }),
          t('photoAdded'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} fields={{}} />
      <DocumentUploader label={t('photo')} kind="photo" target={{ entityType: 'inspection', entityId: record.id, title: `${item.area} · ${item.item}`, documentTypeCode: 'inspection_photo' }} onClean={(document) => setDocumentId(document.id)} />
      <TextField label={t('caption')} value={caption} onChange={setCaption} maxLength={200} dir="auto" />
    </ConfirmDialog>
  );
}

function CompleteDialog({ record, onClose }: { record: InspectionDto; onClose: () => void }) {
  const t = useTranslations('lettings');
  const action = useAction();
  const [report, setReport] = useState<string | null>(null);
  const missing = record.items.filter((item) => item.conditionCode === null).length;
  const blockers = [
    record.overallCondition === null ? t('needOverall') : null,
    missing > 0 ? t('needItems', { count: missing }) : null,
    record.pendingPhotos > 0 ? t('needScans', { count: record.pendingPhotos }) : null,
  ].filter((entry): entry is string => entry !== null);
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('completeInspection')}
      consequence={t('completeConsequence')}
      confirmLabel={t('completeInspection')}
      busy={action.busy}
      canConfirm={blockers.length === 0}
      onConfirm={() => void action.run(() => bff(`inspections/${record.id}/complete`, { method: 'POST', version: record.version, body: report ? { reportDocumentId: report } : {} }), t('inspectionCompleted'), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
      {blockers.length > 0 ? (
        <Notice tone="warning" title={t('notYet')}>
          <ul>
            {blockers.map((blocker) => (
              <li key={blocker}>{blocker}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      <DocumentUploader label={t('signedReportOptional')} kind="pdf" target={{ entityType: 'inspection', entityId: record.id, title: t('reportTitle', { reference: record.reference }), documentTypeCode: 'inspection_report', isSigned: true }} onClean={(document) => setReport(document.id)} />
    </ConfirmDialog>
  );
}

function AcknowledgeDialog({ record, onClose }: { record: InspectionDto; onClose: () => void }) {
  const t = useTranslations('lettings');
  const { session } = useSession();
  const action = useAction();
  const [when, setWhen] = useState('');
  const at = when ? zonedToInstant(when, session.timezone) : null;
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('recordAcknowledgement')}
      consequence={t('acknowledgeConsequence')}
      confirmLabel={t('recordAcknowledgement')}
      busy={action.busy}
      canConfirm={at !== null}
      onConfirm={() => void action.run(() => bff(`inspections/${record.id}/tenant-signed`, { method: 'POST', version: record.version, body: { acknowledgedAt: at! } }), t('acknowledgementRecorded'), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
      <TextField label={t('acknowledgedAt')} type="datetime-local" value={when} onChange={setWhen} isRequired description={t('inZone', { zone: session.timezone })} error={fieldErrorsOf(action.error)['acknowledgedAt']} />
    </ConfirmDialog>
  );
}

function CancelInspectionDialog({ record, onClose }: { record: InspectionDto; onClose: () => void }) {
  const t = useTranslations('lettings');
  const action = useAction();
  const [reason, setReason] = useState('');
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('cancelInspection')}
      consequence={t('cancelInspectionConsequence')}
      confirmLabel={t('cancelInspection')}
      danger
      busy={action.busy}
      canConfirm={reason.trim().length >= 3}
      onConfirm={() => void action.run(() => bff(`inspections/${record.id}/cancel`, { method: 'POST', version: record.version, body: { reason: reason.trim() } }), t('inspectionCancelled'), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
      <TextField label={t('reason')} value={reason} onChange={setReason} isRequired multiline maxLength={500} dir="auto" description={t('noIdNumbers')} error={fieldErrorsOf(action.error)['reason']} />
    </ConfirmDialog>
  );
}

/**
 * IN-3 printable inspection report: the completed record on A4, with
 * signature lines. It shows what the API returns; nothing is computed here
 * except the move-in comparison flag.
 */
export function InspectionReport({ id }: { id: string }) {
  const t = useTranslations('lettings');
  const format = useFormat();
  const { session } = useSession();
  const inspection = useInspection(id);
  useDocumentTitle(inspection.data ? t('reportTitle', { reference: inspection.data.reference }) : t('inspectionsTitle'));
  if (inspection.isPending) return <Skeleton />;
  if (inspection.isError) return <ErrorNotice error={inspection.error} onRetry={() => void inspection.refetch()} />;
  const record = inspection.data;
  return (
    <article className={styles.print} aria-labelledby="report-title">
      <div className={styles.noPrint}>
        <LinkButton href={`/inspections/${record.id}`}>{t('backToInspection')}</LinkButton> <Button onPress={() => window.print()}>{t('print')}</Button>
        {record.status !== 'completed' ? <Notice tone="warning" title={t('reportDraft')} /> : null}
      </div>
      <header className={styles.printHead}>
        <div>
          <p>
            <bdi dir="auto">{session.company.name}</bdi>
          </p>
          <h1 id="report-title">{t('reportTitle', { reference: record.reference })}</h1>
        </div>
      </header>
      <Facts
        items={[
          { label: t('inspectionType'), value: t(`inspectionTypeName.${record.inspectionType}`) },
          { label: t('property'), value: <bdi dir="auto">{record.property.name}</bdi> },
          record.unit ? { label: t('unit'), value: <bdi dir="auto">{record.unit.name}</bdi> } : null,
          record.lease ? { label: t('lease'), value: <Ltr>{record.lease.name}</Ltr> } : null,
          { label: t('completedAt'), value: record.completedAt ? format.dateTime(record.completedAt) : t('notCompleted') },
          { label: t('inspector'), value: record.inspector ? <bdi dir="auto">{record.inspector.name}</bdi> : t('unassigned') },
          { label: t('overallCondition'), value: record.overallCondition ? t(`overall.${record.overallCondition}`) : t('notRecorded') },
          record.moveIn ? { label: t('comparedWith'), value: <Ltr>{record.moveIn.name}</Ltr> } : null,
        ]}
      />
      {record.summary ? (
        <section>
          <h2>{t('summary')}</h2>
          <p>
            <bdi dir="auto">{record.summary}</bdi>
          </p>
        </section>
      ) : null}
      <section>
        <h2>{t('items', { count: record.items.length })}</h2>
        <ItemTable record={record} />
      </section>
      <section className={styles.signatures}>
        <h2>{t('signatures')}</h2>
        <p>{t('signedInspector')} ____________________ · {t('date')} __________</p>
        <p>
          {t('signedTenant')} ____________________ · {t('date')} {record.tenantSignedAt ? format.date(record.tenantSignedAt) : '__________'}
        </p>
      </section>
    </article>
  );
}
