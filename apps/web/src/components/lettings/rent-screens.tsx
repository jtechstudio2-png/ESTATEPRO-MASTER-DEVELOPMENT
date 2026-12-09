'use client';

import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';

import { Ltr } from '@/components/crm/labels';
import { ContactSearch } from '@/components/leads/new-lead';
import { MoneyText } from '@/components/sales/sales-labels';
import { useAction } from '@/components/sales/use-sales';
import { useSession } from '@/components/session';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import { ConfirmDialog } from '@/components/ui/dialog';
import { EmptyState, ErrorNotice, Notice, RefreshBar, Skeleton, StatusLabel } from '@/components/ui/feedback';
import { Checkbox, TextField } from '@/components/ui/fields';
import { FormProblem, fieldErrorsOf } from '@/components/ui/form-problem';
import { Page, PageHeader, Panel, formClass } from '@/components/ui/layout';
import { type Chip, FilterBar, FilterSelect, LoadMore } from '@/components/ui/list-controls';
import { UnsavedChangesGuard } from '@/components/ui/unsaved-guard';
import type { ContactSummaryDto, ImportLineDto, LeaseSummaryDto, LettingsSettingsDto, PaymentImportDto, RentChargeDto, RentChargePageDto } from '@/lib/api-schema';
import { bff } from '@/lib/bff';
import { useFormat } from '@/lib/hooks/format';
import { useListParams } from '@/lib/hooks/list-params';
import { usePagedList } from '@/lib/hooks/paged-list';
import { useNarrow } from '@/components/sales/use-sales';

import { BankAccountSelect, DocumentUploader, LargerScreenNotice, LeaseSearch, PicklistSelect, usePicklistLabel } from './fields';
import { CHARGE_STATUSES, CHARGE_TYPES, ChargeStatusLabel } from './labels';
import styles from './lettings.module.css';
import { SetupNotice } from './setup-notice';
import { useBankAccounts, useLettingsSettings } from './use-lettings';

