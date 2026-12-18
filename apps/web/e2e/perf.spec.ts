import { writeFileSync } from 'node:fs';

import type { Locator, Page } from '@playwright/test';

import { expect, signIn, test } from './support/fixtures';
import { createLettingsData } from './support/lettings-data';
import { createSalesData } from './support/sales-data';

/**
 * Performance of the main screens on the production build: a full page load
 * (cold JavaScript cache per screen) until the screen shows its data, the
 * Largest Contentful Paint, and the JavaScript transferred. The budgets are
 * deliberately loose so a slow CI runner does not fail them; the measured
 * values are written to test-results/perf.json for the milestone report.
 * Screens that draw a map load MapLibre on demand (about 290 KB
 * compressed) and have their own script budget.
 */
const BUDGET = { readyMs: 4000, lcpMs: 4000, scriptKb: 300, mapScriptKb: 600 };

interface Measure {
  screen: string;
  readyMs: number;
  lcpMs: number;
  domContentLoadedMs: number;
  scriptKb: number;
  requests: number;
}

async function measure(page: Page, screen: string, url: string, ready: (page: Page) => Locator): Promise<Measure> {
  const client = await page.context().newCDPSession(page);
  await client.send('Network.clearBrowserCache');
  await client.send('Network.setCacheDisabled', { cacheDisabled: true });
  const started = Date.now();
  await page.goto(url);
  await expect(ready(page)).toBeVisible({ timeout: 15_000 });
  const readyMs = Date.now() - started;
  const timing = await page.evaluate(
    () =>
      new Promise<{ lcp: number; dcl: number; scriptBytes: number; requests: number }>((resolve) => {
        let lcp = 0;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) lcp = Math.max(lcp, entry.startTime);
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        setTimeout(() => {
          const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
          const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
          const scripts = resources.filter((entry) => entry.initiatorType === 'script' || entry.name.endsWith('.js'));
          resolve({ lcp, dcl: navigation.domContentLoadedEventEnd, scriptBytes: scripts.reduce((sum, entry) => sum + entry.encodedBodySize, 0), requests: resources.length });
        }, 300);
      }),
  );
  await client.send('Network.setCacheDisabled', { cacheDisabled: false });
  return { screen, readyMs, lcpMs: Math.round(timing.lcp), domContentLoadedMs: Math.round(timing.dcl), scriptKb: Math.round(timing.scriptBytes / 1024), requests: timing.requests };
}

