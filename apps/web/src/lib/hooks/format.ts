'use client';

import { createContext, useContext, useMemo } from 'react';

import { useOptionalSession } from '@/components/session';

import { formatBytes, formatDate, formatDistance, formatMoney, formatMonth, formatNumber, formatRelative, type Money } from '../format';

/**
 * The locale and time zone for pages without a staff session: the portal
 * (PS-1) has the person's interface language and the browser's time zone.
 */
export const FormatZoneContext = createContext<{ locale: string; timeZone: string } | null>(null);

/** Formatters bound to the member's locale and time zone (UI checklist §1, §9). */
export function useFormat() {
  const session = useOptionalSession();
  const zoneOverride = useContext(FormatZoneContext);
  const settings = zoneOverride ?? (session ? { locale: session.session.locale, timeZone: session.session.timezone } : null);
  if (settings === null) throw new Error('useFormat outside SessionProvider or FormatZoneContext');
  const { locale: activeLocale, timeZone: activeZone } = settings;
  return useMemo(() => {
    const locale = activeLocale;
    const zone = activeZone;
    return {
      locale,
      timeZone: zone,
      money: (money: Money) => formatMoney(money, locale),
      number: (value: number, options?: Intl.NumberFormatOptions) => formatNumber(value, locale, options),
      date: (iso: string, timeZone = zone) => formatDate(iso, locale, timeZone),
      month: (month: string) => formatMonth(month, locale),
      dateTime: (iso: string, timeZone = zone) => formatDate(iso, locale, timeZone, true),
      relative: (iso: string, timeZone = zone) => formatRelative(iso, locale, timeZone),
      distance: (metres: number) => formatDistance(metres, locale),
      bytes: (bytes: number) => formatBytes(bytes, locale),
    };
  }, [activeLocale, activeZone]);
}
