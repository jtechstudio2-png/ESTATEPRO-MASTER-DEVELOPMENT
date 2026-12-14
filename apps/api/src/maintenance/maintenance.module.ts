import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { LettingsModule } from '../lettings/lettings.module.js';
import { PropertiesModule } from '../properties/properties.module.js';
import { MaintenanceSettingsService } from './maintenance-settings.service.js';
import { PlannedMaintenanceController } from './planned-maintenance.controller.js';
import { PlannedMaintenanceService } from './planned-maintenance.service.js';
import { WorkOrderDispatchController } from './work-order-dispatch.controller.js';
import { WorkOrderDispatchService } from './work-order-dispatch.service.js';
import { WorkOrderExecutionController } from './work-order-execution.controller.js';
import { WorkOrderExecutionService } from './work-order-execution.service.js';
import { MaintenanceSettingsController, WorkOrdersController } from './work-orders.controller.js';
import { WorkOrdersService } from './work-orders.service.js';

/**
 * Maintenance (Phase 8): work orders, triage and SLAs, settings (M1);
 * assignment, suppliers, quotes and landlord approval (M2); work,
 * evidence, completion, close and recharge (M3); planned maintenance and
 * SLA breaches (M4); later portals and technician jobs (M5).
 */
@Module({
  imports: [AuthModule, DocumentsModule, LettingsModule, PropertiesModule],
  controllers: [WorkOrdersController, WorkOrderDispatchController, WorkOrderExecutionController, PlannedMaintenanceController, MaintenanceSettingsController],
  providers: [WorkOrdersService, WorkOrderDispatchService, WorkOrderExecutionService, PlannedMaintenanceService, MaintenanceSettingsService],
  exports: [WorkOrdersService],
})
export class MaintenanceModule {}
