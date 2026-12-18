'use client';

import { useQuery } from '@tanstack/react-query';
import NextLink from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';

import { Ltr } from '@/components/crm/labels';
import { PlaceText, StatusText, VisitText } from '@/components/maintenance/labels';
import { MoneyText } from '@/components/sales/sales-labels';
import { useAction } from '@/components/sales/use-sales';
import { Button, LinkButton } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { EmptyState, ErrorNotice, Notice, Skeleton } from '@/components/ui/feedback';
import fieldStyles from '@/components/ui/field.module.css';
import { Checkbox, SelectField, TextField } from '@/components/ui/fields';
import { FormProblem, fieldErrorsOf } from '@/components/ui/form-problem';
import { Facts, formClass, Page, PageHeader, Panel } from '@/components/ui/layout';
import type { DocumentUploadTicketDto, PortalApprovalDto, PortalRepairDto, PortalRepairOptionsDto, PortalRepairPageDto, PortalRepairSummaryDto } from '@/lib/api-schema';
import { bff } from '@/lib/bff';
import { useDocumentTitle } from '@/lib/hooks/document-title';
import { useFormat } from '@/lib/hooks/format';
import { ApiError } from '@/lib/problem';
import { documentPrecheck, putWithProgress, sha256Hex } from '@/lib/upload';

import { openPortalDocument } from './portal-context';
import styles from './portal.module.css';

export type Capacity = 'tenant' | 'landlord';
const COMMON = 'common';

export function useRepairOptions(capacity: Capacity, enabled = true) {
  return useQuery({ queryKey: ['portal', 'repair-options', capacity], queryFn: ({ signal }) => bff<PortalRepairOptionsDto>(`portal/${capacity}/repairs/options`, { signal }), enabled, staleTime: 5 * 60_000 });
}

export function useRepairs(capacity: Capacity, open?: boolean, enabled = true) {
  const filter = open === undefined ? '' : `&filter[open]=${open}`;
  return useQuery({ queryKey: ['portal', 'repairs', capacity, open ?? 'all'], queryFn: ({ signal }) => bff<PortalRepairPageDto>(`portal/${capacity}/repairs?limit=50${filter}`, { signal }), enabled });
}

function useRepair(capacity: Capacity, id: string) {
  return useQuery({ queryKey: ['portal', 'repair', capacity, id], queryFn: ({ signal }) => bff<PortalRepairDto>(`portal/${capacity}/repairs/${id}`, { signal }) });
}

export function useApprovals(enabled = true) {
  return useQuery({ queryKey: ['portal', 'approvals'], queryFn: ({ signal }) => bff<PortalApprovalDto[]>('portal/landlord/approvals', { signal }), enabled });
}

/** A category's label from the options endpoint (portal users have no staff picklists). */
function useCategoryText(capacity: Capacity): (code: string) => string {
  const options = useRepairOptions(capacity);
  return (code) => options.data?.categories.find((entry) => entry.code === code)?.label ?? code;
}

function RepairRow({ repair, capacity }: { repair: PortalRepairSummaryDto; capacity: Capacity }) {
  const t = useTranslations('maintenance');
  const format = useFormat();
  const category = useCategoryText(capacity);
  return (
    <li className={styles.card}>
      <p>
        <NextLink href={`/portal/${capacity}/repairs/${repair.id}`}>
          <Ltr>{repair.reference}</Ltr> · <bdi dir="auto">{repair.title}</bdi>
        </NextLink>
      </p>
      <p>
        <StatusText status={repair.status} /> · {category(repair.categoryCode)}
      </p>
      <p>
        <PlaceText property={repair.property} unit={repair.unit} />
      </p>
      {repair.visit ? (
        <p>
          {t('visit')}: <VisitText visit={repair.visit} timezone={null} />
        </p>
      ) : null}
      {repair.closedAt ? <p>{t('closedOn', { date: format.date(repair.closedAt) })}</p> : repair.completedAt ? <p>{t('completedOn', { date: format.date(repair.completedAt) })}</p> : null}
    </li>
  );
}

