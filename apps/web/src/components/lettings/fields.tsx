'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { Ltr } from '@/components/crm/labels';
import { RecordSearch, type SearchProps } from '@/components/sales/record-search';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/feedback';
import fieldStyles from '@/components/ui/field.module.css';
import { SelectField, TextField } from '@/components/ui/fields';
import type { DocumentDto, LeasePageDto, LeaseSummaryDto, PropertyPageDto, PropertySummaryDto, UnitPageDto } from '@/lib/api-schema';
import { bff, query } from '@/lib/bff';
import { usePicklist } from '@/lib/hooks/reference';
import { useFormat } from '@/lib/hooks/format';
import { isAmount } from '@/lib/lettings';
import { todayIn } from '@/lib/time';
import { type DocumentContentType, type DocumentEntity, documentPrecheck, DOCUMENT_TYPES, uploadDocument, waitForScan } from '@/lib/upload';

import { useBankAccounts } from './use-lettings';

/**
 * An amount in a fixed currency: typed left to right in either language
 * (§10), with the currency named next to it. The error is the form's.
 */
export function AmountField({
  label,
  currency,
  value,
  onChange,
  error,
  description,
  isRequired,
  isDisabled,
  id,
}: {
  label: ReactNode;
  currency: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | undefined;
  description?: ReactNode;
  isRequired?: boolean;
  isDisabled?: boolean;
  id?: string;
}) {
  return (
    <TextField
      label={
        <>
          {label} (<Ltr>{currency}</Ltr>)
        </>
      }
      value={value}
      onChange={(next) => onChange(next.replace(/[\s,]/g, ''))}
      inputMode="decimal"
      dir="ltr"
      error={error}
      description={description}
      isRequired={isRequired ?? false}
      isDisabled={isDisabled ?? false}
      {...(id ? { id } : {})}
    />
  );
}

/** The form's own amount check, worded for the field (the API checks again). */
export function useAmountError() {
  const t = useTranslations('lettings');
  return (value: string, minorUnits: number, required = true): string | undefined => {
    if (value.trim() === '') return required ? t('amountRequired') : undefined;
    return isAmount(value.trim(), minorUnits) ? undefined : t('amountInvalid', { decimals: minorUnits });
  };
}

/** Active bank accounts of a purpose (and currency), masked: name and last four (ADR-007). */
export function BankAccountSelect({
  label,
  purpose,
  currency,
  value,
  onChange,
  error,
  isRequired,
  isDisabled,
  id,
}: {
  label: ReactNode;
  purpose?: string;
  currency?: string | null;
  value: string | null;
  onChange: (id: string) => void;
  error?: string | undefined;
  isRequired?: boolean;
  isDisabled?: boolean;
  id?: string;
}) {
  const t = useTranslations('lettings');
  const accounts = useBankAccounts(purpose);
  const rows = (accounts.data?.data ?? []).filter((account) => !currency || account.currency === currency);
  return (
    <SelectField
      label={label}
      value={value}
      onChange={onChange}
      error={error ?? (accounts.isSuccess && rows.length === 0 ? t('noBankAccounts') : undefined)}
      isRequired={isRequired ?? false}
      isDisabled={isDisabled ?? false}
      placeholder={accounts.isPending ? t('loading') : t('choose')}
      options={rows.map((account) => ({
        id: account.id,
        label: `${account.name} · ${account.currency}${account.last4 ? ` · ••••${account.last4}` : ''}`,
      }))}
      {...(id ? { id } : {})}
    />
  );
}

/** A picklist (payment method, arrears action, deduction reason…) in the member's language. */
export function PicklistSelect({
  listKey,
  label,
  value,
  onChange,
  error,
  isRequired,
  isDisabled,
  countryCode,
  id,
}: {
  listKey: string;
  label: ReactNode;
  value: string | null;
  onChange: (code: string) => void;
  error?: string | undefined;
  isRequired?: boolean;
  isDisabled?: boolean;
  countryCode?: string;
  id?: string;
}) {
  const t = useTranslations('lettings');
  const list = usePicklist(listKey, countryCode);
  return (
    <SelectField
      label={label}
      value={value}
      onChange={onChange}
      error={error}
      isRequired={isRequired ?? false}
      isDisabled={isDisabled ?? false}
      placeholder={list.isPending ? t('loading') : t('choose')}
      options={(list.data?.data ?? []).map((entry) => ({ id: entry.code, label: entry.label }))}
      {...(id ? { id } : {})}
    />
  );
}

