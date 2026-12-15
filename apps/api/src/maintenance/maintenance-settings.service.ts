import { Injectable } from '@nestjs/common';

import { AuditService } from '../audit/audit.service.js';
import { type FieldError, Problems } from '../common/problem.js';
import type { TenantContext } from '../common/request-context.js';
import type { Tx } from '../database/database.module.js';
import { checkPicklistCode } from '../reference/picklists.js';
import { type MaintenanceSettingsBody, type MaintenanceSettingsDto, type OfficeHoursDto, type SlaPolicyBody, type SlaPolicyDto, WEEKDAYS, type WeekHoursDto } from './work-orders.dto.js';

/** Office setting (ST-3, P8-D6): working hours per weekday, {"mon": {"start": "08:00", "end": "17:00"}, …}. */
export const WORKING_HOURS_KEY = 'maintenance.working_hours';
/** Company settings (ST-3, P8-D15, P8-D16): emergency categories and guidance, photo-required categories. */
export const EMERGENCY_CATEGORIES_KEY = 'maintenance.emergency_categories';
export const EMERGENCY_GUIDANCE_KEY = 'maintenance.emergency_guidance';
export const PHOTO_CATEGORIES_KEY = 'maintenance.photo_required_categories';

export interface EffectivePolicy {
  id: string;
  priorityCode: string;
  name: string;
  rank: number;
  responseMinutes: number;
  resolutionMinutes: number;
  businessHoursOnly: boolean;
  companyOverride: boolean;
}

/** The SLA policies in force: the company's own row per priority, else the platform default (P8-D5). */
export async function effectivePolicies(tx: Tx, ctx: TenantContext): Promise<EffectivePolicy[]> {
  const rows = await tx
    .selectFrom('slaPolicies')
    .select(['id', 'companyId', 'priorityCode', 'name', 'rank', 'responseMinutes', 'resolutionMinutes', 'businessHoursOnly'])
    .where('isActive', '=', true)
    .where((eb) => eb.or([eb('companyId', 'is', null), eb('companyId', '=', ctx.companyId)]))
    .execute();
  const byCode = new Map<string, EffectivePolicy>();
  for (const row of rows) {
    const own = row.companyId !== null;
    // A company row overrides the platform default of the same priority, whatever the order read.
    if (byCode.has(row.priorityCode) && !own) continue;
    byCode.set(row.priorityCode, {
      id: row.id,
      priorityCode: row.priorityCode,
      name: row.name,
      rank: row.rank,
      responseMinutes: row.responseMinutes,
      resolutionMinutes: row.resolutionMinutes,
      businessHoursOnly: row.businessHoursOnly,
      companyOverride: own,
    });
  }
  return [...byCode.values()].sort((a, b) => a.rank - b.rank);
}

async function setting<T>(tx: Tx, key: string, officeId: string | null = null): Promise<T | null> {
  let qb = tx.selectFrom('companySettings').select('value').where('key', '=', key);
  qb = officeId === null ? qb.where('officeId', 'is', null) : qb.where('officeId', '=', officeId);
  const row = await qb.executeTakeFirst();
  return row ? (row.value as unknown as T) : null;
}

/** The working hours of an office, or null when not set (business-hours priorities then run on the clock). */
export async function officeHours(tx: Tx, officeId: string): Promise<WeekHoursDto | null> {
  return setting<WeekHoursDto>(tx, WORKING_HOURS_KEY, officeId);
}

export async function emergencyCategories(tx: Tx): Promise<string[]> {
  const value = await setting<unknown>(tx, EMERGENCY_CATEGORIES_KEY);
  return Array.isArray(value) ? (value as string[]) : [];
}