test('main screens load within budget', { tag: '@performance' }, async ({ page, state }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const sales = await createSalesData(state);
  const lettings = await createLettingsData(state);
  await signIn(page, state.users.owner.email, { company: state.companies.accra.name });
  const property = `/properties/${state.records.osuCourt.id}`;
  const screens: Array<[string, string, (page: Page) => Locator, boolean?]> = [
    ['Dashboard (D-1, D-2)', '/dashboard', (p) => p.getByRole('heading', { name: 'Keys I hold' })],
    ['Property register (P-1), 55 properties', '/properties', (p) => p.getByRole('table', { name: 'Properties' }).getByRole('rowheader').first()],
    ['Property overview (P-2), with mini map', property, (p) => p.getByText('Gate sticks; lift and push.'), true],
    ['Listing register (L-1)', '/listings', (p) => p.getByRole('table', { name: 'Listings' }).getByRole('rowheader').first()],
    ['Property media (G-1)', `${property}/media`, (p) => p.getByRole('heading', { level: 2 }).first()],
    ['Notes (N-1)', `${property}/notes`, (p) => p.getByText('Gate sticks; lift and push.')],
    ['Key register (K-2)', '/keys?tab=all', (p) => p.getByRole('table', { name: 'Key sets' }).getByRole('rowheader').first()],
    ['Property map (M-3), 54 pins', '/map/properties', (p) => p.getByRole('region', { name: 'Properties map', exact: true }).getByRole('button', { name: /Osu Court$/ }), true],
    ['Admin dashboard (D-A)', '/dashboards/admin', (p) => p.getByRole('heading', { name: 'Users and access' })],
    ['CRM dashboard (D-C)', '/dashboards/crm', (p) => p.getByRole('heading', { name: /New leads not yet contacted/ })],
    ['Contact register (C-1)', '/contacts', (p) => p.getByRole('table', { name: 'Contacts' }).getByRole('rowheader').first()],
    ['Contact record (C-2)', `/contacts/${state.records.crm.ama.id}`, (p) => p.getByRole('heading', { name: 'Contact methods' })],
    ['Lead inbox (L-1)', '/leads?tab=open', (p) => p.getByRole('table', { name: 'All open' }).getByRole('rowheader').first()],
    ['Lead record (L-2)', `/leads/${state.records.crm.agentLead.id}`, (p) => p.getByRole('heading', { name: 'Status history' })],
    ['Sellers view (SE-1)', '/contacts?view=seller', (p) => p.getByRole('table', { name: 'Sellers contacts' }).getByRole('rowheader').first()],
    ['Identity checks (SH-1)', '/identity-checks?queue=verified', (p) => p.getByRole('heading', { level: 1, name: 'Identity checks' })],
    ['Follow-ups (F-2)', '/follow-ups?range=done', (p) => p.getByRole('heading', { level: 1, name: 'Follow-ups' })],
    ['Privacy requests (G3)', '/privacy-requests?view=all', (p) => p.getByRole('heading', { level: 1, name: 'Privacy requests' })],
    ['Privacy request (G3)', `/privacy-requests/${state.records.privacy.overdueRequest.id}`, (p) => p.getByRole('heading', { name: 'History' })],
    ['Property Ownership tab (P5-H)', `/properties/${state.records.laboneVilla.id}/ownership`, (p) => p.getByRole('table', { name: 'Ownership records' }).getByRole('rowheader').first()],
    ['Add ownership (P5-H)', `/ownerships/new?propertyId=${state.records.laboneVilla.id}`, (p) => p.getByRole('heading', { level: 1, name: 'Add ownership' })],
    ['Pipeline board (PB-1)', '/pipeline', (p) => p.getByRole('region', { name: 'Pipeline stages' }).getByRole('link', { name: sales.deal.reference })],
    ['Deals list (DL-1)', '/deals', (p) => p.getByRole('table', { name: 'Deals' }).getByRole('rowheader').first()],
    ['Deal record (DL-3)', `/deals/${sales.deal.id}`, (p) => p.getByRole('heading', { name: 'Next step' })],
    ['Viewing calendar (V-1)', '/calendar?who=team', (p) => p.getByRole('table', { name: /^Viewings, / })],
    ['Viewings to follow up (V-5)', '/viewings/follow-up?who=team', (p) => p.getByRole('heading', { level: 1, name: 'Viewings to follow up' })],
    ['Forecast (FC-1)', '/forecast', (p) => p.getByRole('table', { name: 'Open deals by expected close month' })],
    ['CRM dashboard with sales work (S6)', '/dashboards/crm', (p) => p.getByRole('heading', { name: 'Sales work' })],
    // Phase 7 L6: lettings screens, print views.
    ['Lease register (LS-1)', '/leases', (p) => p.getByRole('table', { name: 'Leases' }).getByRole('rowheader').first()],
    ['Lease record (LS-2)', `/leases/${lettings.lease.id}`, (p) => p.getByRole('heading', { level: 1, name: new RegExp(lettings.lease.reference) })],
    ['Lease ledger (RL-1)', `/leases/${lettings.lease.id}?tab=ledger`, (p) => p.getByText(lettings.payment.reference).first()],
    ['Receipts (RP-1)', '/rent/receipts', (p) => p.getByRole('rowheader').first()],
    ['Receipt print', `/rent/receipts/${lettings.payment.id}/print`, (p) => p.getByRole('heading', { level: 1, name: new RegExp(lettings.payment.reference) })],
    ['Arrears (AR-1)', '/rent/arrears', (p) => p.getByRole('heading', { level: 1 })],
    // Phase 7 L7: the rent dashboard.
    ['Rent dashboard (RD-1)', '/dashboards/rent', (p) => p.getByRole('heading', { name: 'Leases ending' })],
    // Phase 8 M6: maintenance screens.
    ['Work orders (MR-1)', '/work-orders', (p) => p.getByRole('heading', { level: 1, name: 'Work orders' })],
    ['Report a problem (MR-2)', `/work-orders/new?leaseId=${lettings.lease.id}`, (p) => p.getByRole('button', { name: 'Report and triage' })],
    ['Lease maintenance (X-L8)', `/leases/${lettings.lease.id}?tab=maintenance`, (p) => p.getByRole('heading', { name: 'Maintenance' })],
    ['Planned maintenance (PM-1)', '/planned-maintenance', (p) => p.getByRole('heading', { level: 1, name: 'Planned maintenance' })],
    ['Suppliers (SU-1)', '/suppliers', (p) => p.getByRole('heading', { level: 1, name: 'Suppliers' })],
    ['Maintenance settings (ST-3)', '/settings/maintenance', (p) => p.getByRole('button', { name: 'Save' })],
    ['My jobs (TJ-1)', '/my-jobs', (p) => p.getByRole('heading', { level: 1, name: 'My jobs' })],
    // Phase 8 M7: the maintenance dashboard.
    ['Maintenance dashboard (MD-1)', '/dashboards/maintenance', (p) => p.getByRole('heading', { name: /SLA performance/ })],
  ];
  const results: Array<Measure & { map: boolean }> = [];
  for (const [name, url, ready, map = false] of screens) results.push({ ...(await measure(page, name, url, ready)), map });
  // Portal (PS-1, PT-1, PT-3): the tenant, signed in from the invitation link in a fresh browser.
  const tenant = await page.context().browser()!.newContext({ locale: 'en-GB', viewport: { width: 1280, height: 900 } });
  const portal = await tenant.newPage();
  await portal.goto(`/portal-invitation?token=${lettings.tenant.token}`);
  await portal.getByRole('link', { name: 'Sign in to accept' }).click();
  await portal.getByLabel('Email').fill(lettings.tenant.email);
  await portal.getByRole('button', { name: 'Continue' }).click();
  await portal.getByRole('button', { name: 'Accept invitation' }).click();
  await portal.waitForURL(/\/portal\/tenant$/);
  const portalScreens: Array<[string, string, (page: Page) => Locator]> = [
    ['Tenant home (PT-1)', '/portal/tenant', (p) => p.getByText('Pay to:')],
    ['Tenant lease (PT-2)', `/portal/tenant/leases/${lettings.lease.id}`, (p) => p.getByRole('heading', { name: 'Parties' })],
    ['Tenant statement (PT-3)', `/portal/tenant/leases/${lettings.lease.id}/payments`, (p) => p.getByRole('table')],
    ['Tenant receipt (PT-3)', `/portal/tenant/receipts/${lettings.payment.id}`, (p) => p.getByRole('heading', { level: 1, name: new RegExp(lettings.payment.reference) })],
    ['Tenant repairs (PT-6)', '/portal/tenant/repairs', (p) => p.getByRole('heading', { level: 1, name: 'Repairs' })],
    ['Tenant report (PT-5)', '/portal/tenant/repairs/new', (p) => p.getByRole('button', { name: 'Send' })],
  ];
  for (const [name, url, ready] of portalScreens) results.push({ ...(await measure(portal, name, url, ready)), map: false });
  await tenant.close();
  writeFileSync('test-results/perf.json', `${JSON.stringify({ measuredAt: new Date().toISOString(), budget: BUDGET, results }, null, 2)}\n`);
  console.table(results);
  for (const result of results) {
    expect(result.readyMs, `${result.screen}: time to data`).toBeLessThan(BUDGET.readyMs);
    expect(result.lcpMs, `${result.screen}: LCP`).toBeLessThan(BUDGET.lcpMs);
    expect(result.scriptKb, `${result.screen}: JavaScript transferred`).toBeLessThan(result.map ? BUDGET.mapScriptKb : BUDGET.scriptKb);
  }
});
