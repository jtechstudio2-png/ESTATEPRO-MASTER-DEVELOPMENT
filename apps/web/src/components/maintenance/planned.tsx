'use client';

import { useQuery } from '@tanstack/react-query';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Ltr } from '@/components/crm/labels';
import { PicklistSelect, PropertySearchField } from '@/components/lettings/fields';
import { useAction } from '@/components/sales/use-sales';
import { useSession } from '@/components/session';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { ConfirmDialog } from '@/components/ui/dialog';
import { EmptyState, ErrorNotice, RefreshBar, Skeleton, StatusLabel } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/fields';
import { FormProblem, fieldErrorsOf } from '@/components/ui/form-problem';
import { Page, PageHeader, Panel } from '@/components/ui/layout';
import { type Chip, FilterBar, FilterSelect, LoadMore, SearchBox, SortSelect } from '@/components/ui/list-controls';
import type { PlannedMaintenanceDto, RecurrencePreviewDto, SupplierDto, UnitPageDto } from '@/lib/api-schema';
import { bff, query } from '@/lib/bff';
import { useFormat } from '@/lib/hooks/format';
import { useListParams } from '@/lib/hooks/list-params';
import { usePagedList } from '@/lib/hooks/paged-list';

import { InsuranceText, SupplierSearch } from './dialogs';
import { PlaceText, useCategoryLabel } from './labels';
import { usePlannedMaintenance, useSlaPolicies } from './use-maintenance';

type Frequency = PlannedMaintenanceDto['frequency'];
const FREQUENCIES: readonly Frequency[] = ['weekly', 'monthly', 'yearly'];
/** The API's limits (M4-D1): 52 weeks, 99 months, 10 years. */
const MAX_INTERVAL: Record<Frequency, number> = { weekly: 52, monthly: 99, yearly: 10 };
const SORTS = ['nextDueOn', 'title'] as const;
const COMMON = 'common';

/** "Every 6 months" in words. */
export function RepeatsText({ frequency, interval }: { frequency: Frequency; interval: number }) {
  const t = useTranslations('maintenance');
  return <span>{t(`every.${frequency}`, { count: interval })}</span>;
}

/**
 * PM-1 planned maintenance (`maintenance.view`, not Maintenance Staff): schedules in the member's
 * offices, next due first; inactive ones hidden unless asked for. Embedded on a property (X-P4).
 */
