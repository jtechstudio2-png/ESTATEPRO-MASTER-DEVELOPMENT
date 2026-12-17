import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';

import { MoneyDto } from '../common/money.js';
import { RefLabelDto } from '../contacts/dto.js';
import { PageDto } from '../properties/dto.js';
import { PHOTO_STAGES, WORK_ORDER_STATUSES } from './work-orders.dto.js';

const trim = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.trim() : value);
const notNull = (_object: unknown, value: unknown) => value !== undefined && value !== null;
const HINT = 'Only what is needed for the repair: no identity or bank numbers (#35)';

// ----------------------------------------------------------------- portal repairs (PT-5, PT-6, PL-3, PL-4; P8-D10)

export class PortalVisitDto {
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) start!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) end!: string | null;
}

export class PortalRepairSummaryDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() reference!: string;
  @ApiProperty() title!: string;
  @ApiProperty() categoryCode!: string;
  @ApiProperty({ enum: WORK_ORDER_STATUSES }) status!: string;
  @ApiProperty({ type: RefLabelDto }) property!: RefLabelDto;
  @ApiProperty({ type: RefLabelDto, nullable: true, description: 'Null for common areas' }) unit!: RefLabelDto | null;
  @ApiProperty({ format: 'date-time' }) reportedAt!: string;
  @ApiProperty({ type: PortalVisitDto, nullable: true, description: 'The booked visit of the active assignment' }) visit!: PortalVisitDto | null;
  @ApiProperty({ type: String, nullable: true, description: 'Who is assigned, by name (for access)' }) assignee!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) completedAt!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) closedAt!: string | null;
}

export class PortalRepairPageDto {
  @ApiProperty({ type: [PortalRepairSummaryDto] }) data!: PortalRepairSummaryDto[];
  @ApiProperty({ type: PageDto }) page!: PageDto;
}

export class PortalTimelineDto {
  @ApiProperty({ enum: WORK_ORDER_STATUSES }) status!: string;
  @ApiProperty({ format: 'date-time' }) at!: string;
}

export class PortalRepairUpdateDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() body!: string;
  @ApiProperty({ enum: ['you', 'agency', 'tenant', 'landlord'] }) author!: 'you' | 'agency' | 'tenant' | 'landlord';
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class PortalRepairPhotoDto {
  @ApiProperty({ type: RefLabelDto }) document!: RefLabelDto;
  @ApiProperty({ enum: PHOTO_STAGES }) stage!: string;
  @ApiProperty({ type: String, nullable: true }) caption!: string | null;
  @ApiProperty({ description: 'Added by the signed-in contact' }) mine!: boolean;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class PortalRepairCostDto {
  @ApiProperty({ type: MoneyDto }) actualCost!: MoneyDto;
  @ApiProperty({ enum: ['landlord', 'tenant', 'agency', 'insurance', 'warranty', 'none'] }) responsibility!: string;
}

export class PortalRepairApprovalDto {
  @ApiProperty({ enum: ['not_required', 'pending', 'approved', 'rejected'] }) status!: string;
  @ApiProperty({ type: MoneyDto, nullable: true, description: 'The amount asked in the current or last round' }) amount!: MoneyDto | null;
}

export class PortalRepairDto extends PortalRepairSummaryDto {
  @ApiProperty() description!: string;
  @ApiProperty({ enum: ['you', 'tenant', 'landlord', 'agency'], description: 'Who reported it; tenants are not named to landlords (W8-D5)' }) reportedBy!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Shown to the person who reported it' }) accessInstructions!: string | null;
  @ApiProperty({ type: String, nullable: true }) tenantAvailability!: string | null;
  @ApiProperty({ type: Boolean, nullable: true }) permissionToEnter!: boolean | null;
  @ApiProperty({ type: [PortalTimelineDto] }) timeline!: PortalTimelineDto[];
  @ApiProperty({ type: [PortalRepairUpdateDto], description: 'Updates whose audience includes the viewer, and their own' }) updates!: PortalRepairUpdateDto[];
  @ApiProperty({ type: [PortalRepairPhotoDto], description: 'Photos that passed the scan, and the viewer\'s own' }) photos!: PortalRepairPhotoDto[];
  @ApiProperty({ type: String, nullable: true, format: 'date-time' }) tenantConfirmedAt!: string | null;
  @ApiProperty({ type: PortalRepairCostDto, nullable: true, description: 'Landlords, once closed (P8-D10)' }) cost!: PortalRepairCostDto | null;
  @ApiProperty({ type: PortalRepairApprovalDto, nullable: true, description: 'Landlords' }) approval!: PortalRepairApprovalDto | null;
  @ApiProperty() canMessage!: boolean;
  @ApiProperty() canAddPhoto!: boolean;
  @ApiProperty({ description: 'Tenants: the work is completed and not yet confirmed' }) canConfirm!: boolean;
}

export class PortalPlaceDto {
  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: 'Tenants: the running lease' }) leaseId!: string | null;
  @ApiProperty({ type: RefLabelDto }) property!: RefLabelDto;
  @ApiProperty({ type: RefLabelDto, nullable: true, description: 'Null: common areas (landlords)' }) unit!: RefLabelDto | null;
}

