import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { LettingsModule } from '../lettings/lettings.module.js';
import { PropertiesModule } from '../properties/properties.module.js';
import { MaintenanceSettingsService } from './maintenance-settings.service.js';
import { WorkOrderDispatchController } from './work-order-dispatch.controller.js';
import { WorkOrderDispatchService } from './work-order-dispatch.service.js';
import { WorkOrderExecutionController } from './work-order-execution.controller.js';
import { WorkOrderExecutionService } from './work-order-execution.service.js';
import { MaintenanceSettingsController, WorkOrdersController } from './work-orders.controller.js';
import { WorkOrdersService } from './work-orders.service.js';

/**
 * Maintenance (Phase 8): work orders, triage and SLAs, settings (M1);
 * assignment, suppliers, quotes and landlord approval (M2); work,
 * evidence, completion, close and recharge (M3); later planned maintenance (M4),
 * portals and technician jobs (M5).
 */
@Module({
  imports: [AuthModule, DocumentsModule, LettingsModule, PropertiesModule],
  controllers: [WorkOrdersController, WorkOrderDispatchController, WorkOrderExecutionController, MaintenanceSettingsController],
  providers: [WorkOrdersService, WorkOrderDispatchService, WorkOrderExecutionService, MaintenanceSettingsService],
  exports: [WorkOrdersService],
})
export class MaintenanceModule {}
