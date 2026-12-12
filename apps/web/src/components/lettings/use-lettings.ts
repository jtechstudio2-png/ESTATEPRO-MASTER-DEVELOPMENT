'use client';

import { useQuery } from '@tanstack/react-query';

import type {
  AgreementDto,
  BankAccountListDto,
  CurrencyListDto,
  DocumentListDto,
  InspectionDto,
  LeaseArrearsDto,
  LeaseDepositDto,
  LeaseDto,
  LedgerDto,
  LettingsSettingsDto,
  PaymentDto,
  RentReviewListDto,
} from '@/lib/api-schema';
import { bff, query } from '@/lib/bff';
import { useCurrencies } from '@/lib/hooks/reference';

/** Record keys start with "record" so every write refreshes them (useRefreshAll). */
export function useAgreement(id: string) {
  return useQuery({ queryKey: ['record', 'agreement', id], queryFn: ({ signal }) => bff<AgreementDto>(`management-agreements/${id}`, { signal }), enabled: id !== '' });
}

export function useLease(id: string, enabled = true) {
  return useQuery({ queryKey: ['record', 'lease', id], queryFn: ({ signal }) => bff<LeaseDto>(`leases/${id}`, { signal }), enabled: enabled && id !== '' });
}

export function useLedger(leaseId: string, asOf: string | null) {
  return useQuery({ queryKey: ['record', 'ledger', leaseId, asOf], queryFn: ({ signal }) => bff<LedgerDto>(`leases/${leaseId}/ledger${query({ asOf: asOf ?? undefined })}`, { signal }) });
}

export function useLeaseArrears(leaseId: string) {
  return useQuery({ queryKey: ['record', 'lease-arrears', leaseId], queryFn: ({ signal }) => bff<LeaseArrearsDto>(`leases/${leaseId}/arrears`, { signal }) });
}

export function useLeaseDeposit(leaseId: string) {
  return useQuery({ queryKey: ['record', 'lease-deposit', leaseId], queryFn: ({ signal }) => bff<LeaseDepositDto>(`leases/${leaseId}/deposit`, { signal }) });
}

export function useRentReviews(leaseId: string) {
  return useQuery({ queryKey: ['record', 'rent-reviews', leaseId], queryFn: ({ signal }) => bff<RentReviewListDto>(`leases/${leaseId}/rent-reviews`, { signal }) });
}

export function usePayment(id: string) {
  return useQuery({ queryKey: ['record', 'payment', id], queryFn: ({ signal }) => bff<PaymentDto>(`payments/${id}`, { signal }), enabled: id !== '' });
}

export function useInspection(id: string) {
  return useQuery({ queryKey: ['record', 'inspection', id], queryFn: ({ signal }) => bff<InspectionDto>(`inspections/${id}`, { signal }), enabled: id !== '' });
}

export type DocumentOwner = 'leases' | 'management-agreements' | 'inspections';

/** The documents of a lease, agreement or inspection, newest first. */
export function useDocuments(owner: DocumentOwner, id: string, enabled = true) {
  return useQuery({ queryKey: ['record', 'documents', owner, id], queryFn: ({ signal }) => bff<DocumentListDto>(`${owner}/${id}/documents`, { signal }), enabled: enabled && id !== '' });
}

export function useLettingsSettings(enabled = true) {
  return useQuery({ queryKey: ['record', 'lettings-settings'], queryFn: ({ signal }) => bff<LettingsSettingsDto>('settings/lettings', { signal }), enabled });
}

/** Active bank accounts the member may choose (masked: name and last four only). */
export function useBankAccounts(purpose?: string, enabled = true) {
  return useQuery({
    queryKey: ['reference', 'bank-accounts', purpose ?? 'all'],
    queryFn: ({ signal }) => bff<BankAccountListDto>(`bank-accounts${query({ 'filter[purpose]': purpose })}`, { signal }),
    enabled,
    staleTime: 60_000,
  });
}

/** Minor units of a currency (2 when not known yet; the API checks again). */
export function useMinorUnits(): (currency: string) => number {
  const currencies = useCurrencies();
  return (currency: string) => minorUnitsOf(currencies.data, currency);
}

export function minorUnitsOf(list: CurrencyListDto | undefined, currency: string): number {
  return list?.data.find((entry) => entry.code === currency)?.minorUnits ?? 2;
}
