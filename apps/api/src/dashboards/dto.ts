import { ApiProperty } from '@nestjs/swagger';

import { MoneyDto } from '../common/money.js';
import { RefLabelDto } from '../contacts/dto.js';

export class DashboardScopeDto {
  @ApiProperty({ type: String, nullable: true, format: 'uuid', description: 'Office filter, or null for everything in your scope' }) officeId!: string | null;
  @ApiProperty({ description: 'IANA time zone used for "today" and "this week"' }) timezone!: string;
  @ApiProperty({ format: 'date-time' }) from!: string;
  @ApiProperty({ format: 'date-time' }) to!: string;
  @ApiProperty({ format: 'date-time' }) generatedAt!: string;
}

export class FollowUpCountsDto {
  @ApiProperty() overdue!: number;
  @ApiProperty({ description: 'Due later today' }) today!: number;
  @ApiProperty({ description: 'Due from now to the end of this week (Monday to Sunday)' }) thisWeek!: number;
  @ApiProperty({ enum: ['mine', 'team'] }) view!: string;
}

export class WaitingLeadDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() reference!: string;
  @ApiProperty() contactName!: string;
  @ApiProperty() sourceCode!: string;
  @ApiProperty({ type: RefLabelDto, nullable: true }) assignedTo!: RefLabelDto | null;
  @ApiProperty({ format: 'date-time' }) receivedAt!: string;
  @ApiProperty({ type: Boolean, nullable: true, description: 'Past the response target (null when none is set)' }) overdue!: boolean | null;
}

export class WaitingLeadsDto {
  @ApiProperty() total!: number;
  @ApiProperty({ type: [WaitingLeadDto], description: 'Oldest first, at most 10' }) items!: WaitingLeadDto[];
}

export class LeadStatusCountsDto {
  @ApiProperty() new!: number;
  @ApiProperty() contacted!: number;
  @ApiProperty() qualified!: number;
  @ApiProperty() unqualified!: number;
  @ApiProperty() lost!: number;
  @ApiProperty({ description: 'Converted to a deal (Phase 6)' }) converted!: number;
}

export class ResponseRowDto {
  @ApiProperty() leads!: number;
  @ApiProperty({ type: Number, nullable: true, description: 'Median minutes to first response, of answered leads' }) medianFirstResponseMinutes!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Leads answered within the target (null when none is set); base is `leads`' }) withinTarget!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Percentage of `leads`, one decimal' }) withinTargetPercent!: number | null;
  @ApiProperty() qualified!: number;
  @ApiProperty({ description: 'Leads of the period converted to a deal (Phase 6, `convertedDealId`)' }) converted!: number;
}

export class AgentResponseRowDto extends ResponseRowDto {
  @ApiProperty({ type: RefLabelDto }) assignee!: RefLabelDto;
}

export class SourceRowDto extends ResponseRowDto {
  @ApiProperty() sourceCode!: string;
}

export class RequirementCountsDto {
  @ApiProperty() buy!: number;
  @ApiProperty() rent!: number;
  @ApiProperty({ type: Number, nullable: true, description: 'Active requirements no published listing of the company matches, as of the last check (null without listing.view)' })
  noMatch!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Requirements added or changed since the last check (checked every 15 minutes)' }) noMatchPending!: number | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time', description: 'Oldest check in this count' }) noMatchCheckedAt!: string | null;
}

export class SalesAttentionDto {
  @ApiProperty({ type: Number, nullable: true, description: 'Viewings that have ended, still scheduled or confirmed, with no outcome, in the viewer\'s viewing scope (null without viewing.view); the list is GET /viewings?filter[needsOutcome]=true' })
  viewingsNeedingOutcome!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Open deals whose listing is sold, rented, withdrawn or expired, in the viewer\'s deal scope (null without deal.view); the list is GET /deals?filter[attention]=listing_closed' })
  openDealsOnClosedListings!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Open deals longer in their stage than the stage allows (null without deal.view); GET /deals?filter[attention]=stalled' })
  stalledDeals!: number | null;
}

