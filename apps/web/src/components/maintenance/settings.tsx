'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { useAction } from '@/components/sales/use-sales';
import { useSession } from '@/components/session';
import { Button } from '@/components/ui/button';
import { ErrorNotice, Notice, Skeleton } from '@/components/ui/feedback';
import { Checkbox, SelectField, TextField } from '@/components/ui/fields';
import { FormProblem } from '@/components/ui/form-problem';
import { Fieldset, formClass, Page, PageHeader } from '@/components/ui/layout';
import type { MaintenanceSettingsDto, SlaPolicyDto } from '@/lib/api-schema';
import { bff } from '@/lib/bff';
import { usePicklist, useOffices } from '@/lib/hooks/reference';

import styles from './maintenance.module.css';
import { useMaintenanceSettings, useSlaPolicies } from './use-maintenance';

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
type Day = (typeof DAYS)[number];
type Unit = 'minutes' | 'hours' | 'days';
const FACTOR: Record<Unit, number> = { minutes: 1, hours: 60, days: 1440 };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Minutes shown in the largest whole unit (days, hours, else minutes). */
export function toUnit(minutes: number): { value: string; unit: Unit } {
  if (minutes % 1440 === 0) return { value: String(minutes / 1440), unit: 'days' };
  if (minutes % 60 === 0) return { value: String(minutes / 60), unit: 'hours' };
  return { value: String(minutes), unit: 'minutes' };
}

/** A whole number of minutes from a value and unit, or null when not a positive whole number. */
export function fromUnit(value: string, unit: Unit): number | null {
  if (!/^\d{1,6}$/.test(value.trim())) return null;
  const minutes = Number(value) * FACTOR[unit];
  return minutes > 0 ? minutes : null;
}

type PolicyDraft = { response: { value: string; unit: Unit }; resolution: { value: string; unit: Unit }; businessHoursOnly: boolean };
type DayDraft = { open: boolean; start: string; end: string };

function policyDraft(policy: SlaPolicyDto): PolicyDraft {
  return { response: toUnit(policy.responseMinutes), resolution: toUnit(policy.resolutionMinutes), businessHoursOnly: policy.businessHoursOnly };
}

function hoursDraft(settings: MaintenanceSettingsDto, officeId: string): Record<Day, DayDraft> {
  const found = settings.workingHours.find((entry) => entry.office.id === officeId)?.hours;
  return Object.fromEntries(DAYS.map((day) => [day, found?.[day] ? { open: true, start: found[day].start, end: found[day].end } : { open: false, start: '08:00', end: '17:00' }])) as Record<Day, DayDraft>;
}

/**
 * ST-3 maintenance settings (`settings.manage`): SLA targets per priority
 * (company overrides of the platform defaults, P8-D5), working hours per
 * office (P8-D6), emergency categories and the guidance shown to reporters
 * (P8-D15), categories that need an "after" photo (P8-D16). Changes apply to
 * work orders triaged afterwards.
 */
export function MaintenanceSettings() {
  const t = useTranslations('maintenance');
  const settings = useMaintenanceSettings();
  const policies = useSlaPolicies();
  if (settings.isPending || policies.isPending) {
    return (
      <Page>
        <PageHeader title={t('settingsTitle')} />
        <div aria-busy="true">
          <Skeleton />
          <Skeleton />
        </div>
      </Page>
    );
  }
  if (settings.isError || policies.isError) {
    return (
      <Page>
        <PageHeader title={t('settingsTitle')} />
        <ErrorNotice error={settings.error ?? policies.error} onRetry={() => void (settings.refetch(), policies.refetch())} />
      </Page>
    );
  }
  return <SettingsForm settings={settings.data} policies={policies.data} />;
}

