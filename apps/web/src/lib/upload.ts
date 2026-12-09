import type { CreateDocumentUploadBody, CreateUploadBody, DocumentDto, DocumentUploadTicketDto, MediaDto, UploadTicketDto } from './api-schema';
import { bff } from './bff';

/** Upload rules mirrored from the API (media-rules.ts); the API and worker check again. */
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const PDF_TYPE = 'application/pdf';
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_PDF_BYTES = 20 * 1024 * 1024;
export const MAX_PHOTOS_PER_LISTING = 60;
export const MAX_PLANS_PER_LISTING = 10;

export type UploadMediaType = CreateUploadBody['mediaType'];

export function allowedTypes(mediaType: UploadMediaType): readonly string[] {
  if (mediaType === 'photo') return IMAGE_TYPES;
  if (mediaType === 'brochure') return [PDF_TYPE];
  return [...IMAGE_TYPES, PDF_TYPE];
}

export function maxBytes(contentType: string): number {
  return contentType === PDF_TYPE ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;
}

/** Why a file cannot be uploaded as this media type, before any request. */
export function precheck(file: { type: string; size: number }, mediaType: UploadMediaType): { code: 'type' | 'size'; limit?: number } | null {
  if (!allowedTypes(mediaType).includes(file.type)) return { code: 'type' };
  if (file.size > maxBytes(file.type)) return { code: 'size', limit: maxBytes(file.type) };
  return null;
}

export async function sha256Hex(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * PUT to the signed URL with progress (fetch has no upload progress). Only
 * the headers the ticket names are sent; the browser sets Content-Length.
 */
export function putWithProgress(ticket: Pick<UploadTicketDto, 'method' | 'uploadUrl'> & { headers: Record<string, string> }, file: Blob, onProgress: (fraction: number) => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(ticket.method, ticket.uploadUrl);
    for (const [name, value] of Object.entries(ticket.headers)) {
      if (name.toLowerCase() !== 'content-length' && name.toLowerCase() !== 'host') request.setRequestHeader(name, value);
    }
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : reject(new Error(`storage-${request.status}`)));
    request.onerror = () => reject(new Error('network'));
    request.onabort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', () => request.abort());
    request.send(file);
  });
}

/** G-2: request a ticket, PUT the bytes straight to storage, confirm; returns the pending media. */
export async function uploadFile(
  file: File,
  target: { propertyId: string; mediaType: UploadMediaType; unitId?: string; listingId?: string },
  hooks: { onStage: (stage: 'hashing' | 'uploading' | 'confirming') => void; onProgress: (fraction: number) => void; signal: AbortSignal },
): Promise<MediaDto> {
  hooks.onStage('hashing');
  const sha256 = await sha256Hex(file);
  const body: CreateUploadBody = {
    propertyId: target.propertyId,
    mediaType: target.mediaType,
    fileName: file.name,
    contentType: file.type,
    size: file.size,
    sha256,
    ...(target.unitId ? { unitId: target.unitId } : {}),
    ...(target.listingId ? { listingId: target.listingId } : {}),
  };
  const ticket = await bff<UploadTicketDto>('media/uploads', { method: 'POST', body, signal: hooks.signal, idempotencyKey: crypto.randomUUID() });
  hooks.onStage('uploading');
  await putWithProgress(ticket, file, hooks.onProgress, hooks.signal);
  hooks.onStage('confirming');
  return bff<MediaDto>(`media/uploads/${ticket.id}/confirm`, { method: 'POST', body: {}, signal: hooks.signal });
}

/** Lettings documents (W7-A1): signed leases and agreements, inspection photos and reports, bank files. */
export type DocumentEntity = CreateDocumentUploadBody['entityType'];
export type DocumentContentType = CreateDocumentUploadBody['contentType'];
export const DOCUMENT_TYPES: Record<string, readonly DocumentContentType[]> = {
  pdf: ['application/pdf'],
  photo: ['image/jpeg', 'image/png'],
  csv: ['text/csv'],
};
/** Bank files are small (5 MB, the API's MAX_CSV_BYTES); PDFs and photos follow the media limits. */
export const MAX_CSV_BYTES = 5 * 1024 * 1024;

export function documentMaxBytes(contentType: string): number {
  return contentType === 'text/csv' ? MAX_CSV_BYTES : maxBytes(contentType);
}

/** Why a file cannot be uploaded as this kind of document, before any request. */
export function documentPrecheck(file: { type: string; size: number }, kind: keyof typeof DOCUMENT_TYPES): { code: 'type' | 'size'; limit?: number } | null {
  // Some systems label CSV files as Excel or plain text; the server checks the content again.
  const type = kind === 'csv' && (file.type === '' || file.type === 'application/vnd.ms-excel' || file.type === 'text/plain') ? 'text/csv' : file.type;
  if (!(DOCUMENT_TYPES[kind] ?? []).includes(type as DocumentContentType)) return { code: 'type' };
  const limit = documentMaxBytes(type);
  if (file.size > limit) return { code: 'size', limit };
  return null;
}

/**
 * Upload a document for a lettings record: ticket, PUT to storage, confirm.
 * The document starts unscanned; it can be linked only once the scan says
 * clean (P7-D5), which `waitForScan` waits for.
 */
export async function uploadDocument(
  file: File,
  target: { entityType: DocumentEntity; entityId: string; title: string; documentTypeCode: string; isSigned?: boolean; contentType?: DocumentContentType },
  hooks: { onStage: (stage: 'hashing' | 'uploading' | 'confirming') => void; onProgress: (fraction: number) => void; signal: AbortSignal },
): Promise<DocumentDto> {
  hooks.onStage('hashing');
  const sha256 = await sha256Hex(file);
  const body: CreateDocumentUploadBody = {
    entityType: target.entityType,
    entityId: target.entityId,
    title: target.title,
    documentTypeCode: target.documentTypeCode,
    isSigned: target.isSigned ?? false,
    fileName: file.name,
    contentType: target.contentType ?? (file.type as DocumentContentType),
    size: file.size,
    sha256,
  };
  const ticket = await bff<DocumentUploadTicketDto>('documents/uploads', { method: 'POST', body, signal: hooks.signal, idempotencyKey: crypto.randomUUID() });
  hooks.onStage('uploading');
  await putWithProgress({ method: ticket.method, uploadUrl: ticket.uploadUrl, headers: ticket.headers }, file, hooks.onProgress, hooks.signal);
  hooks.onStage('confirming');
  return bff<DocumentDto>(`documents/uploads/${ticket.id}/confirm`, { method: 'POST', body: {}, signal: hooks.signal });
}

/** Polls a document until its scan finishes (clean, infected or failed), or the time runs out. */
export async function waitForScan(documentId: string, options: { signal: AbortSignal; intervalMs?: number; timeoutMs?: number }): Promise<DocumentDto> {
  const interval = options.intervalMs ?? 1500;
  const deadline = Date.now() + (options.timeoutMs ?? 120_000);
  for (;;) {
    const document = await bff<DocumentDto>(`documents/${documentId}`, { signal: options.signal });
    if (document.scanStatus !== 'pending' || Date.now() >= deadline) return document;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, interval);
      options.signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      });
    });
  }
}
