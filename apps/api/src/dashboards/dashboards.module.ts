import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { CrmSettingsService } from '../crm/crm-settings.service.js';
import { DashboardsController } from './dashboards.controller.js';
import { DashboardsService } from './dashboards.service.js';
import { RentDashboardService } from './rent-dashboard.service.js';

/** Dashboards (Phase 5 milestone C4, CA-14; rent dashboard, Phase 7 L7). */
@Module({
  imports: [AuthModule],
  controllers: [DashboardsController],
  providers: [DashboardsService, RentDashboardService, CrmSettingsService],
})
export class DashboardsModule {}
