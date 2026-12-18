'use client';

import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';

import { Ltr } from '@/components/crm/labels';
import { openDocument } from '@/components/lettings/fields';
import { useAction } from '@/components/sales/use-sales';
import { useSession } from '@/components/session';
import { Button, buttonClass } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState, ErrorNotice, Notice, Skeleton } from '@/components/ui/feedback';
import { RadioGroupField, TextField } from '@/components/ui/fields';
import { FormProblem, fieldErrorsOf } from '@/components/ui/form-problem';
import { Page, PageHeader, Panel } from '@/components/ui/layout';
import type { JobDto, JobSummaryDto } from '@/lib/api-schema';
import { bff } from '@/lib/bff';
import { useDocumentTitle } from '@/lib/hooks/document-title';
import { useFormat } from '@/lib/hooks/format';
import { ApiError } from '@/lib/problem';

import { AddPhotoDialog, CompleteDialog, ReasonDialog, StepDialog, WorkLogDialog } from './dialogs';
import { AudienceText, DueText, PlaceText, StatusText, useCategoryLabel, VisitText } from './labels';
import styles from './maintenance.module.css';
import { useJob, useMyJobs, useWorkOrderPhotos } from './use-maintenance';
import { useNow } from './work-orders';

/** Whether the browser is online; the phone web app keeps nothing offline (P8-D11). */
function useOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

function OfflineNotice() {
  const t = useTranslations('maintenance');
  return useOnline() ? null : <Notice tone="warning" title={t('offline')} />;
}

/** The next step of a job in words (TJ-1 "Assigned › Start"). */
function nextStep(job: JobSummaryDto): 'start' | 'continue' | 'view' {
  if (job.status === 'assigned') return 'start';
  if (job.status === 'in_progress' || job.status === 'on_hold') return 'continue';
  return 'view';
}

function JobCard({ job, now }: { job: JobSummaryDto; now: number }) {
  const t = useTranslations('maintenance');
  const category = useCategoryLabel();
  const step = nextStep(job);
  return (
    <li className={styles.job}>
      <p>
        <strong>
          <VisitText visit={job.visit} timezone={job.timezone} />
        </strong>
      </p>
      <p>
        {job.priorityName ? <bdi dir="auto">{job.priorityName}</bdi> : t('notTriaged')} · {category(job.categoryCode)}
      </p>
      <p>
        <PlaceText property={job.property} unit={job.unit} />
      </p>
      {job.dueAt ? (
        <p>
          <DueText due={{ kind: 'resolution', at: job.dueAt }} timezone={job.timezone} now={now} compact />
        </p>
      ) : null}
      <p>
        <StatusText status={job.status} /> ›{' '}
        <NextLink className={styles.jobLink} href={`/my-jobs/${job.id}`} aria-label={t(`jobStep.${step}Named`, { reference: job.reference, title: job.title })}>
          {t(`jobStep.${step}`)}
        </NextLink>
      </p>
    </li>
  );
}

