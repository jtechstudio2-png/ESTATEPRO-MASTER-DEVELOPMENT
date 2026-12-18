import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { RequirePermission, Tenant } from '../auth/decorators.js';
import { requireIfMatch, setVersionEtag } from '../common/http.js';
import { type FilterSpec, type ListQueryInput, parseListQuery, type SortSpec } from '../common/list-query.js';
import { Problems } from '../common/problem.js';
import type { TenantContext } from '../common/request-context.js';
import { TenantDb } from '../database/database.module.js';
import { type SupplierSortField, WorkOrderDispatchService } from './work-order-dispatch.service.js';
import {
  AddQuoteBody,
  AssignWorkOrderBody,
  INSURANCE_STATUSES,
  QuoteDto,
  RecordDecisionBody,
  RecordInsuranceBody,
  RejectQuoteBody,
  RequestApprovalBody,
  ScheduleVisitBody,
  SupplierInsuranceDto,
  SupplierPageDto,
  WorkOrderAssignmentDto,
  WorkOrderDto,
} from './work-orders.dto.js';
import { WorkOrdersService } from './work-orders.service.js';

const UUID_PARAM = new ParseUUIDPipe({ exceptionFactory: () => Problems.notFound() });
const SUPPLIER_SORT = { allowed: { name: 'text' }, default: { field: 'name', direction: 'asc' } } as const satisfies SortSpec<SupplierSortField>;
const SUPPLIER_FILTERS: FilterSpec = { insurance: { type: 'enum', values: INSURANCE_STATUSES, multi: true }, contactId: { type: 'uuid', multi: true } };

/**
 * Work orders, M2: assignment and visits, suppliers and their insurance,
 * quotes, and landlord approval (Phase 8; MNT-04, MNT-05; MR-5 to MR-7, SU-1).
 */
