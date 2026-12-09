'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { EmptyState, ErrorNotice, Notice, Skeleton } from '@/components/ui/feedback';
import { Page, PageHeader, Panel } from '@/components/ui/layout';
import type { PortalDocumentListDto } from '@/lib/api-schema';
import { bff } from '@/lib/bff';
import { useDocumentTitle } from '@/lib/hooks/document-title';
import { useFormat } from '@/lib/hooks/format';

import { openPortalDocument, type PortalKind } from './portal-context';
import styles from './portal.module.css';

/**
 * PD-1: only documents the agency shared with this contact (document_shares);
 * the API never lists infected or unscanned files. Each opening is a
 * short-lived link, audited as a view or a download by its share permission.
 */
export function PortalDocuments({ portal }: { portal: PortalKind }) {
  const t = useTranslations('portal');
  const format = useFormat();
  const documents = useQuery({ queryKey: ['portal', 'documents'], queryFn: ({ signal }) => bff<PortalDocumentListDto>('portal/documents', { signal }) });
  const [opening, setOpening] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useDocumentTitle(t('documents.title'));

  const open = (id: string) => {
    setFailed(false);
    setOpening(id);
    openPortalDocument(id)
      .catch(() => setFailed(true))
      .finally(() => setOpening(null));
  };

  return (
    <Page>
      <PageHeader title={t('documents.title')} back={{ href: `/portal/${portal}`, label: t('nav.home') }} />
      <Panel>
        {failed ? <Notice tone="danger" title={t('documents.failed')} /> : null}
        {documents.isPending ? (
          <Skeleton />
        ) : documents.isError ? (
          <ErrorNotice error={documents.error} onRetry={() => void documents.refetch()} />
        ) : documents.data.data.length === 0 ? (
          <EmptyState headingLevel={3} title={t('documents.empty')}>
            {t('documents.emptyDetail')}
          </EmptyState>
        ) : (
          <ul className={styles.list}>
            {documents.data.data.map((document) => (
              <li key={document.id} className={styles.row}>
                <span className={styles.grow}>
                  <bdi dir="auto">{document.title}</bdi>
                  <br />
                  <span className={styles.meta}>
                    <bdi dir="ltr">{document.fileName}</bdi> · <span className="ep-num">{format.bytes(document.sizeBytes)}</span> · {t('documents.sharedOn', { date: format.date(document.sharedAt) })}
                    {document.expiresAt ? <> · {t('documents.until', { date: format.date(document.expiresAt) })}</> : null}
                  </span>
                </span>
                <Button size="small" busy={opening === document.id} onPress={() => open(document.id)} aria-label={t(document.permission === 'download' ? 'documents.downloadNamed' : 'documents.viewNamed', { title: document.title })}>
                  {t(document.permission === 'download' ? 'documents.download' : 'documents.view')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </Page>
  );
}
