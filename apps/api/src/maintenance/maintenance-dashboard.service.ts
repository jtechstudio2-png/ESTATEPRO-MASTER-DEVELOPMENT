import { Injectable } from '@nestjs/common';
import { sql } from 'kysely';

import { Problems } from '../common/problem.js';
import type { TenantContext } from '../common/request-context.js';
import type { Tx } from '../database/database.module.js';
import { workOrderScopeSql } from './maintenance-access.js';
import type { MaintenanceDashboardDto, SlaPerformanceRowDto } from './maintenance-dashboard.dto.js';
import { WorkOrdersService } from './work-orders.service.js';

/** The SLA performance window (MD-1; the full report is Phase 11). */
export const PERFORMANCE_DAYS = 90;
const RISK_ROWS = 10;
const CODE = /^[a-z][a-z0-9_]{0,49}$/;

export interface MaintenanceDashboardQuery {
  officeId: string | null;
  priority: string | null;
}

/**
 * Maintenance dashboard (M7; Phase 3 design 06 §7; wireframe MD-1): which
 * jobs are breaching or about to breach their SLA, and what is waiting on
 * someone else? For staff who see maintenance in an office or the company
 * (owners, administrators, property managers, accountants); agents (own),
 * technicians (assigned) and portal members are refused. Every count is the
 * work-order list's own query with the same filters (the queues, the office
 * and the priority), so a figure equals the list its link opens. SLA
 * performance covers work orders closed in the last 90 days, from the stored
 * due, first-response and completion times (not the M4 breach flags, which
 * start with M4): response met when the first response came by its due time,
 * resolution met when the work was completed by its due time.
 */
@Injectable()
export class MaintenanceDashboardService {
  constructor(private readonly workOrders: WorkOrdersService) {}

  async dashboard(tx: Tx, ctx: TenantContext, query: MaintenanceDashboardQuery): Promise<MaintenanceDashboardDto> {
    const scope = ctx.permissions.get('maintenance.view')?.scope;
    if (scope !== 'all' && scope !== 'office') throw Problems.forbidden('The maintenance dashboard is for staff who see maintenance in an office or the company.');
    const errors = [];
    if (query.officeId) {
      const office = await tx.selectFrom('offices').select('id').where('id', '=', query.officeId).executeTakeFirst();
      if (!office || (scope !== 'all' && !ctx.officeIds.includes(query.officeId))) errors.push({ field: 'officeId', code: 'out-of-scope', message: 'Choose one of your offices.' });
    }
    if (query.priority && !CODE.test(query.priority)) errors.push({ field: 'priority', code: 'invalid', message: 'Use a priority code such as urgent.' });
    if (errors.length > 0) throw Problems.validation(errors);

    const base: Record<string, unknown> = {};
    if (query.officeId) base['officeId'] = [query.officeId];
    if (query.priority) base['priority'] = [query.priority];
    const count = (queue: string) => this.workOrders.count(tx, ctx, { ...base, queue: [queue] });

    const risk = await this.workOrders.list(tx, ctx, {
      limit: RISK_ROWS,
      cursor: null,
      sort: { field: 'due', direction: 'asc', kind: 'timestamp' },
      filters: { ...base, queue: ['at_risk'] },
      q: null,
    });
    const [riskCount, unassigned, awaitingApproval, onHold, toClose] = [await count('at_risk'), await count('unassigned'), await count('awaiting_approval'), await count('on_hold'), await count('to_close')];

    const from = new Date(Date.now() - PERFORMANCE_DAYS * 86_400_000);
    const officeFilter = query.officeId ? sql<boolean>`p.office_id = ${query.officeId}::uuid` : sql<boolean>`true`;
    const priorityFilter = query.priority ? sql<boolean>`r.priority_code = ${query.priority}` : sql<boolean>`true`;
    const { rows } = await sql<{
      code: string;
      name: string | null;
      rank: number | null;
      jobs: number;
      responseMet: number;
      responseMeasured: number;
      resolutionMet: number;
      resolutionMeasured: number;
      median: number | null;
    }>`
      select r.priority_code as code, max(sp.name) as name, max(sp.rank)::int as rank,
             count(*)::int as jobs,
             count(*) filter (where r.response_due_at is not null and r.first_responded_at is not null and r.first_responded_at <= r.response_due_at)::int as "responseMet",
             count(*) filter (where r.response_due_at is not null)::int as "responseMeasured",
             count(*) filter (where r.resolution_due_at is not null and r.completed_at is not null and r.completed_at <= r.resolution_due_at)::int as "resolutionMet",
             count(*) filter (where r.resolution_due_at is not null)::int as "resolutionMeasured",
             round(percentile_cont(0.5) within group (order by extract(epoch from r.completed_at - r.triaged_at) / 60)
                   filter (where r.completed_at is not null and r.triaged_at is not null))::int as median
        from maintenance_requests r
        join properties p on p.id = r.property_id
        left join sla_policies sp on sp.id = r.sla_policy_id
       where r.company_id = ${ctx.companyId}::uuid and r.status = 'closed' and r.closed_at >= ${from.toISOString()}::timestamptz
         and r.priority_code is not null
         and ${workOrderScopeSql(scope, ctx)} and ${officeFilter} and ${priorityFilter}
       group by r.priority_code
       order by max(sp.rank) nulls last, r.priority_code`.execute(tx);

    return {
      generatedAt: new Date().toISOString(),
      slaRisk: { count: riskCount, rows: risk.data },
      queues: { unassigned, awaitingApproval, onHold, toClose },
      performance: {
        days: PERFORMANCE_DAYS,
        from: from.toISOString(),
        rows: rows.map(
          (row): SlaPerformanceRowDto => ({
            priority: { code: row.code, name: row.name ?? row.code, rank: row.rank ?? 0 },
            jobs: row.jobs,
            responseMet: row.responseMet,
            responseMeasured: row.responseMeasured,
            resolutionMet: row.resolutionMet,
            resolutionMeasured: row.resolutionMeasured,
            medianResolutionMinutes: row.median,
          }),
        ),
        // Public holidays are not applied to due times until a reviewed calendar exists (P8-D6, #23), as the settings say.
        publicHolidaysApplied: false,
      },
    };
  }
}
