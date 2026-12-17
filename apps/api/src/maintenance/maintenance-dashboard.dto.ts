import { ApiProperty } from '@nestjs/swagger';

import { WorkOrderPriorityDto, WorkOrderSummaryDto } from './work-orders.dto.js';

export class MaintenanceRiskDto {
  @ApiProperty({ description: 'Work orders breaching or within a quarter of their SLA target (the list filter[queue]=at_risk)' }) count!: number;
  @ApiProperty({ type: [WorkOrderSummaryDto], description: 'The first ten: breached first, then the soonest due' }) rows!: WorkOrderSummaryDto[];
}

export class MaintenanceQueuesDto {
  @ApiProperty({ description: 'filter[queue]=unassigned' }) unassigned!: number;
  @ApiProperty({ description: 'filter[queue]=awaiting_approval' }) awaitingApproval!: number;
  @ApiProperty({ description: 'filter[queue]=on_hold' }) onHold!: number;
  @ApiProperty({ description: 'filter[queue]=to_close (completed, not closed)' }) toClose!: number;
}

export class SlaPerformanceRowDto {
  @ApiProperty({ type: WorkOrderPriorityDto }) priority!: WorkOrderPriorityDto;
  @ApiProperty({ description: 'Work orders closed in the period with this priority' }) jobs!: number;
  @ApiProperty({ description: 'Of those with a response target, how many had their first response by it' }) responseMet!: number;
  @ApiProperty() responseMeasured!: number;
  @ApiProperty({ description: 'Of those with a resolution target, how many were completed by it' }) resolutionMet!: number;
  @ApiProperty() resolutionMeasured!: number;
  @ApiProperty({ type: Number, nullable: true, description: 'Median minutes from triage to completion' }) medianResolutionMinutes!: number | null;
}

export class SlaPerformanceDto {
  @ApiProperty({ example: 90 }) days!: number;
  @ApiProperty({ format: 'date-time', description: 'Closed on or after this time' }) from!: string;
  @ApiProperty({ type: [SlaPerformanceRowDto] }) rows!: SlaPerformanceRowDto[];
  @ApiProperty({ description: 'False while public holidays are not applied to due times (P8-D6, #23): business-hours targets are approximate' }) publicHolidaysApplied!: boolean;
}

export class MaintenanceDashboardDto {
  @ApiProperty({ format: 'date-time' }) generatedAt!: string;
  @ApiProperty({ type: MaintenanceRiskDto }) slaRisk!: MaintenanceRiskDto;
  @ApiProperty({ type: MaintenanceQueuesDto }) queues!: MaintenanceQueuesDto;
  @ApiProperty({ type: SlaPerformanceDto }) performance!: SlaPerformanceDto;
}
