import 'server-only';

import { cookies, headers } from 'next/headers';
import { cache } from 'react';

import type { PortalMeDto } from '@/lib/api-schema';
import { type MeResponse, type SessionContext, uiLanguage } from '@/lib/session-types';

import { isApiError, serverApi } from './api';
import { currentSession } from './session';

export interface PageContext {
  signedIn: boolean;
  session: SessionContext | null;
  /**
   * The portal user's context when the chosen company membership is a portal
   * one (PS-1); 'mfa-required' when the portal needs a second factor first
   * (landlords, P7-D12). Null for staff and when no company is chosen.
   */
  portal: PortalMeDto | 'mfa-required' | null;
  /** The company chosen in the session (staff or portal), or null. */
  companyId: string | null;
  csrfToken: string | null;
  /** Full locale for formatting (e.g. ar-QA) and the interface language. */
  locale: string;
  language: 'en' | 'ar';
  direction: 'ltr' | 'rtl';
}

/** The language a person without a staff locale picked (PS-1 switcher), else the browser's. */
export const LANGUAGE_COOKIE = 'ep_lang';

async function acceptLanguage(): Promise<string> {
  const chosen = (await cookies()).get(LANGUAGE_COOKIE)?.value;
  if (chosen === 'en' || chosen === 'ar') return chosen;
  const header = (await headers()).get('accept-language') ?? '';
  return header.toLowerCase().startsWith('ar') ? 'ar' : 'en';
}

/**
 * The signed-in member's context for this request (cached per request). When
 * no company is chosen, or the membership was ended, `session` is null.
 */
export const pageContext = cache(async (): Promise<PageContext> => {
  const stored = await currentSession();
  if (stored === null) {
    const locale = await acceptLanguage();
    return { signedIn: false, session: null, portal: null, companyId: null, csrfToken: null, locale, language: uiLanguage(locale), direction: locale === 'ar' ? 'rtl' : 'ltr' };
  }
  let session: SessionContext | null = null;
  let portal: PageContext['portal'] = null;
  if (stored.companyId !== null) {
    try {
      session = await serverApi<SessionContext>('/api/v1/me/context');
    } catch (error) {
      if (!isApiError(error, 403) && !isApiError(error, 404)) throw error;
    }
    if (session === null) portal = await portalContext(stored.companyId);
  }
  const locale = session?.locale ?? (await acceptLanguage());
  return {
    signedIn: true,
    session,
    portal,
    companyId: session !== null || portal !== null ? stored.companyId : null,
    csrfToken: stored.csrfToken,
    locale,
    language: uiLanguage(locale),
    direction: session?.textDirection ?? (uiLanguage(locale) === 'ar' ? 'rtl' : 'ltr'),
  };
});

export const myMemberships = cache(async (): Promise<MeResponse> => serverApi<MeResponse>('/api/v1/me', { companyId: null }));

/**
 * The portal context for the chosen company, asked only when the staff context
 * was refused and the membership there is a portal one: staff endpoints are
 * closed to portal users and the portal endpoints are the only way in (S4, L5).
 */
async function portalContext(companyId: string): Promise<PageContext['portal']> {
  const me = await myMemberships().catch(() => null);
  const membership = me?.memberships.find((entry) => entry.companyId === companyId);
  if (membership?.membershipType !== 'portal') return null;
  try {
    return await serverApi<PortalMeDto>('/api/v1/portal/me');
  } catch (error) {
    if (isApiError(error, 403) && error.code === 'mfa-required') return 'mfa-required';
    if (isApiError(error, 403) || isApiError(error, 404)) return null;
    throw error;
  }
}
