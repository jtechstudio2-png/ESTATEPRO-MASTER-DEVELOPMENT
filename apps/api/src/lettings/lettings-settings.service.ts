import { Injectable } from '@nestjs/common';

import { AuditService } from '../audit/audit.service.js';
import type { TenantContext } from '../common/request-context.js';
import type { Tx } from '../database/database.module.js';
import { REQUIRE_SIGNED_LEASE_KEY } from './leases.service.js';
import { ARREARS_STEPS_KEY, arrearsSteps, checkArrearsSteps } from './arrears.service.js';
import type { LettingsSettingsBody, LettingsSettingsDto, PaymentInstructionDto } from './rent.dto.js';
import { Problems } from '../common/problem.js';
import { CHARGE_LEAD_DAYS_KEY, chargeLeadDays } from './rent-schedule.js';

/** Company setting (IN-2): the default inspection areas. */
export const INSPECTION_AREAS_KEY = 'lettings.inspection_areas';
/** Company setting (W7-A2): payment instructions per bank account, [{ bankAccountId, text }] (read by migration 0040). */
export const PAYMENT_INSTRUCTIONS_KEY = 'lettings.payment_instructions';

interface StoredInstruction {
  bankAccountId: string;
  text: string;
}

/** The company's payment instructions with their accounts (inactive accounts are left out). */
export async function paymentInstructions(tx: Tx): Promise<PaymentInstructionDto[]> {
  const row = await tx.selectFrom('companySettings').select('value').where('officeId', 'is', null).where('key', '=', PAYMENT_INSTRUCTIONS_KEY).executeTakeFirst();
  const stored = Array.isArray(row?.value) ? (row.value as unknown as StoredInstruction[]) : [];
  if (stored.length === 0) return [];
  const accounts = await tx.selectFrom('bankAccounts').select(['id', 'name', 'currencyCode']).where('id', 'in', stored.map((entry) => entry.bankAccountId)).where('isActive', '=', true).execute();
  return stored.flatMap((entry) => {
    const account = accounts.find((candidate) => candidate.id === entry.bankAccountId);
    return account ? [{ bankAccountId: account.id, bankAccountName: account.name, currency: account.currencyCode, text: entry.text }] : [];
  });
}

/**
 * Lettings company settings (ST-2): the charge lead time (P7-D6), which has
 * no default and leaves the rent schedule idle until set (W7-D7), and the
 * signed-lease rule for activation (P7-D5, L1-D3), on unless turned off, and
 * the arrears steps (P7-D10, L3), none until set, the default inspection
 * areas (IN-2, L4), none until set, and the payment instructions shown in the
 * tenant portal (W7-A2, L5), none until set.
 */
@Injectable()
export class LettingsSettingsService {
  constructor(private readonly audit: AuditService) {}

  async get(tx: Tx): Promise<LettingsSettingsDto> {
    const signed = await tx.selectFrom('companySettings').select('value').where('officeId', 'is', null).where('key', '=', REQUIRE_SIGNED_LEASE_KEY).executeTakeFirst();
    const areas = await tx.selectFrom('companySettings').select('value').where('officeId', 'is', null).where('key', '=', INSPECTION_AREAS_KEY).executeTakeFirst();
    return {
      chargeLeadDays: await chargeLeadDays(tx),
      requireSignedLease: signed?.value !== false,
      arrearsSteps: await arrearsSteps(tx),
      inspectionAreas: Array.isArray(areas?.value) ? (areas.value as string[]) : [],
      paymentInstructions: await paymentInstructions(tx),
    };
  }

