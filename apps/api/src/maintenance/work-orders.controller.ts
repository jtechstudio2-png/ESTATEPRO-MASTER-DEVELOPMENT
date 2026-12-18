import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { RequirePermission, Tenant } from '../auth/decorators.js';
import { requireIfMatch, setVersionEtag } from '../common/http.js';
import { type FilterSpec, type ListQueryInput, parseListQuery, type SortSpec } from '../common/list-query.js';
import { Problems } from '../common/problem.js';
import type { TenantContext } from '../common/request-context.js';
import { TenantDb } from '../database/database.module.js';
import { MaintenanceSettingsService } from './maintenance-settings.service.js';
import {
  CancelWorkOrderBody,
  MaintenanceSettingsBody,
  MaintenanceSettingsDto,
  PostWorkOrderUpdateBody,
  ReportWorkOrderBody,
  SlaPolicyBody,
  SlaPolicyDto,
  TriageWorkOrderBody,
  WORK_ORDER_QUEUES,
  WORK_ORDER_STATUSES,
  WorkOrderDto,
  WorkOrderHistoryDto,
  WorkOrderPageDto,
  WorkOrderUpdateDto,
} from './work-orders.dto.js';
import { type WorkOrderSortField, WorkOrdersService } from './work-orders.service.js';

const UUID_PARAM = new ParseUUIDPipe({ exceptionFactory: () => Problems.notFound() });
const SORT = { allowed: { due: 'timestamp', reportedAt: 'timestamp' }, default: { field: 'due', direction: 'asc' } } as const satisfies SortSpec<WorkOrderSortField>;
const CODE = /^[a-z][a-z0-9_]{0,49}$/;
const FILTERS: FilterSpec = {
  status: { type: 'enum', values: WORK_ORDER_STATUSES, multi: true },
  queue: { type: 'enum', values: WORK_ORDER_QUEUES, multi: true },
  priority: { type: 'code', pattern: CODE, multi: true },
  categoryCode: { type: 'code', pattern: CODE, multi: true },
  propertyId: { type: 'uuid', multi: true },
  unitId: { type: 'uuid', multi: true },
  leaseId: { type: 'uuid', multi: true },
  officeId: { type: 'uuid', multi: true },
  open: { type: 'boolean' },
  breached: { type: 'boolean' },
};

