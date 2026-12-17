import type { Browser, Page } from '@playwright/test';

import { expect, expectAccessible, pickRadio, signIn, test } from './support/fixtures';
import { setUserLocale, userLocale } from './support/lettings-data';
import { createMaintenanceData, type MaintenanceData } from './support/maintenance-data';

/**
 * Phase 8 M6: maintenance screens for staff (MR-1 to MR-10, PM-1, PM-2, SU-1,
 * ST-3 and the panels on existing screens), the technician's jobs (TJ-1 to
 * TJ-3) and the portal repairs (PT-5, PT-6, PL-3, PL-4). Every screen passes
 * axe (WCAG 2.1 A/AA) at desktop width and at 320 px with no sideways scroll,
 * in English and in Arabic (right to left). All of them act on the same work
 * orders: what the tenant reports, staff triage and the technician works on.
 *
 * Named to run after the tenancies spec (one worker, files in name order):
 * its data adds a property and contacts to Accra.
 */
let data: MaintenanceData;

test.beforeAll(async ({ state }) => {
  data = await createMaintenanceData(state);
});

async function settled(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
}

async function noSidewaysScroll(page: Page): Promise<void> {
  const { overflow, wide } = await page.evaluate(() => {
    const limit = document.documentElement.clientWidth;
    const wide = [...document.querySelectorAll('body *')]
      .filter((element) => element.getBoundingClientRect().right > limit + 1 && !(element.parentElement && element.parentElement.getBoundingClientRect().right > limit + 1))
      .slice(0, 5)
      .map((element) => `${element.tagName.toLowerCase()}.${element.className}`);
    return { overflow: document.documentElement.scrollWidth - limit, wide };
  });
  expect(overflow, `sideways scroll on ${page.url()}: ${wide.join(', ')}`).toBeLessThanOrEqual(0);
}

