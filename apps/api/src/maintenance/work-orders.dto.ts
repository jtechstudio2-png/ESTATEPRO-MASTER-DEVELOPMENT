import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { RefLabelDto } from '../contacts/dto.js';
import { PageDto } from '../properties/dto.js';

export const WORK_ORDER_STATUSES = ['reported', 'assigned', 'awaiting_approval', 'in_progress', 'on_hold', 'completed', 'closed', 'cancelled'] as const;
export const OPEN_STATUSES = ['reported', 'assigned', 'awaiting_approval', 'in_progress', 'on_hold', 'completed'] as const;
export const WORK_ORDER_QUEUES = ['untriaged', 'unassigned', 'breaching', 'awaiting_approval', 'on_hold', 'to_close'] as const;
export const STAFF_SOURCES = ['staff', 'phone', 'email', 'inspection'] as const;
export const UPDATE_AUDIENCES = ['internal', 'tenant', 'landlord', 'all_parties'] as const;
export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

const notNull = (_object: unknown, value: unknown) => value !== undefined && value !== null;
const trim = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.trim() : value);
const TEXT_GUIDANCE = 'Only what the job needs: no identity, bank or medical details (#35). Erased with the reporter (ADR-009 §7)';
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

// ----------------------------------------------------------------- shared parts

export class WorkOrderPriorityDto {
  @ApiProperty({ example: 'urgent' }) code!: string;
  @ApiProperty({ example: 'Urgent' }) name!: string;
  @ApiProperty({ description: '1 is the most urgent' }) rank!: number;
}

export class WorkOrderDueDto {
  @ApiProperty({ enum: ['response', 'resolution'], description: 'The response clock runs until the first response, then the resolution clock' }) kind!: 'response' | 'resolution';
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty({ description: 'Past due and still open' }) breached!: boolean;
}

export class WorkOrderReporterDto {
  @ApiProperty({ enum: ['contact', 'member'] }) kind!: 'contact' | 'member';
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
}

// ----------------------------------------------------------------- reading (MR-1, MR-3)

export class WorkOrderSummaryDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'WO-2026-000044' }) reference!: string;
  @ApiProperty({ enum: WORK_ORDER_STATUSES }) status!: string;
  @ApiProperty({ type: WorkOrderPriorityDto, nullable: true, description: 'Null until triaged (§7.3 step 2)' }) priority!: WorkOrderPriorityDto | null;
  @ApiProperty({ example: 'plumbing', description: 'Picklist maintenance_category' }) categoryCode!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ type: RefLabelDto }) property!: RefLabelDto;
  @ApiProperty({ type: RefLabelDto, nullable: true, description: 'Null for common areas' }) unit!: RefLabelDto | null;
  @ApiProperty({ type: RefLabelDto, nullable: true }) lease!: RefLabelDto | null;
  @ApiProperty({ format: 'uuid' }) officeId!: string;
  @ApiProperty({ example: 'phone' }) source!: string;
  @ApiProperty({ format: 'date-time' }) reportedAt!: string;
  @ApiProperty({ type: WorkOrderDueDto, nullable: true, description: 'The running SLA clock; null until triaged and once completed, closed or cancelled' }) due!: WorkOrderDueDto | null;
  @ApiProperty({ type: String, nullable: true, description: 'The active assignee (member or supplier)' }) assignee!: string | null;
}

export class WorkOrderPageDto {
  @ApiProperty({ type: [WorkOrderSummaryDto] }) data!: WorkOrderSummaryDto[];
  @ApiProperty({ type: PageDto }) page!: PageDto;
}

export class WorkOrderUnitStateDto {
  @ApiProperty({ enum: ['available', 'under_maintenance', 'owner_occupied', 'unavailable'] }) availability!: string;
  @ApiProperty({ type: RefLabelDto, nullable: true, description: 'The work order the unit is "Under maintenance" for (W8-S4)' }) forWorkOrder!: RefLabelDto | null;
  @ApiProperty() version!: number;
}

export class WorkOrderDto extends WorkOrderSummaryDto {
  @ApiProperty() description!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Shown to staff and the active assignee only (P8-D10)' }) accessInstructions!: string | null;
  @ApiProperty({ type: String, nullable: true }) tenantAvailability!: string | null;
  @ApiProperty({ type: Boolean, nullable: true }) permissionToEnter!: boolean | null;
  @ApiProperty({ type: WorkOrderReporterDto, nullable: true }) reportedBy!: WorkOrderReporterDto | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time', description: 'First triage: the SLA clock started' }) triagedAt!: string | null;
  @ApiProperty({ type: RefLabelDto, nullable: true }) triagedBy!: RefLabelDto | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) responseDueAt!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) resolutionDueAt!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) firstRespondedAt!: string | null;
  @ApiProperty({ description: 'The priority runs on the clock, or within the office working hours (P8-D6)' }) businessHoursOnly!: boolean;
  @ApiProperty({ type: String, nullable: true }) onHoldReason!: string | null;
  @ApiProperty({ type: String, nullable: true }) cancelledReason!: string | null;
  @ApiProperty({ type: RefLabelDto, nullable: true }) duplicateOf!: RefLabelDto | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) completedAt!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) closedAt!: string | null;
  @ApiProperty({ enum: ['not_required', 'pending', 'approved', 'rejected'] }) approvalStatus!: string;
  @ApiProperty({ description: 'A company emergency category (P8-D15)' }) emergencyCategory!: boolean;
  @ApiProperty({ type: [RefLabelDto], description: 'Open work orders on the same unit (or common areas) and category' }) possibleDuplicates!: RefLabelDto[];
  @ApiProperty({ type: WorkOrderUnitStateDto, nullable: true }) unitState!: WorkOrderUnitStateDto | null;
  @ApiProperty() canTriage!: boolean;
  @ApiProperty() canCancel!: boolean;
  @ApiProperty() canUpdate!: boolean;
  @ApiProperty() version!: number;
}