/** The label of a picklist code in the member's language (falls back to the code). */
export function usePicklistLabel(listKey: string): (code: string | null | undefined) => string {
  const list = usePicklist(listKey);
  return (code) => (code ? (list.data?.data.find((entry) => entry.code === code)?.label ?? code) : '—');
}

export interface PickedUnit {
  property: { id: string; label: string };
  unit: { id: string; label: string };
}

/**
 * Property, then one of its units (there is no unit register): the property
 * search and the unit list are the member's scope (the API decides).
 */
export function UnitPicker({ value, onChange, error, isDisabled }: { value: PickedUnit | null; onChange: (value: PickedUnit | null) => void; error?: string | undefined; isDisabled?: boolean }) {
  const t = useTranslations('lettings');
  const [property, setProperty] = useState<{ id: string; label: string } | null>(value?.property ?? null);
  const units = useQuery({
    queryKey: ['list', 'lettings-units', property?.id],
    queryFn: ({ signal }) => bff<UnitPageDto>(`properties/${property!.id}/units${query({ 'filter[archived]': 'false', limit: 100 })}`, { signal }),
    enabled: property !== null,
  });
  return (
    <>
      <PropertySearchField
        value={property}
        isDisabled={isDisabled ?? false}
        onChange={(next) => {
          setProperty(next);
          onChange(null);
        }}
      />
      <SelectField
        label={t('unit')}
        isRequired
        isDisabled={(isDisabled ?? false) || property === null}
        value={value?.unit.id ?? null}
        error={error}
        placeholder={property === null ? t('chooseProperty') : units.isPending ? t('loading') : t('choose')}
        onChange={(id) => {
          const unit = units.data?.data.find((entry) => entry.id === id);
          if (unit && property) onChange({ property, unit: { id: unit.id, label: unit.isWholeProperty ? t('wholeProperty') : unit.unitLabel } });
        }}
        options={(units.data?.data ?? []).map((unit) => ({ id: unit.id, label: unit.isWholeProperty ? t('wholeProperty') : unit.unitLabel }))}
      />
    </>
  );
}

const propertyLabel = (item: PropertySummaryDto) => `${item.reference} ${item.name ?? item.formattedAddress ?? ''}`.trim();

/** A property in scope, by reference, name or address (not archived). */
export function PropertySearchField({ value, onChange, error, isDisabled }: { value: { id: string; label: string } | null; onChange: (value: { id: string; label: string } | null) => void; error?: string | undefined; isDisabled?: boolean }) {
  const t = useTranslations('lettings');
  return (
    <RecordSearch<PropertySummaryDto>
      label={t('property')}
      value={value}
      isRequired
      isDisabled={isDisabled ?? false}
      error={error}
      onChange={(item) => onChange(item ? { id: item.id, label: propertyLabel(item) } : null)}
      queryKey="lettings-property-search"
      fetch={async (term) => (await bff<PropertyPageDto>(`properties${query({ q: term, 'filter[archived]': 'false', limit: 10 })}`)).data}
      textOf={propertyLabel}
      render={(item) => (
        <>
          <Ltr>{item.reference}</Ltr> <bdi dir="auto">{item.name ?? item.formattedAddress ?? ''}</bdi>
        </>
      )}
    />
  );
}

/** Leases in scope by reference, tenant or unit (receipts, inspections). */
export function LeaseSearch({ statuses, ...props }: Omit<SearchProps<LeaseSummaryDto>, 'queryKey' | 'fetch' | 'textOf' | 'render'> & { statuses?: string }) {
  return (
    <RecordSearch<LeaseSummaryDto>
      {...props}
      queryKey={`lettings-lease-search-${statuses ?? 'open'}`}
      fetch={async (term) => (await bff<LeasePageDto>(`leases${query({ q: term, 'filter[status]': statuses, limit: 10 })}`)).data}
      textOf={(item) => `${item.reference} ${item.unit.name} ${item.primaryTenant?.name ?? ''}`.trim()}
      render={(item) => (
        <>
          <Ltr>{item.reference}</Ltr> · <bdi dir="auto">{item.unit.name}</bdi>
          {item.primaryTenant ? (
            <>
              {' · '}
              <bdi dir="auto">{item.primaryTenant.name}</bdi>
            </>
          ) : null}
        </>
      )}
    />
  );
}