export class PortalCategoryDto {
  @ApiProperty() code!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ description: 'A company emergency category (P8-D15)' }) emergency!: boolean;
}

export class PortalRepairOptionsDto {
  @ApiProperty({ type: [PortalPlaceDto], description: 'Where the contact may report a problem' }) places!: PortalPlaceDto[];
  @ApiProperty({ type: [PortalCategoryDto] }) categories!: PortalCategoryDto[];
  @ApiProperty({ type: String, nullable: true, description: 'The company\'s emergency guidance (P8-D15)' }) emergencyGuidance!: string | null;
}

export class PortalReportRepairBody {
  @ApiPropertyOptional({ format: 'uuid', description: 'Tenants: the running lease of the unit' }) @IsOptional() @IsUUID() leaseId?: string;
  @ApiPropertyOptional({ format: 'uuid', description: 'Landlords: the property' }) @IsOptional() @IsUUID() propertyId?: string;
  @ApiPropertyOptional({ format: 'uuid', description: 'Landlords: the unit; left out for common areas' }) @IsOptional() @IsUUID() unitId?: string;
  @ApiProperty({ example: 'plumbing' }) @Transform(trim) @IsString() @MinLength(1) @MaxLength(50) categoryCode!: string;
  @ApiProperty({ maxLength: 200 }) @Transform(trim) @IsString() @MinLength(1) @MaxLength(200) title!: string;
  @ApiProperty({ maxLength: 4000, description: HINT }) @Transform(trim) @IsString() @MinLength(1) @MaxLength(4000) description!: string;
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000, description: HINT }) @IsOptional() @ValidateIf(notNull) @Transform(trim) @IsString() @MaxLength(1000) accessInstructions?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 }) @IsOptional() @ValidateIf(notNull) @Transform(trim) @IsString() @MaxLength(500) tenantAvailability?: string | null;
  @ApiPropertyOptional({ type: Boolean, nullable: true }) @IsOptional() @ValidateIf(notNull) @IsBoolean() permissionToEnter?: boolean | null;
}

export class PortalMessageBody {
  @ApiProperty({ maxLength: 2000, description: HINT }) @Transform(trim) @IsString() @MinLength(1) @MaxLength(2000) body!: string;
}

export class PortalConfirmBody {
  @ApiProperty({ description: 'true: it is fixed; false: not fixed (reopens the work, P8-D4)' }) @IsBoolean() fixed!: boolean;
  @ApiPropertyOptional({ maxLength: 2000, description: 'Required when not fixed: what is still wrong' }) @IsOptional() @Transform(trim) @IsString() @MinLength(3) @MaxLength(2000) reason?: string;
}

export class PortalPhotoUploadBody {
  @ApiProperty({ maxLength: 200 }) @Transform(trim) @IsString() @MinLength(1) @MaxLength(200) fileName!: string;
  @ApiProperty({ enum: ['image/jpeg', 'image/png'] }) @IsIn(['image/jpeg', 'image/png']) contentType!: string;
  @ApiProperty({ minimum: 1 }) @IsInt() @Min(1) @Max(1_000_000_000) size!: number;
  @ApiProperty({ description: 'SHA-256 of the file, hex' }) @Matches(/^[0-9a-f]{64}$/) sha256!: string;
}

