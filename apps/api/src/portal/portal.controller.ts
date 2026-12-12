import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiHeader, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { PortalEndpoint, Public, RequirePermission, Tenant } from '../auth/decorators.js';
import { TokenVerifier } from '../auth/token-verifier.service.js';
import { Problems } from '../common/problem.js';
import type { EstateProRequest, TenantContext } from '../common/request-context.js';
import { TenantDb } from '../database/database.module.js';
import { DocumentDownloadDto } from '../documents/documents.dto.js';
import { LandlordPortalService } from './landlord-portal.service.js';
import { PortalDocumentsService } from './portal-documents.service.js';
import { PortalInvitationsService } from './portal-invitations.service.js';
import {
  AcceptedInvitationDto,
  AcceptInvitationBody,
  DocumentShareBody,
  DocumentShareDto,
  DocumentShareListDto,
  LandlordHomeDto,
  LandlordPropertyDto,
  PortalAccessDto,
  PortalDocumentListDto,
  PortalInviteBody,
  PortalLedgerDto,
  PortalMeDto,
  PortalReceiptDto,
  TenantHomeDto,
  TenantLeaseDto,
} from './portal.dto.js';
import { TenantPortalService } from './tenant-portal.service.js';

const UUID_PARAM = new ParseUUIDPipe({ exceptionFactory: () => Problems.notFound() });

/** The tenant and landlord portals (Phase 7 L5; PS-1, PT-1, PL-1, PD-1; P7-D12, P7-D13). */
@ApiTags('Portal')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Company-Id', required: true })
@Controller('api/v1/portal')
@PortalEndpoint()
export class PortalController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly invitations: PortalInvitationsService,
    private readonly tenant: TenantPortalService,
    private readonly landlord: LandlordPortalService,
    private readonly documents: PortalDocumentsService,
  ) {}

  @Get('me')
  @ApiOperation({ summary: 'Who is signed in to the portal: the company, the contact, the portals they see and when read-only access ended' })
  @ApiOkResponse({ type: PortalMeDto })
  me(@Tenant() ctx: TenantContext): Promise<PortalMeDto> {
    return this.tenantDb.run(ctx, (tx) => this.invitations.me(tx, ctx));
  }

  @Get('tenant/home')
  @RequirePermission('lease.view')
  @ApiOperation({ summary: 'The tenancies the contact is a tenant or guarantor of: balance, next due, how to pay, recent payments' })
  @ApiOkResponse({ type: TenantHomeDto })
  tenantHome(@Tenant() ctx: TenantContext): Promise<TenantHomeDto> {
    return this.tenantDb.run(ctx, (tx) => this.tenant.home(tx, ctx));
  }

  @Get('tenant/leases/:leaseId')
  @RequirePermission('lease.view')
  @ApiOperation({ summary: 'One tenancy: terms, parties, deposit, inspections and dates' })
  @ApiOkResponse({ type: TenantLeaseDto })
  tenantLease(@Tenant() ctx: TenantContext, @Param('leaseId', UUID_PARAM) leaseId: string): Promise<TenantLeaseDto> {
    return this.tenantDb.run(ctx, (tx) => this.tenant.lease(tx, ctx, leaseId));
  }

  @Get('tenant/leases/:leaseId/ledger')
  @RequirePermission('rent.view')
  @ApiOperation({ summary: "The tenancy's rent statement up to today, with a running balance (tenants only)" })
  @ApiOkResponse({ type: PortalLedgerDto })
  tenantLedger(@Tenant() ctx: TenantContext, @Param('leaseId', UUID_PARAM) leaseId: string): Promise<PortalLedgerDto> {
    return this.tenantDb.run(ctx, (tx) => this.tenant.ledger(tx, ctx, leaseId));
  }

  @Get('tenant/payments/:paymentId/receipt')
  @RequirePermission('rent.view')
  @ApiOperation({ summary: 'The receipt of a payment towards the tenancy (the view is audited)' })
  @ApiOkResponse({ type: PortalReceiptDto })
  receipt(@Tenant() ctx: TenantContext, @Param('paymentId', UUID_PARAM) paymentId: string): Promise<PortalReceiptDto> {
    return this.tenantDb.run(ctx, (tx) => this.tenant.receipt(tx, ctx, paymentId));
  }

  @Get('landlord/home')
  @RequirePermission('management_agreement.view')
  @ApiOperation({ summary: "The landlord's properties: units let and vacant, and this month's rent due, received and in arrears" })
  @ApiOkResponse({ type: LandlordHomeDto })
  landlordHome(@Tenant() ctx: TenantContext): Promise<LandlordHomeDto> {
    return this.tenantDb.run(ctx, (tx) => this.landlord.home(tx, ctx));
  }

  @Get('landlord/properties/:propertyId')
  @RequirePermission('management_agreement.view')
  @ApiOperation({ summary: "One of the landlord's properties: its units, tenancies, the last 12 months' rent and the management agreement" })
  @ApiOkResponse({ type: LandlordPropertyDto })
  landlordProperty(@Tenant() ctx: TenantContext, @Param('propertyId', UUID_PARAM) propertyId: string): Promise<LandlordPropertyDto> {
    return this.tenantDb.run(ctx, (tx) => this.landlord.property(tx, ctx, propertyId));
  }

  @Get('documents')
  @RequirePermission('document.view')
  @ApiOperation({ summary: 'The documents the agency shared with the contact' })
  @ApiOkResponse({ type: PortalDocumentListDto })
  async documentList(@Tenant() ctx: TenantContext): Promise<PortalDocumentListDto> {
    return { data: await this.tenantDb.run(ctx, (tx) => this.documents.list(tx, ctx)) };
  }

  @Post('documents/:documentId/download')
  @RequirePermission('document.view')
  @ApiOperation({ summary: 'A short-lived link to a document shared for download (the download is audited)' })
  @ApiCreatedResponse({ type: DocumentDownloadDto })
  download(@Tenant() ctx: TenantContext, @Param('documentId', UUID_PARAM) documentId: string): Promise<DocumentDownloadDto> {
    return this.tenantDb.run(ctx, (tx) => this.documents.download(tx, ctx, documentId));
  }
}

