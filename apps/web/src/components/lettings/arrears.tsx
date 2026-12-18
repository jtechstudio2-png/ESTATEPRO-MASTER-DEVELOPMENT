'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Ltr } from '@/components/crm/labels';
import { MoneyText } from '@/components/sales/sales-labels';
import { useAction } from '@/components/sales/use-sales';
import { useSession } from '@/components/session';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { ConfirmDialog } from '@/components/ui/dialog';
import { EmptyState, ErrorNotice, Notice, RefreshBar, Skeleton, StatusLabel } from '@/components/ui/feedback';
import { SelectField, TextField } from '@/components/ui/fields';
import { FormProblem, fieldErrorsOf } from '@/components/ui/form-problem';
import { Facts, Page, PageHeader, Panel } from '@/components/ui/layout';
import { type Chip, FilterBar, FilterSelect, LoadMore } from '@/components/ui/list-controls';
import type { ArrearsPageDto, ArrearsRowDto, LeaseArrearsDto, LeaseDto, PaymentPlanDto } from '@/lib/api-schema';
import { bff } from '@/lib/bff';
import { useFormat } from '@/lib/hooks/format';
import { useListParams } from '@/lib/hooks/list-params';
import { usePagedList } from '@/lib/hooks/paged-list';
import { useOffices } from '@/lib/hooks/reference';
import { isAmount, isLiveLease, monthlyDates, splitInstalments } from '@/lib/lettings';

import { PicklistSelect, usePicklistLabel, useToday } from './fields';
import styles from './lettings.module.css';
import { useLeaseArrears, useMinorUnits } from './use-lettings';

const BUCKETS = ['1-30', '31-60', '61-90', '90+'] as const;
const PLAN_TONE = { active: 'info', completed: 'success', broken: 'danger', cancelled: 'neutral' } as const;
const MAX_INSTALMENTS = 24;

/** Country of a jurisdiction code such as "AE-DU" (picklists are per country). */
function countryOf(jurisdictionCode: string): string {
  return jurisdictionCode.slice(0, 2);
}

/**
 * AR-2 arrears tab: what the lease owes past its due date, the company's
 * arrears steps, the action history (never edited) and payment plans (one
 * active at a time; LET-05, P7-D10).
 */
