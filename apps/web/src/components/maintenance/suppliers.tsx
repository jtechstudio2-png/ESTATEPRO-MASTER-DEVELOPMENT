'use client';

import { useQuery } from '@tanstack/react-query';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { DocumentUploader, openDocument } from '@/components/lettings/fields';
import { useAction } from '@/components/sales/use-sales';
import { useSession } from '@/components/session';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { ConfirmDialog } from '@/components/ui/dialog';
import { EmptyState, ErrorNotice, RefreshBar, Skeleton } from '@/components/ui/feedback';
import { TextField } from '@/components/ui/fields';
import { FormProblem, fieldErrorsOf } from '@/components/ui/form-problem';
import { Facts, Page, PageHeader, Panel } from '@/components/ui/layout';
import { type Chip, FilterBar, FilterSelect, LoadMore, SearchBox } from '@/components/ui/list-controls';
import type { DocumentListDto, SupplierDto, SupplierPageDto } from '@/lib/api-schema';
import { bff, query } from '@/lib/bff';
import { useFormat } from '@/lib/hooks/format';
import { useListParams } from '@/lib/hooks/list-params';
import { usePagedList } from '@/lib/hooks/paged-list';

import { InsuranceText } from './dialogs';

const INSURANCE = ['valid', 'expiring', 'expired', 'missing'] as const;

/** Insurance with its end date: "Valid to 31 Mar 2027" or "Missing". */
function InsuranceCell({ insurance }: { insurance: SupplierDto['insurance'] }) {
  const t = useTranslations('maintenance');
  const format = useFormat();
  return (
    <span>
      <InsuranceText insurance={insurance} />
      {insurance.expiresOn ? <> · {t('insuranceUntil', { date: format.date(insurance.expiresOn) })}</> : null}
    </span>
  );
}

/** SU-1 suppliers with their insurance on file, open jobs and last assignment (P8-D7; staff with `maintenance.view`, not MS). */
export function SupplierList() {
  const t = useTranslations('maintenance');
  const list = useTranslations('list');
  const format = useFormat();
  const { can, readOnly } = useSession();
  const params = useListParams();
  const [uploading, setUploading] = useState<SupplierDto | null>(null);
  const apiQuery = new URLSearchParams();
  if (params.get('q')) apiQuery.set('q', params.get('q')!);
  if (params.get('filter[insurance]')) apiQuery.set('filter[insurance]', params.get('filter[insurance]')!);
  const result = usePagedList<SupplierDto>('suppliers', apiQuery, { limit: 25 });
  const canUpload = can('maintenance.assign') !== undefined && can('document.upload') !== undefined && !readOnly;
  const chips: Chip[] = [];
  if (params.get('q')) chips.push({ key: 'q', label: `${list('search')}: ${params.get('q')}`, onRemove: () => params.set({ q: null }) });
  const insurance = params.get('filter[insurance]');
  if (insurance) chips.push({ key: 'insurance', label: `${t('insuranceLabel')}: ${t(`insurance.${insurance as 'valid'}`)}`, onRemove: () => params.set({ 'filter[insurance]': null }) });
  return (
    <Page>
      <PageHeader title={t('suppliersTitle')} />
      <FilterBar search={<SearchBox label={t('searchSuppliers')} value={params.get('q') ?? ''} onChange={(value) => params.set({ q: value || null })} />} chips={chips} onClearAll={() => params.clear([])}>
        <FilterSelect label={t('insuranceLabel')} value={insurance} onChange={(value) => params.set({ 'filter[insurance]': value })} options={INSURANCE.map((id) => ({ id, label: t(`insurance.${id}`) }))} />
      </FilterBar>
      <RefreshBar active={result.isFetching && !result.isPending} />
      {result.isPending ? (
        <div role="status" aria-busy="true" aria-label={t('suppliersTitle')}>
          <Skeleton />
        </div>
      ) : result.isError ? (
        <ErrorNotice error={result.error} onRetry={() => void result.refetch()} />
      ) : result.rows.length === 0 ? (
        <EmptyState title={chips.length > 0 ? list('emptyFiltered') : t('noSuppliers')}>{chips.length > 0 ? list('emptyFilteredDetail') : t('noSuppliersDetail')}</EmptyState>
      ) : (
        <DataTable
          caption={t('suppliersTitle')}
          rows={result.rows}
          rowKey={(row) => row.id}
          identifier={{ header: t('supplier'), href: (row) => `/contacts/${row.id}`, label: (row) => <bdi dir="auto">{row.name}</bdi> }}
          status={{ header: t('insuranceLabel'), cell: (row) => <InsuranceCell insurance={row.insurance} /> }}
          columns={[
            { key: 'open', header: t('openJobs'), onCard: true, align: 'end', cell: (row) => <span className="ep-num">{format.number(row.openJobs)}</span> },
            { key: 'last', header: t('lastJob'), onCard: true, cell: (row) => (row.lastAssignedAt ? format.date(row.lastAssignedAt) : '—') },
          ]}
          actions={canUpload ? (row) => <Button size="small" onPress={() => setUploading(row)} aria-label={t('uploadInsuranceFor', { name: row.name })}>{t('uploadInsurance')}</Button> : undefined}
          actionsHeader={t('actions')}
          footer={<LoadMore hasMore={result.hasNextPage} loading={result.isFetchingNextPage} onLoad={result.loadMore} shown={result.rows.length} />}
        />
      )}
      {uploading ? <InsuranceDialog supplier={{ id: uploading.id, name: uploading.name }} onClose={() => setUploading(null)} /> : null}
    </Page>
  );
}