function SettingsForm({ settings, policies }: { settings: MaintenanceSettingsDto; policies: SlaPolicyDto[] }) {
  const t = useTranslations('maintenance');
  const { readOnly } = useSession();
  const action = useAction();
  const offices = useOffices('settings.manage');
  const categories = usePicklist('maintenance_category');
  const [drafts, setDrafts] = useState<Record<string, PolicyDraft>>(() => Object.fromEntries(policies.map((policy) => [policy.priorityCode, policyDraft(policy)])));
  const [hours, setHours] = useState<Record<string, Record<Day, DayDraft>>>({});
  const [emergency, setEmergency] = useState<string[]>(settings.emergencyCategories);
  const [guidance, setGuidance] = useState(settings.emergencyGuidance ?? '');
  const [photos, setPhotos] = useState<string[]>(settings.photoRequiredCategories);
  const officeHours = (officeId: string) => hours[officeId] ?? hoursDraft(settings, officeId);
  const setDay = (officeId: string, day: Day, change: Partial<DayDraft>) => setHours({ ...hours, [officeId]: { ...officeHours(officeId), [day]: { ...officeHours(officeId)[day], ...change } } });

  const policyProblems = policies.filter((policy) => {
    const draft = drafts[policy.priorityCode]!;
    const response = fromUnit(draft.response.value, draft.response.unit);
    const resolution = fromUnit(draft.resolution.value, draft.resolution.unit);
    return response === null || resolution === null || resolution < response;
  });
  const hourProblems = Object.entries(hours).flatMap(([officeId, week]) => DAYS.filter((day) => week[day].open && (!TIME.test(week[day].start) || !TIME.test(week[day].end) || week[day].end <= week[day].start)).map((day) => `${officeId}:${day}`));
  const valid = policyProblems.length === 0 && hourProblems.length === 0;
  const toggle = (list: string[], code: string, on: boolean) => (on ? [...new Set([...list, code])] : list.filter((entry) => entry !== code));

  const save = () =>
    void action.run(async () => {
      for (const policy of policies) {
        const draft = drafts[policy.priorityCode]!;
        const responseMinutes = fromUnit(draft.response.value, draft.response.unit)!;
        const resolutionMinutes = fromUnit(draft.resolution.value, draft.resolution.unit)!;
        if (responseMinutes !== policy.responseMinutes || resolutionMinutes !== policy.resolutionMinutes || draft.businessHoursOnly !== policy.businessHoursOnly) {
          await bff(`sla-policies/${policy.priorityCode}`, { method: 'PUT', body: { responseMinutes, resolutionMinutes, businessHoursOnly: draft.businessHoursOnly } });
        }
      }
      await bff('settings/maintenance', {
        method: 'PUT',
        body: {
          ...(Object.keys(hours).length > 0
            ? {
                workingHours: Object.entries(hours).map(([officeId, week]) => {
                  const open = DAYS.filter((day) => week[day].open);
                  return { officeId, hours: open.length === 0 ? null : Object.fromEntries(DAYS.map((day) => [day, week[day].open ? { start: week[day].start, end: week[day].end } : null])) };
                }),
              }
            : {}),
          emergencyCategories: emergency,
          emergencyGuidance: guidance.trim() || null,
          photoRequiredCategories: photos,
        },
      });
    }, t('settingsSaved'));

  const unitOptions = (['minutes', 'hours', 'days'] as const).map((id) => ({ id, label: t(`unit.${id}`) }));
  return (
    <Page>
      <PageHeader title={t('settingsTitle')} />
      <form
        className={formClass}
        onSubmit={(event) => {
          event.preventDefault();
          if (valid && !readOnly) save();
        }}
        noValidate
      >
        <FormProblem error={action.error} fields={{}} />
        <Notice tone="info" title={t('appliesToNewTriage')} />
        <Fieldset legend={t('prioritiesLegend')}>
          {policies.map((policy) => {
            const draft = drafts[policy.priorityCode]!;
            const update = (change: Partial<PolicyDraft>) => setDrafts({ ...drafts, [policy.priorityCode]: { ...draft, ...change } });
            const problem = policyProblems.includes(policy) ? t('targetsInvalid') : undefined;
            return (
              <fieldset key={policy.priorityCode} className={styles.dayRow}>
                <legend>
                  <bdi dir="auto">{policy.name}</bdi> {policy.companyOverride ? `(${t('companyTarget')})` : `(${t('platformDefault')})`}
                </legend>
                <TextField label={t('responseTarget')} value={draft.response.value} onChange={(value) => update({ response: { ...draft.response, value } })} inputMode="numeric" dir="ltr" error={problem} />
                <SelectField label={t('responseUnit')} value={draft.response.unit} onChange={(value) => update({ response: { ...draft.response, unit: value as Unit } })} options={unitOptions} />
                <TextField label={t('resolutionTarget')} value={draft.resolution.value} onChange={(value) => update({ resolution: { ...draft.resolution, value } })} inputMode="numeric" dir="ltr" />
                <SelectField label={t('resolutionUnit')} value={draft.resolution.unit} onChange={(value) => update({ resolution: { ...draft.resolution, unit: value as Unit } })} options={unitOptions} />
                <Checkbox isSelected={draft.businessHoursOnly} onChange={(value) => update({ businessHoursOnly: value })}>
                  {t('businessHoursOnly')}
                </Checkbox>
              </fieldset>
            );
          })}
          <p>{t('operationalDefaults')}</p>
        </Fieldset>
        <Fieldset legend={t('workingHoursLegend')}>
          {settings.publicHolidaysApplied ? null : <Notice tone="info" title={t('holidaysNotApplied')} />}
          {offices.offices.map((office) => (
            <fieldset key={office.id} className={styles.hours}>
              <legend>
                <bdi dir="auto">{office.name}</bdi>
              </legend>
              {DAYS.map((day) => {
                const value = officeHours(office.id)[day];
                const problem = hourProblems.includes(`${office.id}:${day}`) ? t('hoursInvalid') : undefined;
                return (
                  <div key={day} className={styles.dayRow}>
                    <Checkbox isSelected={value.open} onChange={(open) => setDay(office.id, day, { open })}>
                      {t(`day.${day}`)}
                    </Checkbox>
                    {value.open ? (
                      <>
                        <TextField label={t('opensAt', { day: t(`day.${day}`) })} type="time" value={value.start} onChange={(start) => setDay(office.id, day, { start })} error={problem} />
                        <TextField label={t('closesAt', { day: t(`day.${day}`) })} type="time" value={value.end} onChange={(end) => setDay(office.id, day, { end })} />
                      </>
                    ) : (
                      <span>{t('closedDay')}</span>
                    )}
                  </div>
                );
              })}
            </fieldset>
          ))}
        </Fieldset>
        <Fieldset legend={t('emergencyLegend')}>
          {(categories.data?.data ?? []).map((entry) => (
            <Checkbox key={entry.code} isSelected={emergency.includes(entry.code)} onChange={(on) => setEmergency(toggle(emergency, entry.code, on))}>
              {entry.label}
            </Checkbox>
          ))}
          <TextField label={t('guidance')} value={guidance} onChange={setGuidance} multiline maxLength={2000} dir="auto" description={t('guidanceHelp')} />
        </Fieldset>
        <Fieldset legend={t('photosLegend')}>
          {(categories.data?.data ?? []).map((entry) => (
            <Checkbox key={entry.code} isSelected={photos.includes(entry.code)} onChange={(on) => setPhotos(toggle(photos, entry.code, on))}>
              {entry.label}
            </Checkbox>
          ))}
        </Fieldset>
        <div>
          <Button type="submit" variant="primary" isDisabled={!valid || readOnly || action.busy}>
            {t('save')}
          </Button>
        </div>
      </form>
    </Page>
  );
}