export class CrmDashboardDto {
  @ApiProperty({ type: DashboardScopeDto }) scope!: DashboardScopeDto;
  @ApiProperty({ type: Number, nullable: true, description: 'Company response target in minutes; null shows "SLA not set"' }) responseTargetMinutes!: number | null;
  @ApiProperty({ type: WaitingLeadsDto }) newNotContacted!: WaitingLeadsDto;
  @ApiProperty({ type: FollowUpCountsDto }) followUps!: FollowUpCountsDto;
  @ApiProperty({ type: LeadStatusCountsDto, description: 'Leads received in the period' }) leadsByStatus!: LeadStatusCountsDto;
  @ApiProperty({ type: [AgentResponseRowDto], nullable: true, description: 'Per assignee; null for members who only see their own leads' }) responseTimes!: AgentResponseRowDto[] | null;
  @ApiProperty({ type: [SourceRowDto] }) leadsBySource!: SourceRowDto[];
  @ApiProperty({ type: RequirementCountsDto, nullable: true, description: 'null without contact.view' }) requirements!: RequirementCountsDto | null;
  @ApiProperty({ type: SalesAttentionDto, description: 'Sales pipeline work (Phase 6, S6)' }) sales!: SalesAttentionDto;
}

export class AttentionItemDto {
  @ApiProperty({ example: 'unassigned_leads' }) code!: string;
  @ApiProperty() count!: number;
  @ApiProperty() message!: string;
  @ApiProperty({ type: String, nullable: true, description: 'API path of the list behind the number; null where that list is not built yet (invitations, imports, agent profiles)' })
  link!: string | null;
}

export class UsersAccessDto {
  @ApiProperty({ description: 'Staff invitations not yet accepted' }) pendingInvitations!: number;
  @ApiProperty({ description: 'Staff invitations that expired unaccepted' }) expiredInvitations!: number;
  @ApiProperty({ description: 'Tenant and landlord portal invitations not yet accepted (L5-R6)' }) pendingPortalInvitations!: number;
  @ApiProperty({ description: 'Portal invitations that expired unaccepted' }) expiredPortalInvitations!: number;
  @ApiProperty({ type: Number, nullable: true, description: 'Not available: second factors are held by the identity provider (ADR-001)' }) usersWithoutRequiredMfa!: number | null;
  @ApiProperty({ description: 'Agent licences expiring within 60 days' }) agentLicencesExpiring!: number;
}

export class OfficeFlowRowDto {
  @ApiProperty({ type: RefLabelDto, nullable: true, description: 'null: leads without an office' }) office!: RefLabelDto | null;
  @ApiProperty() newLeads!: number;
  @ApiProperty() unassigned!: number;
  @ApiProperty({ type: Number, nullable: true, description: 'Not answered and past the target (null when none is set)' }) noResponsePastTarget!: number | null;
}

export class LeadFlowDto {
  @ApiProperty() days!: number;
  @ApiProperty({ type: Number, nullable: true }) responseTargetMinutes!: number | null;
  @ApiProperty({ type: [OfficeFlowRowDto] }) offices!: OfficeFlowRowDto[];
}

export class DataQualityDto {
  @ApiProperty({ description: 'Phone, email or identity numbers shared by more than one active contact' }) possibleDuplicateGroups!: number;
  @ApiProperty() contactsWithoutOwner!: number;
  @ApiProperty({ description: 'Identity documents expiring within 30 days' }) identityDocumentsExpiring!: number;
  @ApiProperty({ description: 'Verified checks due for renewal within 30 days' }) identityChecksExpiring!: number;
}

export class PrivacyDto {
  @ApiProperty({ type: Number, nullable: true, description: 'Open access and erasure requests (gap G3); null without privacy.view' }) dataSubjectRequestsOpen!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Open requests past their due date; null without privacy.view' }) dataSubjectRequestsOverdue!: number | null;
  @ApiProperty({ description: 'Marketing consents withdrawn in the last 7 days' }) marketingWithdrawals!: number;
  @ApiProperty({ description: 'Protected details revealed in the last 7 days' }) sensitiveReveals!: number;
  @ApiProperty({ description: 'Contact and lead exports in the last 7 days' }) exports!: number;
}