/** RC-1 charges across leases (`rent.view`, in scope); posted by default, totals per currency. */
export function ChargeList() {
  const t = useTranslations('rent');
  const list = useTranslations('list');
  const format = useFormat();
  const params = useListParams();
  const query = new URLSearchParams(params.apiQuery);
  if (!query.has('sort')) query.set('sort', '-dueDate');
  const result = usePagedList<RentChargeDto>('rent-charges', query, { limit: 50 });
  const first = result.data?.pages[0] as RentChargePageDto | undefined;
  const status = params.get('filter[status]');
  const type = params.get('filter[chargeType]');
  const from = params.get('filter[dueDate][gte]');
  const to = params.get('filter[dueDate][lte]');
  const chips: Chip[] = [];
  if (status) chips.push({ key: 'status', label: `${t('status')}: ${t(`chargeStatus.${status as 'posted'}`)}`, onRemove: () => params.set({ 'filter[status]': null }) });
  if (type) chips.push({ key: 'type', label: `${t('chargeType')}: ${t(`chargeTypeName.${type as 'rent'}`)}`, onRemove: () => params.set({ 'filter[chargeType]': null }) });
  if (from) chips.push({ key: 'from', label: `${t('from')}: ${from}`, onRemove: () => params.set({ 'filter[dueDate][gte]': null }) });
  if (to) chips.push({ key: 'to', label: `${t('to')}: ${to}`, onRemove: () => params.set({ 'filter[dueDate][lte]': null }) });

  return (
    <Page>
      <PageHeader title={t('chargesTitle')} subtitle={first?.dueDateWindow ? t('dueBetween', { from: format.date(first.dueDateWindow.gte), to: format.date(first.dueDateWindow.lte) }) : undefined} />
      <FilterBar chips={chips} onClearAll={() => params.clear(['sort'])}>
        <FilterSelect label={t('status')} value={status} onChange={(value) => params.set({ 'filter[status]': value })} options={CHARGE_STATUSES.map((id) => ({ id, label: t(`chargeStatus.${id}`) }))} />
        <FilterSelect label={t('chargeType')} value={type} onChange={(value) => params.set({ 'filter[chargeType]': value })} options={CHARGE_TYPES.map((id) => ({ id, label: t(`chargeTypeName.${id}`) }))} />
        <TextField label={t('dueFrom')} type="date" value={from ?? ''} onChange={(value) => params.set({ 'filter[dueDate][gte]': value || null })} />
        <TextField label={t('dueTo')} type="date" value={to ?? ''} onChange={(value) => params.set({ 'filter[dueDate][lte]': value || null })} />
      </FilterBar>
      <RefreshBar active={result.isFetching && !result.isPending} />
      {first && first.totals.length > 0 ? (
        <Panel title={t('totals')}>
          <dl className={styles.figures}>
            {first.totals.map((total) => (
              <div key={total.currency}>
                <dt>{t('chargeTotal', { currency: total.currency, count: total.count })}</dt>
                <dd>
                  <MoneyText money={total.total} /> · {t('outstanding')} <MoneyText money={total.outstanding} />
                </dd>
              </div>
            ))}
          </dl>
        </Panel>
      ) : null}
      {result.isPending ? (
        <Skeleton />
      ) : result.isError ? (
        <ErrorNotice error={result.error} onRetry={() => void result.refetch()} />
      ) : result.rows.length === 0 ? (
        chips.length > 0 ? (
          <EmptyState title={list('emptyFiltered')} action={<Button onPress={() => params.clear(['sort'])}>{list('clearAll')}</Button>}>
            {list('emptyFilteredDetail')}
          </EmptyState>
        ) : (
          <EmptyState title={t('noCharges')}>{t('noChargesDetail')}</EmptyState>
        )
      ) : (
        <DataTable
          caption={t('chargesTitle')}
          rows={result.rows}
          rowKey={(row) => row.id}
          identifier={{
            header: t('charge'),
            href: (row) => `/leases/${row.lease.id}?tab=ledger`,
            label: (row) => <bdi dir="auto">{row.description}</bdi>,
            secondary: (row) => (
              <>
                <Ltr>{row.lease.name}</Ltr>
                {row.tenant ? (
                  <>
                    {' · '}
                    <bdi dir="auto">{row.tenant.name}</bdi>
                  </>
                ) : null}
              </>
            ),
          }}
          status={{ header: t('status'), cell: (row) => <ChargeStatusLabel status={row.status} /> }}
          columns={[
            { key: 'due', header: t('dueDate'), onCard: true, cell: (row) => format.date(row.dueDate) },
            { key: 'type', header: t('chargeType'), cell: (row) => t(`chargeTypeName.${row.chargeType}`) },
            { key: 'total', header: t('amount'), align: 'end', cell: (row) => <MoneyText money={row.balance.total} /> },
            { key: 'paid', header: t('paid'), align: 'end', cell: (row) => <MoneyText money={row.balance.paid} /> },
            { key: 'outstanding', header: t('outstanding'), align: 'end', onCard: true, cell: (row) => <MoneyText money={row.balance.outstanding} /> },
          ]}
          footer={<LoadMore hasMore={result.hasNextPage} loading={result.isFetchingNextPage} onLoad={result.loadMore} shown={result.rows.length} />}
        />
      )}
    </Page>
  );
}

const LINE_TONE = { matched: 'success', imported: 'success', unmatched: 'warning', queued: 'info', duplicate: 'neutral', error: 'danger' } as const;

/**
 * Bank-file import (EstatePro CSV v1, P7-D7): upload the statement to the
 * account, check it (nothing is imported yet), give payers to unmatched
 * lines, then import. Unmatched lines left without a payer wait in the queue.
 */
