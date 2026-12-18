import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';

import { PortalEndpoint, RequirePermission, Tenant } from '../auth/decorators.js';
import { type FilterSpec, type ListQueryInput, parseListQuery, type SortSpec } from '../common/list-query.js';
import { ProblemError, Problems } from '../common/problem.js';
import type { TenantContext } from '../common/request-context.js';
import { TenantDb } from '../database/database.module.js';
import { DocumentUploadTicketDto } from '../documents/documents.dto.js';
import {
  PortalApprovalDto,
  PortalConfirmBody,
  PortalDecisionBody,
  PortalMessageBody,
  PortalPhotoConfirmBody,
  PortalPhotoUploadBody,
  PortalRepairDto,
  PortalRepairOptionsDto,
  PortalRepairPageDto,
  PortalRepairPhotoDto,
  PortalReportRepairBody,
} from './portal-repairs.dto.js';
import { type Capacity, PortalRepairsService } from './portal-repairs.service.js';

const UUID_PARAM = new ParseUUIDPipe({ exceptionFactory: () => Problems.notFound() });
const SORT = { allowed: { reportedAt: 'timestamp' }, default: { field: 'reportedAt', direction: 'desc' } } as const satisfies SortSpec<'reportedAt'>;
const FILTERS: FilterSpec = { open: { type: 'boolean' } };