/** PT-6 (tenant) and PL-4 (landlord): repairs, newest first, with "Report a problem". */
export function RepairList({ capacity }: { capacity: Capacity }) {
  const t = useTranslations('maintenance');
  const repairs = useRepairs(capacity);
  const options = useRepairOptions(capacity);
  const canReport = (options.data?.places.length ?? 0) > 0;
  return (
    <Page>
      <PageHeader title={t('repairsTitle')} actions={canReport ? <LinkButton href={`/portal/${capacity}/repairs/new`} variant="primary">{t('reportProblem')}</LinkButton> : undefined} />
      {capacity === 'tenant' && options.isSuccess && !canReport ? <Notice tone="neutral" title={t('tenancyEnded')} /> : null}
      {capacity === 'landlord' ? <p>{t('tenantNamesHidden')}</p> : null}
      {repairs.isPending ? (
        <div role="status" aria-busy="true" aria-label={t('repairsTitle')}>
          <Skeleton />
        </div>
      ) : repairs.isError ? (
        <ErrorNotice error={repairs.error} onRetry={() => void repairs.refetch()} />
      ) : repairs.data.data.length === 0 ? (
        <EmptyState title={t('noRepairs')}>{t('noRepairsDetail')}</EmptyState>
      ) : (
        <ul className={styles.cards} aria-label={t('repairsTitle')}>
          {repairs.data.data.map((repair) => (
            <RepairRow key={repair.id} repair={repair} capacity={capacity} />
          ))}
        </ul>
      )}
    </Page>
  );
}

/**
 * PT-5 (tenant) and the landlord's report (W8-D7): where (a running tenancy,
 * or a property or unit the landlord owns or manages), what, photos after
 * sending, access. Emergency categories show the company's guidance.
 */
export function ReportRepair({ capacity }: { capacity: Capacity }) {
  const t = useTranslations('maintenance');
  const router = useRouter();
  const options = useRepairOptions(capacity);
  const action = useAction();
  const ids = { title: useId(), description: useId() };
  const [placeKey, setPlaceKey] = useState<string | null>(null);
  const [categoryCode, setCategoryCode] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [access, setAccess] = useState('');
  const [availability, setAvailability] = useState('');
  const [permission, setPermission] = useState(false);
  if (options.isPending) {
    return (
      <Page>
        <PageHeader title={t('reportProblem')} />
        <Skeleton />
      </Page>
    );
  }
  if (options.isError) {
    return (
      <Page>
        <PageHeader title={t('reportProblem')} />
        <ErrorNotice error={options.error} onRetry={() => void options.refetch()} />
      </Page>
    );
  }
  const places = options.data.places;
  const keyOf = (place: (typeof places)[number]) => (capacity === 'tenant' ? place.leaseId! : `${place.property.id}:${place.unit?.id ?? COMMON}`);
  const labelOf = (place: (typeof places)[number]) => (place.unit ? `${place.unit.name}, ${place.property.name}` : `${place.property.name} · ${t('commonAreas')}`);
  const chosen = places.find((place) => keyOf(place) === (placeKey ?? (places.length === 1 ? keyOf(places[0]!) : null))) ?? null;
  const category = options.data.categories.find((entry) => entry.code === categoryCode) ?? null;
  const errors = fieldErrorsOf(action.error);
  const ready = chosen !== null && categoryCode !== null && title.trim() !== '' && description.trim() !== '';
  if (places.length === 0) {
    return (
      <Page>
        <PageHeader title={t('reportProblem')} back={{ href: `/portal/${capacity}/repairs`, label: t('repairsTitle') }} />
        <Notice tone="neutral" title={capacity === 'tenant' ? t('tenancyEnded') : t('noPlacesLandlord')} />
      </Page>
    );
  }
  return (
    <Page>
      <PageHeader title={t('reportProblem')} back={{ href: `/portal/${capacity}/repairs`, label: t('repairsTitle') }} />
      <form
        className={formClass}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready) return;
          void action.run(
            () =>
              bff<PortalRepairDto>(`portal/${capacity}/repairs`, {
                method: 'POST',
                body: {
                  ...(capacity === 'tenant' ? { leaseId: chosen.leaseId! } : { propertyId: chosen.property.id, ...(chosen.unit ? { unitId: chosen.unit.id } : {}) }),
                  categoryCode: categoryCode,
                  title: title.trim(),
                  description: description.trim(),
                  ...(access.trim() ? { accessInstructions: access.trim() } : {}),
                  ...(availability.trim() ? { tenantAvailability: availability.trim() } : {}),
                  permissionToEnter: permission,
                },
              }),
            t('repairSent'),
            (created) => router.push(`/portal/${capacity}/repairs/${created.id}?sent=1`),
          );
        }}
      >
        <FormProblem error={action.error} fields={{ title: { label: t('title'), id: ids.title }, description: { label: t('whatsWrong'), id: ids.description } }} />
        {places.length === 1 ? <p>{labelOf(places[0]!)}</p> : <SelectField label={t('where')} value={chosen ? keyOf(chosen) : null} onChange={setPlaceKey} options={places.map((place) => ({ id: keyOf(place), label: labelOf(place) }))} isRequired placeholder={t('choose')} error={errors['leaseId'] ?? errors['propertyId'] ?? errors['unitId']} />}
        <SelectField label={t('whatAbout')} value={categoryCode} onChange={setCategoryCode} options={options.data.categories.map((entry) => ({ id: entry.code, label: entry.label }))} isRequired placeholder={t('choose')} error={errors['categoryCode']} />
        {category?.emergency && options.data.emergencyGuidance ? (
          <Notice tone="warning" title={t('emergencyGuidanceTitle')}>
            <bdi dir="auto" style={{ whiteSpace: 'pre-line' }}>
              {options.data.emergencyGuidance}
            </bdi>
          </Notice>
        ) : null}
        <TextField id={ids.title} label={t('shortTitle')} value={title} onChange={setTitle} isRequired maxLength={200} dir="auto" error={errors['title']} />
        <TextField id={ids.description} label={t('whatsWrong')} value={description} onChange={setDescription} isRequired multiline maxLength={4000} dir="auto" description={t('noIdOrBank')} error={errors['description']} />
        <p>{t('photosAfterSending')}</p>
        {capacity === 'tenant' ? (
          <>
            <TextField label={t('howWeGetIn')} value={access} onChange={setAccess} maxLength={1000} dir="auto" />
            <TextField label={t('whenAreYouIn')} value={availability} onChange={setAvailability} maxLength={500} dir="auto" />
            <Checkbox isSelected={permission} onChange={setPermission}>
              {t('mayEnter')}
            </Checkbox>
          </>
        ) : null}
        <div>
          <Button type="submit" variant="primary" isDisabled={!ready || action.busy}>
            {t('send')}
          </Button>
        </div>
      </form>
    </Page>
  );
}