export function PlannedList({ propertyId }: { propertyId?: string }) {
  const t = useTranslations('maintenance');
  const list = useTranslations('list');
  const format = useFormat();
  const { can, readOnly } = useSession();
  const params = useListParams();
  const category = useCategoryLabel();
  const embedded = propertyId !== undefined;
  const [editing, setEditing] = useState<PlannedMaintenanceDto | 'new' | null>(null);
  const sort = params.get('sort') ?? 'nextDueOn';
  const active = embedded ? 'true' : (params.get('filter[active]') ?? 'true');
  const apiQuery = new URLSearchParams({ sort: embedded ? 'nextDueOn' : sort, 'filter[active]': active });
  if (!embedded && params.get('q')) apiQuery.set('q', params.get('q')!);
  if (propertyId) apiQuery.set('filter[propertyId]', propertyId);
  const result = usePagedList<PlannedMaintenanceDto>('planned-maintenance', apiQuery, { limit: embedded ? 10 : 25 });
  const canManage = can('maintenance.assign') !== undefined && !readOnly;
  const openId = params.get('open');
  const opened = usePlannedMaintenance(openId ?? '').data;

  const chips: Chip[] = [];
  if (!embedded && params.get('q')) chips.push({ key: 'q', label: `${list('search')}: ${params.get('q')}`, onRemove: () => params.set({ q: null }) });
  if (!embedded && params.get('filter[active]')) chips.push({ key: 'active', label: `${t('show')}: ${t(`activeOption.${active as 'true'}`)}`, onRemove: () => params.set({ 'filter[active]': null }) });

  const body = result.isPending ? (
    <div role="status" aria-busy="true" aria-label={t('plannedTitle')}>
      <Skeleton />
    </div>
  ) : result.isError ? (
    <ErrorNotice error={result.error} onRetry={() => void result.refetch()} />
  ) : result.rows.length === 0 ? (
    <EmptyState headingLevel={embedded ? 3 : 2} title={chips.length > 0 ? list('emptyFiltered') : t('noSchedules')}>
      {chips.length > 0 ? list('emptyFilteredDetail') : t('noSchedulesDetail')}
    </EmptyState>
  ) : (
    <DataTable
      caption={t('plannedTitle')}
      rows={result.rows}
      rowKey={(row) => row.id}
      identifier={{
        header: t('title'),
        label: (row) =>
          canManage && row.canManage ? (
            <Button size="small" onPress={() => setEditing(row)} aria-label={t('editScheduleNamed', { title: row.title })}>
              <bdi dir="auto">{row.title}</bdi>
            </Button>
          ) : (
            <bdi dir="auto">{row.title}</bdi>
          ),
        secondary: (row) => category(row.categoryCode),
      }}
      status={{ header: t('statusLabel'), cell: (row) => (row.isActive ? <StatusLabel tone="success">{t('active')}</StatusLabel> : <StatusLabel tone="neutral">{t('inactive')}</StatusLabel>) }}
      columns={[
        ...(embedded ? [] : [{ key: 'where', header: t('place'), onCard: true, cell: (row: PlannedMaintenanceDto) => <PlaceText property={row.property} unit={row.unit} /> }]),
        { key: 'repeats', header: t('repeats'), onCard: true, cell: (row) => <RepeatsText frequency={row.frequency} interval={row.interval} /> },
        { key: 'next', header: t('nextDue'), onCard: true, cell: (row) => (row.isActive ? format.date(row.nextDueOn) : '—') },
        { key: 'raises', header: t('raisesOn'), cell: (row) => (row.isActive ? format.date(row.raisesOn) : '—') },
        { key: 'supplier', header: t('supplier'), cell: (row) => (row.supplier ? <bdi dir="auto">{row.supplier.name}</bdi> : '—') },
        {
          key: 'last',
          header: t('lastWorkOrder'),
          cell: (row) =>
            row.lastWorkOrder ? (
              <NextLink href={`/work-orders/${row.lastWorkOrder.id}`}>
                <Ltr>{row.lastWorkOrder.name}</Ltr>
              </NextLink>
            ) : (
              '—'
            ),
        },
      ]}
      footer={<LoadMore hasMore={result.hasNextPage} loading={result.isFetchingNextPage} onLoad={result.loadMore} shown={result.rows.length} />}
    />
  );
  const newButton = canManage ? <Button onPress={() => setEditing('new')} variant={embedded ? 'secondary' : 'primary'}>{t('newSchedule')}</Button> : undefined;
  const dialog = editing ? <ScheduleForm schedule={editing === 'new' ? null : editing} propertyId={propertyId} onClose={() => setEditing(null)} /> : opened && canManage && opened.canManage ? <ScheduleForm schedule={opened} propertyId={propertyId} onClose={() => params.set({ open: null })} /> : null;
  if (embedded) {
    return (
      <Panel title={t('plannedTitle')} actions={newButton}>
        <RefreshBar active={result.isFetching && !result.isPending} />
        {body}
        {dialog}
      </Panel>
    );
  }
  return (
    <Page>
      <PageHeader title={t('plannedTitle')} actions={newButton} />
      <FilterBar search={<SearchBox label={t('searchSchedules')} value={params.get('q') ?? ''} onChange={(value) => params.set({ q: value || null })} />} chips={chips} onClearAll={() => params.clear(['sort'])}>
        <FilterSelect label={t('show')} value={params.get('filter[active]')} onChange={(value) => params.set({ 'filter[active]': value })} options={(['true', 'false', 'all'] as const).map((id) => ({ id, label: t(`activeOption.${id}`) }))} />
        <SortSelect value={sort} onChange={(value) => params.set({ sort: value })} options={SORTS.map((id) => ({ id, label: t(`plannedSort.${id}`) }))} />
      </FilterBar>
      <RefreshBar active={result.isFetching && !result.isPending} />
      {body}
      {dialog}
    </Page>
  );
}

/**
 * PM-2 a schedule: what, where (fixed once planned), how often (P8-D12), the
 * first due date, lead time, priority and an insured supplier; the next three
 * due dates are previewed in the property's time zone.
 */