@ApiTags('Work orders')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Company-Id', required: true })
@Controller('api/v1')
export class WorkOrderDispatchController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly dispatch: WorkOrderDispatchService,
    private readonly workOrders: WorkOrdersService,
  ) {}

  @Get('work-orders/:workOrderId/assignments')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'Assignments, oldest first: the active one and those it replaced' })
  @ApiOkResponse({ type: [WorkOrderAssignmentDto] })
  async assignments(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string): Promise<WorkOrderAssignmentDto[]> {
    return this.tenantDb.run(ctx, (tx) => this.dispatch.assignments(tx, ctx, id));
  }

  @Post('work-orders/:workOrderId/assignments')
  @HttpCode(200)
  @RequirePermission('maintenance.assign')
  @ApiOperation({ summary: 'Assign (or reassign) to a staff member or an insured supplier; a supplier without valid insurance needs a reason and maintenance.approve (P8-D7)' })
  @ApiHeader({ name: 'If-Match', required: true })
  @ApiOkResponse({ type: WorkOrderDto })
  async assign(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: AssignWorkOrderBody, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response): Promise<WorkOrderDto> {
    const version = requireIfMatch(ifMatch);
    const dto = await this.tenantDb.run(ctx, async (tx) => {
      await this.dispatch.assign(tx, ctx, id, version, body);
      return this.workOrders.get(tx, ctx, id);
    });
    return withEtag(res, dto);
  }

  @Post('work-orders/:workOrderId/schedule')
  @HttpCode(200)
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'Book or move the visit of the active assignment (those who assign, or the assignee)' })
  @ApiOkResponse({ type: [WorkOrderAssignmentDto] })
  async schedule(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: ScheduleVisitBody): Promise<WorkOrderAssignmentDto[]> {
    return this.tenantDb.run(ctx, (tx) => this.dispatch.schedule(tx, ctx, id, body));
  }

  @Get('work-orders/:workOrderId/quotes')
  @RequirePermission('maintenance.view')
  @ApiOkResponse({ type: [QuoteDto] })
  async quotes(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string): Promise<QuoteDto[]> {
    return this.tenantDb.run(ctx, (tx) => this.dispatch.quotes(tx, ctx, id));
  }

  @Post('work-orders/:workOrderId/quotes')
  @RequirePermission('maintenance.assign')
  @ApiOperation({ summary: "Record a supplier's quote, with the quote document uploaded to the work order" })
  @ApiCreatedResponse({ type: [QuoteDto] })
  async addQuote(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: AddQuoteBody): Promise<QuoteDto[]> {
    return this.tenantDb.run(ctx, (tx) => this.dispatch.addQuote(tx, ctx, id, body));
  }

  @Post('work-orders/:workOrderId/quotes/:quoteId/accept')
  @HttpCode(200)
  @RequirePermission('maintenance.assign')
  @ApiOperation({ summary: 'Accept a quote before the work starts: its total becomes the cost the landlord is asked about' })
  @ApiOkResponse({ type: [QuoteDto] })
  async acceptQuote(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Param('quoteId', UUID_PARAM) quoteId: string): Promise<QuoteDto[]> {
    return this.tenantDb.run(ctx, (tx) => this.dispatch.acceptQuote(tx, ctx, id, quoteId));
  }

  @Post('work-orders/:workOrderId/quotes/:quoteId/reject')
  @HttpCode(200)
  @RequirePermission('maintenance.assign')
  @ApiOkResponse({ type: [QuoteDto] })
  async rejectQuote(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Param('quoteId', UUID_PARAM) quoteId: string, @Body() body: RejectQuoteBody): Promise<QuoteDto[]> {
    return this.tenantDb.run(ctx, (tx) => this.dispatch.rejectQuote(tx, ctx, id, quoteId, body));
  }

  @Post('work-orders/:workOrderId/approval-requests')
  @HttpCode(200)
  @RequirePermission('maintenance.assign')
  @ApiOperation({ summary: "Ask the landlord to approve the cost when it is above the agreement's limit, or the agreement sets none (P8-D9)" })
  @ApiHeader({ name: 'If-Match', required: true })
  @ApiOkResponse({ type: WorkOrderDto })
  async requestApproval(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: RequestApprovalBody, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response): Promise<WorkOrderDto> {
    const version = requireIfMatch(ifMatch);
    const dto = await this.tenantDb.run(ctx, async (tx) => {
      await this.dispatch.requestApproval(tx, ctx, id, version, body);
      return this.workOrders.get(tx, ctx, id);
    });
    return withEtag(res, dto);
  }

  @Post('work-orders/:workOrderId/approval')
  @HttpCode(200)
  @RequirePermission('maintenance.approve')
  @ApiOperation({ summary: "Record the landlord's written decision, with its evidence uploaded to the work order (MR-7)" })
  @ApiHeader({ name: 'If-Match', required: true })
  @ApiOkResponse({ type: WorkOrderDto })
  async recordDecision(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: RecordDecisionBody, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response): Promise<WorkOrderDto> {
    const version = requireIfMatch(ifMatch);
    const dto = await this.tenantDb.run(ctx, async (tx) => {
      await this.dispatch.recordDecision(tx, ctx, id, version, body);
      return this.workOrders.get(tx, ctx, id);
    });
    return withEtag(res, dto);
  }

  @Get('suppliers')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'Suppliers with their insurance on file, open jobs and last assignment (SU-1)' })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'q', required: false, description: 'Name' })
  @ApiQuery({ name: 'sort', required: false, enum: ['name', '-name'] })
  @ApiQuery({ name: 'filter[insurance]', required: false, description: `Any of ${INSURANCE_STATUSES.join(', ')}` })
  @ApiQuery({ name: 'filter[contactId]', required: false, description: 'These contacts only (the supplier panel of a contact record, X-C4)' })
  @ApiOkResponse({ type: SupplierPageDto })
  async suppliers(@Tenant() ctx: TenantContext, @Query() query: ListQueryInput): Promise<SupplierPageDto> {
    const parsed = parseListQuery<SupplierSortField>(query, SUPPLIER_SORT, SUPPLIER_FILTERS);
    return this.tenantDb.run(ctx, (tx) => this.dispatch.suppliers(tx, ctx, parsed));
  }

  @Post('suppliers/:contactId/insurance')
  @HttpCode(200)
  @RequirePermission('maintenance.assign')
  @ApiOperation({ summary: "Record when a supplier's insurance document ends (P8-D7)" })
  @ApiOkResponse({ type: SupplierInsuranceDto })
  async recordInsurance(@Tenant() ctx: TenantContext, @Param('contactId', UUID_PARAM) contactId: string, @Body() body: RecordInsuranceBody): Promise<SupplierInsuranceDto> {
    return this.tenantDb.run(ctx, (tx) => this.dispatch.recordInsurance(tx, ctx, contactId, body));
  }
}

function withEtag(res: Response, dto: WorkOrderDto): WorkOrderDto {
  setVersionEtag(res, dto.version);
  return dto;
}