/** A photo for a repair: signed upload, confirm; others see it once scanned clean (PT-5). */
function PhotoUpload({ capacity, repair }: { capacity: Capacity; repair: PortalRepairDto }) {
  const t = useTranslations('maintenance');
  const action = useAction();
  const input = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [caption, setCaption] = useState('');
  const [status, setStatus] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const upload = (file: File) => {
    setProblem(null);
    const check = documentPrecheck(file, 'photo');
    if (check) {
      setProblem(check.code === 'type' ? t('photoType') : t('photoSize'));
      return;
    }
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    void action.run(
      async () => {
        setStatus(t('uploadPreparing'));
        const sha256 = await sha256Hex(file);
        const ticket = await bff<DocumentUploadTicketDto>(`portal/${capacity}/repairs/${repair.id}/photo-uploads`, { method: 'POST', body: { fileName: file.name, contentType: file.type, size: file.size, sha256 }, signal: abort.signal });
        await putWithProgress({ method: ticket.method, uploadUrl: ticket.uploadUrl, headers: ticket.headers }, file, (fraction) => setStatus(t('uploadProgress', { percent: Math.round(fraction * 100) })), abort.signal);
        setStatus(t('uploadConfirming'));
        return bff(`portal/${capacity}/repairs/${repair.id}/photo-uploads/${ticket.id}/confirm`, { method: 'POST', body: caption.trim() ? { caption: caption.trim() } : {}, signal: abort.signal });
      },
      t('photoAdded'),
      () => {
        setCaption('');
        setStatus(t('photoScanningNote'));
      },
    );
  };
  return (
    <div className={fieldStyles.field}>
      <TextField label={t('caption')} value={caption} onChange={setCaption} maxLength={200} dir="auto" />
      <input
        ref={input}
        type="file"
        hidden
        accept="image/jpeg,image/png"
        capture="environment"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) upload(file);
        }}
      />
      <span>
        <Button onPress={() => input.current?.click()} isDisabled={action.busy} aria-label={t('addPhotoFor', { reference: repair.reference })}>
          {t('addPhoto')}
        </Button>
      </span>
      <p role="status" aria-live="polite" className={fieldStyles.description}>
        {status}
      </p>
      {problem ? <Notice tone="danger" title={problem} /> : null}
      <FormProblem error={action.error} fields={{}} />
    </div>
  );
}

/**
 * A repair in the portal: status timeline, visit, the assignee's name,
 * updates for the contact's audience, photos, and (tenant) the confirmation;
 * (landlord) the approval and the cost once closed. No costs, quotes or
 * internal notes for tenants (P8-D10).
 */