function ScheduleForm({ schedule, propertyId, onClose }: { schedule: PlannedMaintenanceDto | null; propertyId: string | undefined; onClose: () => void }) {
  const t = useTranslations('maintenance');
  const format = useFormat();
  const action = useAction();
  const policies = useSlaPolicies();
  const [property, setProperty] = useState<{ id: string; label: string } | null>(schedule ? { id: schedule.property.id, label: schedule.property.name } : null);
  const [unitId, setUnitId] = useState<string | null>(schedule?.unit?.id ?? null);
  const [title, setTitle] = useState(schedule?.title ?? '');
  const [description, setDescription] = useState(schedule?.description ?? '');
  const [categoryCode, setCategoryCode] = useState<string | null>(schedule?.categoryCode ?? null);
  const [frequency, setFrequency] = useState<Frequency>(schedule?.frequency ?? 'monthly');
  const [interval, setInterval] = useState(String(schedule?.interval ?? 1));
  const [startsOn, setStartsOn] = useState(schedule?.startsOn ?? '');
  const [lead, setLead] = useState(String(schedule?.leadTimeDays ?? 14));
  const [priority, setPriority] = useState<string>(schedule?.priorityCode ?? 'planned');
  const [supplier, setSupplier] = useState<{ id: string; label: string } | null>(schedule?.supplier ? { id: schedule.supplier.id, label: schedule.supplier.name } : null);
  const [supplierDetail, setSupplierDetail] = useState<SupplierDto | null>(null);
  const [confirmActive, setConfirmActive] = useState(false);
  const chosenProperty = propertyId ?? property?.id ?? null;
  const units = useQuery({
    queryKey: ['list', 'planned-units', chosenProperty],
    queryFn: ({ signal }) => bff<UnitPageDto>(`properties/${chosenProperty}/units${query({ 'filter[archived]': 'false', limit: 100 })}`, { signal }),
    enabled: chosenProperty !== null && schedule === null,
  });
  const intervalValue = Number(interval);
  const intervalProblem = !Number.isInteger(intervalValue) || intervalValue < 1 || intervalValue > MAX_INTERVAL[frequency] ? t('intervalInvalid', { max: MAX_INTERVAL[frequency] }) : undefined;
  const leadValue = Number(lead);
  const leadProblem = !Number.isInteger(leadValue) || leadValue < 0 || leadValue > 365 ? t('leadInvalid') : undefined;
  const preview = useQuery({
    queryKey: ['list', 'planned-preview', frequency, interval, startsOn, chosenProperty],
    queryFn: ({ signal }) => bff<RecurrencePreviewDto>(`planned-maintenance/preview${query({ frequency, interval: intervalValue, startsOn, propertyId: chosenProperty ?? undefined })}`, { signal }),
    enabled: !intervalProblem && /^\d{4}-\d{2}-\d{2}$/.test(startsOn),
  });
  const errors = fieldErrorsOf(action.error);
  const ready = chosenProperty !== null && title.trim() !== '' && categoryCode !== null && startsOn !== '' && !intervalProblem && !leadProblem;
  const body = {
    title: title.trim(),
    description: description.trim() || null,
    categoryCode: categoryCode!,
    frequency,
    interval: intervalValue,
    startsOn,
    leadTimeDays: leadValue,
    priorityCode: priority,
  };
  return (
    <>
      <ConfirmDialog
        isOpen={!confirmActive}
        onOpenChange={(open) => (open ? undefined : onClose())}
        title={schedule ? t('editSchedule') : t('newSchedule')}
        consequence={schedule ? t('editScheduleConsequence') : t('newScheduleConsequence')}
        confirmLabel={t('save')}
        busy={action.busy}
        canConfirm={ready}
        onConfirm={() =>
          void action.run(
            () =>
              schedule
                ? bff(`planned-maintenance/${schedule.id}`, { method: 'PATCH', version: schedule.version, body: { ...body, supplierContactId: supplier?.id ?? null } })
                : bff('planned-maintenance', { method: 'POST', body: { ...body, description: body.description ?? undefined, propertyId: chosenProperty!, ...(unitId ? { unitId } : {}), ...(supplier ? { supplierContactId: supplier.id } : {}) } }),
            t('scheduleSaved'),
            onClose,
          )
        }
      >
        <FormProblem error={action.error} fields={{}} />
        <TextField label={t('title')} value={title} onChange={setTitle} isRequired maxLength={200} dir="auto" error={errors['title']} />
        {schedule ? (
          <p>
            <PlaceText property={schedule.property} unit={schedule.unit} /> · {t('placeFixed')}
          </p>
        ) : (
          <>
            {propertyId ? null : <PropertySearchField value={property} onChange={(next) => { setProperty(next); setUnitId(null); }} error={errors['propertyId']} />}
            <SelectField
              label={t('unitOrCommon')}
              value={unitId ?? (chosenProperty ? COMMON : null)}
              onChange={(value) => setUnitId(value === COMMON ? null : value)}
              isDisabled={chosenProperty === null}
              placeholder={t('chooseProperty')}
              options={[{ id: COMMON, label: t('commonAreas') }, ...(units.data?.data ?? []).map((unit) => ({ id: unit.id, label: unit.isWholeProperty ? t('wholeProperty') : unit.unitLabel }))]}
              error={errors['unitId']}
            />
          </>
        )}
        <PicklistSelect listKey="maintenance_category" label={t('category')} value={categoryCode} onChange={setCategoryCode} isRequired error={errors['categoryCode']} />
        <TextField label={t('description')} value={description} onChange={setDescription} multiline maxLength={4000} dir="auto" />
        <SelectField label={t('repeatsEvery')} value={frequency} onChange={(value) => setFrequency(value as Frequency)} options={FREQUENCIES.map((id) => ({ id, label: t(`frequency.${id}`) }))} isRequired />
        <TextField label={t('interval')} value={interval} onChange={setInterval} inputMode="numeric" dir="ltr" isRequired error={intervalProblem ?? errors['interval']} description={t('intervalHelp', { max: MAX_INTERVAL[frequency] })} />
        <TextField label={t('firstDue')} type="date" value={startsOn} onChange={setStartsOn} isRequired error={errors['startsOn']} />
        {preview.data && preview.data.dates.length > 0 ? <p>{t('nextThree', { dates: preview.data.dates.map((date) => format.date(date)).join(' · ') })}</p> : null}
        <TextField label={t('leadTime')} value={lead} onChange={setLead} inputMode="numeric" dir="ltr" isRequired error={leadProblem ?? errors['leadTimeDays']} description={t('leadHelp')} />
        <SelectField label={t('priority')} value={priority} onChange={setPriority} options={(policies.data ?? []).map((policy) => ({ id: policy.priorityCode, label: policy.name }))} isRequired error={errors['priorityCode']} />
        <SupplierSearch
          label={t('supplierOptional')}
          value={supplier}
          onChange={(next) => {
            setSupplier(next ? { id: next.id, label: next.name } : null);
            setSupplierDetail(next);
          }}
          error={errors['supplierContactId']}
        />
        {supplierDetail ? (
          <p>
            {t('insuranceLabel')}: <InsuranceText insurance={supplierDetail.insurance} />
          </p>
        ) : null}
        {schedule ? (
          <Button variant={schedule.isActive ? 'danger' : 'secondary'} onPress={() => setConfirmActive(true)}>
            {schedule.isActive ? t('deactivate') : t('activate')}
          </Button>
        ) : null}
      </ConfirmDialog>
      {schedule && confirmActive ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => (open ? undefined : setConfirmActive(false))}
          title={schedule.isActive ? t('deactivateTitle', { title: schedule.title }) : t('activateTitle', { title: schedule.title })}
          consequence={schedule.isActive ? t('deactivateConsequence') : t('activateConsequence')}
          confirmLabel={schedule.isActive ? t('deactivate') : t('activate')}
          danger={schedule.isActive}
          busy={action.busy}
          onConfirm={() => void action.run(() => bff(`planned-maintenance/${schedule.id}/${schedule.isActive ? 'deactivate' : 'activate'}`, { method: 'POST', version: schedule.version, body: {} }), schedule.isActive ? t('deactivated') : t('activated'), onClose)}
        >
          <FormProblem error={action.error} fields={{}} />
        </ConfirmDialog>
      ) : null}
    </>
  );
}
