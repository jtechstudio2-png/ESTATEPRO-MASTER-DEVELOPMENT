'use client';

import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { Notice } from '@/components/ui/feedback';
import type { LettingsSettingsDto } from '@/lib/api-schema';

/**
 * "Rent schedule not set up" (W7-R3, W7-D7): with no charge lead time the
 * rent schedule is idle and no charge is created automatically; with no
 * arrears steps the arrears workflow records nothing. Shown to members with
 * `settings.manage` on the rent dashboard (with a link) and on the settings
 * page itself. Nothing when both are set.
 */
export function SetupNotice({ settings, link }: { settings: Pick<LettingsSettingsDto, 'chargeLeadDays' | 'arrearsSteps'>; link: boolean }) {
  const t = useTranslations('rent');
  const schedule = settings.chargeLeadDays === null;
  const arrears = settings.arrearsSteps.length === 0;
  if (!schedule && !arrears) return null;
  return (
    <Notice
      tone="warning"
      title={schedule ? t('scheduleOffTitle') : t('arrearsOffTitle')}
      action={link ? <NextLink href="/settings/lettings">{t('openSettings')}</NextLink> : undefined}
    >
      <ul>
        {schedule ? <li>{t('scheduleOff')}</li> : null}
        {arrears ? <li>{t('arrearsOff')}</li> : null}
      </ul>
    </Notice>
  );
}