export function RepairRecord({ capacity, id, sent }: { capacity: Capacity; id: string; sent: boolean }) {
  const t = useTranslations('maintenance');
  const errors = useTranslations('errors');
  const format = useFormat();
  const repair = useRepair(capacity, id);
  const category = useCategoryText(capacity);
  const action = useAction();
  const [message, setMessage] = useState('');
  const [confirming, setConfirming] = useState<'fixed' | 'not' | null>(null);
  const [reason, setReason] = useState('');
  const messageId = useId();
  useDocumentTitle(repair.data ? `${repair.data.reference} · ${t('repairsTitle')}` : t('repairsTitle'));
  if (repair.isPending) {
    return (
      <Page>
        <Skeleton />
        <Skeleton />
      </Page>
    );
  }
  if (repair.isError) {
    return (
      <Page>
        {repair.error instanceof ApiError && repair.error.status === 404 ? (
          <EmptyState title={t('notFound')} action={<LinkButton href={`/portal/${capacity}/repairs`}>{t('repairsTitle')}</LinkButton>}>
            {errors('notFoundDetail')}
          </EmptyState>
        ) : (
          <ErrorNotice error={repair.error} onRetry={() => void repair.refetch()} />
        )}
      </Page>
    );
  }
  const record = repair.data;
  return (
    <Page>
      <PageHeader
        title={
          <>
            <Ltr>{record.reference}</Ltr> <StatusText status={record.status} />
          </>
        }
        back={{ href: `/portal/${capacity}/repairs`, label: t('repairsTitle') }}
        subtitle={
          <>
            {category(record.categoryCode)} · <bdi dir="auto">{record.title}</bdi>
          </>
        }
      />
      {sent ? <Notice tone="success" title={t('weWillBeInTouch', { reference: record.reference })} /> : null}
      {capacity === 'tenant' && record.canConfirm ? (
        <Panel title={t('isItFixed')}>
          <p>{t('isItFixedDetail')}</p>
          <Button variant="primary" onPress={() => setConfirming('fixed')}>
            {t('itsFixed')}
          </Button>{' '}
          <Button onPress={() => setConfirming('not')}>{t('notFixed')}</Button>
        </Panel>
      ) : null}
      {record.tenantConfirmedAt ? <Notice tone="success" title={t('confirmedFixedOn', { date: format.date(record.tenantConfirmedAt) })} /> : null}
      {capacity === 'landlord' && record.approval ? (
        <Panel title={t('landlordApproval')}>
          <p>
            {t(`approvalStatus.${record.approval.status as 'pending'}`)}
            {record.approval.amount ? (
              <>
                {' · '}
                <MoneyText money={record.approval.amount} />
              </>
            ) : null}
          </p>
          {record.approval.status === 'pending' ? <LinkButton href="/portal/landlord/approvals">{t('goToApprovals')}</LinkButton> : null}
        </Panel>
      ) : null}
      <Panel title={t('details')}>
        <Facts
          items={[
            { label: t('place'), value: <PlaceText property={record.property} unit={record.unit} /> },
            { label: t('reportedBy'), value: t(`reportedByWho.${record.reportedBy as 'you'}`) },
            { label: t('reportedOn'), value: format.dateTime(record.reportedAt) },
            { label: t('visit'), value: <VisitText visit={record.visit} timezone={null} /> },
            { label: t('assigned'), value: record.assignee ? <bdi dir="auto">{record.assignee}</bdi> : '—' },
            record.accessInstructions !== null ? { label: t('howWeGetIn'), value: <bdi dir="auto">{record.accessInstructions}</bdi> } : null,
            record.tenantAvailability !== null ? { label: t('whenAreYouIn'), value: <bdi dir="auto">{record.tenantAvailability}</bdi> } : null,
            capacity === 'landlord' && record.cost ? { label: t('finalCost'), value: <><MoneyText money={record.cost.actualCost} /> · {t(`responsibility.${record.cost.responsibility as 'landlord'}`)}</> } : null,
          ]}
        />
        <p className={styles.preLine}>
          <bdi dir="auto">{record.description}</bdi>
        </p>
      </Panel>
      <Panel title={t('progress')}>
        <ol className={styles.timeline}>
          {record.timeline.map((step, index) => (
            <li key={index}>
              <StatusText status={step.status} /> · {format.dateTime(step.at)}
            </li>
          ))}
        </ol>
      </Panel>
      <Panel title={t('tab.updates')}>
        {record.updates.length === 0 ? <p>{t('noUpdates')}</p> : null}
        <ol className={styles.timeline}>
          {record.updates.map((update) => (
            <li key={update.id}>
              <p className={styles.meta}>
                {format.dateTime(update.createdAt)} · {t(`author.${update.author as 'you'}`)}
              </p>
              <p className={styles.preLine}>
                <bdi dir="auto">{update.body}</bdi>
              </p>
            </li>
          ))}
        </ol>
        {record.canMessage ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (message.trim() === '') return;
              void action.run(() => bff(`portal/${capacity}/repairs/${record.id}/messages`, { method: 'POST', body: { body: message.trim() } }), t('messageSent'), () => setMessage(''));
            }}
          >
            <FormProblem error={action.error} fields={{ body: { label: t('addMessage'), id: messageId } }} />
            <TextField id={messageId} label={t('addMessage')} value={message} onChange={setMessage} multiline maxLength={4000} dir="auto" description={t('messageGoesTo')} />
            <Button type="submit" isDisabled={message.trim() === '' || action.busy}>
              {t('sendMessage')}
            </Button>
          </form>
        ) : null}
      </Panel>
      <Panel title={t('tab.photos')}>
        {record.photos.length === 0 ? <p>{t('noPhotos')}</p> : null}
        <ul className={styles.cards}>
          {record.photos.map((photo, index) => (
            <li key={photo.document.id}>
              <Button onPress={() => void openPortalDocument(photo.document.id)} aria-label={photo.caption ?? t('photoNumber', { number: index + 1, reference: record.reference })}>
                {photo.caption ? <bdi dir="auto">{photo.caption}</bdi> : t('photoNumber', { number: index + 1, reference: record.reference })}
              </Button>
              {photo.mine ? <span className={styles.meta}> · {t('yourPhoto')}</span> : null}
            </li>
          ))}
        </ul>
        {record.canAddPhoto ? <PhotoUpload capacity={capacity} repair={record} /> : null}
      </Panel>
      {confirming ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => (open ? undefined : setConfirming(null))}
          title={confirming === 'fixed' ? t('itsFixed') : t('notFixed')}
          consequence={confirming === 'fixed' ? t('fixedConsequence') : t('notFixedConsequence')}
          confirmLabel={confirming === 'fixed' ? t('confirmFixed') : t('reportNotFixed')}
          busy={action.busy}
          canConfirm={confirming === 'fixed' || reason.trim() !== ''}
          onConfirm={() =>
            void action.run(
              () => bff(`portal/tenant/repairs/${record.id}/confirm`, { method: 'POST', body: confirming === 'fixed' ? { fixed: true } : { fixed: false, reason: reason.trim() } }),
              confirming === 'fixed' ? t('thanksFixed') : t('reopenedForYou'),
              () => setConfirming(null),
            )
          }
        >
          <FormProblem error={action.error} fields={{}} />
          {confirming === 'not' ? <TextField label={t('whatIsStillWrong')} value={reason} onChange={setReason} isRequired multiline maxLength={2000} dir="auto" /> : null}
        </ConfirmDialog>
      ) : null}
    </Page>
  );
}