/** Repairs in the tenant and landlord portals (Phase 8 M5; LET-10, LET-11; PT-5, PT-6, PL-3, PL-4). */
@ApiTags('Portal')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Company-Id', required: true })
@Controller('api/v1/portal')
@PortalEndpoint()
export class PortalRepairsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly repairs: PortalRepairsService,
  ) {}

  // ----------------------------------------------------------------- tenant (PT-5, PT-6)

  @Get('tenant/repairs/options')
  @RequirePermission('maintenance.create')
  @ApiOperation({ summary: 'Where the tenant may report a problem (running tenancies), the categories and the emergency guidance' })
  @ApiOkResponse({ type: PortalRepairOptionsDto })
  tenantOptions(@Tenant() ctx: TenantContext): Promise<PortalRepairOptionsDto> {
    return this.tenantDb.run(ctx, (tx) => this.repairs.options(tx, ctx, 'tenant'));
  }

  @Get('tenant/repairs')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'Repairs on the contact\'s tenancies and those they reported, newest first' })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'filter[open]', required: false })
  @ApiOkResponse({ type: PortalRepairPageDto })
  tenantList(@Tenant() ctx: TenantContext, @Query() query: ListQueryInput): Promise<PortalRepairPageDto> {
    return this.list(ctx, 'tenant', query);
  }

  @Get('tenant/repairs/:workOrderId')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'A repair: status, visit, updates for tenants, photos; no costs, quotes or internal notes (P8-D10)' })
  @ApiOkResponse({ type: PortalRepairDto })
  tenantGet(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string): Promise<PortalRepairDto> {
    return this.tenantDb.run(ctx, (tx) => this.repairs.get(tx, ctx, 'tenant', id));
  }

  @Post('tenant/repairs')
  @RequirePermission('maintenance.create')
  @ApiOperation({ summary: 'Report a problem on a running tenancy (§7.3 step 1)' })
  @ApiCreatedResponse({ type: PortalRepairDto })
  tenantReport(@Tenant() ctx: TenantContext, @Body() body: PortalReportRepairBody): Promise<PortalRepairDto> {
    return this.tenantDb.run(ctx, (tx) => this.repairs.report(tx, ctx, 'tenant', body));
  }

  @Post('tenant/repairs/:workOrderId/messages')
  @RequirePermission('maintenance.view')
  @ApiCreatedResponse({ type: PortalRepairDto })
  tenantMessage(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: PortalMessageBody): Promise<PortalRepairDto> {
    return this.tenantDb.run(ctx, (tx) => this.repairs.message(tx, ctx, 'tenant', id, body.body));
  }

  @Post('tenant/repairs/:workOrderId/confirm')
  @HttpCode(200)
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: '"It\'s fixed", or "Not fixed" with what is still wrong (reopens the work, P8-D4)' })
  @ApiOkResponse({ type: PortalRepairDto })
  tenantConfirm(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: PortalConfirmBody): Promise<PortalRepairDto> {
    return this.tenantDb.run(ctx, (tx) => this.repairs.confirm(tx, ctx, id, body));
  }

  @Post('tenant/repairs/:workOrderId/photo-uploads')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'Start a photo upload (JPEG or PNG) for the repair: upload to the signed URL, then confirm' })
  @ApiCreatedResponse({ type: DocumentUploadTicketDto })
  tenantStartPhoto(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: PortalPhotoUploadBody): Promise<DocumentUploadTicketDto> {
    return this.tenantDb.run(ctx, (tx) => this.repairs.startPhoto(tx, ctx, 'tenant', id, body));
  }

  @Post('tenant/repairs/:workOrderId/photo-uploads/:uploadId/confirm')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'Confirm the uploaded photo: added to the repair, scanned before others see it' })
  @ApiCreatedResponse({ type: [PortalRepairPhotoDto] })
  tenantConfirmPhoto(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Param('uploadId', UUID_PARAM) uploadId: string, @Body() body: PortalPhotoConfirmBody): Promise<PortalRepairPhotoDto[]> {
    return this.confirmPhoto(ctx, 'tenant', id, uploadId, body);
  }

  // ----------------------------------------------------------------- landlord (PL-3, PL-4)

  @Get('landlord/repairs/options')
  @RequirePermission('maintenance.create')
  @ApiOperation({ summary: 'The properties and units the landlord owns or manages, the categories and the emergency guidance' })
  @ApiOkResponse({ type: PortalRepairOptionsDto })
  landlordOptions(@Tenant() ctx: TenantContext): Promise<PortalRepairOptionsDto> {
    return this.tenantDb.run(ctx, (tx) => this.repairs.options(tx, ctx, 'landlord'));
  }

  @Get('landlord/repairs')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'Repairs on the landlord\'s properties, newest first; tenants are not named (W8-D5)' })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'filter[open]', required: false })
  @ApiOkResponse({ type: PortalRepairPageDto })
  landlordList(@Tenant() ctx: TenantContext, @Query() query: ListQueryInput): Promise<PortalRepairPageDto> {
    return this.list(ctx, 'landlord', query);
  }

  @Get('landlord/repairs/:workOrderId')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'A repair: status, updates for landlords, approval, and the cost once closed (P8-D10)' })
  @ApiOkResponse({ type: PortalRepairDto })
  landlordGet(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string): Promise<PortalRepairDto> {
    return this.tenantDb.run(ctx, (tx) => this.repairs.get(tx, ctx, 'landlord', id));
  }

  @Post('landlord/repairs')
  @RequirePermission('maintenance.create')
  @ApiOperation({ summary: 'Report a problem on a unit or the common areas of a property the landlord owns or manages' })
  @ApiCreatedResponse({ type: PortalRepairDto })
  landlordReport(@Tenant() ctx: TenantContext, @Body() body: PortalReportRepairBody): Promise<PortalRepairDto> {
    return this.tenantDb.run(ctx, (tx) => this.repairs.report(tx, ctx, 'landlord', body));
  }

  @Post('landlord/repairs/:workOrderId/messages')
  @RequirePermission('maintenance.view')
  @ApiCreatedResponse({ type: PortalRepairDto })
  landlordMessage(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: PortalMessageBody): Promise<PortalRepairDto> {
    return this.tenantDb.run(ctx, (tx) => this.repairs.message(tx, ctx, 'landlord', id, body.body));
  }

  @Post('landlord/repairs/:workOrderId/photo-uploads')
  @RequirePermission('maintenance.view')
  @ApiCreatedResponse({ type: DocumentUploadTicketDto })
  landlordStartPhoto(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: PortalPhotoUploadBody): Promise<DocumentUploadTicketDto> {
    return this.tenantDb.run(ctx, (tx) => this.repairs.startPhoto(tx, ctx, 'landlord', id, body));
  }

  @Post('landlord/repairs/:workOrderId/photo-uploads/:uploadId/confirm')
  @RequirePermission('maintenance.view')
  @ApiCreatedResponse({ type: [PortalRepairPhotoDto] })
  landlordConfirmPhoto(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Param('uploadId', UUID_PARAM) uploadId: string, @Body() body: PortalPhotoConfirmBody): Promise<PortalRepairPhotoDto[]> {
    return this.confirmPhoto(ctx, 'landlord', id, uploadId, body);
  }

  @Get('landlord/approvals')
  @RequirePermission('maintenance.approve')
  @ApiOperation({ summary: 'Repairs waiting for the landlord\'s approval: the amount, the limit, who quoted and the quote document (PL-3)' })
  @ApiOkResponse({ type: [PortalApprovalDto] })
  approvals(@Tenant() ctx: TenantContext): Promise<PortalApprovalDto[]> {
    return this.tenantDb.run(ctx, (tx) => this.repairs.approvals(tx, ctx));
  }

  @Post('landlord/approvals/:workOrderId')
  @HttpCode(200)
  @RequirePermission('maintenance.approve')
  @ApiOperation({ summary: 'Approve, or reject with a reason (P8-D9); the agency is told' })
  @ApiOkResponse({ type: PortalRepairDto })
  decide(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: PortalDecisionBody): Promise<PortalRepairDto> {
    return this.tenantDb.run(ctx, (tx) => this.repairs.decide(tx, ctx, id, body));
  }

  private list(ctx: TenantContext, capacity: Capacity, query: ListQueryInput): Promise<PortalRepairPageDto> {
    const parsed = parseListQuery<'reportedAt'>(query, SORT, FILTERS);
    return this.tenantDb.run(ctx, (tx) => this.repairs.list(tx, ctx, capacity, parsed));
  }

  private async confirmPhoto(ctx: TenantContext, capacity: Capacity, id: string, uploadId: string, body: PortalPhotoConfirmBody): Promise<PortalRepairPhotoDto[]> {
    const result = await this.tenantDb.run(ctx, (tx) => this.repairs.confirmPhoto(tx, ctx, capacity, id, uploadId, body.caption));
    if (result instanceof ProblemError) throw result;
    return result;
  }
}
