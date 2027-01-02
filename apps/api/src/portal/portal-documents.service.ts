import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';

import { AuditService } from '../audit/audit.service.js';
import { Problems } from '../common/problem.js';
import { actingMembership, type TenantContext } from '../common/request-context.js';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import type { Tx } from '../database/database.module.js';
import type { DocumentDownloadDto } from '../documents/documents.dto.js';
import { DocumentsService } from '../documents/documents.service.js';
import { STORAGE, type StoragePort } from '../media/storage.js';
import { portalContact } from './portal-access.js';
import type { DocumentShareBody, DocumentShareDto, PortalDocumentDto } from './portal.dto.js';


/**
 * Documents in the portals (PD-1; migration 0011 document_shares, 0040
 * rules). A portal contact sees a document only through an active share; the
 * row-level security hides the rest. Only clean files are offered; downloads
 * are short-lived links and audited. Staff share a clean document with a
 * contact related to its record (a party of its lease, the landlord of its
 * agreement or unit) and revoke shares; documents of bank accounts are never
 * shared. The database checks the same rules.
 */
@Injectable()
export class PortalDocumentsService {
  constructor(
    private readonly audit: AuditService,
    private readonly documents: DocumentsService,
    @Inject(STORAGE) private readonly storage: StoragePort,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async list(tx: Tx, ctx: TenantContext): Promise<PortalDocumentDto[]> {
    portalContact(ctx);
    const rows = await tx
      .selectFrom('documents as d')
      .innerJoin('documentVersions as v', 'v.id', 'd.currentVersionId')
      .innerJoin('documentShares as s', 's.documentId', 'd.id')
      .select(['d.id', 'd.title', 'd.documentTypeCode', 'v.fileName', 'v.mimeType', 'v.sizeBytes', 's.permission', 's.sharedAt', 's.expiresAt'])
      .where('d.archivedAt', 'is', null)
      .where('v.scanStatus', '=', 'clean')
      .where('v.purgeStartedAt', 'is', null)
      .orderBy('s.sharedAt', 'desc')
      .orderBy('d.id')
      .execute();
    // One entry per document: a download share wins over a view share.
    const byDocument = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      const seen = byDocument.get(row.id);
      if (!seen || (seen.permission === 'view' && row.permission === 'download')) byDocument.set(row.id, row);
    }
    return [...byDocument.values()].map((row) => ({
      id: row.id,
      title: row.title,
      documentTypeCode: row.documentTypeCode,
      fileName: row.fileName,
      mimeType: row.mimeType,
      sizeBytes: Number(row.sizeBytes),
      permission: row.permission,
      sharedAt: row.sharedAt.toISOString(),
      expiresAt: row.expiresAt?.toISOString() ?? null,
    }));
  }

  /**
   * A short-lived link to a shared, clean document. A download share gets an
   * attachment; a view share gets a link that opens in the browser (no
   * attachment disposition). Either is audited.
   */
  async download(tx: Tx, ctx: TenantContext, documentId: string): Promise<DocumentDownloadDto> {
    portalContact(ctx);
    const shared = (await this.list(tx, ctx)).find((candidate) => candidate.id === documentId);
    // M6: photos and quote documents of repairs the contact sees (app.portal_document_ids, M5) open for viewing
    // once clean; row-level security decides which documents a portal member can read at all.
    const permission = shared?.permission ?? ((await this.repairDocumentClean(tx, documentId)) ? 'view' : null);
    if (permission === null) throw Problems.notFound();
    const version = await tx
      .selectFrom('documents as d')
      .innerJoin('documentVersions as v', 'v.id', 'd.currentVersionId')
      .select(['v.storageKey', 'v.fileName', 'v.id', 'v.purgeStartedAt'])
      .where('d.id', '=', documentId)
      .executeTakeFirstOrThrow();
    // D10-0: purged content is gone for the portal (migration 0050).
    if (version.purgeStartedAt) throw Problems.notFound();
    const ttl = this.config.MEDIA_DOWNLOAD_URL_TTL_SECONDS;
    const download = permission === 'download';
    const url = await this.storage.signDownload(version.storageKey, ttl, download ? { downloadName: version.fileName } : {});
    await this.audit.record(tx, ctx, {
      action: download ? 'document.downloaded' : 'document.viewed',
      entityType: 'document',
      entityId: documentId,
      metadata: { versionId: version.id, portal: true },
    });
    return { url, expiresAt: new Date(Date.now() + ttl * 1000).toISOString() };
  }

  /** A document of a repair the portal member sees (under row-level security) whose current version passed the scan. */
  private async repairDocumentClean(tx: Tx, documentId: string): Promise<boolean> {
    const row = await tx
      .selectFrom('documents as d')
      .innerJoin('documentVersions as v', 'v.id', 'd.currentVersionId')
      .select(['v.scanStatus', 'v.purgeStartedAt'])
      .where('d.id', '=', documentId)
      .where('d.archivedAt', 'is', null)
      .executeTakeFirst();
    return row?.scanStatus === 'clean' && !row.purgeStartedAt;
  }

  // ------------------------------------------------------------- staff