export function BankImport() {
  const t = useTranslations('rent');
  const { can, readOnly } = useSession();
  const accounts = useBankAccounts();
  const action = useAction();
  const [account, setAccount] = useState<string | null>(null);
  const [checked, setChecked] = useState<PaymentImportDto | null>(null);
  const [choices, setChoices] = useState<Record<number, { payer: ContactSummaryDto | null; lease: { id: string; label: string } | null }>>({});
  const accountName = accounts.data?.data.find((entry) => entry.id === account)?.name ?? '';
  const allowed = can('payment.record') && !readOnly;
  // W7-D3: bank import on a tablet or computer only.
  const narrow = useNarrow();

  const check = (documentId: string) =>
    void action.run(() => bff<PaymentImportDto>('payments/imports', { method: 'POST', body: { bankAccountId: account!, documentId } }), t('fileChecked'), (result) => {
      setChecked(result);
      setChoices({});
    });
  const commit = () =>
    void action.run(
      () =>
        bff<PaymentImportDto>(`payments/imports/${checked!.id}/commit`, {
          method: 'POST',
          version: checked!.version,
          body: {
            choices: Object.entries(choices)
              .filter(([, choice]) => choice.payer !== null)
              .map(([lineNo, choice]) => ({ lineNo: Number(lineNo), payerContactId: choice.payer!.id, leaseId: choice.lease?.id ?? null })),
          },
        }),
      t('fileImported'),
      setChecked,
    );
  const cancel = () => void action.run(() => bff<PaymentImportDto>(`payments/imports/${checked!.id}/cancel`, { method: 'POST', version: checked!.version, body: {} }), t('importCancelled'), () => setChecked(null));

  return (
    <Page>
      <PageHeader title={t('importTitle')} back={{ href: '/rent/receipts', label: t('receiptsTitle') }} />
      <ImportQueue />
      <Panel title={t('importFile')}>
        <p className={styles.meta}>{t('importFormat')}</p>
        <FormProblem error={action.error} fields={{}} />
        {!allowed ? (
          <p>{t('importNotAllowed')}</p>
        ) : narrow ? (
          <LargerScreenNotice task="import" />
        ) : checked === null ? (
          <>
            <BankAccountSelect label={t('bankAccount')} value={account} onChange={setAccount} isRequired />
            {account ? (
              <DocumentUploader key={account} label={t('statementFile')} kind="csv" target={{ entityType: 'bank_account', entityId: account, title: t('statementTitle', { account: accountName }), documentTypeCode: 'bank_statement' }} onClean={(document) => check(document.id)} />
            ) : null}
          </>
        ) : (
          <ImportReview
            record={checked}
            choices={choices}
            onChoose={(lineNo, choice) => setChoices((all) => ({ ...all, [lineNo]: choice }))}
            busy={action.busy}
            onCommit={commit}
            onCancel={cancel}
            onDone={() => setChecked(null)}
          />
        )}
      </Panel>
    </Page>
  );
}