export function ArrearsTab({ lease }: { lease: LeaseDto }) {
  const t = useTranslations('rent');
  const format = useFormat();
  const { can, readOnly } = useSession();
  const arrears = useLeaseArrears(lease.id);
  const actionLabel = usePicklistLabel('arrears_action');
  const [dialog, setDialog] = useState<{ kind: 'action' | 'plan' } | { kind: 'close'; plan: PaymentPlanDto } | null>(null);
  const manage = can('arrears.manage') && !readOnly;
  const close = () => setDialog(null);
  if (arrears.isPending) return <Skeleton />;
  if (arrears.isError) return <ErrorNotice error={arrears.error} onRetry={() => void arrears.refetch()} />;
  const data = arrears.data;
  const owing = data.daysPastDue > 0;
  const activePlan = data.plans.find((plan) => plan.status === 'active');

  return (
    <>
      <Panel
        title={t('arrearsTitle')}
        actions={
          manage ? (
            <>
              <Button onPress={() => setDialog({ kind: 'action' })}>{t('recordAction')}</Button>
              {owing && !activePlan && isLiveLease(lease.status) ? <Button onPress={() => setDialog({ kind: 'plan' })}>{t('agreePlan')}</Button> : null}
            </>
          ) : undefined
        }
      >
        {!owing ? (
          <EmptyState headingLevel={3} title={t('noArrears')}>
            {t('noArrearsDetail', { date: format.date(data.asOf) })}
          </EmptyState>
        ) : (
          <>
            <Facts
              items={[
                { label: t('outstanding'), value: <MoneyText money={data.outstanding} /> },
                data.oldestDueDate ? { label: t('oldestDue'), value: format.date(data.oldestDueDate) } : null,
                { label: t('daysPastDue'), value: <span className="ep-num">{format.number(data.daysPastDue)}</span> },
                { label: t('currentStep'), value: data.currentStep ? actionLabel(data.currentStep.actionCode) : '—' },
              ]}
            />
            <p className={styles.meta}>{t('asOfNote', { date: format.date(data.asOf) })}</p>
          </>
        )}
        {data.steps.length > 0 ? (
          <>
            <h3>{t('steps')}</h3>
            <ol className={styles.checklist}>
              {data.steps.map((step) => (
                <li key={`${step.actionCode}-${step.afterDays}`}>
                  {t('stepAfter', { action: actionLabel(step.actionCode), days: step.afterDays })}
                  {data.currentStep?.actionCode === step.actionCode && data.currentStep.afterDays === step.afterDays ? (
                    <>
                      {' '}
                      <StatusLabel tone="warning">{t('due')}</StatusLabel>
                    </>
                  ) : null}
                </li>
              ))}
            </ol>
          </>
        ) : (
          <p className={styles.meta}>{t('noSteps')}</p>
        )}
      </Panel>

      <Panel title={t('plans')} headingLevel={2}>
        {data.plans.length === 0 ? (
          <p>{t('noPlans')}</p>
        ) : (
          data.plans.map((plan) => (
            <section key={plan.id} aria-label={t('planOf', { date: format.date(plan.agreedOn) })} className={styles.choice}>
              <p>
                <StatusLabel tone={PLAN_TONE[plan.status]}>{t(`planStatus.${plan.status}`)}</StatusLabel>{' '}
                {plan.behind ? (
                  <StatusLabel tone="danger" icon="⚠">
                    {t('planBehind')}
                  </StatusLabel>
                ) : null}{' '}
                {t('planSummary', { date: format.date(plan.agreedOn), count: plan.instalments.length })} <MoneyText money={plan.total} />
              </p>
              <p className={styles.meta}>
                {t('paidSince')} <MoneyText money={plan.paidSinceAgreed} /> · {t('dueToDate')} <MoneyText money={plan.dueToDate} />
                {plan.closedOn ? ` · ${t('closedOn', { date: format.date(plan.closedOn) })}` : ''}
                {plan.closedReason ? (
                  <>
                    {' · '}
                    <bdi dir="auto">{plan.closedReason}</bdi>
                  </>
                ) : null}
              </p>
              <div className={styles.tableWrap} role="region" aria-label={t('instalments')} tabIndex={0}>
                <table className={styles.money}>
                  <caption className="ep-visually-hidden">{t('instalments')}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('dueDate')}</th>
                      <th scope="col" className={styles.num}>
                        {t('amount')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.instalments.map((instalment) => (
                      <tr key={instalment.dueDate}>
                        <td>{format.date(instalment.dueDate)}</td>
                        <td className={styles.num}>
                          <MoneyText money={instalment.amount} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {manage && plan.status === 'active' ? <Button onPress={() => setDialog({ kind: 'close', plan })}>{t('closePlan')}</Button> : null}
            </section>
          ))
        )}
      </Panel>

      <Panel title={t('actionHistory')} headingLevel={2}>
        {data.actions.length === 0 ? (
          <p>{t('noActions')}</p>
        ) : (
          <ul className={styles.history}>
            {data.actions.map((action) => (
              <li key={action.id}>
                <strong>{actionLabel(action.actionCode)}</strong> · {format.date(action.actionDate)}
                {action.arrears ? (
                  <>
                    {' · '}
                    {t('owingThen')} <MoneyText money={action.arrears} />
                  </>
                ) : null}
                <span className={styles.meta}>
                  {' · '}
                  {action.source === 'automation' ? t('byAutomation') : action.performedBy ? <bdi dir="auto">{action.performedBy.name}</bdi> : t('byFormerMember')}
                  {action.nextActionDate ? ` · ${t('nextActionOn', { date: format.date(action.nextActionDate) })}` : ''}
                </span>
                {action.notes ? (
                  <p>
                    <bdi dir="auto">{action.notes}</bdi>
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {dialog?.kind === 'action' ? <RecordActionDialog lease={lease} onClose={close} /> : null}
      {dialog?.kind === 'plan' ? <PlanDialog lease={lease} arrears={data} onClose={close} /> : null}
      {dialog?.kind === 'close' ? <ClosePlanDialog leaseId={lease.id} plan={dialog.plan} onClose={close} /> : null}
    </>
  );
}

function RecordActionDialog({ lease, onClose }: { lease: LeaseDto; onClose: () => void }) {
  const t = useTranslations('rent');
  const today = useToday();
  const action = useAction();
  const [code, setCode] = useState<string | null>(null);
  const [on, setOn] = useState(today);
  const [next, setNext] = useState('');
  const [notes, setNotes] = useState('');
  const errors = fieldErrorsOf(action.error);
  const nextBefore = next !== '' && next < on;
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('recordAction')}
      consequence={t('recordActionConsequence')}
      confirmLabel={t('recordAction')}
      busy={action.busy}
      canConfirm={code !== null && on !== '' && on <= today && !nextBefore}
      onConfirm={() =>
        void action.run(
          () => bff(`leases/${lease.id}/arrears-actions`, { method: 'POST', body: { actionCode: code!, actionDate: on, notes: notes.trim() || null, nextActionDate: next || null } }),
          t('actionRecorded'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} fields={{}} />
      <PicklistSelect listKey="arrears_action" label={t('action')} value={code} onChange={setCode} isRequired countryCode={countryOf(lease.jurisdictionCode)} error={errors['actionCode']} />
      <TextField label={t('actionDate')} type="date" value={on} onChange={setOn} isRequired max={today} error={on > today ? t('notInFuture') : errors['actionDate']} />
      <TextField label={t('nextActionDate')} type="date" value={next} onChange={setNext} min={on} error={nextBefore ? t('nextBeforeAction') : errors['nextActionDate']} />
      <TextField label={t('notes')} value={notes} onChange={setNotes} multiline maxLength={2000} dir="auto" description={t('noIdNumbers')} error={errors['notes']} />
    </ConfirmDialog>
  );
}

function PlanDialog({ lease, arrears, onClose }: { lease: LeaseDto; arrears: LeaseArrearsDto; onClose: () => void }) {
  const t = useTranslations('rent');
  const format = useFormat();
  const today = useToday();
  const minorUnits = useMinorUnits();
  const action = useAction();
  const currency = arrears.currency;
  const units = minorUnits(currency);
  const [total, setTotal] = useState(arrears.outstanding.amount);
  const [count, setCount] = useState('3');
  const [first, setFirst] = useState(today);
  const instalmentCount = Number(count);
  const countValid = Number.isInteger(instalmentCount) && instalmentCount >= 1 && instalmentCount <= MAX_INSTALMENTS;
  const totalValid = isAmount(total, units) && Number(total) > 0;
  const preview = countValid && totalValid && first !== '' ? zip(monthlyDates(first, instalmentCount), splitInstalments(total, instalmentCount, units)) : [];
  const errors = fieldErrorsOf(action.error);
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('agreePlan')}
      consequence={t('planConsequence')}
      confirmLabel={t('agreePlan')}
      busy={action.busy}
      canConfirm={preview.length > 0}
      onConfirm={() =>
        void action.run(
          () =>
            bff(`leases/${lease.id}/payment-plans`, {
              method: 'POST',
              body: { agreedOn: today, instalments: preview.map(([dueDate, amount]) => ({ dueDate, amount: { amount, currency } })) },
            }),
          t('planAgreed'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} fields={{}} />
      <p>
        {t('owingNow')} <MoneyText money={arrears.outstanding} />
      </p>
      <TextField label={t('planTotal', { currency })} value={total} onChange={setTotal} isRequired inputMode="decimal" dir="ltr" description={t('planTotalHelp')} error={total && !totalValid ? t('amountInvalid') : errors['instalments']} />
      <TextField label={t('instalmentCount')} type="number" value={count} onChange={setCount} isRequired min="1" max={String(MAX_INSTALMENTS)} error={countValid ? undefined : t('instalmentCountInvalid', { max: MAX_INSTALMENTS })} />
      <TextField label={t('firstDueDate')} type="date" value={first} onChange={setFirst} isRequired min={today} />
      {preview.length > 0 ? (
        <div className={styles.tableWrap} role="region" aria-label={t('instalments')} tabIndex={0}>
          <table className={styles.money}>
            <caption>{t('instalments')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('dueDate')}</th>
                <th scope="col" className={styles.num}>
                  {t('amount')}
                </th>
              </tr>
            </thead>
            <tbody>
              {preview.map(([dueDate, amount]) => (
                <tr key={dueDate}>
                  <td>{format.date(dueDate)}</td>
                  <td className={styles.num}>
                    <MoneyText money={{ amount, currency }} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </ConfirmDialog>
  );
}

function zip(dates: string[], amounts: string[]): Array<[string, string]> {
  return dates.map((date, index) => [date, amounts[index] ?? '0']);
}

function ClosePlanDialog({ leaseId, plan, onClose }: { leaseId: string; plan: PaymentPlanDto; onClose: () => void }) {
  const t = useTranslations('rent');
  const today = useToday();
  const action = useAction();
  const [status, setStatus] = useState<'completed' | 'broken' | 'cancelled'>(plan.behind ? 'broken' : 'completed');
  const [on, setOn] = useState(today);
  const [reason, setReason] = useState('');
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('closePlan')}
      consequence={t('closePlanConsequence')}
      confirmLabel={t('closePlan')}
      busy={action.busy}
      danger={status !== 'completed'}
      canConfirm={on !== '' && (status === 'completed' || reason.trim() !== '')}
      onConfirm={() =>
        void action.run(
          () => bff(`leases/${leaseId}/payment-plans/${plan.id}`, { method: 'PATCH', version: plan.version, body: { status, closedOn: on, reason: reason.trim() || null } }),
          t('planClosed'),
          onClose,
        )
      }
    >
      <FormProblem error={action.error} fields={{}} />
      <SelectField
        label={t('outcome')}
        value={status}
        onChange={(value) => setStatus(value as typeof status)}
        options={(['completed', 'broken', 'cancelled'] as const).map((id) => ({ id, label: t(`planStatus.${id}`) }))}
        isRequired
      />
      <TextField label={t('closedOnLabel')} type="date" value={on} onChange={setOn} isRequired max={today} />
      <TextField label={t('reason')} value={reason} onChange={setReason} isRequired={status !== 'completed'} multiline maxLength={500} dir="auto" />
    </ConfirmDialog>
  );
}

/**
 * AR-1 arrears list (`rent.view`, in scope): leases owing past their due
 * date as of a date, oldest debt first, with ageing buckets and totals per
 * currency (amounts in different currencies are never added together).
 */
export function ArrearsList() {
  const t = useTranslations('rent');
  const list = useTranslations('list');
  const format = useFormat();
  const params = useListParams();
  const today = useToday();
  const actionLabel = usePicklistLabel('arrears_action');
  const { offices } = useOffices('rent.view');
  const asOf = params.get('asOf');
  const query = new URLSearchParams(params.apiQuery);
  if (asOf) query.set('asOf', asOf);
  const result = usePagedList<ArrearsRowDto>('arrears', query, { limit: 50 });
  const first = result.data?.pages[0] as ArrearsPageDto | undefined;

  const chips: Chip[] = [];
  if (asOf) chips.push({ key: 'asOf', label: t('asOfChip', { date: format.date(asOf) }), onRemove: () => params.set({ asOf: null }) });
  const bucket = params.get('filter[bucket]');
  if (bucket) chips.push({ key: 'bucket', label: `${t('age')}: ${t(`bucket.${bucket as '1-30'}`)}`, onRemove: () => params.set({ 'filter[bucket]': null }) });
  const office = params.get('filter[officeId]');
  if (office) chips.push({ key: 'office', label: `${t('office')}: ${offices.find((entry) => entry.id === office)?.name ?? office}`, onRemove: () => params.set({ 'filter[officeId]': null }) });
  if (params.get('filter[nextActionDue]') === 'true') chips.push({ key: 'due', label: t('actionDueOnly'), onRemove: () => params.set({ 'filter[nextActionDue]': null }) });
  // The rent dashboard's ageing cells open the leases owing in a band, in one currency (RD-1).
  const owedIn = params.get('filter[owedIn]');
  if (owedIn) chips.push({ key: 'owedIn', label: `${t('owedIn')}: ${owedIn.split(',').map((id) => t(`bucket.${id as '1-30'}`)).join(', ')}`, onRemove: () => params.set({ 'filter[owedIn]': null }) });
  const currency = params.get('filter[currency]');
  if (currency) chips.push({ key: 'currency', label: `${t('currencyFilter')}: ${currency}`, onRemove: () => params.set({ 'filter[currency]': null }) });

  return (
    <Page>
      <PageHeader title={t('arrearsTitle')} subtitle={first ? t('asOfNote', { date: format.date(first.asOf) }) : undefined} />
      <FilterBar chips={chips} onClearAll={() => params.clear([])}>
        <TextField label={t('asOf')} type="date" value={asOf ?? ''} onChange={(value) => params.set({ asOf: value || null })} max={today} />
        <FilterSelect label={t('age')} value={bucket} onChange={(value) => params.set({ 'filter[bucket]': value })} options={BUCKETS.map((id) => ({ id, label: t(`bucket.${id}`) }))} />
        {offices.length > 1 ? <FilterSelect label={t('office')} value={office} onChange={(value) => params.set({ 'filter[officeId]': value })} options={offices.map((entry) => ({ id: entry.id, label: entry.name }))} /> : null}
        <FilterSelect
          label={t('nextAction')}
          value={params.get('filter[nextActionDue]')}
          onChange={(value) => params.set({ 'filter[nextActionDue]': value })}
          options={[{ id: 'true', label: t('actionDueOnly') }]}
        />
      </FilterBar>
      <RefreshBar active={result.isFetching && !result.isPending} />
      {first && first.totals.length > 0 ? (
        <Panel title={t('totals')}>
          <dl className={styles.figures}>
            {first.totals.map((total) => (
              <div key={total.currency}>
                <dt>{t('totalLeases', { currency: total.currency, count: total.leases })}</dt>
                <dd>
                  <MoneyText money={total.outstanding} />
                </dd>
              </div>
            ))}
          </dl>
        </Panel>
      ) : null}
      {result.isPending ? (
        <div role="status" aria-busy="true" aria-label={t('arrearsTitle')}>
          <Skeleton />
          <Skeleton />
        </div>
      ) : result.isError ? (
        <ErrorNotice error={result.error} onRetry={() => void result.refetch()} />
      ) : result.rows.length === 0 ? (
        chips.length > 0 ? (
          <EmptyState title={list('emptyFiltered')} action={<Button onPress={() => params.clear([])}>{list('clearAll')}</Button>}>
            {list('emptyFilteredDetail')}
          </EmptyState>
        ) : (
          <EmptyState title={t('noArrearsAnywhere')}>{t('noArrearsAnywhereDetail')}</EmptyState>
        )
      ) : (
        <>
          {result.rows.some((row) => row.nextActionDate !== null && row.nextActionDate <= today) ? <Notice tone="warning" title={t('actionsDueNotice')} /> : null}
          <DataTable
            caption={t('arrearsTitle')}
            rows={result.rows}
            rowKey={(row) => row.lease.id}
            sortNote={list('sortedBy', { sort: t('oldestFirst') })}
            identifier={{
              header: t('lease'),
              href: (row) => `/leases/${row.lease.id}?tab=arrears`,
              label: (row) => <Ltr>{row.lease.name}</Ltr>,
              secondary: (row) => (row.tenant ? <bdi dir="auto">{row.tenant.name}</bdi> : null),
            }}
            columns={[
              { key: 'outstanding', header: t('outstanding'), align: 'end', onCard: true, cell: (row) => <MoneyText money={row.outstanding} /> },
              { key: 'days', header: t('daysPastDue'), align: 'end', onCard: true, cell: (row) => <span className="ep-num">{format.number(row.daysPastDue)}</span> },
              { key: 'b1', header: t('bucket.1-30'), align: 'end', cell: (row) => <MoneyText money={row.days1To30} /> },
              { key: 'b2', header: t('bucket.31-60'), align: 'end', cell: (row) => <MoneyText money={row.days31To60} /> },
              { key: 'b3', header: t('bucket.61-90'), align: 'end', cell: (row) => <MoneyText money={row.days61To90} /> },
              { key: 'b4', header: t('bucket.90+'), align: 'end', cell: (row) => <MoneyText money={row.daysOver90} /> },
              { key: 'last', header: t('lastAction'), cell: (row) => (row.lastActionCode ? actionLabel(row.lastActionCode) : '—') },
              {
                key: 'next',
                header: t('nextAction'),
                cell: (row) => (row.nextActionDate ? <span className={row.nextActionDate <= today ? styles.overdue : undefined}>{format.date(row.nextActionDate)}</span> : '—'),
              },
              { key: 'plan', header: t('plan'), cell: (row) => (row.planActive ? t('planActive') : '—') },
            ]}
            footer={<LoadMore hasMore={result.hasNextPage} loading={result.isFetchingNextPage} onLoad={result.loadMore} shown={result.rows.length} />}
          />
        </>
      )}
    </Page>
  );
}