export class WorkOrderUpdateDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() body!: string;
  @ApiProperty({ enum: UPDATE_AUDIENCES }) visibility!: string;
  @ApiProperty({ type: WorkOrderReporterDto }) author!: WorkOrderReporterDto;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class WorkOrderHistoryDto {
  @ApiProperty({ type: String, nullable: true }) fromStatus!: string | null;
  @ApiProperty() toStatus!: string;
  @ApiProperty({ format: 'date-time' }) changedAt!: string;
  @ApiProperty({ type: RefLabelDto, nullable: true }) changedBy!: RefLabelDto | null;
  @ApiProperty({ type: String, nullable: true, description: 'Hold or cancellation reason' }) note!: string | null;
}

// ----------------------------------------------------------------- writing (MR-2, MR-4, MR-8)

export class ReportedByInput {
  @ApiProperty({ enum: ['me', 'tenant', 'contact'], description: 'tenant: the primary tenant of the lease; contact: someone else' }) @IsIn(['me', 'tenant', 'contact']) kind!: 'me' | 'tenant' | 'contact';
  @ApiPropertyOptional({ format: 'uuid', description: 'With kind contact' }) @IsOptional() @IsUUID() contactId?: string;
}

export class ReportWorkOrderBody {
  @ApiProperty({ format: 'uuid' }) @IsUUID() propertyId!: string;
  @ApiPropertyOptional({ format: 'uuid', description: 'Left out: the common areas' }) @IsOptional() @IsUUID() unitId?: string;
  @ApiPropertyOptional({ format: 'uuid', description: "Left out: the unit's live lease, when it has one" }) @IsOptional() @IsUUID() leaseId?: string;
  @ApiProperty({ type: ReportedByInput }) @ValidateNested() @Type(() => ReportedByInput) reportedBy!: ReportedByInput;
  @ApiProperty({ enum: STAFF_SOURCES, description: 'The channel (portal reports come with M5)' }) @IsIn(STAFF_SOURCES) source!: (typeof STAFF_SOURCES)[number];
  @ApiProperty({ example: 'plumbing' }) @Transform(trim) @IsString() @MinLength(1) @MaxLength(50) categoryCode!: string;
  @ApiProperty({ maxLength: 200 }) @Transform(trim) @IsString() @MinLength(1) @MaxLength(200) title!: string;
  @ApiProperty({ maxLength: 4000, description: TEXT_GUIDANCE }) @Transform(trim) @IsString() @MinLength(1) @MaxLength(4000) description!: string;
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000, description: TEXT_GUIDANCE }) @IsOptional() @ValidateIf(notNull) @Transform(trim) @IsString() @MaxLength(1000) accessInstructions?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 }) @IsOptional() @ValidateIf(notNull) @Transform(trim) @IsString() @MaxLength(500) tenantAvailability?: string | null;
  @ApiPropertyOptional({ type: Boolean, nullable: true }) @IsOptional() @ValidateIf(notNull) @IsBoolean() permissionToEnter?: boolean | null;
}

export class TriageWorkOrderBody {
  @ApiPropertyOptional({ example: 'urgent', description: 'Sets the SLA (P8-D5); required unless duplicateOfId is given' }) @IsOptional() @IsString() @MaxLength(50) priorityCode?: string;
  @ApiPropertyOptional({ format: 'uuid', description: 'Cancels this request as a duplicate of that one' }) @IsOptional() @IsUUID() duplicateOfId?: string;
  @ApiPropertyOptional({ description: 'Mark the unit "Under maintenance" for this work order (P8-D14; needs property.update)' }) @IsOptional() @IsBoolean() unitUnderMaintenance?: boolean;
}

export class CancelWorkOrderBody {
  @ApiProperty({ maxLength: 500, description: 'Kept on the request and in its history' }) @Transform(trim) @IsString() @MinLength(3) @MaxLength(500) reason!: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() duplicateOfId?: string;
}

