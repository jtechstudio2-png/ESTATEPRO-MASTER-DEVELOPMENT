import type { Browser, Page } from '@playwright/test';

import { expect, expectAccessible, signIn, test } from './support/fixtures';
import { createLettingsData, type LettingsData, setUserLocale, userLocale } from './support/lettings-data';

/**
 * Phase 7 L6 and L7: lettings screens, the rent dashboard, portal screens,
 * printable reports and receipts. Every screen passes axe (WCAG 2.1 A/AA) at desktop width and at
 * 320 px with no sideways scroll, in English and in Arabic (right to left);
 * the portals are driven as their users would, from the invitation link.
 *
 * The file is named to run last (one worker, files in name order): its data
 * adds a property and contacts to Accra, which the property, map and other
 * specs count.
 */
let data: LettingsData;

test.beforeAll(async ({ state }) => {
  data = await createLettingsData(state);
});

async function settled(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
}

async function noSidewaysScroll(page: Page): Promise<void> {
  const { overflow, wide } = await page.evaluate(() => {
    const limit = document.documentElement.clientWidth;
    // Name the outermost elements that stick out, so a failure says where to look.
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
}

/** Opens the invitation link in a fresh browser, signs in at the provider and accepts (PI-1). */
async function acceptInvitation(browser: Browser, token: string, email: string): Promise<Page> {
  const context = await browser.newContext({ locale: 'en-GB' });
  const page = await context.newPage();
  await page.goto(`/portal-invitation?token=${token}`);
  await expect(page.getByRole('heading', { name: 'Portal invitation' })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('link', { name: 'Sign in to accept' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForURL(/\/portal-invitation/);
  await page.getByRole('button', { name: 'Accept invitation' }).click();
  return page;
}

test.describe('L6 lettings screens (staff)', () => {
  test.setTimeout(480_000);

  test('every lettings screen passes axe on desktop and fits a 320 px phone', async ({ page, state }) => {
    await signIn(page, state.users.owner.email, { company: state.companies.accra.name });
    const lease = `/leases/${data.lease.id}`;
    const tabs = ['parties', 'ledger', 'reviews', 'deposit', 'inspections', 'arrears', 'documents', 'activity'].map((tab) => `${lease}?tab=${tab}`);
    await sweep(page, [
      '/agreements',
      '/agreements/new',
      `/agreements/${data.agreement.id}`,
      `/agreements/${data.agreement.id}/edit`,
      '/leases',
      '/leases/new',
      lease,
      ...tabs,
      `${lease}/edit`,
      '/renewals',
      '/inspections',
      `/inspections/${data.inspection.id}`,
      `/inspections/${data.inspection.id}/print`,
      '/rent/arrears',
      '/rent/charges',
      '/rent/receipts',
      `/rent/receipts/${data.payment.id}`,
      `/rent/receipts/${data.payment.id}/print`,
      '/rent/to-allocate',
      '/rent/cheques',
      '/rent/imports',
      '/settings/lettings',
      `/contacts/${data.tenant.id}/lettings`,
      `/properties/${data.property.id}/leases`,
    ]);
  });

  test('the lease shows its rent, payment and portal access; the receipt prints', async ({ page, state }) => {
    await signIn(page, state.users.owner.email, { company: state.companies.accra.name });
    await page.goto(`/leases/${data.lease.id}?tab=ledger`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(data.lease.reference);
    await expect(page.getByText(data.payment.reference).first()).toBeVisible();
    await page.goto(`/leases/${data.lease.id}?tab=parties`);
    await expect(page.getByRole('heading', { name: 'Portal access: Yaw Adjei' })).toBeVisible();
    await page.goto(`/rent/receipts/${data.payment.id}/print`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(data.payment.reference);
    await expect(page.getByText(/4,500\.00/).first()).toBeVisible();

    // X-C3: the tenant's rent balance on the contact record; X-U1: the unit's current lease on the property.
    await page.goto(`/contacts/${data.tenant.id}/lettings`);
    await expect(page.getByRole('heading', { name: 'Rent balance' })).toBeVisible();
    await expect(page.getByText(/^Owes /)).toBeVisible();
    await expect(page.getByText('1 lease as tenant or guarantor')).toBeVisible();
    await page.goto(`/properties/${data.property.id}/leases`);
    const occupancy = page.getByRole('table', { name: 'Units and current leases' });
    await expect(occupancy.getByRole('link', { name: data.lease.reference })).toBeVisible();
    await expect(occupancy.getByText('Yaw Adjei')).toBeVisible();

    // W7-D3: on a phone the ledger reads, and corrections are left to a larger screen.
    await page.setViewportSize({ width: 320, height: 900 });
    await page.goto(`/leases/${data.lease.id}?tab=ledger`);
    await settled(page);
    await expect(page.getByText('Open on a larger screen')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Adjust' })).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.reload();
    await settled(page);
    await expect(page.getByRole('button', { name: 'Adjust' }).first()).toBeVisible();
  });

  test('every lettings screen is right to left in Arabic and passes axe', async ({ page, state }) => {
    await signIn(page, state.users.arabic.email);
    await sweep(
      page,
      ['/agreements', '/agreements/new', '/leases', '/leases/new', '/renewals', '/inspections', '/rent/arrears', '/rent/charges', '/rent/receipts', '/rent/to-allocate', '/rent/cheques', '/rent/imports', '/settings/lettings'],
      { rtl: true },
    );
  });

  test('the Accra lettings records are right to left in Arabic and pass axe', async ({ page, state }) => {
    // The property manager reads Arabic for this test only; the records are the Accra ones.
    const before = await userLocale(state, state.users.manager.email);
    await setUserLocale(state, state.users.manager.email, 'ar');
    try {
      await signIn(page, state.users.manager.email, { company: state.companies.accra.name });
      const lease = `/leases/${data.lease.id}`;
      await sweep(
        page,
        [
          `/agreements/${data.agreement.id}`,
          lease,
          ...['parties', 'ledger', 'reviews', 'deposit', 'inspections', 'arrears', 'documents', 'activity'].map((tab) => `${lease}?tab=${tab}`),
          `/inspections/${data.inspection.id}`,
          `/rent/receipts/${data.payment.id}`,
          `/rent/receipts/${data.payment.id}/print`,
          `/contacts/${data.tenant.id}/lettings`,
          `/properties/${data.property.id}/leases`,
        ],
        { rtl: true },
      );
    } finally {
      await setUserLocale(state, state.users.manager.email, before);
    }
  });
});

test.describe('L7 rent dashboard (RD-1)', () => {
  test.setTimeout(240_000);

  test('every figure opens the list that produced it, with the same filters', async ({ page, state }) => {
    await signIn(page, state.users.owner.email, { company: state.companies.accra.name });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/dashboards/rent');
    await settled(page);
    // Arrears ageing: the GHS lease count opens the arrears list for GHS, with as many leases.
    const ageing = page.getByRole('region', { name: 'Arrears by age and currency' });
    const leases = ageing.getByRole('link', { name: /^Leases in arrears in GHS: / });
    const count = Number((await leases.getAttribute('aria-label'))!.split(': ').pop()!.replace(/\D/g, ''));
    expect(count).toBeGreaterThan(0);
    await leases.click();
    await page.waitForURL(/\/rent\/arrears\?/);
    await settled(page);
    await expect(page.getByRole('button', { name: /Currency: GHS/ })).toBeVisible();
    await expect(page.getByRole('table').first().getByRole('rowheader')).toHaveCount(count);
    // Each age band with money in it opens the leases owing in that band.
    await page.goBack();
    await settled(page);
    const band = ageing.getByRole('link', { name: /, GHS: .*, \d+ leases?$/ }).first();
    const bandLeases = Number((await band.getAttribute('aria-label'))!.match(/(\d+) leases?$/)![1]);
    await band.click();
    await page.waitForURL(/filter\[owedIn\]=|filter%5BowedIn%5D=/);
    await settled(page);
    await expect(page.getByRole('table').first().getByRole('rowheader')).toHaveCount(bandLeases);
    // Leases ending: the register opens with the same window.
    await page.goto('/dashboards/rent');
    await settled(page);
    const ending = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Leases ending' }) });
    const within = ending.getByRole('link', { name: /^61 to 90 days: / });
    await within.click();
    await page.waitForURL(/\/leases\?/);
    await expect(page.getByRole('button', { name: /End date: / })).toBeVisible();
  });

  test('passes axe in English on a phone, a tablet and a desktop, without sideways scroll', async ({ page, state }) => {
    await signIn(page, state.users.owner.email, { company: state.companies.accra.name });
    for (const width of [1280, 768, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/dashboards/rent');
      await settled(page);
      await expectAccessible(page);
      await noSidewaysScroll(page);
    }
    // W7-R3: the test company has a charge lead time but no arrears steps; the owner (settings.manage) is told and can go to the settings.
    await expect(page.getByText('Arrears workflow not set up')).toBeVisible();
    await expect(page.getByText('No arrears steps are set, so the arrears workflow records no actions.')).toBeVisible();
    await expect(page.getByText('Rent schedule not set up')).toHaveCount(0);
    await page.getByRole('link', { name: 'Open lettings settings' }).click();
    await page.waitForURL(/\/settings\/lettings$/);
    await settled(page);
    await expect(page.getByText('Arrears workflow not set up')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open lettings settings' })).toHaveCount(0);
    // As of a past date: the figures are recomputed for that day.
    await page.goto('/dashboards/rent?asOf=2026-01-31');
    await settled(page);
    await expect(page.getByText(/as of 31 Jan 2026/)).toBeVisible();
  });

  test('is right to left in Arabic and passes axe; the property manager lands on it', async ({ page, state }) => {
    const before = await userLocale(state, state.users.manager.email);
    await setUserLocale(state, state.users.manager.email, 'ar');
    try {
      await signIn(page, state.users.manager.email, { company: state.companies.accra.name });
      await expect(page).toHaveURL(/\/dashboards\/rent/);
      for (const width of [1280, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto('/dashboards/rent');
        await settled(page);
        await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
        await expectAccessible(page);
        await noSidewaysScroll(page);
      }
      // Without settings.manage there is no set-up notice.
      await expect(page.getByText('لم يُعدّ سير عمل المتأخرات')).toHaveCount(0);
    } finally {
      await setUserLocale(state, state.users.manager.email, before);
    }
  });
});

test.describe('L6 portals', () => {
  test.setTimeout(300_000);

  test('a tenant accepts the invitation and sees amount due, lease, statement, receipt and documents (PT-1 to PT-3, PD-1)', async ({ browser }) => {
    const page = await acceptInvitation(browser, data.tenant.token, data.tenant.email);
    await page.waitForURL(/\/portal\/tenant$/);
    await expect(page.getByRole('heading', { level: 1, name: `Hello ${data.tenant.name}` })).toBeVisible();
    await expect(page.getByText('Pay to:')).toBeVisible();
    await expect(page.getByText(data.lease.reference).first()).toBeVisible();
    await expect(page.getByRole('link', { name: `Receipt for payment ${data.payment.reference}` })).toBeVisible();

    // Portal users never reach staff pages: the portal is their start page.
    await page.goto('/dashboard');
    await page.waitForURL(/\/portal\/tenant$/);

    const screens = [
      '/portal/tenant',
      `/portal/tenant/leases/${data.lease.id}`,
      `/portal/tenant/leases/${data.lease.id}/payments`,
      `/portal/tenant/receipts/${data.payment.id}`,
      '/portal/tenant/documents',
    ];
    await sweep(page, screens);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/portal/tenant/leases/${data.lease.id}`);
    await settled(page);
    await expect(page.getByText('Efua Adjei')).toBeVisible();
    // Other parties are names only: no phone numbers or email addresses (PT-2).
    await expect(page.getByText(/@guarantor\.test/)).toHaveCount(0);
    await page.goto(`/portal/tenant/receipts/${data.payment.id}`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(data.payment.reference);
    await expect(page.getByText('Mobile money')).toBeVisible();

    // The language switcher (PS-1): Arabic, right to left, everywhere in the portal.
    await page.goto('/portal/tenant');
    await settled(page);
    await page.getByRole('button', { name: 'عربي' }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await sweep(page, screens, { rtl: true });
    await page.getByRole('button', { name: 'EN' }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await page.context().close();
  });

  test('a landlord accepts, signs in with a second step and sees properties and tenancies (PL-1, PL-2)', async ({ browser }) => {
    const page = await acceptInvitation(browser, data.landlord.token, data.landlord.email);
    // Landlords need a second step (P7-D12): the provider is asked again.
    await page.waitForURL(/\/authorize|\/portal\/landlord/);
    if (!page.url().includes('/portal/landlord')) {
      await page.getByLabel('Email').fill(data.landlord.email);
      await page.getByRole('button', { name: 'Continue' }).click();
    }
    await page.waitForURL(/\/portal\/landlord$/);
    await expect(page.getByRole('heading', { level: 1, name: `Hello ${data.landlord.name}` })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Cantonments Villa' })).toBeVisible();
    await expect(page.getByText('Statements will appear here once Finance is available.')).toBeVisible();
    await page.getByRole('link', { name: 'Cantonments Villa' }).click();
    await settled(page);
    await expect(page.getByText('Yaw Adjei')).toBeVisible();
    await expect(page.getByText(data.lease.reference)).toBeVisible();
    // The tenant's contact details are never shown to the landlord.
    await expect(page.getByText(/@tenant\.test/)).toHaveCount(0);

    const screens = ['/portal/landlord', `/portal/landlord/properties/${data.property.id}`, '/portal/landlord/documents'];
    await sweep(page, screens);
    await page.getByRole('button', { name: 'عربي' }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await sweep(page, screens, { rtl: true });
    await page.context().close();
  });

  test('a broken invitation link explains what to do', async ({ page }) => {
    await page.goto('/portal-invitation?token=short');
    await expect(page.getByText('This invitation link is not complete')).toBeVisible();
    await expectAccessible(page);
  });
});