/** Work orders, M1: report, list, record, triage, cancel, updates and history (Phase 8; MNT-01 to MNT-03; MR-1 to MR-4, MR-8). */
@ApiTags('Work orders')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Company-Id', required: true })
@Controller('api/v1')
export class WorkOrdersController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly workOrders: WorkOrdersService,
  ) {}

  @Get('work-orders')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'Work orders in your scope; the running SLA clock first (untriaged by report time)' })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'q', required: false, description: 'Reference or title' })
  @ApiQuery({ name: 'sort', required: false, enum: ['due', '-due', 'reportedAt', '-reportedAt'] })
  @ApiQuery({ name: 'filter[status]', required: false })
  @ApiQuery({ name: 'filter[queue]', required: false, description: `Any of ${WORK_ORDER_QUEUES.join(', ')}` })
  @ApiQuery({ name: 'filter[priority]', required: false })
  @ApiQuery({ name: 'filter[categoryCode]', required: false })
  @ApiQuery({ name: 'filter[propertyId]', required: false })
  @ApiQuery({ name: 'filter[unitId]', required: false })
  @ApiQuery({ name: 'filter[leaseId]', required: false })
  @ApiQuery({ name: 'filter[officeId]', required: false })
  @ApiQuery({ name: 'filter[open]', required: false, description: 'true: not closed or cancelled; false: closed or cancelled' })
  @ApiQuery({ name: 'filter[breached]', required: false, description: 'true: the response or resolution was recorded as breached (M4)' })
  @ApiOkResponse({ type: WorkOrderPageDto })
  async list(@Tenant() ctx: TenantContext, @Query() query: ListQueryInput): Promise<WorkOrderPageDto> {
    const parsed = parseListQuery<WorkOrderSortField>(query, SORT, FILTERS);
    return this.tenantDb.run(ctx, (tx) => this.workOrders.list(tx, ctx, parsed));
  }

  @Post('work-orders')
  @RequirePermission('maintenance.create')
  @ApiOperation({ summary: 'Report a problem (staff): Reported, without a priority until triage' })
  @ApiCreatedResponse({ type: WorkOrderDto })
  async report(@Tenant() ctx: TenantContext, @Body() body: ReportWorkOrderBody, @Res({ passthrough: true }) res: Response): Promise<WorkOrderDto> {
    return withEtag(res, await this.tenantDb.run(ctx, (tx) => this.workOrders.report(tx, ctx, body)));
  }

  @Get('work-orders/:workOrderId')
  @RequirePermission('maintenance.view')
  @ApiOkResponse({ type: WorkOrderDto })
  async get(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Res({ passthrough: true }) res: Response): Promise<WorkOrderDto> {
    return withEtag(res, await this.tenantDb.run(ctx, (tx) => this.workOrders.get(tx, ctx, id)));
  }

  @Post('work-orders/:workOrderId/triage')
  @HttpCode(200)
  @RequirePermission('maintenance.assign')
  @ApiOperation({ summary: 'Set the priority and start the SLA clock (P8-D5), or cancel as a duplicate; optionally mark the unit "Under maintenance"' })
  @ApiHeader({ name: 'If-Match', required: true })
  @ApiOkResponse({ type: WorkOrderDto })
  async triage(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: TriageWorkOrderBody, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response): Promise<WorkOrderDto> {
    const version = requireIfMatch(ifMatch);
    return withEtag(res, await this.tenantDb.run(ctx, (tx) => this.workOrders.triage(tx, ctx, id, version, body)));
  }

  @Post('work-orders/:workOrderId/cancel')
  @HttpCode(200)
  @RequirePermission('maintenance.close')
  @ApiOperation({ summary: 'Cancel with a reason, or as a duplicate of another work order (final)' })
  @ApiHeader({ name: 'If-Match', required: true })
  @ApiOkResponse({ type: WorkOrderDto })
  async cancel(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: CancelWorkOrderBody, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response): Promise<WorkOrderDto> {
    const version = requireIfMatch(ifMatch);
    return withEtag(res, await this.tenantDb.run(ctx, (tx) => this.workOrders.cancel(tx, ctx, id, version, body)));
  }

  @Get('work-orders/:workOrderId/updates')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'Updates, oldest first, with their audience' })
  @ApiOkResponse({ type: [WorkOrderUpdateDto] })
  async updates(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string): Promise<WorkOrderUpdateDto[]> {
    return this.tenantDb.run(ctx, (tx) => this.workOrders.updates(tx, ctx, id));
  }

  @Post('work-orders/:workOrderId/updates')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'Post an update to an audience; the first update tenants see is the first response (P8-D5)' })
  @ApiCreatedResponse({ type: [WorkOrderUpdateDto] })
  async postUpdate(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: PostWorkOrderUpdateBody): Promise<WorkOrderUpdateDto[]> {
    return this.tenantDb.run(ctx, (tx) => this.workOrders.postUpdate(tx, ctx, id, body));
  }

  @Get('work-orders/:workOrderId/history')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'Status history, oldest first (written by the database, P8-0)' })
  @ApiOkResponse({ type: [WorkOrderHistoryDto] })
  async history(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string): Promise<WorkOrderHistoryDto[]> {
    return this.tenantDb.run(ctx, (tx) => this.workOrders.history(tx, ctx, id));
  }
}

/** Maintenance settings (ST-3) and SLA policies (P8-D5, P8-D6, P8-D15, P8-D16). */
@ApiTags('Settings')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Company-Id', required: true })
@Controller('api/v1')
export class MaintenanceSettingsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly settings: MaintenanceSettingsService,
  ) {}

  @Get('settings/maintenance')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'Priorities and SLA targets, working hours per office, emergency categories and guidance, photo-required categories' })
  @ApiOkResponse({ type: MaintenanceSettingsDto })
  async get(@Tenant() ctx: TenantContext): Promise<MaintenanceSettingsDto> {
    return this.tenantDb.run(ctx, (tx) => this.settings.get(tx, ctx));
  }

  @Put('settings/maintenance')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Save the settings given (others unchanged); applies to work orders triaged afterwards' })
  @ApiOkResponse({ type: MaintenanceSettingsDto })
  async save(@Tenant() ctx: TenantContext, @Body() body: MaintenanceSettingsBody): Promise<MaintenanceSettingsDto> {
    return this.tenantDb.run(ctx, (tx) => this.settings.save(tx, ctx, body));
  }

  @Get('sla-policies')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'The SLA policies in force: the company\'s own targets, else the platform defaults' })
  @ApiOkResponse({ type: [SlaPolicyDto] })
  async policies(@Tenant() ctx: TenantContext): Promise<SlaPolicyDto[]> {
    return this.tenantDb.run(ctx, (tx) => this.settings.listPolicies(tx, ctx));
  }

  @Put('sla-policies/:priorityCode')
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: "Set the company's targets for a priority; triaged work orders keep their due times" })
  @ApiOkResponse({ type: SlaPolicyDto })
  async savePolicy(@Tenant() ctx: TenantContext, @Param('priorityCode') code: string, @Body() body: SlaPolicyBody): Promise<SlaPolicyDto> {
    if (!CODE.test(code)) throw Problems.notFound();
    return this.tenantDb.run(ctx, (tx) => this.settings.savePolicy(tx, ctx, code, body));
  }
}

function withEtag(res: Response, dto: WorkOrderDto): WorkOrderDto {
  setVersionEtag(res, dto.version);
  return dto;
}