export class ExportJobSummaryDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() exportType!: string;
  @ApiProperty() status!: string;
  @ApiProperty({ type: Number, nullable: true }) rowCount!: number | null;
  @ApiProperty({ type: RefLabelDto }) requestedBy!: RefLabelDto;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class ImportsExportsDto {
  @ApiProperty({ type: [ExportJobSummaryDto], description: 'Latest 5' }) recentExports!: ExportJobSummaryDto[];
  @ApiProperty({ description: 'Imports that failed in the last 30 days' }) failedImports!: number;
}

export class UsageDto {
  @ApiProperty() used!: number;
  @ApiProperty({ type: Number, nullable: true }) limit!: number | null;
}

export class AccountDto {
  @ApiProperty({ type: UsageDto, description: 'Active staff members of the subscription seats' }) users!: UsageDto;
  @ApiProperty({ type: UsageDto, description: 'Bytes' }) storage!: UsageDto;
  @ApiProperty() supportAccessGrantsOpen!: number;
}

export class AdminDashboardDto {
  @ApiProperty({ type: DashboardScopeDto }) scope!: DashboardScopeDto;
  @ApiProperty({ type: [AttentionItemDto], description: 'Most urgent first, at most 5' }) needsAttention!: AttentionItemDto[];
  @ApiProperty({ type: UsersAccessDto }) usersAndAccess!: UsersAccessDto;
  @ApiProperty({ type: LeadFlowDto }) leadFlow!: LeadFlowDto;
  @ApiProperty({ type: DataQualityDto }) dataQuality!: DataQualityDto;
  @ApiProperty({ type: PrivacyDto }) privacy!: PrivacyDto;
  @ApiProperty({ type: ImportsExportsDto }) importsExports!: ImportsExportsDto;
  @ApiProperty({ type: AccountDto }) account!: AccountDto;
}

export class DayItemDto {
  @ApiProperty({ enum: ['follow_up', 'new_lead', 'viewing', 'offer'], description: 'viewing: one I conduct today; offer: an offer awaiting a response on a deal or listing of mine (Phase 6)' }) kind!: string;
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'date-time', description: 'Due time, or when the lead arrived' }) at!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Contact name, or lead reference and contact name' }) about!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: ['contact', 'lead', 'viewing', 'deal'] }) aboutType!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'uuid' }) aboutId!: string | null;
  @ApiProperty({ description: 'Follow-ups and leads: past due or past the response target; viewings: ended without an outcome; offers: past their expiry' }) overdue!: boolean;
  @ApiProperty({ type: Number, nullable: true, description: 'Follow-ups: the version for If-Match (Done, Reschedule)' }) version!: number | null;
  @ApiProperty({ type: String, nullable: true, format: 'date-time', description: 'Viewings: when it ends' }) endsAt!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Viewings: the property\'s time zone' }) timezone!: string | null;
  @ApiProperty({ type: MoneyDto, nullable: true, description: 'Offers: the amount offered, in the deal\'s currency' }) amount!: MoneyDto | null;
}

export class WaitingOnMeDto {
  @ApiProperty() newLeadsAssigned!: number;
  @ApiProperty() overdueFollowUps!: number;
  @ApiProperty({ type: Number, nullable: true, description: 'Past the response target without a reply (null when none is set)' }) leadsPastTarget!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Viewings I conduct that have ended without an outcome (null without viewing.view)' }) viewingsNeedingOutcome!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Offers awaiting a response on my deals or listings (null without offer.view)' }) offersAwaitingResponse!: number | null;
}

export class MyDayDto {
  @ApiProperty() timezone!: string;
  @ApiProperty({ format: 'date' }) date!: string;
  @ApiProperty({ type: [DayItemDto], description: 'Overdue first, then by time' }) today!: DayItemDto[];
  @ApiProperty({ description: 'Follow-ups due later this week' }) laterThisWeek!: number;
  @ApiProperty({ type: WaitingOnMeDto }) waitingOnMe!: WaitingOnMeDto;
  @ApiProperty({ type: LeadStatusCountsDto, description: 'My open and closed leads (not archived)' }) myLeadsByStatus!: LeadStatusCountsDto;
}

// ------------------------------------------------------------------ Rent dashboard (L7; design 06 §6; RD-1)

export class RentAgeingCellDto {
  @ApiProperty({ type: MoneyDto, description: 'Owed on charges in this ageing bucket' }) amount!: MoneyDto;
  @ApiProperty({ description: 'Leases with money owed in this bucket (GET /arrears?filter[owedIn]=…)' }) leases!: number;
}