/** PL-3 approvals: amount, limit, supplier, quote document; approve, or reject with a reason (P8-D9; MFA sign-in, P7-D12). */
export function LandlordApprovals() {
  const t = useTranslations('maintenance');
  const approvals = useApprovals();
  const category = useCategoryText('landlord');
  const action = useAction();
  const [deciding, setDeciding] = useState<{ item: PortalApprovalDto; decision: 'approved' | 'rejected' } | null>(null);
  const [reason, setReason] = useState('');
  return (
    <Page>
      <PageHeader title={t('approvalsTitle')} />
      {approvals.isPending ? (
        <div role="status" aria-busy="true" aria-label={t('approvalsTitle')}>
          <Skeleton />
        </div>
      ) : approvals.isError ? (
        <ErrorNotice error={approvals.error} onRetry={() => void approvals.refetch()} />
      ) : approvals.data.length === 0 ? (
        <EmptyState title={t('noApprovals')}>{t('noApprovalsDetail')}</EmptyState>
      ) : (
        <ul className={styles.cards} aria-label={t('approvalsTitle')}>
          {approvals.data.map((item) => (
            <li key={item.workOrder.id} className={styles.card}>
              <p>
                <NextLink href={`/portal/landlord/repairs/${item.workOrder.id}`}>
                  <Ltr>{item.workOrder.reference}</Ltr> · <bdi dir="auto">{item.workOrder.title}</bdi>
                </NextLink>
              </p>
              <p>
                <PlaceText property={item.workOrder.property} unit={item.workOrder.unit} /> · {category(item.workOrder.categoryCode)}
              </p>
              <Facts
                items={[
                  { label: item.basis === 'estimate' ? t('estimate') : t('quoteAmount'), value: <MoneyText money={item.amount} /> },
                  { label: t('yourLimit'), value: item.limit ? <MoneyText money={item.limit} /> : t('noLimit') },
                  { label: t('supplier'), value: item.supplier ? <bdi dir="auto">{item.supplier}</bdi> : '—' },
                  item.quoteDocument
                    ? {
                        label: t('quoteDocument'),
                        value: (
                          <Button size="small" onPress={() => void openPortalDocument(item.quoteDocument!.id)}>
                            {item.quoteDocument.name || t('openQuote')}
                          </Button>
                        ),
                      }
                    : null,
                ]}
              />
              <p>
                <Button variant="primary" onPress={() => setDeciding({ item, decision: 'approved' })} aria-label={t('approveNamed', { reference: item.workOrder.reference })}>
                  {t('approve')}
                </Button>{' '}
                <Button variant="danger" onPress={() => setDeciding({ item, decision: 'rejected' })} aria-label={t('rejectNamed', { reference: item.workOrder.reference })}>
                  {t('rejectEllipsis')}
                </Button>
              </p>
            </li>
          ))}
        </ul>
      )}
      {deciding ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => (open ? undefined : setDeciding(null))}
          title={deciding.decision === 'approved' ? t('approveTitle', { reference: deciding.item.workOrder.reference }) : t('rejectTitle', { reference: deciding.item.workOrder.reference })}
          consequence={deciding.decision === 'approved' ? t('approveConsequence') : t('rejectConsequence')}
          confirmLabel={deciding.decision === 'approved' ? t('approve') : t('reject')}
          danger={deciding.decision === 'rejected'}
          busy={action.busy}
          canConfirm={deciding.decision === 'approved' || reason.trim() !== ''}
          onConfirm={() =>
            void action.run(
              () => bff(`portal/landlord/approvals/${deciding.item.workOrder.id}`, { method: 'POST', body: { decision: deciding.decision, ...(reason.trim() ? { reason: reason.trim() } : {}) } }),
              deciding.decision === 'approved' ? t('approvedDone') : t('rejectedDone'),
              () => {
                setDeciding(null);
                setReason('');
              },
            )
          }
        >
          <FormProblem error={action.error} fields={{}} />
          <p>
            <MoneyText money={deciding.item.amount} />
          </p>
          {deciding.decision === 'rejected' ? <TextField label={t('reason')} value={reason} onChange={setReason} isRequired multiline maxLength={1000} dir="auto" /> : null}
        </ConfirmDialog>
      ) : null}
    </Page>
  );
}

