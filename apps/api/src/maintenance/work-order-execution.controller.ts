import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

import { RequirePermission, Tenant } from '../auth/decorators.js';
import { requireIfMatch, setVersionEtag } from '../common/http.js';
import { Problems } from '../common/problem.js';
import type { TenantContext } from '../common/request-context.js';
import { TenantDb, type Tx } from '../database/database.module.js';
import { WorkOrderExecutionService } from './work-order-execution.service.js';
import { AddPhotoBody, AddWorkLogBody, CloseWorkOrderBody, CompleteWorkOrderBody, ReasonBody, WorkLogDto, WorkOrderDto, WorkOrderPhotoDto } from './work-orders.dto.js';
import { WorkOrdersService } from './work-orders.service.js';

const UUID_PARAM = new ParseUUIDPipe({ exceptionFactory: () => Problems.notFound() });

/**
 * Work orders, M3: start, hold, resume, work logs, photos, completion with
 * evidence, "not fixed", and close with cost, recharge and the unit (Phase 8;
 * MNT-06, MNT-07; MR-8 to MR-10, TJ-2, TJ-3).
 */
@ApiTags('Work orders')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Company-Id', required: true })
@Controller('api/v1')
export class WorkOrderExecutionController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly execution: WorkOrderExecutionService,
    private readonly workOrders: WorkOrdersService,
  ) {}

  @Post('work-orders/:workOrderId/start')
  @HttpCode(200)
  @RequirePermission('maintenance.update')
  @ApiOperation({ summary: 'Start the work: someone is assigned and the landlord\'s approval does not hold it up (P8-D9)' })
  @ApiHeader({ name: 'If-Match', required: true })
  @ApiOkResponse({ type: WorkOrderDto })
  async start(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response): Promise<WorkOrderDto> {
    const version = requireIfMatch(ifMatch);
    return this.change(ctx, id, res, (tx) => this.execution.start(tx, ctx, id, version));
  }

  @Post('work-orders/:workOrderId/hold')
  @HttpCode(200)
  @RequirePermission('maintenance.update')
  @ApiOperation({ summary: 'Put work in progress on hold with a reason; the SLA clock keeps running (P8-D5)' })
  @ApiHeader({ name: 'If-Match', required: true })
  @ApiOkResponse({ type: WorkOrderDto })
  async hold(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: ReasonBody, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response): Promise<WorkOrderDto> {
    const version = requireIfMatch(ifMatch);
    return this.change(ctx, id, res, (tx) => this.execution.hold(tx, ctx, id, version, body.reason));
  }

  @Post('work-orders/:workOrderId/resume')
  @HttpCode(200)
  @RequirePermission('maintenance.update')
  @ApiHeader({ name: 'If-Match', required: true })
  @ApiOkResponse({ type: WorkOrderDto })
  async resume(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response): Promise<WorkOrderDto> {
    const version = requireIfMatch(ifMatch);
    return this.change(ctx, id, res, (tx) => this.execution.resume(tx, ctx, id, version));
  }

  @Get('work-orders/:workOrderId/work-logs')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'Time, labour and materials recorded, oldest first' })
  @ApiOkResponse({ type: [WorkLogDto] })
  async workLogs(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string): Promise<WorkLogDto[]> {
    return this.tenantDb.run(ctx, (tx) => this.execution.workLogs(tx, ctx, id));
  }

  @Post('work-orders/:workOrderId/work-logs')
  @RequirePermission('maintenance.update')
  @ApiOperation({ summary: 'Record time, labour and materials on started work (corrections are further entries)' })
  @ApiCreatedResponse({ type: [WorkLogDto] })
  async addWorkLog(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: AddWorkLogBody): Promise<WorkLogDto[]> {
    return this.tenantDb.run(ctx, (tx) => this.execution.addWorkLog(tx, ctx, id, body));
  }

  @Get('work-orders/:workOrderId/photos')
  @RequirePermission('maintenance.view')
  @ApiOkResponse({ type: [WorkOrderPhotoDto] })
  async photos(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string): Promise<WorkOrderPhotoDto[]> {
    return this.tenantDb.run(ctx, (tx) => this.execution.photos(tx, ctx, id));
  }

  @Post('work-orders/:workOrderId/photos')
  @RequirePermission('maintenance.update')
  @ApiOperation({ summary: 'Add a photo uploaded to the work order, with its stage and a caption (W8-S1)' })
  @ApiCreatedResponse({ type: [WorkOrderPhotoDto] })
  async addPhoto(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: AddPhotoBody): Promise<WorkOrderPhotoDto[]> {
    return this.tenantDb.run(ctx, (tx) => this.execution.addPhoto(tx, ctx, id, body));
  }

  @Delete('work-orders/:workOrderId/photos/:documentId')
  @RequirePermission('maintenance.update')
  @ApiOperation({ summary: 'Remove a photo while the work is open (kept as evidence once completed)' })
  @ApiOkResponse({ type: [WorkOrderPhotoDto] })
  async removePhoto(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Param('documentId', UUID_PARAM) documentId: string): Promise<WorkOrderPhotoDto[]> {
    return this.tenantDb.run(ctx, (tx) => this.execution.removePhoto(tx, ctx, id, documentId));
  }

  @Post('work-orders/:workOrderId/complete')
  @HttpCode(200)
  @RequirePermission('maintenance.update')
  @ApiOperation({ summary: 'Complete with what was done, the "after" photo where the category needs one, and a supplier\'s invoice (P8-D16)' })
  @ApiHeader({ name: 'If-Match', required: true })
  @ApiOkResponse({ type: WorkOrderDto })
  async complete(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: CompleteWorkOrderBody, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response): Promise<WorkOrderDto> {
    const version = requireIfMatch(ifMatch);
    return this.change(ctx, id, res, (tx) => this.execution.complete(tx, ctx, id, version, body));
  }

  @Post('work-orders/:workOrderId/reopen')
  @HttpCode(200)
  @RequirePermission('maintenance.close')
  @ApiOperation({ summary: '"Not fixed": back to In progress with the reason (P8-D4)' })
  @ApiHeader({ name: 'If-Match', required: true })
  @ApiOkResponse({ type: WorkOrderDto })
  async reopen(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: ReasonBody, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response): Promise<WorkOrderDto> {
    const version = requireIfMatch(ifMatch);
    return this.change(ctx, id, res, (tx) => this.execution.reopen(tx, ctx, id, version, body.reason));
  }

  @Post('work-orders/:workOrderId/close')
  @HttpCode(200)
  @RequirePermission('maintenance.close')
  @ApiOperation({ summary: 'Close with the actual cost and who pays; recharge the tenant (rent.manage); make the unit available (property.update)' })
  @ApiHeader({ name: 'If-Match', required: true })
  @ApiOkResponse({ type: WorkOrderDto })
  async close(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string, @Body() body: CloseWorkOrderBody, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response): Promise<WorkOrderDto> {
    const version = requireIfMatch(ifMatch);
    return this.change(ctx, id, res, (tx) => this.execution.close(tx, ctx, id, version, body));
  }

  private async change(ctx: TenantContext, id: string, res: Response, run: (tx: Tx) => Promise<void>): Promise<WorkOrderDto> {
    const dto = await this.tenantDb.run(ctx, async (tx) => {
      await run(tx);
      return this.workOrders.get(tx, ctx, id);
    });
    setVersionEtag(res, dto.version);
    return dto;
  }
}
