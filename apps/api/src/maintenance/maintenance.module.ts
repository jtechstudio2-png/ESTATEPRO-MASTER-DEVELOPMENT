import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { PropertiesModule } from '../properties/properties.module.js';
import { MaintenanceSettingsService } from './maintenance-settings.service.js';
import { MaintenanceSettingsController, WorkOrdersController } from './work-orders.controller.js';
import { WorkOrdersService } from './work-orders.service.js';

/**
 * Maintenance (Phase 8): work orders, triage and SLAs, settings (M1); later
 * assignment and quotes (M2), work and close (M3), planned maintenance (M4),
 * portals and technician jobs (M5).
 */
@Module({
  imports: [AuthModule, PropertiesModule],
  controllers: [WorkOrdersController, MaintenanceSettingsController],
  providers: [WorkOrdersService, MaintenanceSettingsService],
  exports: [WorkOrdersService],
})
export class MaintenanceModule {}
