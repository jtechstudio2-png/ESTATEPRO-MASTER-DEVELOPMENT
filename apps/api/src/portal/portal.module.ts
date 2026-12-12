import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { MediaModule } from '../media/media.module.js';
import { LandlordPortalService } from './landlord-portal.service.js';
import { PortalAccessController, PortalController, PortalInvitationAcceptController } from './portal.controller.js';
import { PortalDocumentsService } from './portal-documents.service.js';
import { PortalInvitationsService } from './portal-invitations.service.js';
import { TenantPortalService } from './tenant-portal.service.js';

/**
 * Tenant and landlord portals, portal invitations and document shares
 * (Phase 7 L5). What a portal user sees is fixed by the contact-keyed row
 * policies of migration 0040; these services shape it.
 */
@Module({
  imports: [AuthModule, DocumentsModule, MediaModule],
  controllers: [PortalController, PortalInvitationAcceptController, PortalAccessController],
  providers: [PortalInvitationsService, TenantPortalService, LandlordPortalService, PortalDocumentsService],
  exports: [PortalInvitationsService],
})
export class PortalModule {}
