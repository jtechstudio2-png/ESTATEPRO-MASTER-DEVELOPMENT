import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';

import { RequirePermission, Tenant } from '../auth/decorators.js';
import { type FieldError, Problems } from '../common/problem.js';
import type { TenantContext } from '../common/request-context.js';
import { TenantDb } from '../database/database.module.js';
import { MaintenanceDashboardDto } from './maintenance-dashboard.dto.js';
import { MaintenanceDashboardService } from './maintenance-dashboard.service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Maintenance dashboard (Phase 8 M7; Phase 3 06 §7; MD-1). */
@ApiTags('Dashboards')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Company-Id', required: true })
@Controller('api/v1/dashboards')
export class MaintenanceDashboardController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly dashboard: MaintenanceDashboardService,
  ) {}

  @Get('maintenance')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'Maintenance dashboard (MD-1): SLA risk, unassigned, awaiting approval, on hold, completed not closed, SLA performance of the last 90 days' })
  @ApiQuery({ name: 'officeId', required: false })
  @ApiQuery({ name: 'priority', required: false, description: 'A priority code; every figure counts only work orders of that priority' })
  @ApiOkResponse({ type: MaintenanceDashboardDto })
  async maintenance(@Tenant() ctx: TenantContext, @Query() query: Record<string, unknown>): Promise<MaintenanceDashboardDto> {
    const errors: FieldError[] = [];
    for (const key of Object.keys(query)) {
      if (key !== 'officeId' && key !== 'priority') errors.push({ field: key, code: 'unknown-parameter', message: 'This parameter is not supported here.' });
    }
    const { officeId, priority } = query;
    if (officeId !== undefined && (typeof officeId !== 'string' || !UUID.test(officeId))) errors.push({ field: 'officeId', code: 'invalid', message: 'Use an office id.' });
    if (priority !== undefined && typeof priority !== 'string') errors.push({ field: 'priority', code: 'invalid', message: 'Use a priority code such as urgent.' });
    if (errors.length > 0) throw Problems.validation(errors);
    const parsed = { officeId: (officeId as string | undefined)?.toLowerCase() ?? null, priority: (priority as string | undefined) ?? null };
    return this.tenantDb.run(ctx, (tx) => this.dashboard.dashboard(tx, ctx, parsed));
  }
}