/** Accepting a portal invitation (PI-1): the person signs in at the identity provider first. */
@ApiTags('Portal')
@ApiBearerAuth()
@Controller('api/v1/portal-invitations')
export class PortalInvitationAcceptController {
  constructor(
    private readonly verifier: TokenVerifier,
    private readonly invitations: PortalInvitationsService,
  ) {}

  @Post('accept')
  @Public()
  @HttpCode(200)
  @ApiOperation({ summary: 'Accept a portal invitation with its token, signed in with the invited, verified email address' })
  @ApiOkResponse({ type: AcceptedInvitationDto })
  async accept(@Req() req: EstateProRequest, @Body() body: AcceptInvitationBody): Promise<AcceptedInvitationDto> {
    // Public: the person may have no EstatePro user yet; the sign-in is verified here.
    const header = req.header('authorization');
    const match = header !== undefined ? /^Bearer\s+(\S+)$/i.exec(header) : null;
    if (!match?.[1]) throw Problems.unauthenticated();
    const signIn = await this.verifier.verify(match[1]);
    return this.invitations.accept(signIn, body.token);
  }
}

/** Staff: a contact's portal access and the documents shared with portal users (PI-1, PD-1; W7-D4). */
@ApiTags('Portal access')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Company-Id', required: true })
@Controller('api/v1')
export class PortalAccessController {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly invitations: PortalInvitationsService,
    private readonly documents: PortalDocumentsService,
  ) {}

  @Get('contacts/:contactId/portal-access')
  @RequirePermission('contact.view')
  @ApiOperation({ summary: "The contact's portal membership, latest invitation, what the portal would show them and which portal an invitation opens" })
  @ApiOkResponse({ type: PortalAccessDto })
  access(@Tenant() ctx: TenantContext, @Param('contactId', UUID_PARAM) contactId: string): Promise<PortalAccessDto> {
    return this.tenantDb.run(ctx, (tx) => this.invitations.access(tx, ctx, contactId));
  }

  @Post('contacts/:contactId/portal-invitations')
  @RequirePermission('portal.invite')
  @ApiOperation({ summary: 'Invite the contact to the tenant or landlord portal (valid for 7 days)' })
  @ApiCreatedResponse({ type: PortalAccessDto })
  invite(@Tenant() ctx: TenantContext, @Param('contactId', UUID_PARAM) contactId: string, @Body() body: PortalInviteBody): Promise<PortalAccessDto> {
    return this.tenantDb.run(ctx, (tx) => this.invitations.invite(tx, ctx, contactId, body));
  }

  @Post('contacts/:contactId/portal-invitations/resend')
  @HttpCode(200)
  @RequirePermission('portal.invite')
  @ApiOperation({ summary: 'Send the open invitation again (a new link; the earlier one stops working)' })
  @ApiOkResponse({ type: PortalAccessDto })
  resend(@Tenant() ctx: TenantContext, @Param('contactId', UUID_PARAM) contactId: string): Promise<PortalAccessDto> {
    return this.tenantDb.run(ctx, (tx) => this.invitations.resend(tx, ctx, contactId));
  }

  @Delete('contacts/:contactId/portal-access')
  @HttpCode(204)
  @RequirePermission('portal.invite')
  @ApiOperation({ summary: "End the contact's portal access and withdraw any open invitation" })
  @ApiNoContentResponse()
  async removeAccess(@Tenant() ctx: TenantContext, @Param('contactId', UUID_PARAM) contactId: string): Promise<void> {
    await this.tenantDb.run(ctx, (tx) => this.invitations.removeAccess(tx, ctx, contactId));
  }

  @Get('documents/:documentId/shares')
  @RequirePermission('document.view')
  @ApiTags('Documents')
  @ApiOperation({ summary: 'Who the document is shared with in the portal' })
  @ApiOkResponse({ type: DocumentShareListDto })
  async shares(@Tenant() ctx: TenantContext, @Param('documentId', UUID_PARAM) documentId: string): Promise<DocumentShareListDto> {
    return { data: await this.tenantDb.run(ctx, (tx) => this.documents.shares(tx, ctx, documentId)) };
  }

  @Post('documents/:documentId/shares')
  @RequirePermission('portal.invite')
  @ApiTags('Documents')
  @ApiOperation({ summary: 'Share a clean document with a contact it concerns, to view or download in the portal' })
  @ApiCreatedResponse({ type: DocumentShareDto })
  share(@Tenant() ctx: TenantContext, @Param('documentId', UUID_PARAM) documentId: string, @Body() body: DocumentShareBody): Promise<DocumentShareDto> {
    return this.tenantDb.run(ctx, (tx) => this.documents.share(tx, ctx, documentId, body));
  }

  @Delete('documents/:documentId/shares/:shareId')
  @RequirePermission('portal.invite')
  @ApiTags('Documents')
  @ApiOperation({ summary: 'Stop sharing the document with the contact' })
  @ApiOkResponse({ type: DocumentShareDto })
  revoke(@Tenant() ctx: TenantContext, @Param('documentId', UUID_PARAM) documentId: string, @Param('shareId', UUID_PARAM) shareId: string): Promise<DocumentShareDto> {
    return this.tenantDb.run(ctx, (tx) => this.documents.revoke(tx, ctx, documentId, shareId));
  }
}