function ImportReview({
  record,
  choices,
  onChoose,
  busy,
  onCommit,
  onCancel,
  onDone,
}: {
  record: PaymentImportDto;
  choices: Record<number, { payer: ContactSummaryDto | null; lease: { id: string; label: string } | null }>;
  onChoose: (lineNo: number, choice: { payer: ContactSummaryDto | null; lease: { id: string; label: string } | null }) => void;
  busy: boolean;
  onCommit: () => void;
  onCancel: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('rent');
  const format = useFormat();
  const summary = record.summary;
  const open = record.status === 'checked';
  return (
    <>
      <p role="status">
        {t('importSummary', { lines: summary.lines, matched: summary.matched, unmatched: summary.unmatched, duplicate: summary.duplicate, error: summary.error })}
        {record.status === 'committed' ? ` ${t('importedSummary', { imported: summary.imported, queued: summary.queued })}` : ''}
      </p>
      <div className={styles.tableWrap} role="region" aria-label={t('importLines')} tabIndex={0}>
        <table className={styles.money}>
          <caption className="ep-visually-hidden">{t('importLines')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('line')}</th>
              <th scope="col">{t('date')}</th>
              <th scope="col">{t('reference')}</th>
              <th scope="col" className={styles.num}>
                {t('amount')}
              </th>
              <th scope="col">{t('status')}</th>
              <th scope="col">{t('payer')}</th>
            </tr>
          </thead>
          <tbody>
            {record.lines.map((line) => (
              <tr key={line.id}>
                <th scope="row" className="ep-num">
                  {line.lineNo}
                </th>
                <td>{line.date ? format.date(line.date) : '—'}</td>
                <td>
                  {line.reference ? <Ltr>{line.reference}</Ltr> : '—'}
                  {line.description ? (
                    <span className={styles.meta}>
                      {' · '}
                      <bdi dir="auto">{line.description}</bdi>
                    </span>
                  ) : null}
                </td>
                <td className={styles.num}>{line.amount ? <MoneyText money={line.amount} /> : '—'}</td>
                <td>
                  <StatusLabel tone={LINE_TONE[line.status]}>{t(`lineStatus.${line.status}`)}</StatusLabel>
                  {line.errorMessage ? <span className={styles.meta}> {line.errorMessage}</span> : null}
                </td>
                <td>
                  {line.payer ? (
                    <>
                      <bdi dir="auto">{line.payer.name}</bdi>
                      {line.lease ? (
                        <>
                          {' · '}
                          <Ltr>{line.lease.name}</Ltr>
                        </>
                      ) : null}
                    </>
                  ) : open && line.status === 'unmatched' ? (
                    <LineChoice line={line} choice={choices[line.lineNo] ?? { payer: null, lease: null }} onChange={(choice) => onChoose(line.lineNo, choice)} />
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open ? (
        <>
          <p className={styles.meta}>{t('importCommitNote')}</p>
          <span className={styles.actions}>
            <Button variant="primary" onPress={onCommit} isDisabled={busy || summary.matched + Object.values(choices).filter((choice) => choice.payer).length === 0}>
              {t('importReceipts')}
            </Button>
            <Button onPress={onCancel} isDisabled={busy}>
              {t('cancelImport')}
            </Button>
          </span>
        </>
      ) : (
        <Button onPress={onDone}>{t('importAnother')}</Button>
      )}
    </>
  );
}

function LineChoice({ line, choice, onChange }: { line: ImportLineDto; choice: { payer: ContactSummaryDto | null; lease: { id: string; label: string } | null }; onChange: (choice: { payer: ContactSummaryDto | null; lease: { id: string; label: string } | null }) => void }) {
  const t = useTranslations('rent');
  const ids = { payer: useId() };
  return (
    <div className={styles.inline}>
      <ContactSearch value={choice.payer} onChange={(payer) => onChange({ ...choice, payer })} labelId={ids.payer} label={t('payerForLine', { line: line.lineNo })} />
      <LeaseSearch label={t('leaseForLine', { line: line.lineNo })} value={choice.lease} onChange={(item: LeaseSummaryDto | null) => onChange({ ...choice, lease: item ? { id: item.id, label: item.reference } : null })} />
    </div>
  );
}

/** Bank-file lines waiting for a payer, oldest first: matching one makes it a cleared receipt. */
function ImportQueue() {
  const t = useTranslations('rent');
  const format = useFormat();
  const { can, readOnly } = useSession();
  const result = usePagedList<ImportLineDto>('payments/import-lines', new URLSearchParams(), { limit: 25 });
  const [matching, setMatching] = useState<ImportLineDto | null>(null);
  if (result.isPending || result.isError || result.rows.length === 0) return result.isError ? <ErrorNotice error={result.error} onRetry={() => void result.refetch()} /> : null;
  return (
    <Panel title={t('queueTitle', { count: result.rows.length })}>
      <ul className={styles.list}>
        {result.rows.map((line) => (
          <li key={line.id} className={styles.row}>
            <span>
              {line.date ? format.date(line.date) : '—'} · {line.reference ? <Ltr>{line.reference}</Ltr> : '—'}
              {line.description ? (
                <span className={styles.meta}>
                  {' · '}
                  <bdi dir="auto">{line.description}</bdi>
                </span>
              ) : null}
            </span>
            {line.amount ? <MoneyText money={line.amount} /> : null}
            {can('payment.record') && !readOnly ? (
              <Button size="small" onPress={() => setMatching(line)}>
                {t('matchLine')}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      <LoadMore hasMore={result.hasNextPage} loading={result.isFetchingNextPage} onLoad={result.loadMore} shown={result.rows.length} />
      {matching ? <MatchDialog line={matching} onClose={() => setMatching(null)} /> : null}
    </Panel>
  );
}

function MatchDialog({ line, onClose }: { line: ImportLineDto; onClose: () => void }) {
  const t = useTranslations('rent');
  const action = useAction();
  const [payer, setPayer] = useState<ContactSummaryDto | null>(null);
  const [lease, setLease] = useState<{ id: string; label: string } | null>(null);
  const ids = { payer: useId() };
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('matchTitle', { reference: line.reference ?? String(line.lineNo) })}
      consequence={t('matchConsequence')}
      confirmLabel={t('matchLine')}
      busy={action.busy}
      canConfirm={payer !== null}
      onConfirm={() => void action.run(() => bff(`payments/import-lines/${line.id}/match`, { method: 'POST', version: line.version, body: { payerContactId: payer!.id, leaseId: lease?.id ?? null } }), t('lineMatched'), onClose)}
    >
      <FormProblem error={action.error} fields={{}} />
      <ContactSearch value={payer} onChange={setPayer} labelId={ids.payer} label={t('payer')} error={fieldErrorsOf(action.error)['payerContactId']} />
      <LeaseSearch label={t('lease')} value={lease} onChange={(item: LeaseSummaryDto | null) => setLease(item ? { id: item.id, label: item.reference } : null)} error={fieldErrorsOf(action.error)['leaseId']} />
    </ConfirmDialog>
  );
}

type Step = { key: string; actionCode: string | null; afterDays: string };
type Instruction = { key: string; bankAccountId: string | null; text: string };

/** ST-2 lettings settings (`settings.manage`): charge lead time, the signed-lease rule, arrears steps, inspection areas and portal payment instructions. */
export function LettingsSettings() {
  const t = useTranslations('rent');
  const settings = useLettingsSettings();
  if (settings.isPending) {
    return (
      <Page>
        <Skeleton />
      </Page>
    );
  }
  if (settings.isError) {
    return (
      <Page>
        <ErrorNotice error={settings.error} onRetry={() => void settings.refetch()} />
      </Page>
    );
  }
  return <SettingsForm key={JSON.stringify(settings.data)} current={settings.data} title={t('settingsTitle')} />;
}

function SettingsForm({ current, title }: { current: LettingsSettingsDto; title: string }) {
  const t = useTranslations('rent');
  const { can, readOnly } = useSession();
  const action = useAction();
  const actionLabel = usePicklistLabel('arrears_action');
  const editable = can('settings.manage') && !readOnly;
  const [lead, setLead] = useState(current.chargeLeadDays === null ? '' : String(current.chargeLeadDays));
  const [signed, setSigned] = useState(current.requireSignedLease);
  const [steps, setSteps] = useState<Step[]>(current.arrearsSteps.map((step, index) => ({ key: `s${index}`, actionCode: step.actionCode, afterDays: String(step.afterDays) })));
  const [areas, setAreas] = useState(current.inspectionAreas.join('\n'));
  const [instructions, setInstructions] = useState<Instruction[]>(current.paymentInstructions.map((entry, index) => ({ key: `i${index}`, bankAccountId: entry.bankAccountId, text: entry.text })));
  const ids = { lead: useId() };
  const errors = fieldErrorsOf(action.error);
  const leadValid = lead === '' || (/^\d+$/.test(lead) && Number(lead) <= 90);
  const stepsValid = steps.every((step) => step.actionCode !== null && /^\d+$/.test(step.afterDays) && Number(step.afterDays) >= 1 && Number(step.afterDays) <= 365);
  const areaList = areas
    .split('\n')
    .map((area) => area.trim())
    .filter(Boolean);
  const areasValid = areaList.length <= 50 && areaList.every((area) => area.length <= 100);
  const instructionsValid = instructions.every((entry) => entry.bankAccountId !== null && entry.text.trim() !== '' && entry.text.length <= 1000);
  const dirty =
    lead !== (current.chargeLeadDays === null ? '' : String(current.chargeLeadDays)) ||
    signed !== current.requireSignedLease ||
    JSON.stringify(steps.map(({ actionCode, afterDays }) => [actionCode, afterDays])) !== JSON.stringify(current.arrearsSteps.map((step) => [step.actionCode, String(step.afterDays)])) ||
    areaList.join('\n') !== current.inspectionAreas.join('\n') ||
    JSON.stringify(instructions.map(({ bankAccountId, text }) => [bankAccountId, text])) !== JSON.stringify(current.paymentInstructions.map((entry) => [entry.bankAccountId, entry.text]));

  return (
    <Page>
      <PageHeader title={title} />
      <UnsavedChangesGuard dirty={dirty && !action.busy} />
      <form
        className={formClass}
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(
            () =>
              bff('settings/lettings', {
                method: 'PUT',
                body: {
                  chargeLeadDays: lead === '' ? null : Number(lead),
                  requireSignedLease: signed,
                  arrearsSteps: steps.map((step) => ({ actionCode: step.actionCode!, afterDays: Number(step.afterDays) })),
                  inspectionAreas: areaList,
                  paymentInstructions: instructions.map((entry) => ({ bankAccountId: entry.bankAccountId!, text: entry.text.trim() })),
                },
              }),
            t('settingsSaved'),
          );
        }}
      >
        <SetupNotice settings={current} link={false} />
        <FormProblem error={action.error} fields={{ chargeLeadDays: { label: t('chargeLead'), id: ids.lead } }} />
        <Panel title={t('chargesSection')}>
          <TextField id={ids.lead} label={t('chargeLead')} type="number" min="0" max="90" value={lead} onChange={setLead} isDisabled={!editable} description={t('chargeLeadHelp')} error={leadValid ? errors['chargeLeadDays'] : t('chargeLeadInvalid')} />
          <Checkbox isSelected={signed} onChange={setSigned} isDisabled={!editable}>
            {t('requireSigned')}
          </Checkbox>
        </Panel>
        <Panel title={t('steps')}>
          <p className={styles.meta}>{t('stepsHelp')}</p>
          {steps.length === 0 ? <p>{t('noSteps')}</p> : null}
          <ol className={styles.list}>
            {steps.map((step, index) => (
              <li key={step.key}>
                <fieldset className={styles.choice}>
                  <legend>{t('stepNumber', { number: index + 1 })}</legend>
                  <PicklistSelect listKey="arrears_action" label={t('action')} value={step.actionCode} onChange={(value) => setSteps(steps.map((other) => (other.key === step.key ? { ...other, actionCode: value } : other)))} isRequired isDisabled={!editable} />
                  <TextField
                    label={t('afterDays')}
                    type="number"
                    min="1"
                    max="365"
                    value={step.afterDays}
                    onChange={(value) => setSteps(steps.map((other) => (other.key === step.key ? { ...other, afterDays: value } : other)))}
                    isRequired
                    isDisabled={!editable}
                    error={errors[`arrearsSteps[${index}].actionCode`] ?? errors[`arrearsSteps[${index}].afterDays`]}
                  />
                  {editable ? (
                    <Button size="small" variant="danger" onPress={() => setSteps(steps.filter((other) => other.key !== step.key))}>
                      {t('removeStep', { action: actionLabel(step.actionCode) || t('stepNumber', { number: index + 1 }) })}
                    </Button>
                  ) : null}
                </fieldset>
              </li>
            ))}
          </ol>
          {editable && steps.length < 10 ? <Button onPress={() => setSteps([...steps, { key: crypto.randomUUID(), actionCode: null, afterDays: '' }])}>{t('addStep')}</Button> : null}
        </Panel>
        <Panel title={t('areasTitle')}>
          <TextField label={t('areas')} value={areas} onChange={setAreas} multiline isDisabled={!editable} description={t('areasHelp')} dir="auto" error={areasValid ? errors['inspectionAreas'] : t('areasInvalid')} />
        </Panel>
        <Panel title={t('instructionsTitle')}>
          <p className={styles.meta}>{t('instructionsHelp')}</p>
          {instructions.map((entry, index) => (
            <fieldset key={entry.key} className={styles.choice}>
              <legend>{t('instructionNumber', { number: index + 1 })}</legend>
              <BankAccountSelect label={t('bankAccount')} purpose="client_money" value={entry.bankAccountId} onChange={(value) => setInstructions(instructions.map((other) => (other.key === entry.key ? { ...other, bankAccountId: value } : other)))} isRequired isDisabled={!editable} error={errors[`paymentInstructions[${index}].bankAccountId`]} />
              <TextField
                label={t('instructionText')}
                value={entry.text}
                onChange={(value) => setInstructions(instructions.map((other) => (other.key === entry.key ? { ...other, text: value } : other)))}
                multiline
                maxLength={1000}
                isRequired
                isDisabled={!editable}
                dir="auto"
                description={t('instructionTextHelp')}
                error={errors[`paymentInstructions[${index}].text`]}
              />
              {editable ? (
                <Button size="small" variant="danger" onPress={() => setInstructions(instructions.filter((other) => other.key !== entry.key))}>
                  {t('removeInstruction', { number: index + 1 })}
                </Button>
              ) : null}
            </fieldset>
          ))}
          {editable && instructions.length < 20 ? <Button onPress={() => setInstructions([...instructions, { key: crypto.randomUUID(), bankAccountId: null, text: '' }])}>{t('addInstruction')}</Button> : null}
        </Panel>
        {editable ? (
          <Button type="submit" variant="primary" isDisabled={action.busy || !dirty || !leadValid || !stepsValid || !areasValid || !instructionsValid}>
            {t('saveSettings')}
          </Button>
        ) : (
          <Notice tone="info" title={t('settingsReadOnly')} />
        )}
      </form>
    </Page>
  );
}