/** X-PT "Open repairs" (tenant home) and X-PL "Open maintenance" (landlord home). */
export function OpenRepairsCard({ capacity }: { capacity: Capacity }) {
  const t = useTranslations('maintenance');
  const repairs = useRepairs(capacity, true);
  const count = repairs.data?.data.length ?? 0;
  return (
    <Panel title={capacity === 'tenant' ? t('openRepairs') : t('openMaintenance')} headingLevel={2}>
      {repairs.isPending ? <Skeleton /> : repairs.isError ? <ErrorNotice error={repairs.error} /> : <p>{count === 0 ? t('noOpenRepairs') : t('openRepairsCount', { count })}</p>}
      <LinkButton href={`/portal/${capacity}/repairs`}>{t('seeRepairs')}</LinkButton>
    </Panel>
  );
}

/** X-PL "Approvals waiting" on the landlord home. */
export function ApprovalsCard() {
  const t = useTranslations('maintenance');
  const approvals = useApprovals();
  const count = approvals.data?.length ?? 0;
  return (
    <Panel title={t('approvalsWaiting')} headingLevel={2}>
      {approvals.isPending ? <Skeleton /> : approvals.isError ? <ErrorNotice error={approvals.error} /> : <p>{count === 0 ? t('noApprovals') : t('approvalsCount', { count })}</p>}
      {count > 0 ? (
        <LinkButton href="/portal/landlord/approvals" variant="primary">
          {t('reviewApprovals')}
        </LinkButton>
      ) : null}
    </Panel>
  );
}
