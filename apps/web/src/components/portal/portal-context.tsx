'use client';

import { useQuery } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useMemo, useSyncExternalStore } from 'react';

import type { LandlordHomeDto, PortalMeDto, TenantHomeDto } from '@/lib/api-schema';
import { bff } from '@/lib/bff';
import { FormatZoneContext } from '@/lib/hooks/format';

export type PortalKind = 'tenant' | 'landlord';

interface PortalValue {
  me: PortalMeDto;
  /** True while the person can use the portal named in the path. */
  has: (portal: PortalKind) => boolean;
}

const Context = createContext<PortalValue | null>(null);

const subscribeNever = () => () => undefined;
/** The browser's time zone once hydrated; UTC while rendering on the server. */
function useBrowserTimeZone(): string {
  return useSyncExternalStore(
    subscribeNever,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => 'UTC',
  );
}

/**
 * The portal user's context (PS-1). Portal users have no staff session: the
 * company, contact and portals come from `GET /portal/me`, and formatting uses
 * their interface language and the browser's time zone (L6-D7). Calendar dates
 * (due dates, lease terms) are dates and never shift with the zone.
 */
export function PortalProvider({ me, locale, children }: { me: PortalMeDto; locale: string; children: ReactNode }) {
  const timeZone = useBrowserTimeZone();
  const value = useMemo<PortalValue>(() => ({ me, has: (portal) => me.portals.includes(portal) }), [me]);
  const zone = useMemo(() => ({ locale, timeZone }), [locale, timeZone]);
  return (
    <Context.Provider value={value}>
      <FormatZoneContext.Provider value={zone}>{children}</FormatZoneContext.Provider>
    </Context.Provider>
  );
}

export function usePortal(): PortalValue {
  const value = useContext(Context);
  if (value === null) throw new Error('usePortal outside PortalProvider');
  return value;
}

export function useTenantHome(enabled = true) {
  return useQuery({ queryKey: ['portal', 'tenant-home'], queryFn: ({ signal }) => bff<TenantHomeDto>('portal/tenant/home', { signal }), enabled });
}

export function useLandlordHome(enabled = true) {
  return useQuery({ queryKey: ['portal', 'landlord-home'], queryFn: ({ signal }) => bff<LandlordHomeDto>('portal/landlord/home', { signal }), enabled });
}

/** Opens a document shared with the portal user through a short-lived link (PD-1); the API audits the download. */
export async function openPortalDocument(documentId: string): Promise<void> {
  const link = await bff<{ url: string }>(`portal/documents/${documentId}/download`, { method: 'POST', body: {} });
  window.location.assign(link.url);
}

/** Payment methods named in the portal's own messages; a company's own method shows as "Other method". */
export const KNOWN_METHODS = ['bank_transfer', 'cash', 'cheque', 'post_dated_cheque', 'card', 'mobile_money', 'direct_debit', 'standing_order'] as const;

export function methodKey(code: string): string {
  return (KNOWN_METHODS as readonly string[]).includes(code) ? `method.${code}` : 'method.other';
}
