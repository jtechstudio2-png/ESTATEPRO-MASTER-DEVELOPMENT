'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { useAnnounce } from '@/components/announcer';
import { useSession } from '@/components/session';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState, ErrorNotice, Notice, Skeleton, StatusLabel } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/fields';
import { Panel } from '@/components/ui/layout';
import { LoadMore } from '@/components/ui/list-controls';
import { When } from '@/components/ui/when';
import type { DocumentDto, HistoryEntryDto } from '@/lib/api-schema';
import { useFormat } from '@/lib/hooks/format';
import { useRefreshAll } from '@/lib/mutations';
import { usePagedList } from '@/lib/hooks/paged-list';
import type { DocumentEntity } from '@/lib/upload';

import { DocumentUploader, openDocument, PicklistSelect } from './fields';
import styles from './lettings.module.css';
import { type DocumentOwner, useDocuments } from './use-lettings';

const SCAN_TONE = { pending: 'info', clean: 'success', infected: 'danger', failed: 'warning' } as const;

/**
 * The documents of a lease, agreement or inspection: scan state, download
 * of clean files (audited, short-lived link) and upload of a new one (W7-A1).
 * Infected or failed files are never offered for download.
 */
export function DocumentsPanel({
  owner,
  id,
  entityType,
  documentTypeCode,
  canUpload,
  headingLevel = 2,
}: {
  owner: DocumentOwner;
  id: string;
  entityType: DocumentEntity;
  documentTypeCode: string;
  canUpload: boolean;
  headingLevel?: 2 | 3;
}) {
  const t = useTranslations('lettings');
  const format = useFormat();
  const { can, readOnly } = useSession();
  const documents = useDocuments(owner, id, can('document.view'));
  const [uploading, setUploading] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!can('document.view')) return null;
  const upload = canUpload && can('document.upload') && !readOnly;
  return (
    <Panel
      title={t('documents')}
      headingLevel={headingLevel}
      actions={
        upload ? (
          <Button onPress={() => setUploading(true)}>{t('uploadDocument')}</Button>
        ) : undefined
      }
    >
      {failed ? <Notice tone="danger" title={t('downloadFailed')} /> : null}
      {documents.isPending ? (
        <Skeleton />
      ) : documents.isError ? (
        <ErrorNotice error={documents.error} onRetry={() => void documents.refetch()} />
      ) : documents.data.data.length === 0 ? (
        <EmptyState headingLevel={3} title={t('noDocuments')} />
      ) : (
        <ul className={styles.list}>
          {documents.data.data.map((document: DocumentDto) => (
            <li key={document.id} className={styles.row}>
              <span>
                <bdi dir="auto">{document.title}</bdi> · <bdi dir="ltr">{document.fileName}</bdi> · <span className="ep-num">{format.bytes(document.sizeBytes)}</span>
                {document.isSigned ? <> · {t('signed')}</> : null}
              </span>
              <StatusLabel tone={SCAN_TONE[document.scanStatus]}>{t(`scan.${document.scanStatus}`)}</StatusLabel>
              {document.scanStatus === 'clean' ? (
                <Button
                  size="small"
                  onPress={() => {
                    setFailed(false);
                    openDocument(document.id).catch(() => setFailed(true));
                  }}
                >
                  {t('download')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {uploading ? <UploadDialog entityType={entityType} entityId={id} documentTypeCode={documentTypeCode} onClose={() => setUploading(false)} /> : null}
    </Panel>
  );
}

function UploadDialog({ entityType, entityId, documentTypeCode, onClose }: { entityType: DocumentEntity; entityId: string; documentTypeCode: string; onClose: () => void }) {
  const t = useTranslations('lettings');
  const common = useTranslations('common');
  const refresh = useRefreshAll();
  const announce = useAnnounce();
  const [title, setTitle] = useState('');
  const [typeCode, setTypeCode] = useState(documentTypeCode);
  const [kind, setKind] = useState<'pdf' | 'photo'>('pdf');
  const ready = title.trim().length > 0;
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('uploadDocument')}
      footer={<Button onPress={onClose}>{common('close')}</Button>}
    >
      <TextField label={t('documentTitle')} value={title} onChange={setTitle} isRequired maxLength={200} dir="auto" description={t('noIdNumbers')} />
      <PicklistSelect listKey="document_type" label={t('documentType')} value={typeCode} onChange={setTypeCode} isRequired />
      <fieldset className={styles.choice}>
        <legend>{t('fileKind')}</legend>
        <label>
          <input type="radio" name="kind" checked={kind === 'pdf'} onChange={() => setKind('pdf')} /> {t('kindPdf')}
        </label>
        <label>
          <input type="radio" name="kind" checked={kind === 'photo'} onChange={() => setKind('photo')} /> {t('kindPhoto')}
        </label>
      </fieldset>
      {ready ? (
        <DocumentUploader
          key={`${kind}-${typeCode}`}
          label={t('file')}
          kind={kind}
          target={{ entityType, entityId, title: title.trim(), documentTypeCode: typeCode }}
          onClean={() => {
            announce(t('documentUploaded'));
            void refresh().then(onClose);
          }}
        />
      ) : (
        <p className={styles.meta}>{t('titleFirst')}</p>
      )}
    </Dialog>
  );
}

/** The record's audit trail (MA-2, LS-3 "Activity"): who did what, newest first. */
export function RecordHistory({ path, headingLevel = 2 }: { path: string; headingLevel?: 2 | 3 }) {
  const t = useTranslations('lettings');
  const history = usePagedList<HistoryEntryDto>(path, new URLSearchParams(), { limit: 20 });
  const describe = (action: string) => {
    const key = `actions.${action.replace('.', '_')}`;
    return t.has(key) ? t(key) : action.replace(/[._]/g, ' ');
  };
  return (
    <Panel title={t('activity')} headingLevel={headingLevel}>
      {history.isPending ? (
        <Skeleton />
      ) : history.isError ? (
        <ErrorNotice error={history.error} onRetry={() => void history.refetch()} />
      ) : history.rows.length === 0 ? (
        <EmptyState headingLevel={3} title={t('noActivity')} />
      ) : (
        <>
          <ol className={styles.history} aria-label={t('activity')}>
            {history.rows.map((entry) => (
              <li key={entry.id}>
                <When iso={entry.occurredAt} />
                <strong>{describe(entry.action)}</strong>
                <span>{entry.actorName ? t('by', { name: entry.actorName }) : t('system')}</span>
                {entry.changes ? <span className={styles.meta}>{Object.keys(entry.changes).map((field) => (t.has(`field.${field}`) ? t(`field.${field}`) : field)).join(', ')}</span> : null}
              </li>
            ))}
          </ol>
          <LoadMore hasMore={history.hasNextPage} loading={history.isFetchingNextPage} onLoad={history.loadMore} shown={history.rows.length} />
        </>
      )}
    </Panel>
  );
}
