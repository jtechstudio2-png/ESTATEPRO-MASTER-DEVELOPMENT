'use client';

import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import { MoneyText } from '@/components/sales/sales-labels';
import { useAction } from '@/components/sales/use-sales';
import { useSession } from '@/components/session';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { EmptyState, ErrorNotice, Skeleton } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/fields';
import { FormProblem, fieldErrorsOf } from '@/components/ui/form-problem';
import { Panel } from '@/components/ui/layout';
import type { LeaseDto, RentReviewDto } from '@/lib/api-schema';
import { bff } from '@/lib/bff';
import { useFormat } from '@/lib/hooks/format';

import { AmountField, useAmountError, useToday } from './fields';
import { ReviewStatusLabel } from './labels';
import styles from './lettings.module.css';
import { useMinorUnits, useRentReviews } from './use-lettings';

const METHODS = ['fixed_increase', 'percentage', 'index_linked', 'market', 'negotiated'] as const;
type ReviewDialog = { kind: 'schedule' } | { kind: 'propose' | 'agree' | 'dispute' | 'cancel' | 'apply'; review: RentReviewDto } | null;

/**
 * RR-1 rent reviews: scheduled → proposed → agreed → applied (LET-08). The
 * proposal notice goes to the outbox; sending it arrives with Phase 12.
 */
