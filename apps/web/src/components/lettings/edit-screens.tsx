'use client';

import { ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { Page } from '@/components/ui/layout';

import { AgreementForm } from './agreements';
import { LeaseForm } from './lease-form';
import { useAgreement, useLease } from './use-lettings';

function Loading({ error, onRetry }: { error?: unknown; onRetry?: () => void }) {
  return <Page>{error ? <ErrorNotice error={error} {...(onRetry ? { onRetry } : {})} /> : <Skeleton />}</Page>;
}

/** MA-2 edit: the agreement as it stands, then the form (its version guards the save). */
export function EditAgreement({ id }: { id: string }) {
  const agreement = useAgreement(id);
  if (agreement.isPending) return <Loading />;
  if (agreement.isError) return <Loading error={agreement.error} onRetry={() => void agreement.refetch()} />;
  return <AgreementForm agreement={agreement.data} />;
}

/** LS-2 edit of a draft lease. */
export function EditLease({ id }: { id: string }) {
  const lease = useLease(id);
  if (lease.isPending) return <Loading />;
  if (lease.isError) return <Loading error={lease.error} onRetry={() => void lease.refetch()} />;
  return <LeaseForm lease={lease.data} />;
}