async function sweep(page: Page, screens: string[], options: { rtl?: boolean } = {}): Promise<void> {
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const screen of screens) {
      await page.goto(screen);
      await settled(page);
      if (options.rtl) await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      await expectAccessible(page);
      if (width === 320) await noSidewaysScroll(page);
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function acceptInvitation(browser: Browser, token: string, email: string): Promise<Page> {
  const context = await browser.newContext({ locale: 'en-GB' });
  const page = await context.newPage();
  await page.goto(`/portal-invitation?token=${token}`);
  await page.getByRole('link', { name: 'Sign in to accept' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForURL(/\/portal-invitation/);
  await page.getByRole('button', { name: 'Accept invitation' }).click();
  return page;
}

function staffScreens(): string[] {
  const record = `/work-orders/${data.started.id}`;
  return [
    '/dashboards/maintenance',
    '/work-orders',
    '/work-orders?filter[queue]=awaiting_approval',
    '/work-orders/new',
    `/work-orders/new?leaseId=${data.lettings.lease.id}`,
    `/work-orders/${data.untriaged.id}`,
    record,
    ...['updates', 'quotes', 'work', 'photos', 'history'].map((tab) => `${record}?tab=${tab}`),
    `/work-orders/${data.awaiting.id}?tab=quotes`,
    '/planned-maintenance',
    '/suppliers',
    '/settings/maintenance',
    `/properties/${data.lettings.property.id}/maintenance`,
    `/leases/${data.lettings.lease.id}?tab=maintenance`,
    `/contacts/${data.supplier.id}`,
  ];
}

test.describe('M6 maintenance screens (staff)', () => {
  test.setTimeout(600_000);

  test('every maintenance screen passes axe on desktop and fits a 320 px phone', async ({ page, state }) => {
    await signIn(page, state.users.owner.email, { company: state.companies.accra.name });
    await sweep(page, staffScreens());
  });

  test('the queues, record and dialogs act on one work order: triage, then the clock shows in words', async ({ page, state }) => {
    await signIn(page, state.users.owner.email, { company: state.companies.accra.name });
    await page.goto('/work-orders?filter[queue]=untriaged');
    await settled(page);
    await expect(page.getByRole('link', { name: data.untriaged.reference, exact: true })).toBeVisible();
    await page.getByRole('link', { name: `Triage ${data.untriaged.reference}` }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog.getByRole('heading', { name: `Triage ${data.untriaged.reference}` })).toBeVisible();
    await expectAccessible(page);
    if (await dialog.getByText('Possible duplicates').count()) await pickRadio(dialog, 'Not a duplicate');
    await dialog.locator('label').filter({ hasText: /^\s*Urgent/ }).first().click();
    await dialog.getByRole('button', { name: 'Save and assign' }).click();
    // Triage opens assignment next (MR-4 "Save and assign"); the SLA clock is in words with the zone named.
    await expect(page.getByRole('alertdialog').getByRole('heading', { name: `Assign ${data.untriaged.reference}` })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByText(/Due in .+ \(response\)/)).toBeVisible();
    await expect(page.getByText(/Africa\/Accra/).first()).toBeVisible();

    // The update audience is chosen before posting and shown in text (§10).
    await page.goto(`/work-orders/${data.started.id}?tab=updates`);
    await settled(page);
    await expect(page.getByText('An electrician will call before the visit.')).toBeVisible();
    await expect(page.getByText('Tenant', { exact: true }).first()).toBeVisible();
    await page.getByRole('textbox', { name: 'Update', exact: true }).fill('Parts ordered.');
    await page.getByRole('button', { name: 'Post update' }).click();
    await expect(page.getByText('Parts ordered.')).toBeVisible();
    await expect(page.getByText(/Internal \(staff only\)/).first()).toBeVisible();

    // The approval route names the landlord and why (P8-D9).
    await page.goto(`/work-orders/${data.awaiting.id}`);
    await settled(page);
    await expect(page.getByText(/Waiting for .+ to decide on the cost/)).toBeVisible();
  });

  test('the maintenance dashboard (MD-1): each figure opens the list it counts, with the same filter', async ({ page, state }) => {
    await signIn(page, state.users.owner.email, { company: state.companies.accra.name });
    await page.goto('/dashboards/maintenance');
    await settled(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Maintenance dashboard' })).toBeVisible();
    for (const [label, heading] of [
      [/^Awaiting landlord approval: \d+$/, 'Awaiting approval'],
      [/^Unassigned: \d+$/, 'Work orders'],
    ] as const) {
      await page.goto('/dashboards/maintenance');
      await settled(page);
      const figure = page.getByRole('link', { name: label });
      const count = Number((await figure.getAttribute('aria-label'))!.match(/\d+$/)![0]);
      await figure.click();
      await page.waitForURL(/\/work-orders\?/);
      await settled(page);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await expect(page.getByRole('table').getByRole('rowheader')).toHaveCount(count);
    }
    // The SLA risk panel names the risk in words, and the performance panel the period and the Phase 11 report.
    await page.goto('/dashboards/maintenance');
    await settled(page);
    await expect(page.getByRole('heading', { name: /SLA performance \(last 90 days\)/ })).toBeVisible();
    await expect(page.getByText('The full SLA report comes with Reporting (Phase 11).')).toBeVisible();
  });

  test('every maintenance screen is right to left in Arabic and passes axe', async ({ page, state }) => {
    const before = await userLocale(state, state.users.owner.email);
    await setUserLocale(state, state.users.owner.email, 'ar');
    try {
      await signIn(page, state.users.owner.email, { company: state.companies.accra.name });
      await sweep(page, staffScreens(), { rtl: true });
    } finally {
      await setUserLocale(state, state.users.owner.email, before);
    }
  });
});

test.describe('M6 technician jobs (TJ-1 to TJ-3)', () => {
  test.setTimeout(300_000);

  test('the technician lands on My jobs, opens the job and sees access and the primary action', async ({ page, state }) => {
    await signIn(page, state.users.tech.email, { company: state.companies.accra.name });
    await page.goto('/');
    await page.waitForURL(/\/my-jobs$/);
    await settled(page);
    await expect(page.getByRole('link', { name: new RegExp(`Continue ${data.started.reference}`) })).toBeVisible();
    await page.getByRole('link', { name: new RegExp(`Continue ${data.started.reference}`) }).click();
    await settled(page);
    await expect(page.getByRole('button', { name: 'Mark complete' })).toBeVisible();
    await expect(page.getByRole('link', { name: /^Call / })).toBeVisible();
    await expect(page.getByText('An electrician will call before the visit.')).toBeVisible();
    // The technician never reaches the work-order register (assigned scope).
    await page.goto('/work-orders');
    await expect(page.getByRole('link', { name: data.untriaged.reference, exact: true })).toHaveCount(0);
    await sweep(page, ['/my-jobs', `/my-jobs/${data.started.id}`]);
  });

  test('My jobs is right to left in Arabic and passes axe', async ({ page, state }) => {
    const before = await userLocale(state, state.users.tech.email);
    await setUserLocale(state, state.users.tech.email, 'ar');
    try {
      await signIn(page, state.users.tech.email, { company: state.companies.accra.name });
      await sweep(page, ['/my-jobs', `/my-jobs/${data.started.id}`], { rtl: true });
    } finally {
      await setUserLocale(state, state.users.tech.email, before);
    }
  });
});

test.describe('M6 portal repairs (PT-5, PT-6, PL-3, PL-4)', () => {
  test.setTimeout(480_000);

  test('a tenant reports a problem and follows their repairs, in English and Arabic', async ({ browser }) => {
    const page = await acceptInvitation(browser, data.lettings.tenant.token, data.lettings.tenant.email);
    await page.waitForURL(/\/portal\/tenant$/);
    await expect(page.getByRole('heading', { name: 'Open repairs' })).toBeVisible();
    await page.goto('/portal/tenant/repairs/new');
    await settled(page);
    await page.getByRole('button', { name: /What is it about\?/ }).click();
    await page.getByRole('option', { name: 'Plumbing', exact: true }).click();
    await page.getByLabel('Short title').fill('Shower drain blocked');
    await page.getByLabel("What's wrong?").fill('Water stays in the shower tray.');
    await page.getByRole('button', { name: 'Send' }).click();
    await page.waitForURL(/\/portal\/tenant\/repairs\/[0-9a-f-]+\?sent=1/);
    await expect(page.getByText(/is with the agency; we'll be in touch/)).toBeVisible();
    // The tenant sees updates for tenants, never internal notes or costs.
    await page.goto(`/portal/tenant/repairs/${data.started.id}`);
    await settled(page);
    await expect(page.getByText('An electrician will call before the visit.')).toBeVisible();
    await expect(page.getByText('Parts ordered.')).toHaveCount(0);
    const screens = ['/portal/tenant', '/portal/tenant/repairs', '/portal/tenant/repairs/new', `/portal/tenant/repairs/${data.started.id}`];
    await sweep(page, screens);
    await page.getByRole('button', { name: 'عربي' }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await sweep(page, screens, { rtl: true });
    await page.context().close();
  });

  test('a landlord approves the quote above their limit and follows repairs without tenant names', async ({ browser }) => {
    const page = await acceptInvitation(browser, data.lettings.landlord.token, data.lettings.landlord.email);
    await page.waitForURL(/\/authorize|\/portal\/landlord/);
    if (!page.url().includes('/portal/landlord')) {
      await page.getByLabel('Email').fill(data.lettings.landlord.email);
      await page.getByRole('button', { name: 'Continue' }).click();
    }
    await page.waitForURL(/\/portal\/landlord$/);
    await expect(page.getByRole('heading', { name: 'Approvals waiting' })).toBeVisible();
    await page.goto('/portal/landlord/approvals');
    await settled(page);
    await expect(page.getByRole('link', { name: new RegExp(data.awaiting.reference) })).toBeVisible();
    await expect(page.getByText(data.supplier.name)).toBeVisible();
    await expectAccessible(page);
    await page.getByRole('button', { name: `Approve ${data.awaiting.reference}` }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await expectAccessible(page);
    await dialog.getByRole('button', { name: 'Approve' }).click();
    await expect(page.getByText('Nothing waits for your decision')).toBeVisible();
    await page.goto('/portal/landlord/repairs');
    await settled(page);
    await expect(page.getByText(data.lettings.tenant.name)).toHaveCount(0);
    const screens = ['/portal/landlord', '/portal/landlord/approvals', '/portal/landlord/repairs', '/portal/landlord/repairs/new', `/portal/landlord/repairs/${data.awaiting.id}`];
    await sweep(page, screens);
    await page.getByRole('button', { name: 'عربي' }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await sweep(page, screens, { rtl: true });
    await page.context().close();
  });
});