export class RentAgeingRowDto {
  @ApiProperty() currency!: string;
  @ApiProperty({ type: RentAgeingCellDto }) days1To30!: RentAgeingCellDto;
  @ApiProperty({ type: RentAgeingCellDto }) days31To60!: RentAgeingCellDto;
  @ApiProperty({ type: RentAgeingCellDto }) days61To90!: RentAgeingCellDto;
  @ApiProperty({ type: RentAgeingCellDto }) daysOver90!: RentAgeingCellDto;
  @ApiProperty({ type: MoneyDto }) outstanding!: MoneyDto;
  @ApiProperty({ description: 'Leases in arrears in this currency' }) leases!: number;
}

export class RentDueRowDto {
  @ApiProperty() currency!: string;
  @ApiProperty() charges!: number;
  @ApiProperty({ type: MoneyDto, description: 'The charges\' amounts after adjustments' }) amount!: MoneyDto;
}

export class RentDueDto {
  @ApiProperty({ description: 'First day (the as-of date)' }) from!: string;
  @ApiProperty({ description: 'Last day (the as-of date plus 6)' }) to!: string;
  @ApiProperty({ type: [RentDueRowDto], description: 'Posted charges due in the 7 days, per currency' }) currencies!: RentDueRowDto[];
}

export class LeasesEndingDto {
  @ApiProperty({ description: 'Ending dates counted from this day' }) from!: string;
  @ApiProperty({ description: 'Last day of the first window (the as-of date plus 30)' }) to30!: string;
  @ApiProperty() to60!: string;
  @ApiProperty() to90!: string;
  @ApiProperty({ description: 'Active or under notice, ending within 30 days' }) within30!: number;
  @ApiProperty({ description: 'Of those, no renewal decision (renewal status not due or pending decision)' }) within30NoDecision!: number;
  @ApiProperty() within31To60!: number;
  @ApiProperty() within61To90!: number;
}

export class RentDueByCountDto {
  @ApiProperty({ description: 'Due by this day (inclusive), overdue ones included' }) dueBy!: string;
  @ApiProperty() count!: number;
}

export class UnallocatedRowDto {
  @ApiProperty() currency!: string;
  @ApiProperty() receipts!: number;
  @ApiProperty({ type: MoneyDto, description: 'Received and not yet allocated' }) amount!: MoneyDto;
}

export class RentDashboardDto {
  @ApiProperty({ description: 'The as-of date: arrears are as they stood at its end; the other panels are counted from it' }) asOf!: string;
  @ApiProperty({ description: 'IANA time zone of "today" (the office chosen, else the company)' }) timezone!: string;
  @ApiProperty({ type: RefLabelDto, nullable: true, description: 'Office filter, or null for everything in your scope' }) office!: RefLabelDto | null;
  @ApiProperty({ format: 'date-time' }) generatedAt!: string;
  @ApiProperty({ type: [RentAgeingRowDto], description: 'Arrears ageing per currency, never summed across currencies' }) arrears!: RentAgeingRowDto[];
  @ApiProperty({ type: RentDueDto }) dueNext7Days!: RentDueDto;
  @ApiProperty({ type: LeasesEndingDto }) leasesEnding!: LeasesEndingDto;
  @ApiProperty({ type: RentDueByCountDto, description: 'Post-dated cheques (pending) to bank within 3 days' }) chequesToBank!: RentDueByCountDto;
  @ApiProperty({
    type: RentDueByCountDto,
    nullable: true,
    description: 'Leases whose deposit (expected or held) must be protected within 7 days. Null when no deposit in your scope has a protection deadline (no reviewed or entered deadline, P7-D11)',
  })
  depositsToProtect!: RentDueByCountDto | null;
  @ApiProperty({ type: [UnallocatedRowDto], description: 'Cleared receipts with money not yet allocated, per currency' }) unallocatedReceipts!: UnallocatedRowDto[];
  @ApiProperty({ type: RentDueByCountDto, description: 'Leases with a rent review scheduled or proposed within 60 days' }) rentReviewsDue!: RentDueByCountDto;
  @ApiProperty({ description: 'Leases in arrears whose latest arrears action names a next action due by the as-of date' }) arrearsActionsDue!: number;
}
