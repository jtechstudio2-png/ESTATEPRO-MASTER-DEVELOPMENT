'use client';

import { useTranslations } from 'next-intl';

import { StatusLabel, type Tone } from '@/components/ui/feedback';
import type { WorkOrderDto, WorkOrderUpdateDto } from '@/lib/api-schema';
import { useFormat } from '@/lib/hooks/format';
import { usePicklist } from '@/lib/hooks/reference';

export type WorkOrderStatus = WorkOrderDto['status'];
export type Audience = WorkOrderUpdateDto['visibility'];
export type CostResponsibility = NonNullable<WorkOrderDto['costResponsibility']>;
export type PhotoStage = 'before' | 'after' | 'evidence';

export const WORK_ORDER_STATUSES: readonly WorkOrderStatus[] = ['reported', 'assigned', 'awaiting_approval', 'in_progress', 'on_hold', 'completed', 'closed', 'cancelled'];
export const OPEN_STATUSES: readonly WorkOrderStatus[] = ['reported', 'assigned', 'awaiting_approval', 'in_progress', 'on_hold', 'completed'];
export const QUEUES = ['untriaged', 'unassigned', 'breaching', 'at_risk', 'awaiting_approval', 'on_hold', 'to_close'] as const;
export type Queue = (typeof QUEUES)[number];
/** The audiences staff choose from (MR-3); internal is the default (P8-D10). */
export const AUDIENCES: readonly Audience[] = ['internal', 'tenant', 'landlord', 'all_parties'];
export const RESPONSIBILITIES: readonly CostResponsibility[] = ['landlord', 'tenant', 'agency', 'insurance', 'warranty', 'none'];
export const PHOTO_STAGES: readonly PhotoStage[] = ['before', 'after', 'evidence'];
export const STAFF_SOURCES = ['phone', 'email', 'staff', 'inspection'] as const;

const TONE: Record<WorkOrderStatus, Tone> = {
  reported: 'info',
  assigned: 'info',
  awaiting_approval: 'warning',
  in_progress: 'info',
  on_hold: 'warning',
  completed: 'success',
  closed: 'neutral',
  cancelled: 'neutral',
};

/** A work-order status in words with a tone, never colour alone (§10). */
export function WorkOrderStatusLabel({ status }: { status: WorkOrderStatus }) {
  const t = useTranslations('maintenance');
  return (
    <StatusLabel tone={TONE[status]} {...(status === 'on_hold' || status === 'awaiting_approval' ? { icon: '⏸' } : status === 'completed' ? { icon: '✓' } : {})}>
      {t(`status.${status}`)}
    </StatusLabel>
  );
}

/** A status code from an endpoint typed as a plain string (portal and jobs): the label when known. */
export function StatusText({ status }: { status: string }) {
  const known = (WORK_ORDER_STATUSES as readonly string[]).includes(status);
  return known ? <WorkOrderStatusLabel status={status as WorkOrderStatus} /> : <span>{status}</span>;
}

/** A category's label in the member's language, from the maintenance_category picklist. */
export function useCategoryLabel(): (code: string) => string {
  const list = usePicklist('maintenance_category');
  return (code) => list.data?.data.find((entry) => entry.code === code)?.label ?? code;
}

/**
 * Whole minutes as the largest sensible unit ("40 min", "5 hr", "2 days"),
 * in the member's language (Intl unit formatting; §11 durations localised).
 */
export function durationParts(minutes: number): { value: number; unit: 'minute' | 'hour' | 'day' } {
  const abs = Math.max(0, Math.round(Math.abs(minutes)));
  if (abs < 60) return { value: Math.max(abs, 1), unit: 'minute' };
  if (abs < 48 * 60) return { value: Math.round(abs / 60), unit: 'hour' };
  return { value: Math.round(abs / 1440), unit: 'day' };
}

export function useDuration(): (minutes: number) => string {
  const format = useFormat();
  return (minutes) => {
    const { value, unit } = durationParts(minutes);
    return format.number(value, { style: 'unit', unit, unitDisplay: 'short' });
  };
}

/**
 * The running SLA clock in words and an icon (§10): "Overdue by 40 min" or
 * "Due in 5 hr", naming response or resolution, with the due time in the
 * property's time zone and the zone named (§11).
 */
export function DueText({ due, timezone, now = Date.now(), compact = false }: { due: { kind: 'response' | 'resolution'; at: string; breached?: boolean } | null; timezone: string; now?: number; compact?: boolean }) {
  const t = useTranslations('maintenance');
  const format = useFormat();
  const duration = useDuration();
  if (!due) return <span>—</span>;
  const minutes = (new Date(due.at).getTime() - now) / 60_000;
  const overdue = minutes < 0;
  const words = overdue ? t('overdueBy', { duration: duration(-minutes) }) : t('dueIn', { duration: duration(minutes) });
  return (
    <span>
      {overdue ? (
        <span aria-hidden="true">⚠ </span>
      ) : null}
      {words} ({t(`dueKind.${due.kind}`)})
      {compact ? null : (
        <>
          <br />
          <small>{t('dueAtZone', { time: format.dateTime(due.at, timezone), zone: timezone })}</small>
        </>
      )}
    </span>
  );
}

/** The audience of an update in words (§10: posted updates show their audience in text). */
export function AudienceText({ audience }: { audience: string }) {
  const t = useTranslations('maintenance');
  const known = (AUDIENCES as readonly string[]).includes(audience);
  return <span>{known ? t(`audience.${audience as Audience}`) : audience}</span>;
}

/** "Flat 1A, Osu Court" or "Osu Court · common areas". */
export function PlaceText({ property, unit }: { property: { name: string }; unit: { name: string } | null }) {
  const t = useTranslations('maintenance');
  return unit ? (
    <span>
      <bdi dir="auto">{unit.name}</bdi>, <bdi dir="auto">{property.name}</bdi>
    </span>
  ) : (
    <span>
      <bdi dir="auto">{property.name}</bdi> · {t('commonAreas')}
    </span>
  );
}

/** The visit window in a time zone: "Mon 14 Dec, 10:00–12:00 (Africa/Accra)". */
export function VisitText({ visit, timezone }: { visit: { start: string | null; end: string | null } | null; timezone: string | null }) {
  const t = useTranslations('maintenance');
  const format = useFormat();
  if (!visit || (!visit.start && !visit.end)) return <span>{t('notScheduled')}</span>;
  const zone = timezone ?? format.timeZone;
  const start = visit.start ? format.dateTime(visit.start, zone) : null;
  const end = visit.end ? format.dateTime(visit.end, zone) : null;
  return <span className="ep-num">{start && end ? t('visitWindow', { start, end, zone }) : t('visitAt', { time: (start ?? end)!, zone })}</span>;
}
