'use client';

import { useQuery } from '@tanstack/react-query';
import NextLink from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import { Ltr } from '@/components/crm/labels';
import { ContactSearch } from '@/components/leads/new-lead';
import { PicklistSelect, PropertySearchField } from '@/components/lettings/fields';
import { useLease } from '@/components/lettings/use-lettings';
import { useAction } from '@/components/sales/use-sales';
import { useSession } from '@/components/session';
import { Button, LinkButton } from '@/components/ui/button';
import { Notice } from '@/components/ui/feedback';
import { Checkbox, RadioGroupField, SelectField, TextField } from '@/components/ui/fields';
import { FormProblem, fieldErrorsOf } from '@/components/ui/form-problem';
import { Cluster, Fieldset, formClass, Page, PageHeader } from '@/components/ui/layout';
import type { ContactSummaryDto, InspectionDto, LeasePageDto, UnitPageDto, WorkOrderDto, WorkOrderPageDto } from '@/lib/api-schema';
import { bff, query } from '@/lib/bff';
import { LIVE_LEASE_STATUSES } from '@/lib/lettings';

import { STAFF_SOURCES, useCategoryLabel } from './labels';
import { useMaintenanceSettings } from './use-maintenance';

type ReporterKind = 'tenant' | 'contact' | 'me';
const COMMON = 'common';

/**
 * MR-2 report a problem (staff, `maintenance.create`): where, who reported it
 * and how, what is wrong, access. The unit's live lease is found
 * automatically; open work on the same unit is listed as possible duplicates;
 * an emergency category shows the company's guidance (P8-D15). Photos are
 * added on the work order once it exists (they upload to it, W8-S1). From an
 * inspection item (X-I4) the place, lease and text come from the item.
 */