export function ReviewsTab({ lease }: { lease: LeaseDto }) {
  const t = useTranslations('rent');
  const format = useFormat();
  const { can, readOnly } = useSession();
  const reviews = useRentReviews(lease.id);
  const [dialog, setDialog] = useState<ReviewDialog>(null);
  const act = can('lease.update') && !readOnly;
  const open = (reviews.data?.data ?? []).some((review) => ['scheduled', 'proposed', 'agreed', 'disputed'].includes(review.status));
  const date = (value: string | null) => (value ? format.date(value) : '—');
  return (
    <Panel title={t('reviewsTitle')} actions={act && !open ? <Button onPress={() => setDialog({ kind: 'schedule' })}>{t('scheduleReview')}</Button> : undefined}>
      {reviews.isPending ? (
        <Skeleton />
      ) : reviews.isError ? (
        <ErrorNotice error={reviews.error} onRetry={() => void reviews.refetch()} />
      ) : reviews.data.data.length === 0 ? (
        <EmptyState headingLevel={3} title={t('noReviews')}>
          {t('noReviewsDetail')}
        </EmptyState>
      ) : (
        <div className={styles.tableWrap} role="region" aria-label={t('reviewsTitle')} tabIndex={0}>
          <table className={styles.money}>
            <caption className="ep-visually-hidden">{t('reviewsTitle')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('reviewDate')}</th>
                <th scope="col">{t('method')}</th>
                <th scope="col" className={styles.num}>{t('current')}</th>
                <th scope="col" className={styles.num}>{t('proposed')}</th>
                <th scope="col" className={styles.num}>{t('agreed')}</th>
                <th scope="col">{t('effectiveFrom')}</th>
                <th scope="col">{t('status')}</th>
              </tr>
            </thead>
            <tbody>
              {reviews.data.data.map((review) => (
                <tr key={review.id}>
                  <td className="ep-num">{date(review.reviewDate)}</td>
                  <td>{t(`methodName.${review.method}`)}</td>
                  <td className={styles.num}><MoneyText money={review.current} /></td>
                  <td className={styles.num}>{review.proposed ? <MoneyText money={review.proposed} /> : '—'}</td>
                  <td className={styles.num}>{review.agreed ? <MoneyText money={review.agreed} /> : '—'}</td>
                  <td className="ep-num">{date(review.effectiveFrom)}</td>
                  <td>
                    <span className={styles.actions}>
                      <ReviewStatusLabel status={review.status} />
                      {act && (review.status === 'scheduled' || review.status === 'disputed') ? <Button size="small" onPress={() => setDialog({ kind: 'propose', review })}>{t('propose')}</Button> : null}
                      {act && (review.status === 'proposed' || review.status === 'disputed') ? <Button size="small" onPress={() => setDialog({ kind: 'agree', review })}>{t('agree')}</Button> : null}
                      {act && review.status === 'proposed' ? <Button size="small" onPress={() => setDialog({ kind: 'dispute', review })}>{t('dispute')}</Button> : null}
                      {act && review.status === 'agreed' ? <Button size="small" variant="primary" onPress={() => setDialog({ kind: 'apply', review })}>{t('apply')}</Button> : null}
                      {act && ['scheduled', 'proposed', 'agreed', 'disputed'].includes(review.status) ? <Button size="small" onPress={() => setDialog({ kind: 'cancel', review })}>{t('cancelReview')}</Button> : null}
                    </span>
                    {review.notes ? <div className={styles.meta}><bdi dir="auto">{review.notes}</bdi></div> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className={styles.meta}>{t('noticeOutbox')}</p>
      {dialog?.kind === 'schedule' ? <ScheduleReviewDialog lease={lease} onClose={() => setDialog(null)} /> : null}
      {dialog && dialog.kind !== 'schedule' ? <ReviewStepDialog lease={lease} review={dialog.review} step={dialog.kind} onClose={() => setDialog(null)} /> : null}
    </Panel>
  );
}

function ScheduleReviewDialog({ lease, onClose }: { lease: LeaseDto; onClose: () => void }) {
  const t = useTranslations('rent');
  const action = useAction();
  const [reviewDate, setReviewDate] = useState(lease.nextRentReviewDate ?? '');
  const [method, setMethod] = useState<string>('negotiated');
  const [notes, setNotes] = useState('');
  const id = useId();
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('scheduleReviewTitle', { reference: lease.reference })}
      consequence={t('scheduleReviewConsequence')}
      confirmLabel={t('scheduleReview')}
      busy={action.busy}
      canConfirm={reviewDate !== ''}
      onConfirm={() => void action.run(() => bff(`leases/${lease.id}/rent-reviews`, { method: 'POST', body: { reviewDate, method: method as (typeof METHODS)[number], notes: notes.trim() || null } }), t('reviewScheduled'), onClose)}
    >
      <FormProblem error={action.error} fields={{ reviewDate: { label: t('reviewDate'), id } }} />
      <TextField id={id} label={t('reviewDate')} type="date" value={reviewDate} onChange={setReviewDate} isRequired error={fieldErrorsOf(action.error)['reviewDate']} />
      <SelectField label={t('method')} value={method} onChange={setMethod} options={METHODS.map((value) => ({ id: value, label: t(`methodName.${value}`) }))} />
      <TextField label={t('notes')} value={notes} onChange={setNotes} multiline maxLength={1000} dir="auto" description={t('noPersonalDetails')} />
    </ConfirmDialog>
  );
}

function ReviewStepDialog({ lease, review, step, onClose }: { lease: LeaseDto; review: RentReviewDto; step: 'propose' | 'agree' | 'dispute' | 'cancel' | 'apply'; onClose: () => void }) {
  const t = useTranslations('rent');
  const today = useToday();
  const minorUnits = useMinorUnits();
  const amountError = useAmountError();
  const action = useAction();
  const currency = review.current.currency;
  const [amount, setAmount] = useState(step === 'agree' ? (review.proposed?.amount ?? '') : '');
  const [effectiveFrom, setEffectiveFrom] = useState(review.reviewDate > today ? review.reviewDate : today);
  const ids = { amount: useId(), from: useId() };
  const needsAmount = step === 'propose' || step === 'agree';
  const problem = needsAmount ? amountError(amount, minorUnits(currency)) : undefined;
  const errors = fieldErrorsOf(action.error);
  const send = () =>
    step === 'apply'
      ? bff(`leases/${lease.id}/rent-reviews/${review.id}/apply`, { method: 'POST', version: review.version, body: {} })
      : bff(`leases/${lease.id}/rent-reviews/${review.id}`, {
          method: 'PATCH',
          version: review.version,
          body: step === 'propose' ? { action: 'propose', proposed: { amount: amount.trim(), currency } } : step === 'agree' ? { action: 'agree', agreed: { amount: amount.trim(), currency }, effectiveFrom } : { action: step },
        });
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t(`reviewStep.${step}`)}
      consequence={t(`reviewConsequence.${step}`, { amount: review.agreed?.amount ?? '', from: review.effectiveFrom ?? '' })}
      confirmLabel={t(`reviewAction.${step}`)}
      danger={step === 'cancel'}
      busy={action.busy}
      canConfirm={problem === undefined && (step !== 'agree' || effectiveFrom !== '')}
      onConfirm={() => void action.run(send, t('reviewUpdated'), onClose)}
    >
      <FormProblem error={action.error} clientErrors={problem && amount ? { amount: problem } : {}} fields={{ amount: { label: t('amount'), id: ids.amount }, effectiveFrom: { label: t('effectiveFrom'), id: ids.from } }} />
      {needsAmount ? <AmountField id={ids.amount} label={step === 'propose' ? t('proposed') : t('agreed')} currency={currency} value={amount} onChange={setAmount} isRequired error={(amount ? problem : undefined) ?? errors['proposed.amount'] ?? errors['agreed.amount']} /> : null}
      {step === 'agree' ? <TextField id={ids.from} label={t('effectiveFrom')} type="date" value={effectiveFrom} onChange={setEffectiveFrom} isRequired error={errors['effectiveFrom']} /> : null}
    </ConfirmDialog>
  );
}