/** Upload a supplier's insurance with the date the cover ends (P8-D7). */
function InsuranceDialog({ supplier, onClose }: { supplier: { id: string; name: string }; onClose: () => void }) {
  const t = useTranslations('maintenance');
  const action = useAction();
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [expiresOn, setExpiresOn] = useState('');
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('insuranceTitle', { name: supplier.name })}
      consequence={t('insuranceConsequence')}
      confirmLabel={t('saveInsurance')}
      busy={action.busy}
      canConfirm={documentId !== null && /^\d{4}-\d{2}-\d{2}$/.test(expiresOn)}
      onConfirm={() => void action.run(() => bff(`suppliers/${supplier.id}/insurance`, { method: 'POST', body: { documentId: documentId!, expiresOn } }), t('insuranceSaved'), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
      <DocumentUploader label={t('insuranceDocument')} kind="pdf" target={{ entityType: 'contact', entityId: supplier.id, title: t('insuranceDocTitle', { name: supplier.name }), documentTypeCode: 'insurance' }} onClean={(document) => setDocumentId(document.id)} />
      <TextField label={t('coverEnds')} type="date" value={expiresOn} onChange={setExpiresOn} isRequired error={fieldErrorsOf(action.error)['expiresOn']} />
    </ConfirmDialog>
  );
}

/** X-C4 the supplier panel of a contact record: insurance (expiry), open jobs, last job, insurance documents. */
export function SupplierPanel({ contactId, name }: { contactId: string; name: string }) {
  const t = useTranslations('maintenance');
  const format = useFormat();
  const { can, readOnly } = useSession();
  const [uploading, setUploading] = useState(false);
  const supplier = useQuery({
    queryKey: ['record', 'supplier', contactId],
    queryFn: async ({ signal }) => (await bff<SupplierPageDto>(`suppliers${query({ 'filter[contactId]': contactId, limit: 1 })}`, { signal })).data[0] ?? null,
  });
  const documents = useQuery({ queryKey: ['record', 'supplier-documents', contactId], queryFn: ({ signal }) => bff<DocumentListDto>(`suppliers/${contactId}/documents`, { signal }), enabled: can('document.view') !== undefined });
  if (supplier.isPending) return <Skeleton />;
  if (supplier.isError) return <ErrorNotice error={supplier.error} />;
  if (supplier.data === null) return null;
  const canUpload = can('maintenance.assign') !== undefined && can('document.upload') !== undefined && !readOnly;
  return (
    <Panel title={t('supplierPanel')} actions={canUpload ? <Button onPress={() => setUploading(true)}>{t('uploadInsurance')}</Button> : undefined}>
      <Facts
        items={[
          { label: t('insuranceLabel'), value: <InsuranceCell insurance={supplier.data.insurance} /> },
          { label: t('openJobs'), value: <span className="ep-num">{format.number(supplier.data.openJobs)}</span> },
          { label: t('lastJob'), value: supplier.data.lastAssignedAt ? format.date(supplier.data.lastAssignedAt) : '—' },
        ]}
      />
      {(documents.data?.data ?? []).length > 0 ? (
        <ul>
          {documents.data!.data.map((document) => (
            <li key={document.id}>
              <Button size="small" onPress={() => void openDocument(document.id)} isDisabled={document.scanStatus !== 'clean'}>
                {document.title}
              </Button>{' '}
              {document.scanStatus === 'clean' ? null : t(`scan.${document.scanStatus as 'pending'}`)}
            </li>
          ))}
        </ul>
      ) : null}
      <p>
        <NextLink href="/suppliers">{t('allSuppliers')}</NextLink>
      </p>
      {uploading ? <InsuranceDialog supplier={{ id: contactId, name }} onClose={() => setUploading(false)} /> : null}
    </Panel>
  );
}