export class PostWorkOrderUpdateBody {
  @ApiProperty({ maxLength: 4000, description: TEXT_GUIDANCE }) @Transform(trim) @IsString() @MinLength(1) @MaxLength(4000) body!: string;
  @ApiProperty({ enum: UPDATE_AUDIENCES, description: 'Who sees it; internal is staff only (P8-D10)' }) @IsIn(UPDATE_AUDIENCES) visibility!: (typeof UPDATE_AUDIENCES)[number];
}

// ----------------------------------------------------------------- settings (ST-3)

export class DayHoursDto {
  @ApiProperty({ example: '08:00' }) @Matches(TIME) start!: string;
  @ApiProperty({ example: '17:00' }) @Matches(TIME) end!: string;
}

export class WeekHoursDto {
  @ApiPropertyOptional({ type: DayHoursDto, nullable: true }) @IsOptional() @ValidateIf(notNull) @ValidateNested() @Type(() => DayHoursDto) mon?: DayHoursDto | null;
  @ApiPropertyOptional({ type: DayHoursDto, nullable: true }) @IsOptional() @ValidateIf(notNull) @ValidateNested() @Type(() => DayHoursDto) tue?: DayHoursDto | null;
  @ApiPropertyOptional({ type: DayHoursDto, nullable: true }) @IsOptional() @ValidateIf(notNull) @ValidateNested() @Type(() => DayHoursDto) wed?: DayHoursDto | null;
  @ApiPropertyOptional({ type: DayHoursDto, nullable: true }) @IsOptional() @ValidateIf(notNull) @ValidateNested() @Type(() => DayHoursDto) thu?: DayHoursDto | null;
  @ApiPropertyOptional({ type: DayHoursDto, nullable: true }) @IsOptional() @ValidateIf(notNull) @ValidateNested() @Type(() => DayHoursDto) fri?: DayHoursDto | null;
  @ApiPropertyOptional({ type: DayHoursDto, nullable: true }) @IsOptional() @ValidateIf(notNull) @ValidateNested() @Type(() => DayHoursDto) sat?: DayHoursDto | null;
  @ApiPropertyOptional({ type: DayHoursDto, nullable: true }) @IsOptional() @ValidateIf(notNull) @ValidateNested() @Type(() => DayHoursDto) sun?: DayHoursDto | null;
}

export class OfficeHoursDto {
  @ApiProperty({ type: RefLabelDto }) office!: RefLabelDto;
  @ApiProperty({ type: WeekHoursDto, nullable: true, description: 'Null: not set; business-hours priorities run on the clock (P8-D6)' }) hours!: WeekHoursDto | null;
}

export class SlaPolicyDto {
  @ApiProperty({ example: 'urgent' }) priorityCode!: string;
  @ApiProperty() name!: string;
  @ApiProperty() rank!: number;
  @ApiProperty() responseMinutes!: number;
  @ApiProperty() resolutionMinutes!: number;
  @ApiProperty() businessHoursOnly!: boolean;
  @ApiProperty({ description: 'The company changed the platform default' }) companyOverride!: boolean;
}

export class MaintenanceSettingsDto {
  @ApiProperty({ type: [SlaPolicyDto] }) priorities!: SlaPolicyDto[];
  @ApiProperty({ type: [OfficeHoursDto] }) workingHours!: OfficeHoursDto[];
  @ApiProperty({ description: 'Always false until reviewed public holidays exist (#23, P8-D6); company closures are applied' }) publicHolidaysApplied!: boolean;
  @ApiProperty({ type: [String], description: 'Categories reported as emergencies (P8-D15)' }) emergencyCategories!: string[];
  @ApiProperty({ type: String, nullable: true, description: "The company's guidance shown with an emergency category; none until set" }) emergencyGuidance!: string | null;
  @ApiProperty({ type: [String], description: 'Categories that need a photo at completion (P8-D16)' }) photoRequiredCategories!: string[];
}

export class OfficeHoursInput {
  @ApiProperty({ format: 'uuid' }) @IsUUID() officeId!: string;
  @ApiProperty({ type: WeekHoursDto, nullable: true }) @ValidateIf(notNull) @IsObject() @ValidateNested() @Type(() => WeekHoursDto) hours!: WeekHoursDto | null;
}

export class MaintenanceSettingsBody {
  @ApiPropertyOptional({ type: [OfficeHoursInput], maxItems: 200 }) @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => OfficeHoursInput) workingHours?: OfficeHoursInput[];
  @ApiPropertyOptional({ type: [String], maxItems: 50 }) @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) emergencyCategories?: string[];
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 2000 }) @IsOptional() @ValidateIf(notNull) @Transform(trim) @IsString() @MaxLength(2000) emergencyGuidance?: string | null;
  @ApiPropertyOptional({ type: [String], maxItems: 50 }) @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) photoRequiredCategories?: string[];
}

export class SlaPolicyBody {
  @ApiProperty({ minimum: 1, maximum: 525600 }) @IsInt() @Min(1) @Max(525600) responseMinutes!: number;
  @ApiProperty({ minimum: 1, maximum: 525600 }) @IsInt() @Min(1) @Max(525600) resolutionMinutes!: number;
  @ApiProperty() @IsBoolean() businessHoursOnly!: boolean;
}
