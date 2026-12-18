import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { LettingsModule } from '../lettings/lettings.module.js';
import { PropertiesModule } from '../properties/properties.module.js';
import { MaintenanceDashboardController } from './maintenance-dashboard.controller.js';
import { MaintenanceDashboardService } from './maintenance-dashboard.service.js';
import { MaintenanceSettingsService } from './maintenance-settings.service.js';
import { MyJobsController } from './my-jobs.controller.js';
import { MyJobsService } from './my-jobs.service.js';
import { PlannedMaintenanceController } from './planned-maintenance.controller.js';
import { PlannedMaintenanceService } from './planned-maintenance.service.js';
import { PortalRepairsController } from './portal-repairs.controller.js';
import { PortalRepairsService } from './portal-repairs.service.js';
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
 * SLA breaches (M4); repairs in the portals and technicians' jobs (M5);
 * the maintenance dashboard (M7).
 */
@Module({
  imports: [AuthModule, DocumentsModule, LettingsModule, PropertiesModule],
  controllers: [WorkOrdersController, WorkOrderDispatchController, WorkOrderExecutionController, PlannedMaintenanceController, PortalRepairsController, MyJobsController, MaintenanceSettingsController, MaintenanceDashboardController],
  providers: [WorkOrdersService, WorkOrderDispatchService, WorkOrderExecutionService, PlannedMaintenanceService, PortalRepairsService, MyJobsService, MaintenanceSettingsService, MaintenanceDashboardService],
  exports: [WorkOrdersService],
})
export class MaintenanceModule {}
