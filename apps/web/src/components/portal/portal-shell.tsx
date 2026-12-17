'use client';

import NextLink from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Button as AriaButton, Menu, MenuItem, MenuTrigger, Popover } from 'react-aria-components';

import { buttonClass } from '@/components/ui/button';
import fieldStyles from '@/components/ui/field.module.css';
import { bffRequest } from '@/lib/bff';
import { useFormat } from '@/lib/hooks/format';

import { type PortalKind, usePortal, useTenantHome } from './portal-context';
import styles from './portal.module.css';

interface PortalNavItem {
  id: string;
  href: string;
  label: string;
  icon: string;
  exact?: boolean;
}

/** The portal named by the path; the documents and home pages exist under each portal. */
export function portalOf(pathname: string, portals: readonly PortalKind[]): PortalKind {
  if (pathname.startsWith('/portal/landlord')) return 'landlord';
  if (pathname.startsWith('/portal/tenant')) return 'tenant';
  return portals[0] ?? 'tenant';
}

/**
 * Tenant navigation (PS-1): My lease and Payments go straight to the lease when
 * there is exactly one; with several, the home page lists one card per lease.
 * Guarantors see no payments (P7-D13).
 */
export function tenantNavigation(leases: Array<{ id: string; capacity: string }> | undefined): PortalNavItem[] {
  const items: PortalNavItem[] = [{ id: 'home', href: '/portal/tenant', label: 'nav.home', icon: '⌂', exact: true }];
  if (leases?.length === 1) {
    const only = leases[0]!;
    items.push({ id: 'lease', href: `/portal/tenant/leases/${only.id}`, label: 'nav.lease', icon: '⌸', exact: true });
    if (only.capacity === 'tenant') items.push({ id: 'payments', href: `/portal/tenant/leases/${only.id}/payments`, label: 'nav.payments', icon: '≡' });
  }
  // Repairs (PT-5, PT-6) for tenants of a lease; guarantors report nothing.
  if (leases?.some((lease) => lease.capacity === 'tenant')) items.push({ id: 'repairs', href: '/portal/tenant/repairs', label: 'nav.repairs', icon: '⚒' });
  items.push({ id: 'documents', href: '/portal/tenant/documents', label: 'nav.documents', icon: '⎙' });
  return items;
}

export function landlordNavigation(): PortalNavItem[] {
  return [
    { id: 'home', href: '/portal/landlord', label: 'nav.home', icon: '⌂', exact: true },
    { id: 'approvals', href: '/portal/landlord/approvals', label: 'nav.approvals', icon: '✓' },
    { id: 'repairs', href: '/portal/landlord/repairs', label: 'nav.repairs', icon: '⚒' },
    { id: 'documents', href: '/portal/landlord/documents', label: 'nav.documents', icon: '⎙' },
  ];
}

function isCurrent(item: PortalNavItem, pathname: string): boolean {
  return item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
}

/** Remembers the chosen interface language for a full reload; portal users have no staff locale (L6-D8). */
function chooseLanguage(language: 'en' | 'ar') {
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `ep_lang=${language}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  window.location.reload();
}

/** PS-1: a simplified shell for portal users — top bar, and bottom navigation on narrow screens. */
export function PortalShell({ language, children }: { language: 'en' | 'ar'; children: ReactNode }) {
  const t = useTranslations('portal');
  const format = useFormat();
  const pathname = usePathname();
  const { me, has } = usePortal();
  const current = portalOf(pathname, me.portals);
  const tenantHome = useTenantHome(current === 'tenant' && has('tenant'));
  const items = current === 'landlord' ? landlordNavigation() : tenantNavigation(tenantHome.data?.leases);
  const other: PortalKind | null = current === 'tenant' && has('landlord') ? 'landlord' : current === 'landlord' && has('tenant') ? 'tenant' : null;

  const signOut = async () => {
    const result = await bffRequest<{ redirectTo: string }>('../auth/logout', { method: 'POST' }).catch(() => null);
    window.location.assign(result?.data.redirectTo ?? '/sign-in?signedOut=1');
  };

  const nav = (
    <ul className={styles.navList}>
      {items.map((item) => (
        <li key={item.id}>
          <NextLink href={item.href} aria-current={isCurrent(item, pathname) ? 'page' : undefined}>
            <span aria-hidden="true">{item.icon}</span> {t(item.label)}
          </NextLink>
        </li>
      ))}
    </ul>
  );

  return (
    <div className={styles.shell}>
      <a className="ep-skip-link" href="#main">
        {t('shell.skip')}
      </a>
      <header className={styles.topbar}>
        <span className={styles.brand}>EstatePro</span>
        <span className={styles.company}>
          <bdi dir="auto">{me.company.name}</bdi>
          <span className={styles.portalName}> · {t(`shell.portal.${current}`)}</span>
        </span>
        <span className={styles.spacer} />
        <div className={styles.languages} role="group" aria-label={t('shell.language')}>
          <button type="button" lang="en" aria-pressed={language === 'en'} onClick={() => chooseLanguage('en')} disabled={language === 'en'}>
            EN
          </button>
          <button type="button" lang="ar" aria-pressed={language === 'ar'} onClick={() => chooseLanguage('ar')} disabled={language === 'ar'}>
            عربي
          </button>
        </div>
        <MenuTrigger>
          <AriaButton className={buttonClass('quiet')} aria-label={t('shell.account', { name: me.contact.displayName })}>
            <span aria-hidden="true">◉</span> <span className={styles.accountName}>{me.contact.displayName}</span>
          </AriaButton>
          <Popover className={fieldStyles.popover} placement="bottom end">
            <Menu aria-label={t('shell.account', { name: me.contact.displayName })} onAction={(key) => (key === 'sign-out' ? void signOut() : undefined)}>
              {other ? (
                <MenuItem id="switch-portal" href={`/portal/${other}`} className={fieldStyles.option}>
                  {t(`shell.switchTo.${other}`)}
                </MenuItem>
              ) : null}
              {me.companies.length > 1 ? (
                <MenuItem id="switch-company" href="/select-company" className={fieldStyles.option}>
                  {t('shell.switchCompany')}
                </MenuItem>
              ) : null}
              {me.mfaOffered && !me.mfaRequired ? (
                <MenuItem id="two-step" href={`/auth/login?stepUp=1&returnTo=${encodeURIComponent(pathname)}`} className={fieldStyles.option}>
                  {t('shell.twoStep')}
                </MenuItem>
              ) : null}
              <MenuItem id="sign-out" className={fieldStyles.option}>
                {t('shell.signOut')}
              </MenuItem>
            </Menu>
          </Popover>
        </MenuTrigger>
      </header>
      <nav className={styles.sideNav} aria-label={t('shell.navigation')}>
        {nav}
      </nav>
      <main id="main" className={styles.main} tabIndex={-1}>
        {me.accessEndedOn ? (
          <p className={styles.banner} role="status">
            {t('shell.accessEndedOn', { date: format.date(me.accessEndedOn) })}
          </p>
        ) : null}
        {children}
      </main>
      <nav className={styles.bottomBar} aria-label={t('shell.navigationMobile')}>
        {items.map((item) => (
          <NextLink key={item.id} href={item.href} aria-current={isCurrent(item, pathname) ? 'page' : undefined}>
            <span aria-hidden="true">{item.icon}</span>
            {t(item.label)}
          </NextLink>
        ))}
      </nav>
    </div>
  );
}
