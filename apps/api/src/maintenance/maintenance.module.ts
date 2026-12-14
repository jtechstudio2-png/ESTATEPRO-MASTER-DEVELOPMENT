import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { PropertiesModule } from '../properties/properties.module.js';
import { MaintenanceSettingsService } from './maintenance-settings.service.js';
import { WorkOrderDispatchController } from './work-order-dispatch.controller.js';
import { WorkOrderDispatchService } from './work-order-dispatch.service.js';
import { MaintenanceSettingsController, WorkOrdersController } from './work-orders.controller.js';
import { WorkOrdersService } from './work-orders.service.js';

/**
 * Maintenance (Phase 8): work orders, triage and SLAs, settings (M1);
 * assignment, suppliers, quotes and landlord approval (M2); later work and close (M3), planned maintenance (M4),
 * portals and technician jobs (M5).
 */
@Module({
  imports: [AuthModule, DocumentsModule, PropertiesModule],
  controllers: [WorkOrdersController, WorkOrderDispatchController, MaintenanceSettingsController],
  providers: [WorkOrdersService, WorkOrderDispatchService, MaintenanceSettingsService],
  exports: [WorkOrdersService],
})
export class MaintenanceModule {}
