import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

import { MoneyDto } from '../common/money.js';

export const PORTALS = ['tenant', 'landlord'] as const;
export const CAPACITIES = ['tenant', 'guarantor', 'landlord'] as const;
export const SHARE_PERMISSIONS = ['view', 'download'] as const;
export const INVITATION_STATES = ['open', 'expired', 'accepted', 'revoked'] as const;

// ----------------------------------------------------------------- PS-1

export class PortalCompanyDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class PortalContactDto {
  @ApiProperty() id!: string;
  @ApiProperty() displayName!: string;
}

export class PortalMeDto {
  @ApiProperty({ type: PortalCompanyDto }) company!: PortalCompanyDto;
  @ApiProperty({ type: [PortalCompanyDto], description: 'Every company where this sign-in has portal access (the company switcher)' })
  companies!: PortalCompanyDto[];
  @ApiProperty({ type: PortalContactDto }) contact!: PortalContactDto;
  @ApiProperty({ type: [String], enum: PORTALS, description: 'The portals with something to show; a person can be both tenant and landlord' }) portals!: string[];
  @ApiProperty({ description: 'P7-D12: required for landlords' }) mfaRequired!: boolean;
  @ApiProperty({ description: 'P7-D12: offered to tenants (not required)' }) mfaOffered!: boolean;
  @ApiProperty({ type: String, nullable: true, description: 'When nothing is visible any more: the last day of access to the most recent lease (12 months after its end, P7-D13)' })
  accessEndedOn!: string | null;
}

// ----------------------------------------------------------------- PT-1, PT-4

export class PortalPaymentInstructionDto {
  @ApiProperty() bankAccountName!: string;
  @ApiProperty() text!: string;
  @ApiProperty({ description: 'The payment reference to quote: the lease reference' }) reference!: string;
}

export class PortalPaymentDto {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'Receipt reference' }) reference!: string;
  @ApiProperty() receivedOn!: string;
  @ApiProperty({ type: MoneyDto }) amount!: MoneyDto;
  @ApiProperty() status!: string;
}

export class PortalDueDto {
  @ApiProperty() date!: string;
  @ApiProperty({ type: MoneyDto }) amount!: MoneyDto;
}

export class PortalLeaseCardDto {
  @ApiProperty() id!: string;
  @ApiProperty() reference!: string;
  @ApiProperty({ enum: CAPACITIES, description: 'Guarantors see the balance only (PT-4)' }) capacity!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ description: 'Ended or closed: read only, visible for 12 months after the end date' }) readOnly!: boolean;
  @ApiProperty({ type: String, nullable: true, description: 'Last day the ended lease stays visible' }) visibleUntil!: string | null;
  @ApiProperty() unitLabel!: string;
  @ApiProperty() propertyName!: string;
  @ApiProperty() startDate!: string;
  @ApiProperty({ type: String, nullable: true }) endDate!: string | null;
  @ApiProperty({ type: MoneyDto }) rent!: MoneyDto;
  @ApiProperty() rentFrequency!: string;
  @ApiProperty({ type: Number, nullable: true }) noticePeriodDays!: number | null;
  @ApiProperty() renewalStatus!: string;
  @ApiProperty({ type: [String], description: "Names of the lease's tenants and co-tenants (never their contact details)" }) tenantNames!: string[];
  @ApiProperty({ type: MoneyDto, description: 'Outstanding on charges due up to today (the property time zone)' }) balance!: MoneyDto;
  @ApiProperty({ type: PortalDueDto, nullable: true, description: 'The next charge after today the agency has posted or scheduled (tenants only); null until the lead time of the rent schedule reaches it' }) nextDue!: PortalDueDto | null;
  @ApiProperty({ type: [PortalPaymentInstructionDto], description: 'Accounts in the lease currency (tenants of running leases only; P7-D7: no online payment)' })
  paymentInstructions!: PortalPaymentInstructionDto[];
  @ApiProperty({ type: [PortalPaymentDto], description: 'Last five payments (tenants only)' }) recentPayments!: PortalPaymentDto[];
}