export class PortalPhotoConfirmBody {
  @ApiPropertyOptional({ maxLength: 200, description: HINT }) @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(200) caption?: string;
}

export class PortalApprovalDto {
  @ApiProperty({ type: PortalRepairSummaryDto }) workOrder!: PortalRepairSummaryDto;
  @ApiProperty({ type: MoneyDto, nullable: true, description: 'The amount asked (the accepted quote, else the estimate)' }) amount!: MoneyDto | null;
  @ApiProperty({ type: MoneyDto, nullable: true, description: 'Your agreement\'s approval limit' }) limit!: MoneyDto | null;
  @ApiProperty({ type: String, nullable: true, enum: ['quote', 'estimate'] }) basis!: 'quote' | 'estimate' | null;
  @ApiProperty({ type: String, nullable: true, description: 'Who quoted, by name' }) supplier!: string | null;
  @ApiProperty({ type: RefLabelDto, nullable: true, description: 'The quote document (download it from the documents area)' }) quoteDocument!: RefLabelDto | null;
}

export class PortalDecisionBody {
  @ApiProperty({ enum: ['approved', 'rejected'] }) @IsIn(['approved', 'rejected']) decision!: 'approved' | 'rejected';
  @ApiPropertyOptional({ maxLength: 500, description: 'Required to reject' }) @IsOptional() @Transform(trim) @IsString() @MinLength(1) @MaxLength(500) reason?: string;
}

// ----------------------------------------------------------------- technician jobs (TJ-1, TJ-2; #10; P8-D8, P8-D11)

export class JobSummaryDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() reference!: string;
  @ApiProperty({ enum: WORK_ORDER_STATUSES }) status!: string;
  @ApiProperty({ type: String, nullable: true }) priorityCode!: string | null;
  @ApiProperty({ type: String, nullable: true }) priorityName!: string | null;
  @ApiProperty() categoryCode!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ type: RefLabelDto }) property!: RefLabelDto;
  @ApiProperty({ type: RefLabelDto, nullable: true }) unit!: RefLabelDto | null;
  @ApiProperty({ example: 'Africa/Accra', description: "The property's time zone (M6)" }) timezone!: string;
  @ApiProperty({ type: PortalVisitDto, nullable: true }) visit!: PortalVisitDto | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time', description: 'The running SLA due time: response, then resolution' }) dueAt!: string | null;
  @ApiProperty() overdue!: boolean;
}

export class MyJobsDto {
  @ApiProperty({ type: [JobSummaryDto], description: 'Active assignments, by booked visit then due time' }) jobs!: JobSummaryDto[];
  @ApiProperty({ type: [JobSummaryDto], description: 'Completed today (the property\'s day), still assigned until closed' }) doneToday!: JobSummaryDto[];
}

export class JobContactDto {
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true, description: 'E.164, while the job is assigned to you' }) phone!: string | null;
}

export class JobUpdateDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() body!: string;
  @ApiProperty({ enum: ['internal', 'tenant', 'all_parties'] }) visibility!: string;
  @ApiProperty() author!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class JobDto extends JobSummaryDto {
  @ApiProperty() description!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Shown while the job is assigned to you (P8-D10)' }) accessInstructions!: string | null;
  @ApiProperty({ type: String, nullable: true }) tenantAvailability!: string | null;
  @ApiProperty({ type: Boolean, nullable: true }) permissionToEnter!: boolean | null;
  @ApiProperty({ type: String, nullable: true, description: 'The property address (Directions)' }) address!: string | null;
  @ApiProperty({ type: JobContactDto, nullable: true, description: 'Who to call for access (the person who reported it)' }) contactForAccess!: JobContactDto | null;
  @ApiProperty({ type: [JobUpdateDto], description: 'Internal and tenant-audience updates' }) updates!: JobUpdateDto[];
  @ApiProperty({ description: 'The category needs an "after" photo to complete' }) photosRequired!: boolean;
  @ApiProperty() canStart!: boolean;
  @ApiProperty() canHold!: boolean;
  @ApiProperty() canResume!: boolean;
  @ApiProperty() canComplete!: boolean;
  @ApiProperty() version!: number;
}