/** The company's emergency guidance text (P8-D15), shown when a problem is reported; null when not set. */
export async function emergencyGuidance(tx: Tx): Promise<string | null> {
  const value = await setting<unknown>(tx, EMERGENCY_GUIDANCE_KEY);
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Categories whose completion needs an "after" photo (P8-D16). */
export async function photoRequiredCategories(tx: Tx): Promise<string[]> {
  const value = await setting<unknown>(tx, PHOTO_CATEGORIES_KEY);
  return Array.isArray(value) ? (value as string[]) : [];
}

/**
 * Maintenance settings (ST-3): SLA targets per priority (company overrides of
 * the platform defaults; P8-D5), working hours per office (P8-D6; company
 * closures apply, public holidays only when reviewed, #23), emergency
 * categories and their guidance (P8-D15) and photo-required categories
 * (P8-D16). Nothing is invented: guidance and categories are empty until the
 * company sets them. Changes apply to work orders triaged afterwards.
 */
@Injectable()
export class MaintenanceSettingsService {
  constructor(private readonly audit: AuditService) {}

  async get(tx: Tx, ctx: TenantContext): Promise<MaintenanceSettingsDto> {
    const offices = await tx.selectFrom('offices').select(['id', 'name']).where('archivedAt', 'is', null).orderBy('name').execute();
    const hours = await tx.selectFrom('companySettings').select(['officeId', 'value']).where('key', '=', WORKING_HOURS_KEY).where('officeId', 'is not', null).execute();
    const workingHours: OfficeHoursDto[] = offices.map((office) => ({
      office: { id: office.id, name: office.name },
      hours: (hours.find((row) => row.officeId === office.id)?.value as unknown as WeekHoursDto | undefined) ?? null,
    }));
    const guidance = await setting<string>(tx, EMERGENCY_GUIDANCE_KEY);
    const photos = await setting<unknown>(tx, PHOTO_CATEGORIES_KEY);
    return {
      priorities: (await effectivePolicies(tx, ctx)).map(toPolicyDto),
      workingHours,
      publicHolidaysApplied: false,
      emergencyCategories: await emergencyCategories(tx),
      emergencyGuidance: typeof guidance === 'string' ? guidance : null,
      photoRequiredCategories: Array.isArray(photos) ? (photos as string[]) : [],
    };
  }

  async save(tx: Tx, ctx: TenantContext, body: MaintenanceSettingsBody): Promise<MaintenanceSettingsDto> {
    const before = await this.get(tx, ctx);
    const errors: FieldError[] = [];
    const country = (await tx.selectFrom('companies').select('headquartersCountryCode').where('id', '=', ctx.companyId).executeTakeFirstOrThrow()).headquartersCountryCode;
    for (const [field, list] of [['emergencyCategories', body.emergencyCategories], ['photoRequiredCategories', body.photoRequiredCategories]] as const) {
      if (!list) continue;
      if (new Set(list).size !== list.length) errors.push({ field, code: 'duplicate', message: 'Each category appears once.' });
      for (const [index, code] of list.entries()) {
        const error = await checkPicklistCode(tx, 'maintenance_category', code, country, `${field}.${index}`);
        if (error) errors.push(error);
      }
    }
    const officeIds = before.workingHours.map((entry) => entry.office.id);
    for (const [index, entry] of (body.workingHours ?? []).entries()) {
      if (!officeIds.includes(entry.officeId)) errors.push({ field: `workingHours.${index}.officeId`, code: 'not-found', message: 'Choose an office of the company.' });
      if (body.workingHours!.findIndex((other) => other.officeId === entry.officeId) !== index) errors.push({ field: `workingHours.${index}.officeId`, code: 'duplicate', message: 'This office is listed already.' });
      for (const day of WEEKDAYS) {
        const window = entry.hours?.[day];
        if (window && window.start >= window.end) errors.push({ field: `workingHours.${index}.hours.${day}`, code: 'range', message: 'The day ends after it starts.' });
      }
    }
    if (errors.length > 0) throw Problems.validation(errors);

    const changes: Record<string, { old: unknown; new: unknown }> = {};
    const put = async (key: string, value: unknown, officeId: string | null = null) => {
      let del = tx.deleteFrom('companySettings').where('key', '=', key);
      del = officeId === null ? del.where('officeId', 'is', null) : del.where('officeId', '=', officeId);
      await del.execute();
      if (value !== null) await tx.insertInto('companySettings').values({ companyId: ctx.companyId, officeId, key, value: JSON.stringify(value), updatedBy: ctx.userId }).execute();
    };
    if (body.emergencyCategories && JSON.stringify(body.emergencyCategories) !== JSON.stringify(before.emergencyCategories)) {
      await put(EMERGENCY_CATEGORIES_KEY, body.emergencyCategories.length > 0 ? body.emergencyCategories : null);
      changes['emergencyCategories'] = { old: before.emergencyCategories, new: body.emergencyCategories };
    }
    if (body.emergencyGuidance !== undefined) {
      const guidance = body.emergencyGuidance === '' ? null : body.emergencyGuidance;
      if (guidance !== before.emergencyGuidance) {
        await put(EMERGENCY_GUIDANCE_KEY, guidance);
        changes['emergencyGuidance'] = { old: before.emergencyGuidance === null ? null : '[text]', new: guidance === null ? null : '[text]' };
      }
    }
    if (body.photoRequiredCategories && JSON.stringify(body.photoRequiredCategories) !== JSON.stringify(before.photoRequiredCategories)) {
      await put(PHOTO_CATEGORIES_KEY, body.photoRequiredCategories.length > 0 ? body.photoRequiredCategories : null);
      changes['photoRequiredCategories'] = { old: before.photoRequiredCategories, new: body.photoRequiredCategories };
    }
    for (const entry of body.workingHours ?? []) {
      const old = before.workingHours.find((row) => row.office.id === entry.officeId)?.hours ?? null;
      const next = entry.hours ? normaliseHours(entry.hours) : null;
      if (JSON.stringify(old) === JSON.stringify(next)) continue;
      await put(WORKING_HOURS_KEY, next, entry.officeId);
      changes[`workingHours.${entry.officeId}`] = { old, new: next };
    }
    if (Object.keys(changes).length === 0) return before;
    await this.audit.record(tx, ctx, { action: 'settings.maintenance_updated', entityType: 'company', entityId: ctx.companyId, changes });
    return this.get(tx, ctx);
  }

  async listPolicies(tx: Tx, ctx: TenantContext): Promise<SlaPolicyDto[]> {
    return (await effectivePolicies(tx, ctx)).map(toPolicyDto);
  }

  /** The company's own targets for a priority; work orders already triaged keep their due times (P8-D5). */
  async savePolicy(tx: Tx, ctx: TenantContext, priorityCode: string, body: SlaPolicyBody): Promise<SlaPolicyDto> {
    const current = (await effectivePolicies(tx, ctx)).find((policy) => policy.priorityCode === priorityCode);
    if (!current) throw Problems.notFound();
    if (body.resolutionMinutes < body.responseMinutes) {
      throw Problems.validation([{ field: 'resolutionMinutes', code: 'range', message: 'Resolution is due no earlier than the response.' }]);
    }
    if (current.responseMinutes === body.responseMinutes && current.resolutionMinutes === body.resolutionMinutes && current.businessHoursOnly === body.businessHoursOnly) {
      return toPolicyDto(current);
    }
    if (current.companyOverride) {
      await tx.updateTable('slaPolicies').set({ responseMinutes: body.responseMinutes, resolutionMinutes: body.resolutionMinutes, businessHoursOnly: body.businessHoursOnly }).where('id', '=', current.id).execute();
    } else {
      await tx
        .insertInto('slaPolicies')
        .values({ companyId: ctx.companyId, priorityCode, name: current.name, rank: current.rank, responseMinutes: body.responseMinutes, resolutionMinutes: body.resolutionMinutes, businessHoursOnly: body.businessHoursOnly })
        .execute();
    }
    await this.audit.record(tx, ctx, {
      action: 'settings.sla_policy_updated',
      entityType: 'company',
      entityId: ctx.companyId,
      changes: {
        [priorityCode]: {
          old: { responseMinutes: current.responseMinutes, resolutionMinutes: current.resolutionMinutes, businessHoursOnly: current.businessHoursOnly },
          new: { responseMinutes: body.responseMinutes, resolutionMinutes: body.resolutionMinutes, businessHoursOnly: body.businessHoursOnly },
        },
      },
    });
    return toPolicyDto((await effectivePolicies(tx, ctx)).find((policy) => policy.priorityCode === priorityCode)!);
  }
}

function toPolicyDto(policy: EffectivePolicy): SlaPolicyDto {
  return {
    priorityCode: policy.priorityCode,
    name: policy.name,
    rank: policy.rank,
    responseMinutes: policy.responseMinutes,
    resolutionMinutes: policy.resolutionMinutes,
    businessHoursOnly: policy.businessHoursOnly,
    companyOverride: policy.companyOverride,
  };
}

/** Every weekday present, closed days null, in a fixed order (stable for comparison and storage). */
function normaliseHours(hours: WeekHoursDto): WeekHoursDto {
  const out: WeekHoursDto = {};
  for (const day of WEEKDAYS) {
    const window = hours[day];
    out[day] = window ? { start: window.start, end: window.end } : null;
  }
  return out;
}