export class TenantHomeDto {
  @ApiProperty({ type: [PortalLeaseCardDto], description: 'One card per lease, running leases first' }) leases!: PortalLeaseCardDto[];
  @ApiProperty() sharedDocuments!: number;
}

// ----------------------------------------------------------------- PT-2

export class PortalPartyDto {
  @ApiProperty() displayName!: string;
  @ApiProperty() role!: string;
}

export class PortalDepositDto {
  @ApiProperty() status!: string;
  @ApiProperty({ type: MoneyDto }) amount!: MoneyDto;
  @ApiProperty({ type: String, nullable: true }) receivedOn!: string | null;
  @ApiProperty({ type: String, nullable: true }) protectedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) schemeReference!: string | null;
  @ApiProperty({ type: MoneyDto, nullable: true }) returnedAmount!: MoneyDto | null;
}

export class PortalInspectionDto {
  @ApiProperty() id!: string;
  @ApiProperty() reference!: string;
  @ApiProperty() inspectionType!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ type: String, nullable: true }) scheduledAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) completedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) overallCondition!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'The report, when it has been shared with you (PD-1)' }) reportDocumentId!: string | null;
}

export class TenantLeaseDto extends PortalLeaseCardDto {
  @ApiProperty({ type: [PortalPartyDto], description: "Parties' names and roles (PT-2: never their contact details)" }) parties!: PortalPartyDto[];
  @ApiProperty({ type: [PortalDepositDto] }) deposits!: PortalDepositDto[];
  @ApiProperty({ type: [PortalInspectionDto] }) inspections!: PortalInspectionDto[];
  @ApiProperty({ type: String, nullable: true }) moveInDate!: string | null;
  @ApiProperty({ type: String, nullable: true }) moveOutDate!: string | null;
  @ApiProperty({ type: String, nullable: true }) noticeGivenOn!: string | null;
  @ApiProperty({ type: String, nullable: true }) breakClauseDate!: string | null;
}

// ----------------------------------------------------------------- PT-3

export class PortalLedgerEntryDto {
  @ApiProperty() date!: string;
  @ApiProperty({ enum: ['charge', 'payment', 'reversal', 'adjustment'] }) kind!: string;
  @ApiProperty({ description: 'Payers are not named (PT-3); adjustment reasons stay internal' }) description!: string;
  @ApiProperty({ type: MoneyDto, nullable: true }) charge!: MoneyDto | null;
  @ApiProperty({ type: MoneyDto, nullable: true }) paid!: MoneyDto | null;
  @ApiProperty({ type: MoneyDto, nullable: true }) adjustment!: MoneyDto | null;
  @ApiProperty({ type: MoneyDto }) balance!: MoneyDto;
  @ApiProperty({ description: 'False for waived or cancelled charges: shown, not counted' }) counted!: boolean;
  @ApiProperty({ type: String, nullable: true, description: 'The payment, for its receipt' }) paymentId!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'The charge a payment, reversal or adjustment belongs to, so the portal can word the entry in its own language' }) chargeDescription!: string | null;
  @ApiProperty({ type: String, nullable: true }) paymentReference!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: ['pending', 'cleared', 'bounced', 'refunded', 'voided'] }) paymentStatus!: string | null;
}

export class PortalLedgerDto {
  @ApiProperty() leaseId!: string;
  @ApiProperty() reference!: string;
  @ApiProperty() currency!: string;
  @ApiProperty({ description: 'Today in the property time zone' }) asOf!: string;
  @ApiProperty({ type: [PortalLedgerEntryDto] }) entries!: PortalLedgerEntryDto[];
  @ApiProperty({ type: MoneyDto }) balance!: MoneyDto;
}

export class PortalReceiptLineDto {
  @ApiProperty() description!: string;
  @ApiProperty() dueDate!: string;
  @ApiProperty({ type: MoneyDto }) amount!: MoneyDto;
}

