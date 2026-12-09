'use client';

import { useTranslations } from 'next-intl';

import { MoneyText } from '@/components/sales/sales-labels';
import { StatusLabel, type Tone } from '@/components/ui/feedback';
import type { AgreementDto, DepositDto, InspectionDto, LeaseDto, PaymentDto, RentChargeDto, RentReviewDto } from '@/lib/api-schema';
import { useFormat } from '@/lib/hooks/format';

export type LeaseStatus = LeaseDto['status'];
export type AgreementStatus = AgreementDto['status'];
export type PaymentStatus = PaymentDto['status'];
export type ChargeStatus = RentChargeDto['status'];
export type DepositStatus = DepositDto['status'];
export type InspectionStatus = InspectionDto['status'];
export type ReviewStatus = RentReviewDto['status'];
export type RentFrequency = LeaseDto['rentFrequency'];

export const LEASE_STATUSES: readonly LeaseStatus[] = ['draft', 'pending_signature', 'active', 'periodic', 'notice_given', 'ended', 'closed', 'cancelled'];
export const AGREEMENT_STATUSES: readonly AgreementStatus[] = ['draft', 'active', 'suspended', 'ended'];
export const SERVICE_LEVELS: readonly AgreementDto['serviceLevel'][] = ['let_only', 'rent_collection', 'fully_managed'];
export const RENT_FREQUENCIES: readonly RentFrequency[] = ['weekly', 'monthly', 'quarterly', 'semi_annual', 'annual'];
export const PAYMENT_STATUSES: readonly PaymentStatus[] = ['pending', 'cleared', 'bounced', 'refunded', 'voided'];
export const CHARGE_STATUSES: readonly ChargeStatus[] = ['scheduled', 'posted', 'waived', 'cancelled'];
export const CHARGE_TYPES: readonly RentChargeDto['chargeType'][] = ['rent', 'service_charge', 'deposit', 'fee', 'utility', 'late_fee', 'repair_recharge', 'other'];
export const INSPECTION_STATUSES: readonly InspectionStatus[] = ['scheduled', 'in_progress', 'completed', 'cancelled'];
export const INSPECTION_TYPES: readonly InspectionDto['inspectionType'][] = ['move_in', 'move_out', 'periodic', 'pre_listing', 'maintenance', 'safety'];

const LEASE_TONE: Record<LeaseStatus, Tone> = { draft: 'neutral', pending_signature: 'info', active: 'success', periodic: 'success', notice_given: 'warning', ended: 'neutral', closed: 'neutral', cancelled: 'neutral' };
const AGREEMENT_TONE: Record<AgreementStatus, Tone> = { draft: 'neutral', active: 'success', suspended: 'warning', ended: 'neutral' };
const PAYMENT_TONE: Record<PaymentStatus, Tone> = { pending: 'info', cleared: 'success', bounced: 'danger', refunded: 'neutral', voided: 'neutral' };
const CHARGE_TONE: Record<ChargeStatus, Tone> = { scheduled: 'neutral', posted: 'info', waived: 'neutral', cancelled: 'neutral' };
const DEPOSIT_TONE: Record<DepositStatus, Tone> = { expected: 'neutral', held: 'info', protected: 'success', return_pending: 'warning', partially_returned: 'info', returned: 'success', forfeited: 'neutral', disputed: 'danger' };
const INSPECTION_TONE: Record<InspectionStatus, Tone> = { scheduled: 'info', in_progress: 'warning', completed: 'success', cancelled: 'neutral' };
const REVIEW_TONE: Record<ReviewStatus, Tone> = { scheduled: 'neutral', proposed: 'info', agreed: 'success', applied: 'success', disputed: 'danger', cancelled: 'neutral' };

/** Each status is words plus a tone, never colour alone (UI checklist §9). */
export function LeaseStatusLabel({ status }: { status: LeaseStatus }) {
  const t = useTranslations('lettings');
  return (
    <StatusLabel tone={LEASE_TONE[status]} {...(status === 'notice_given' ? { icon: '⚠' } : {})}>
      {t(`leaseStatus.${status}`)}
    </StatusLabel>
  );
}

export function AgreementStatusLabel({ status }: { status: AgreementStatus }) {
  const t = useTranslations('lettings');
  return <StatusLabel tone={AGREEMENT_TONE[status]}>{t(`agreementStatus.${status}`)}</StatusLabel>;
}

export function PaymentStatusLabel({ status }: { status: PaymentStatus }) {
  const t = useTranslations('rent');
  return (
    <StatusLabel tone={PAYMENT_TONE[status]} {...(status === 'bounced' ? { icon: '✗' } : status === 'cleared' ? { icon: '✓' } : {})}>
      {t(`paymentStatus.${status}`)}
    </StatusLabel>
  );
}

export function ChargeStatusLabel({ status }: { status: ChargeStatus }) {
  const t = useTranslations('rent');
  return <StatusLabel tone={CHARGE_TONE[status]}>{t(`chargeStatus.${status}`)}</StatusLabel>;
}

export function DepositStatusLabel({ status }: { status: DepositStatus }) {
  const t = useTranslations('lettings');
  return <StatusLabel tone={DEPOSIT_TONE[status]}>{t(`depositStatus.${status}`)}</StatusLabel>;
}

export function InspectionStatusLabel({ status }: { status: InspectionStatus }) {
  const t = useTranslations('lettings');
  return <StatusLabel tone={INSPECTION_TONE[status]}>{t(`inspectionStatus.${status}`)}</StatusLabel>;
}

export function ReviewStatusLabel({ status }: { status: ReviewStatus }) {
  const t = useTranslations('rent');
  return <StatusLabel tone={REVIEW_TONE[status]}>{t(`reviewStatus.${status}`)}</StatusLabel>;
}

/** "GH₵4,500.00 per month". */
export function RentText({ rent, frequency }: { rent: { amount: string; currency: string }; frequency: RentFrequency }) {
  const t = useTranslations('lettings');
  return (
    <span>
      <MoneyText money={rent} /> {t(`per.${frequency}`)}
    </span>
  );
}

/** "1 Dec 2026 – 30 Nov 2027", or "from 1 Dec 2026" for a periodic lease. */
export function TermText({ start, end }: { start: string; end: string | null }) {
  const t = useTranslations('lettings');
  const format = useFormat();
  return <span className="ep-num">{end ? t('term', { start: format.date(start), end: format.date(end) }) : t('termFrom', { start: format.date(start) })}</span>;
}