export function ReportWorkOrder() {
  const t = useTranslations('maintenance');
  const router = useRouter();
  const search = useSearchParams();
  const { readOnly } = useSession();
  const action = useAction();
  const settings = useMaintenanceSettings();
  const category = useCategoryLabel();
  const ids = { title: useId(), description: useId(), reporter: useId() };

  const leaseParam = search.get('leaseId') ?? '';
  const inspectionParam = search.get('inspectionId') ?? '';
  const itemParam = search.get('itemId') ?? '';
  const fromLease = useLease(leaseParam, leaseParam !== '');
  const inspection = useQuery({ queryKey: ['record', 'inspection', inspectionParam], queryFn: ({ signal }) => bff<InspectionDto>(`inspections/${inspectionParam}`, { signal }), enabled: inspectionParam !== '' });
  const item = inspection.data?.items.find((entry) => entry.id === itemParam) ?? null;

  const [property, setProperty] = useState<{ id: string; label: string } | null>(null);
  const [unitId, setUnitId] = useState<string | null>(search.get('unitId'));
  const [reporter, setReporter] = useState<ReporterKind>('me');
  const [contact, setContact] = useState<ContactSummaryDto | null>(null);
  const [source, setSource] = useState<string>(inspectionParam ? 'inspection' : 'phone');
  const [categoryCode, setCategoryCode] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [description, setDescription] = useState<string | null>(null);
  const [access, setAccess] = useState('');
  const [availability, setAvailability] = useState('');
  const [permission, setPermission] = useState(false);

  // The place comes from the lease or the inspection when the form opened from one.
  const fixedPlace = fromLease.data
    ? { property: { id: fromLease.data.property.id, label: fromLease.data.property.name }, unitId: fromLease.data.unit.id }
    : inspection.data
      ? { property: { id: inspection.data.property.id, label: inspection.data.property.name }, unitId: inspection.data.unit?.id ?? null }
      : null;
  const propertyParam = search.get('propertyId');
  const propertyFromParam = useQuery({
    queryKey: ['record', 'property-label', propertyParam],
    queryFn: async ({ signal }) => {
      const found = await bff<{ id: string; reference: string; name: string | null }>(`properties/${propertyParam}`, { signal });
      return { id: found.id, label: `${found.reference} ${found.name ?? ''}`.trim() };
    },
    enabled: propertyParam !== null && fixedPlace === null,
  });
  const place = fixedPlace ?? { property: property ?? propertyFromParam.data ?? null, unitId };
  const propertyId = place.property?.id ?? null;

  const units = useQuery({
    queryKey: ['list', 'maintenance-units', propertyId],
    queryFn: ({ signal }) => bff<UnitPageDto>(`properties/${propertyId}/units${query({ 'filter[archived]': 'false', limit: 100 })}`, { signal }),
    enabled: propertyId !== null && fixedPlace === null,
  });
  const chosenUnit = place.unitId;
  const liveLease = useQuery({
    queryKey: ['list', 'maintenance-live-lease', chosenUnit],
    queryFn: async ({ signal }) => (await bff<LeasePageDto>(`leases${query({ 'filter[unitId]': chosenUnit!, 'filter[status]': LIVE_LEASE_STATUSES.join(','), limit: 1 })}`, { signal })).data[0] ?? null,
    enabled: chosenUnit !== null && !fromLease.data,
  });
  const lease = fromLease.data ? { id: fromLease.data.id, reference: fromLease.data.reference, tenant: fromLease.data.parties.find((party) => party.partyRole === 'tenant' && party.isPrimary)?.contact.name ?? null } : liveLease.data ? { id: liveLease.data.id, reference: liveLease.data.reference, tenant: liveLease.data.primaryTenant?.name ?? null } : null;
  const openWork = useQuery({
    queryKey: ['list', 'maintenance-open-on-unit', chosenUnit],
    queryFn: async ({ signal }) => (await bff<WorkOrderPageDto>(`work-orders${query({ 'filter[unitId]': chosenUnit!, 'filter[open]': 'true', limit: 5 })}`, { signal })).data,
    enabled: chosenUnit !== null,
  });

  const defaultTitle = item ? `${item.area} · ${item.item}` : '';
  const defaultDescription = item ? [item.notes ?? '', inspection.data ? t('fromInspection', { reference: inspection.data.reference }) : ''].filter(Boolean).join('\n') : '';
  const titleValue = title ?? defaultTitle;
  const descriptionValue = description ?? defaultDescription;
  const emergency = categoryCode !== null && (settings.data?.emergencyCategories ?? []).includes(categoryCode);
  const errors = fieldErrorsOf(action.error);
  const reporterValid = reporter !== 'contact' || contact !== null;
  const canSubmit = !readOnly && propertyId !== null && categoryCode !== null && titleValue.trim() !== '' && descriptionValue.trim() !== '' && reporterValid && (reporter !== 'tenant' || lease?.tenant);

  const submit = (then: 'record' | 'triage') =>
    void action.run(
      () =>
        bff<WorkOrderDto>('work-orders', {
          method: 'POST',
          body: {
            propertyId: propertyId!,
            ...(chosenUnit ? { unitId: chosenUnit } : {}),
            ...(lease ? { leaseId: lease.id } : {}),
            reportedBy: reporter === 'contact' ? { kind: 'contact', contactId: contact!.id } : { kind: reporter },
            source: source as (typeof STAFF_SOURCES)[number],
            categoryCode: categoryCode!,
            title: titleValue.trim(),
            description: descriptionValue.trim(),
            accessInstructions: access.trim() || null,
            tenantAvailability: availability.trim() || null,
            permissionToEnter: permission,
            ...(item && source === 'inspection' ? { inspectionItemId: item.id } : {}),
          },
        }),
      t('reported'),
      (created) => router.push(`/work-orders/${created.id}${then === 'triage' ? '?dialog=triage' : '?tab=photos'}`),
    );

  const unitOptions = [{ id: COMMON, label: t('commonAreas') }, ...(units.data?.data ?? []).map((unit) => ({ id: unit.id, label: unit.isWholeProperty ? t('wholeProperty') : unit.unitLabel }))];
  const reporterOptions = [
    ...(lease?.tenant ? [{ id: 'tenant', label: t('reporterTenant', { name: lease.tenant }) }] : []),
    { id: 'contact', label: t('reporterContact') },
    { id: 'me', label: t('reporterMe') },
  ];

  return (
    <Page>
      <PageHeader title={t('reportProblem')} back={{ href: '/work-orders', label: t('workOrders') }} />
      <form
        className={formClass}
        onSubmit={(event) => {
          event.preventDefault();
          if (canSubmit) submit('record');
        }}
        noValidate
      >
        <FormProblem error={action.error} fields={{ title: { label: t('title'), id: ids.title }, description: { label: t('description'), id: ids.description } }} />
        <Fieldset legend={t('where')}>
          {fixedPlace ? (
            <p>
              <bdi dir="auto">{fixedPlace.property.label}</bdi>
              {fromLease.data ? (
                <>
                  {' · '}
                  <bdi dir="auto">{fromLease.data.unit.name}</bdi>
                </>
              ) : inspection.data?.unit ? (
                <>
                  {' · '}
                  <bdi dir="auto">{inspection.data.unit.name}</bdi>
                </>
              ) : null}
            </p>
          ) : (
            <>
              <PropertySearchField
                value={place.property}
                onChange={(next) => {
                  setProperty(next);
                  setUnitId(null);
                }}
                error={errors['propertyId']}
              />
              <SelectField
                label={t('unitOrCommon')}
                value={unitId ?? (propertyId ? COMMON : null)}
                onChange={(value) => setUnitId(value === COMMON ? null : value)}
                options={unitOptions}
                isDisabled={propertyId === null}
                placeholder={propertyId === null ? t('chooseProperty') : t('choose')}
                error={errors['unitId']}
              />
            </>
          )}
          {lease ? (
            <p>
              {t('currentLease')}: <Ltr>{lease.reference}</Ltr>
              {lease.tenant ? (
                <>
                  {' · '}
                  <bdi dir="auto">{lease.tenant}</bdi>
                </>
              ) : null}
            </p>
          ) : null}
          {(openWork.data ?? []).length > 0 ? (
            <Notice tone="info" title={t('openWorkHere')}>
              <ul>
                {openWork.data!.map((work) => (
                  <li key={work.id}>
                    <NextLink href={`/work-orders/${work.id}`}>
                      <Ltr>{work.reference}</Ltr>
                    </NextLink>{' '}
                    {category(work.categoryCode)} · <bdi dir="auto">{work.title}</bdi>
                  </li>
                ))}
              </ul>
            </Notice>
          ) : null}
        </Fieldset>
        <Fieldset legend={t('reportedByLegend')}>
          <RadioGroupField label={t('reportedBy')} value={reporter} onChange={(value) => setReporter(value as ReporterKind)} options={reporterOptions} error={errors['reportedBy']} />
          {reporter === 'contact' ? <ContactSearch value={contact} onChange={setContact} labelId={ids.reporter} label={t('reporterWho')} help={t('reporterHelp')} {...(errors['reportedBy.contactId'] ? { error: errors['reportedBy.contactId'] } : {})} /> : null}
          <SelectField label={t('channel')} value={source} onChange={setSource} options={STAFF_SOURCES.map((id) => ({ id, label: t(`source.${id}`) }))} isRequired />
        </Fieldset>
        <Fieldset legend={t('what')}>
          <PicklistSelect listKey="maintenance_category" label={t('category')} value={categoryCode} onChange={setCategoryCode} isRequired error={errors['categoryCode']} />
          {emergency && settings.data?.emergencyGuidance ? (
            <Notice tone="warning" title={t('emergencyCategory', { category: category(categoryCode) })}>
              <bdi dir="auto" style={{ whiteSpace: 'pre-line' }}>
                {settings.data.emergencyGuidance}
              </bdi>
            </Notice>
          ) : null}
          <TextField id={ids.title} label={t('title')} value={titleValue} onChange={setTitle} isRequired maxLength={200} dir="auto" error={errors['title']} />
          <TextField id={ids.description} label={t('description')} value={descriptionValue} onChange={setDescription} isRequired multiline maxLength={4000} dir="auto" description={t('noIdNumbers')} error={errors['description']} />
          <p>{item && item.photos.length > 0 && source === 'inspection' ? t('photosFromInspection', { count: item.photos.filter((photo) => photo.scanStatus === 'clean').length }) : t('photosAfterReport')}</p>
        </Fieldset>
        <Fieldset legend={t('access')}>
          <TextField label={t('accessInstructions')} value={access} onChange={setAccess} maxLength={1000} dir="auto" description={t('accessHelp')} />
          <TextField label={t('availability')} value={availability} onChange={setAvailability} maxLength={500} dir="auto" />
          <Checkbox isSelected={permission} onChange={setPermission}>
            {t('permissionToEnter')}
          </Checkbox>
        </Fieldset>
        <Cluster>
          <LinkButton href="/work-orders">{t('cancel')}</LinkButton>
          <Button type="submit" isDisabled={!canSubmit || action.busy}>
            {t('report')}
          </Button>
          <Button variant="primary" onPress={() => submit('triage')} isDisabled={!canSubmit || action.busy}>
            {t('reportAndTriage')}
          </Button>
        </Cluster>
      </form>
    </Page>
  );
}