export class PortalReceiptDto {
  @ApiProperty() id!: string;
  @ApiProperty() reference!: string;
  @ApiProperty() companyName!: string;
  @ApiProperty() receivedOn!: string;
  @ApiProperty({ type: MoneyDto }) amount!: MoneyDto;
  @ApiProperty() method!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ type: String, nullable: true }) leaseReference!: string | null;
  @ApiProperty({ type: String, nullable: true }) propertyName!: string | null;
  @ApiProperty({ type: String, nullable: true }) unitLabel!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Your name when you paid; otherwise not shown' }) payerName!: string | null;
  @ApiProperty({ type: [PortalReceiptLineDto] }) allocations!: PortalReceiptLineDto[];
  @ApiProperty({ type: MoneyDto, description: 'Received and not yet allocated' }) unallocated!: MoneyDto;
}

// ----------------------------------------------------------------- PL-1, PL-2

export class PortalRentFigureDto {
  @ApiProperty() currency!: string;
  @ApiProperty({ type: MoneyDto }) due!: MoneyDto;
  @ApiProperty({ type: MoneyDto }) received!: MoneyDto;
  @ApiProperty({ type: MoneyDto, description: 'Outstanding on charges already past due' }) arrears!: MoneyDto;
}

export class LandlordPropertySummaryDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() units!: number;
  @ApiProperty() let!: number;
  @ApiProperty() vacant!: number;
  @ApiProperty({ type: [PortalRentFigureDto], description: 'Rent this month (the property time zone): due, received against it, and arrears' })
  rentThisMonth!: PortalRentFigureDto[];
}

export class LandlordHomeDto {
  @ApiProperty({ type: [LandlordPropertySummaryDto] }) properties!: LandlordPropertySummaryDto[];
  @ApiProperty() sharedDocuments!: number;
  @ApiProperty({ description: 'Readiness R6: statements come with Finance; always false in this release' }) statementsAvailable!: boolean;
}

export class PortalMonthDto {
  @ApiProperty({ example: '2026-12' }) month!: string;
  @ApiProperty({ type: MoneyDto }) due!: MoneyDto;
  @ApiProperty({ type: MoneyDto }) received!: MoneyDto;
}

export class LandlordLeaseDto {
  @ApiProperty() id!: string;
  @ApiProperty() reference!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ type: [String], description: "Tenants' names (PL-1: never their contact details)" }) tenantNames!: string[];
  @ApiProperty() startDate!: string;
  @ApiProperty({ type: String, nullable: true }) endDate!: string | null;
  @ApiProperty({ type: MoneyDto }) rent!: MoneyDto;
  @ApiProperty() rentFrequency!: string;
  @ApiProperty({ type: PortalDepositDto, nullable: true }) deposit!: PortalDepositDto | null;
}

export class LandlordUnitDto {
  @ApiProperty() id!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ type: LandlordLeaseDto, nullable: true, description: 'The running lease; none when vacant' }) currentLease!: LandlordLeaseDto | null;
  @ApiProperty({ type: [PortalMonthDto], description: 'Due and received per month, this month and the 11 before (months with charges)' }) months!: PortalMonthDto[];
}

export class LandlordAgreementDto {
  @ApiProperty() id!: string;
  @ApiProperty() reference!: string;
  @ApiProperty() serviceLevel!: string;
  @ApiProperty() status!: string;
  @ApiProperty() startDate!: string;
  @ApiProperty({ type: String, nullable: true }) endDate!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'The unit, when the agreement covers one unit' }) unitLabel!: string | null;
}

export class LandlordPropertyDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: [LandlordUnitDto] }) units!: LandlordUnitDto[];
  @ApiProperty({ type: [LandlordAgreementDto] }) agreements!: LandlordAgreementDto[];
}

// ----------------------------------------------------------------- PD-1