type UploadState = { stage: 'idle' } | { stage: 'hashing' | 'uploading' | 'confirming'; progress: number } | { stage: 'scanning' } | { stage: 'done'; document: DocumentDto } | { stage: 'failed'; message: string };

/**
 * Upload one document for a record and wait for its scan (P7-D5): the caller
 * gets the document only once it is clean, because only then can it be linked.
 */
export function DocumentUploader({
  label,
  kind,
  target,
  onClean,
  description,
}: {
  label: string;
  kind: keyof typeof DOCUMENT_TYPES;
  target: { entityType: DocumentEntity; entityId: string; title: string; documentTypeCode: string; isSigned?: boolean };
  onClean: (document: DocumentDto) => void;
  description?: ReactNode;
}) {
  const t = useTranslations('lettings');
  const format = useFormat();
  const input = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [state, setState] = useState<UploadState>({ stage: 'idle' });
  useEffect(() => () => controller.current?.abort(), []);

  const start = async (file: File) => {
    const problem = documentPrecheck(file, kind);
    if (problem) {
      setState({ stage: 'failed', message: problem.code === 'type' ? t('uploadType') : t('uploadSize', { size: format.bytes(problem.limit ?? 0) }) });
      return;
    }
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    try {
      const contentType = (DOCUMENT_TYPES[kind]!.includes(file.type as DocumentContentType) ? file.type : DOCUMENT_TYPES[kind]![0]) as DocumentContentType;
      const uploaded = await uploadDocument(file, { ...target, contentType }, { onStage: (stage) => setState({ stage, progress: 0 }), onProgress: (progress) => setState({ stage: 'uploading', progress }), signal: abort.signal });
      setState({ stage: 'scanning' });
      const scanned = await waitForScan(uploaded.id, { signal: abort.signal });
      if (scanned.scanStatus === 'clean') {
        setState({ stage: 'done', document: scanned });
        onClean(scanned);
      } else setState({ stage: 'failed', message: scanned.scanStatus === 'pending' ? t('scanSlow') : t('scanFailed') });
    } catch (caught) {
      if ((caught as { name?: string }).name !== 'AbortError') setState({ stage: 'failed', message: t('uploadFailed') });
    }
  };

  const busy = state.stage !== 'idle' && state.stage !== 'done' && state.stage !== 'failed';
  return (
    <div className={fieldStyles.field}>
      <span className={fieldStyles.label}>{label}</span>
      {description ? <span className={fieldStyles.description}>{description}</span> : null}
      <input
        ref={input}
        type="file"
        hidden
        accept={DOCUMENT_TYPES[kind]!.join(',') + (kind === 'csv' ? ',.csv' : '')}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void start(file);
        }}
      />
      <span>
        <Button onPress={() => input.current?.click()} isDisabled={busy}>
          {state.stage === 'done' ? t('replaceFile') : t('chooseFile')}
        </Button>
      </span>
      <p role="status" aria-live="polite" className={fieldStyles.description}>
        {state.stage === 'hashing' || state.stage === 'confirming'
          ? t('uploadPreparing')
          : state.stage === 'uploading'
            ? t('uploadProgress', { percent: Math.round(state.progress * 100) })
            : state.stage === 'scanning'
              ? t('scanning')
              : state.stage === 'done'
                ? t('scanClean', { name: state.document.fileName })
                : ''}
      </p>
      {state.stage === 'failed' ? <Notice tone="danger" title={state.message} /> : null}
    </div>
  );
}

/** A short-lived download link for a clean document (the download is audited). */
export async function openDocument(documentId: string): Promise<void> {
  const link = await bff<{ url: string }>(`documents/${documentId}/download`, { method: 'POST', body: {} });
  window.location.assign(link.url);
}

/** Today in the member's time zone, for date defaults. */
/**
 * W7-D3: on a phone, allocation, bank import and charge corrections are not
 * offered; the screen says where to do them instead.
 */
export function LargerScreenNotice({ task }: { task: 'allocate' | 'import' | 'correct' }) {
  const t = useTranslations('rent');
  return (
    <Notice tone="info" title={t('largerScreen')}>
      {t(`largerScreenDetail.${task}`)}
    </Notice>
  );
}

export function useToday(): string {
  return todayIn(useFormat().timeZone);
}