/** TJ-1 My jobs (issue #10): active assignments by booked visit then SLA due time, and today's completed jobs. Phone first. */
export function MyJobs() {
  const t = useTranslations('maintenance');
  const format = useFormat();
  const jobs = useMyJobs();
  const now = useNow();
  const [showDone, setShowDone] = useState(false);
  return (
    <Page>
      <PageHeader title={t('myJobs')} subtitle={format.date(new Date(now).toISOString())} />
      <OfflineNotice />
      {jobs.isPending ? (
        <div role="status" aria-busy="true" aria-label={t('myJobs')}>
          <Skeleton />
          <Skeleton />
        </div>
      ) : jobs.isError ? (
        <ErrorNotice error={jobs.error} onRetry={() => void jobs.refetch()} />
      ) : (
        <>
          {jobs.data.jobs.length === 0 ? (
            <EmptyState title={t('noJobs')}>{t('noJobsDetail')}</EmptyState>
          ) : (
            <ul className={styles.jobs} aria-label={t('myJobs')}>
              {jobs.data.jobs.map((job) => (
                <JobCard key={job.id} job={job} now={now} />
              ))}
            </ul>
          )}
          {jobs.data.doneToday.length > 0 ? (
            <section>
              <Button onPress={() => setShowDone(!showDone)} aria-expanded={showDone}>
                {t('doneToday', { count: jobs.data.doneToday.length })}
              </Button>
              {showDone ? (
                <ul className={styles.jobs} aria-label={t('doneTodayList')}>
                  {jobs.data.doneToday.map((job) => (
                    <JobCard key={job.id} job={job} now={now} />
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}
        </>
      )}
    </Page>
  );
}

type Sheet = 'start' | 'resume' | 'hold' | 'complete' | 'update' | 'photo' | 'log' | null;

/**
 * TJ-2 job detail and TJ-3 sheets: the job, who to call and the address while
 * it is assigned (W8-D6), access and entry, photos and updates; one primary
 * button following the lifecycle, first after the summary (§10); add an
 * update (internal or tenant), a photo (camera through the browser), time and
 * materials. Work is recorded through the work-order actions (assigned scope).
 */
export function JobDetail({ id }: { id: string }) {
  const t = useTranslations('maintenance');
  const errors = useTranslations('errors');
  const format = useFormat();
  const { readOnly } = useSession();
  const job = useJob(id);
  const photos = useWorkOrderPhotos(id);
  const category = useCategoryLabel();
  const now = useNow();
  const [sheet, setSheet] = useState<Sheet>(null);
  useDocumentTitle(job.data ? `${job.data.reference} · ${t('myJobs')}` : t('myJobs'));
  if (job.isPending) {
    return (
      <Page>
        <div aria-busy="true">
          <Skeleton />
          <Skeleton />
        </div>
      </Page>
    );
  }
  if (job.isError) {
    return (
      <Page>
        {job.error instanceof ApiError && job.error.status === 404 ? (
          <EmptyState title={t('jobGone')} action={<NextLink href="/my-jobs">{t('myJobs')}</NextLink>}>
            {errors('notFoundDetail')}
          </EmptyState>
        ) : (
          <ErrorNotice error={job.error} onRetry={() => void job.refetch()} />
        )}
      </Page>
    );
  }
  const record = job.data;
  const write = !readOnly;
  const primary = !write ? null : record.canStart ? 'start' : record.canResume ? 'resume' : record.canComplete ? 'complete' : null;
  const working = record.status === 'in_progress' || record.status === 'on_hold';
  const close = () => setSheet(null);
  return (
    <Page>
      <PageHeader
        title={
          <>
            <Ltr>{record.reference}</Ltr> <StatusText status={record.status} />
          </>
        }
        back={{ href: '/my-jobs', label: t('myJobs') }}
        subtitle={
          <>
            {record.priorityName ? <bdi dir="auto">{record.priorityName}</bdi> : t('notTriaged')} · {category(record.categoryCode)}
          </>
        }
      />
      <OfflineNotice />
      <p>
        <PlaceText property={record.property} unit={record.unit} />
      </p>
      {record.dueAt ? (
        <p>
          <DueText due={{ kind: 'resolution', at: record.dueAt }} timezone={record.timezone} now={now} />
        </p>
      ) : null}
      <p>
        <VisitText visit={record.visit} timezone={record.timezone} />
      </p>
      {primary ? (
        <div className={styles.lifecycle}>
          <Button variant="primary" onPress={() => setSheet(primary)}>
            {primary === 'start' ? t('startJob') : primary === 'resume' ? t('resumeAction') : t('markComplete')}
          </Button>
        </div>
      ) : null}
      <div className={styles.bigActions}>
        {record.contactForAccess?.phone ? (
          <a href={`tel:${record.contactForAccess.phone}`} className={buttonClass('secondary')}>
            {t('call', { name: record.contactForAccess.name })} <Ltr>{record.contactForAccess.phone}</Ltr>
          </a>
        ) : null}
        {record.address ? (
          <a href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(record.address)}`} target="_blank" rel="noopener noreferrer" className={buttonClass('secondary')}>
            {t('directions')} <span className="ep-visually-hidden">{t('opensNewTab')}</span>
          </a>
        ) : null}
        {write && working ? <Button onPress={() => setSheet('update')}>{t('addUpdate')}</Button> : null}
        {write && working ? <Button onPress={() => setSheet('photo')} aria-label={t('addPhotoFor', { reference: record.reference })}>{t('addPhoto')}</Button> : null}
        {write && working ? <Button onPress={() => setSheet('log')}>{t('recordTimeMaterials')}</Button> : null}
        {write && record.canHold ? <Button onPress={() => setSheet('hold')}>{t('holdAction')}</Button> : null}
      </div>
      <Panel title={t('problem')}>
        <p className={styles.preLine}>
          <bdi dir="auto">{record.description}</bdi>
        </p>
        {record.address ? (
          <p>
            {t('address')}: <bdi dir="auto">{record.address}</bdi>
          </p>
        ) : null}
        <p>
          {t('accessInstructions')}: {record.accessInstructions ? <bdi dir="auto">{record.accessInstructions}</bdi> : '—'}
        </p>
        <p>
          {t('availability')}: {record.tenantAvailability ? <bdi dir="auto">{record.tenantAvailability}</bdi> : '—'}
        </p>
        <p>
          {t('permissionToEnterShort')}: {record.permissionToEnter === null ? '—' : record.permissionToEnter ? t('yes') : t('no')}
        </p>
        {record.contactForAccess ? (
          <p>
            {t('contactForAccess')}: <bdi dir="auto">{record.contactForAccess.name}</bdi>
          </p>
        ) : null}
        {record.photosRequired ? <p>{t('photosRequiredHere')}</p> : null}
      </Panel>
      <Panel title={t('tab.photos')}>
        {photos.isPending ? <Skeleton /> : (photos.data ?? []).length === 0 ? <p>{t('noPhotos')}</p> : null}
        <ul className={styles.photos}>
          {(photos.data ?? []).map((photo, index) => (
            <li key={photo.document.id}>
              <Button onPress={() => void openDocument(photo.document.id)} aria-label={photo.caption ?? t('photoNumber', { number: index + 1, reference: record.reference })}>
                {t(`stage.${photo.stage}`)} · {photo.caption ? <bdi dir="auto">{photo.caption}</bdi> : t('photoNumber', { number: index + 1, reference: record.reference })}
              </Button>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title={t('tab.updates')}>
        {record.updates.length === 0 ? <p>{t('noUpdates')}</p> : null}
        <ol className={styles.timeline}>
          {record.updates.map((update) => (
            <li key={update.id}>
              <p className={styles.meta}>
                {format.dateTime(update.createdAt, record.timezone)} · <AudienceText audience={update.visibility} /> · <bdi dir="auto">{update.author}</bdi>
              </p>
              <p className={styles.preLine}>
                <bdi dir="auto">{update.body}</bdi>
              </p>
            </li>
          ))}
        </ol>
      </Panel>
      {sheet === 'start' || sheet === 'resume' ? <StepDialog record={record} onClose={close} kind={sheet} /> : null}
      {sheet === 'hold' ? <ReasonDialog record={record} onClose={close} kind="hold" /> : null}
      {sheet === 'complete' ? <CompleteDialog record={record} onClose={close} /> : null}
      {sheet === 'photo' ? <AddPhotoDialog record={record} onClose={close} stage="after" /> : null}
      {sheet === 'log' ? <WorkLogDialog record={record} onClose={close} /> : null}
      {sheet === 'update' ? <JobUpdateSheet job={record} onClose={close} /> : null}
    </Page>
  );
}

/** TJ-3 add an update: internal (the office) or to the tenant; the audience is chosen before posting (§10). */
function JobUpdateSheet({ job, onClose }: { job: JobDto; onClose: () => void }) {
  const t = useTranslations('maintenance');
  const action = useAction();
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState<'internal' | 'tenant'>('internal');
  const id = useId();
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('addUpdateTo', { reference: job.reference })}
      drawer
      footer={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" isDisabled={body.trim() === '' || action.busy} onPress={() => void action.run(() => bff(`work-orders/${job.id}/updates`, { method: 'POST', body: { body: body.trim(), visibility: audience } }), t('updatePosted'), onClose)}>
            {t('postUpdate')}
          </Button>
        </>
      }
    >
      <FormProblem error={action.error} fields={{ body: { label: t('update'), id } }} />
      <RadioGroupField label={t('audienceLabel')} value={audience} onChange={(value) => setAudience(value as 'internal' | 'tenant')} options={[{ id: 'internal', label: t('audience.internal') }, { id: 'tenant', label: t('audience.tenant') }]} isRequired />
      <TextField id={id} label={t('update')} value={body} onChange={setBody} multiline maxLength={4000} dir="auto" description={t(`audienceHelp.${audience}`)} error={fieldErrorsOf(action.error)['body']} />
    </Dialog>
  );
}