export class PortalDocumentDto {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() documentTypeCode!: string;
  @ApiProperty() fileName!: string;
  @ApiProperty() mimeType!: string;
  @ApiProperty() sizeBytes!: number;
  @ApiProperty({ enum: SHARE_PERMISSIONS }) permission!: string;
  @ApiProperty() sharedAt!: string;
  @ApiProperty({ type: String, nullable: true }) expiresAt!: string | null;
}

export class PortalDocumentListDto {
  @ApiProperty({ type: [PortalDocumentDto] }) data!: PortalDocumentDto[];
}

// ----------------------------------------------------------------- staff: document shares

export class DocumentShareBody {
  @ApiProperty() @IsUUID() contactId!: string;
  @ApiProperty({ enum: SHARE_PERMISSIONS }) @IsIn(SHARE_PERMISSIONS) permission!: string;
  @ApiPropertyOptional({ description: 'When the share lapses (ISO date-time, in the future)' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/, { message: 'Use an ISO date-time with a time zone, such as 2027-01-31T17:00:00Z.' })
  expiresAt?: string;
}

export class DocumentShareDto {
  @ApiProperty() id!: string;
  @ApiProperty() documentId!: string;
  @ApiProperty() contactId!: string;
  @ApiProperty() contactName!: string;
  @ApiProperty({ enum: SHARE_PERMISSIONS }) permission!: string;
  @ApiProperty() sharedAt!: string;
  @ApiProperty({ type: String, nullable: true }) expiresAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) revokedAt!: string | null;
}

export class DocumentShareListDto {
  @ApiProperty({ type: [DocumentShareDto] }) data!: DocumentShareDto[];
}

// ----------------------------------------------------------------- PI-1

export class PortalInviteBody {
  @ApiPropertyOptional({ description: "Defaults to the contact's primary email" })
  @IsOptional()
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email?: string;
}

export class AcceptInvitationBody {
  @ApiProperty({ description: 'The token from the invitation link' }) @IsString() @MinLength(20) @MaxLength(200) token!: string;
}

export class AcceptedInvitationDto {
  @ApiProperty() companyId!: string;
  @ApiProperty() companyName!: string;
  @ApiProperty() membershipId!: string;
  @ApiProperty({ enum: PORTALS }) portal!: string;
  @ApiProperty({ description: 'Landlords sign in with a second factor from now on (P7-D12)' }) mfaRequired!: boolean;
}

export class PortalMembershipDto {
  @ApiProperty() id!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ enum: PORTALS }) portal!: string;
  @ApiProperty() mfaRequired!: boolean;
  @ApiProperty({ type: String, nullable: true }) joinedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) endedAt!: string | null;
}

export class PortalInvitationDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: PORTALS }) portal!: string;
  @ApiProperty() email!: string;
  @ApiProperty({ enum: INVITATION_STATES }) state!: string;
  @ApiProperty() createdAt!: string;
  @ApiProperty() expiresAt!: string;
  @ApiProperty({ type: String, nullable: true, description: 'When the invitation was last delivered (a token issued)' }) issuedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) acceptedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) revokedAt!: string | null;
}

export class PortalVisibleLeaseDto {
  @ApiProperty() id!: string;
  @ApiProperty() reference!: string;
  @ApiProperty({ enum: CAPACITIES }) capacity!: string;
}

export class PortalVisiblePropertyDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class PortalAccessDto {
  @ApiProperty() contactId!: string;
  @ApiProperty({ type: PortalMembershipDto, nullable: true }) membership!: PortalMembershipDto | null;
  @ApiProperty({ type: PortalInvitationDto, nullable: true, description: 'The latest invitation' }) invitation!: PortalInvitationDto | null;
  @ApiProperty({ type: [PortalVisibleLeaseDto], description: 'What the portal shows this contact now' }) leases!: PortalVisibleLeaseDto[];
  @ApiProperty({ type: [PortalVisiblePropertyDto], description: 'Properties shown in the landlord portal' }) landlordProperties!: PortalVisiblePropertyDto[];
  @ApiProperty({ type: String, nullable: true, enum: PORTALS, description: 'The portal an invitation would open; null when there is nothing to show' }) invitablePortal!: string | null;
}