  async shares(tx: Tx, ctx: TenantContext, documentId: string): Promise<DocumentShareDto[]> {
    await this.documents.get(tx, ctx, documentId);
    return this.shareRows(tx, documentId);
  }

  async share(tx: Tx, ctx: TenantContext, documentId: string, body: DocumentShareBody): Promise<DocumentShareDto> {
    const document = await this.documents.get(tx, ctx, documentId);
    if (document.scanStatus !== 'clean') {
      throw Problems.businessRule(document.scanStatus === 'pending' ? 'This document is still being checked. Share it once the check has passed.' : 'This document did not pass the security scan and cannot be shared.');
    }
    if (document.links.some((link) => link.entityType === 'bank_account')) {
      throw Problems.businessRule('Documents of bank accounts are never shared in the portals.');
    }
    const contact = await tx.selectFrom('contacts').select(['id', 'isAnonymised', 'mergedIntoContactId']).where('id', '=', body.contactId).executeTakeFirst();
    if (!contact || contact.isAnonymised || contact.mergedIntoContactId !== null) {
      throw Problems.validation([{ field: 'contactId', code: 'not-found', message: 'Choose a contact of this company.' }]);
    }
    const { rows } = await sql<{ related: boolean }>`
      select exists (select 1 from document_links dl
                      where dl.document_id = ${documentId}::uuid
                        and app.contact_related_to(${body.contactId}::uuid, dl.entity_type, dl.entity_id)) as related`.execute(tx);
    if (!rows[0]?.related) {
      throw Problems.validation([{ field: 'contactId', code: 'unrelated', message: "Share with a party of the document's lease, or the landlord of its agreement, property or unit." }]);
    }
    let expiresAt: Date | null = null;
    if (body.expiresAt !== undefined) {
      expiresAt = new Date(body.expiresAt);
      if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
        throw Problems.validation([{ field: 'expiresAt', code: 'past', message: 'Choose a time in the future.' }]);
      }
    }
    const active = await tx
      .selectFrom('documentShares')
      .select('id')
      .where('documentId', '=', documentId)
      .where('sharedWithContactId', '=', body.contactId)
      .where('revokedAt', 'is', null)
      .where((eb) => eb.or([eb('expiresAt', 'is', null), eb('expiresAt', '>', sql<Date>`now()`)]))
      .executeTakeFirst();
    if (active) throw Problems.conflict('This document is already shared with this contact. Revoke the share to change it.');

    const membershipId = actingMembership(ctx);
    if (membershipId === null) throw Problems.forbidden();
    const share = await tx
      .insertInto('documentShares')
      .values({ companyId: ctx.companyId, documentId, sharedWithContactId: body.contactId, permission: body.permission, sharedBy: membershipId, expiresAt })
      .returning('id')
      .executeTakeFirstOrThrow();
    await this.audit.record(tx, ctx, {
      action: 'document.shared',
      entityType: 'document',
      entityId: documentId,
      metadata: { shareId: share.id, contactId: body.contactId, permission: body.permission, expiresAt: expiresAt?.toISOString() ?? null },
    });
    await this.audit.emit(tx, ctx, { eventType: 'document.shared', aggregateType: 'document', aggregateId: documentId, payload: { documentId, shareId: share.id } });
    return (await this.shareRows(tx, documentId)).find((row) => row.id === share.id)!;
  }

  async revoke(tx: Tx, ctx: TenantContext, documentId: string, shareId: string): Promise<DocumentShareDto> {
    await this.documents.get(tx, ctx, documentId);
    const share = await tx.selectFrom('documentShares').select(['id', 'revokedAt', 'sharedWithContactId']).where('id', '=', shareId).where('documentId', '=', documentId).executeTakeFirst();
    if (!share) throw Problems.notFound();
    if (share.revokedAt !== null) throw Problems.businessRule('This share was revoked already.');
    await tx.updateTable('documentShares').set({ revokedAt: sql<Date>`now()` }).where('id', '=', shareId).execute();
    await this.audit.record(tx, ctx, { action: 'document.share_revoked', entityType: 'document', entityId: documentId, metadata: { shareId, contactId: share.sharedWithContactId } });
    return (await this.shareRows(tx, documentId)).find((row) => row.id === shareId)!;
  }

  private async shareRows(tx: Tx, documentId: string): Promise<DocumentShareDto[]> {
    const rows = await tx
      .selectFrom('documentShares as s')
      .innerJoin('contacts as c', 'c.id', 's.sharedWithContactId')
      .select(['s.id', 's.documentId', 's.sharedWithContactId', 'c.displayName', 's.permission', 's.sharedAt', 's.expiresAt', 's.revokedAt'])
      .where('s.documentId', '=', documentId)
      .orderBy('s.sharedAt', 'desc')
      .orderBy('s.id')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      documentId: row.documentId,
      contactId: row.sharedWithContactId!,
      contactName: row.displayName,
      permission: row.permission,
      sharedAt: row.sharedAt.toISOString(),
      expiresAt: row.expiresAt?.toISOString() ?? null,
      revokedAt: row.revokedAt?.toISOString() ?? null,
    }));
  }
}