  async save(tx: Tx, ctx: TenantContext, body: LettingsSettingsBody): Promise<LettingsSettingsDto> {
    const before = await this.get(tx);
    if (body.arrearsSteps) {
      const errors = await checkArrearsSteps(tx, ctx, body.arrearsSteps);
      if (errors.length > 0) throw Problems.validation(errors);
    }
    const areas = body.inspectionAreas ? body.inspectionAreas.map((area) => area.trim()) : before.inspectionAreas;
    if (body.inspectionAreas) {
      const seen = new Set<string>();
      const errors = areas.flatMap((area, index) => {
        const key = area.toLocaleLowerCase();
        const error = area.length === 0 ? 'empty' : seen.has(key) ? 'duplicate' : null;
        seen.add(key);
        return error ? [{ field: `inspectionAreas.${index}`, code: error, message: error === 'empty' ? 'Name the area.' : 'This area is listed already.' }] : [];
      });
      if (errors.length > 0) throw Problems.validation(errors);
    }
    const instructions = body.paymentInstructions
      ? await this.checkInstructions(tx, body.paymentInstructions)
      : before.paymentInstructions;
    const steps = body.arrearsSteps ? body.arrearsSteps.map((step) => ({ actionCode: step.actionCode, afterDays: step.afterDays })) : before.arrearsSteps;
    const after: LettingsSettingsDto = { chargeLeadDays: body.chargeLeadDays, requireSignedLease: body.requireSignedLease, arrearsSteps: steps, inspectionAreas: areas, paymentInstructions: instructions };
    const stepsChanged = JSON.stringify(before.arrearsSteps) !== JSON.stringify(after.arrearsSteps);
    const areasChanged = JSON.stringify(before.inspectionAreas) !== JSON.stringify(after.inspectionAreas);
    const instructionsChanged = JSON.stringify(stored(before.paymentInstructions)) !== JSON.stringify(stored(after.paymentInstructions));
    if (before.chargeLeadDays === after.chargeLeadDays && before.requireSignedLease === after.requireSignedLease && !stepsChanged && !areasChanged && !instructionsChanged) return before;
    await tx
      .deleteFrom('companySettings')
      .where('officeId', 'is', null)
      .where('key', 'in', [CHARGE_LEAD_DAYS_KEY, REQUIRE_SIGNED_LEASE_KEY, ARREARS_STEPS_KEY, INSPECTION_AREAS_KEY, PAYMENT_INSTRUCTIONS_KEY])
      .execute();
    const rows = [{ key: REQUIRE_SIGNED_LEASE_KEY, value: JSON.stringify(after.requireSignedLease) }];
    if (after.chargeLeadDays !== null) rows.push({ key: CHARGE_LEAD_DAYS_KEY, value: JSON.stringify(after.chargeLeadDays) });
    if (after.arrearsSteps.length > 0) rows.push({ key: ARREARS_STEPS_KEY, value: JSON.stringify(after.arrearsSteps) });
    if (after.inspectionAreas.length > 0) rows.push({ key: INSPECTION_AREAS_KEY, value: JSON.stringify(after.inspectionAreas) });
    if (after.paymentInstructions.length > 0) rows.push({ key: PAYMENT_INSTRUCTIONS_KEY, value: JSON.stringify(stored(after.paymentInstructions)) });
    await tx
      .insertInto('companySettings')
      .values(rows.map((row) => ({ companyId: ctx.companyId, officeId: null, key: row.key, value: row.value, updatedBy: ctx.userId })))
      .execute();
    const changes: Record<string, { old: unknown; new: unknown }> = {};
    if (before.chargeLeadDays !== after.chargeLeadDays) changes['chargeLeadDays'] = { old: before.chargeLeadDays, new: after.chargeLeadDays };
    if (before.requireSignedLease !== after.requireSignedLease) changes['requireSignedLease'] = { old: before.requireSignedLease, new: after.requireSignedLease };
    if (stepsChanged) changes['arrearsSteps'] = { old: before.arrearsSteps, new: after.arrearsSteps };
    if (areasChanged) changes['inspectionAreas'] = { old: before.inspectionAreas, new: after.inspectionAreas };
    if (instructionsChanged) changes['paymentInstructions'] = { old: stored(before.paymentInstructions), new: stored(after.paymentInstructions) };
    await this.audit.record(tx, ctx, { action: 'settings.lettings_updated', entityType: 'company', entityId: ctx.companyId, changes });
    return after;
  }
  /** Each instruction names an active bank account of the company, once (W7-A2). */
  private async checkInstructions(tx: Tx, input: ReadonlyArray<{ bankAccountId: string; text: string }>): Promise<PaymentInstructionDto[]> {
    const ids = [...new Set(input.map((entry) => entry.bankAccountId))];
    const accounts = ids.length === 0 ? [] : await tx.selectFrom('bankAccounts').select(['id', 'name', 'currencyCode', 'isActive']).where('id', 'in', ids).execute();
    const seen = new Set<string>();
    const errors = input.flatMap((entry, index) => {
      const account = accounts.find((candidate) => candidate.id === entry.bankAccountId);
      const text = entry.text.trim();
      const error = !account
        ? { code: 'not-found', message: 'Choose a bank account of the company.' }
        : !account.isActive
          ? { code: 'inactive', message: 'This bank account is closed.' }
          : seen.has(entry.bankAccountId)
            ? { code: 'duplicate', message: 'This account has instructions already.' }
            : text.length === 0
              ? { code: 'empty', message: 'Write how to pay into this account.' }
              : null;
      seen.add(entry.bankAccountId);
      return error ? [{ field: `paymentInstructions.${index}`, ...error }] : [];
    });
    if (errors.length > 0) throw Problems.validation(errors);
    return input.map((entry) => {
      const account = accounts.find((candidate) => candidate.id === entry.bankAccountId)!;
      return { bankAccountId: account.id, bankAccountName: account.name, currency: account.currencyCode, text: entry.text.trim() };
    });
  }
}

/** What is stored: the account and the words, not the account's name or currency (they may change). */
function stored(instructions: readonly PaymentInstructionDto[]): StoredInstruction[] {
  return instructions.map((entry) => ({ bankAccountId: entry.bankAccountId, text: entry.text }));
}
