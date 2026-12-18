import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { RequirePermission, Tenant } from '../auth/decorators.js';
import { Problems } from '../common/problem.js';
import type { TenantContext } from '../common/request-context.js';
import { TenantDb } from '../database/database.module.js';
import { MyJobsService } from './my-jobs.service.js';
import { JobDto, MyJobsDto } from './portal-repairs.dto.js';

const UUID_PARAM = new ParseUUIDPipe({ exceptionFactory: () => Problems.notFound() });

/** My jobs (Phase 8 M5; issue #10; TJ-1, TJ-2): the signed-in member's assigned work. */
@ApiTags('Work orders')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Company-Id', required: true })
@Controller('api/v1/me/jobs')
export class MyJobsController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly jobs: MyJobsService,
  ) {}

  @Get()
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'Work orders actively assigned to you, by booked visit then due time; and those you completed today' })
  @ApiOkResponse({ type: MyJobsDto })
  list(@Tenant() ctx: TenantContext): Promise<MyJobsDto> {
    return this.tenantDb.run(ctx, (tx) => this.jobs.list(tx, ctx));
  }

  @Get(':workOrderId')
  @RequirePermission('maintenance.view')
  @ApiOperation({ summary: 'A job assigned to you: access details and who to call while assigned, the address, internal and tenant updates; no costs or quotes' })
  @ApiOkResponse({ type: JobDto })
  get(@Tenant() ctx: TenantContext, @Param('workOrderId', UUID_PARAM) id: string): Promise<JobDto> {
    return this.tenantDb.run(ctx, (tx) => this.jobs.get(tx, ctx, id));
  }
}
