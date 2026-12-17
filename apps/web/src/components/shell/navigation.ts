import type { Grant } from '@/lib/session-types';

export interface NavItem {
  id: string;
  href: string;
  /** Message key under "nav". */
  label: string;
  /** Also current for these path prefixes. */
  match: string[];
  /** Current only when the query also matches (saved views of one register, SH-1). */
  query?: Record<string, string>;
}

export interface NavSection {
  id: string;
  label: string;
  items: NavItem[];
}

type Can = (permission: string) => Grant | undefined;

/**
 * CRM screens are for staff who work contacts: not for maintenance staff,
 * whose `assigned` contact access is limited to their work orders (wireframes
 * §2.1), nor for portal users (`linked`).
 */
export function hasCrm(can: Can): boolean {
  const scope = can('contact.view')?.scope;
  return scope === 'all' || scope === 'office' || scope === 'team' || scope === 'own';
}

/** Leads in scope beyond one's own: the CRM dashboard is the manager's home (D-C). */
function leadScope(can: Can): Grant['scope'] | undefined {
  return can('lead.view')?.scope;
}

/** Staff who see rent (not portal users, whose scope is `linked`): the rent dashboard is theirs (RD-1). */
function hasRentDashboard(can: Can): boolean {
  const scope = can('rent.view')?.scope;
  return scope !== undefined && scope !== 'linked';
}

/** Staff who work maintenance beyond their own assignments: the Maintenance section (SH-4; not MS or portal users). */
export function hasMaintenance(can: Can): boolean {
  const scope = can('maintenance.view')?.scope;
  return scope !== undefined && scope !== 'assigned' && scope !== 'linked';
}

/** The maintenance dashboard (MD-1): `maintenance.view` in an office or the company (not agents' own work, technicians or portal users). */
export function hasMaintenanceDashboard(can: Can): boolean {
  const scope = can('maintenance.view')?.scope;
  return scope === 'all' || scope === 'office';
}

/** My jobs (TJ-1): Maintenance Staff, and any staff member who can be assigned work (`maintenance.update`). */
export function hasMyJobs(can: Can): boolean {
  const scope = can('maintenance.view')?.scope;
  return scope === 'assigned' || (scope !== undefined && scope !== 'linked' && can('maintenance.update') !== undefined);
}

/**
 * The start page for a member (SH-1): agents land on My day, owners and
 * administrators on the admin dashboard, property managers and accountants
 * on the rent dashboard (Phase 3 02 §3; the accountant's finance dashboard
 * is not built yet), sales managers on the CRM dashboard, everyone else on
 * the property dashboard.
 */
export function landingPath(can: Can): string {
  const leads = leadScope(can);
  if (leads === 'own') return '/my-day';
  if (can('user.manage')) return '/dashboards/admin';
  if (hasRentDashboard(can)) return '/dashboards/rent';
  if (leads !== undefined) return '/dashboards/crm';
  // Maintenance Staff start on their jobs (SH-4, TJ-1).
  if (can('maintenance.view')?.scope === 'assigned') return '/my-jobs';
  return '/dashboard';
}

/**
 * Navigation from the member's permissions (M6 report §13, UI checklist §10).
 * Sections and items without permission are not rendered at all.
 */
export function buildNavigation(can: Can): NavSection[] {
  const sections: NavSection[] = [];
  const crm = hasCrm(can);
  const home: NavItem[] = [];
  const leads = leadScope(can);
  if (leads === 'own') home.push({ id: 'my-day', href: '/my-day', label: 'myDay', match: ['/my-day'] });
  if (can('user.manage')) home.push({ id: 'admin-dashboard', href: '/dashboards/admin', label: 'adminDashboard', match: ['/dashboards/admin'] });
  if (hasRentDashboard(can)) home.push({ id: 'rent-dashboard', href: '/dashboards/rent', label: 'rentDashboard', match: ['/dashboards/rent'] });
  // MD-1 (M7): staff who see maintenance in an office or the company.
  if (hasMaintenanceDashboard(can)) home.push({ id: 'maintenance-dashboard', href: '/dashboards/maintenance', label: 'maintenanceDashboard', match: ['/dashboards/maintenance'] });
  if (leads !== undefined) home.push({ id: 'crm-dashboard', href: '/dashboards/crm', label: 'crmDashboard', match: ['/dashboards/crm'] });
  // D-1 for those who run the book (listing.approve_price: Own, Adm, SM, PM); D-2 for key holders.
  if (can('listing.approve_price') || can('key.view')) home.push({ id: 'dashboard', href: '/dashboard', label: 'dashboard', match: ['/dashboard'] });
  if (home.length > 0) sections.push({ id: 'home', label: 'home', items: home });

  if (crm) {
    // Buyers, sellers, landlords and tenants are saved views of the one register (decision D2).
    const contacts: NavItem[] = [
      { id: 'contacts', href: '/contacts', label: 'contacts', match: ['/contacts'] },
      ...(['buyer', 'seller', 'landlord', 'tenant'] as const).map((role) => ({
        id: `contacts-${role}`,
        href: `/contacts?view=${role}`,
        label: `view.${role}`,
        match: ['/contacts'],
        query: { view: role },
      })),
      { id: 'requirements', href: '/requirements', label: 'requirements', match: ['/requirements'] },
    ];
    if (can('kyc.view')) contacts.push({ id: 'identity-checks', href: '/identity-checks', label: 'identityChecks', match: ['/identity-checks'] });
    if (can('privacy.view')) contacts.push({ id: 'privacy-requests', href: '/privacy-requests', label: 'privacyRequests', match: ['/privacy-requests'] });
    if (can('contact.export') || can('lead.export') || can('user.manage') || can('privacy.fulfil')) contacts.push({ id: 'exports', href: '/exports', label: 'exports', match: ['/exports'] });
    sections.push({ id: 'contacts', label: 'contactsSection', items: contacts });

  }

  // Sales (SH-2): leads and follow-ups for CRM staff; pipeline, deals and forecast with deal.view;
  // calendar and viewings to follow up with viewing.view (accountants read these without the CRM).
  const sales: NavItem[] = [];
  if (crm && leads !== undefined) sales.push({ id: 'leads', href: '/leads', label: 'leads', match: ['/leads'] });
  if (crm) sales.push({ id: 'follow-ups', href: '/follow-ups', label: 'followUps', match: ['/follow-ups'] });
  if (can('deal.view')) {
    sales.push({ id: 'pipeline', href: '/pipeline', label: 'pipeline', match: ['/pipeline'] });
    sales.push({ id: 'deals', href: '/deals', label: 'deals', match: ['/deals'] });
  }
  if (can('viewing.view')) {
    sales.push({ id: 'calendar', href: '/calendar', label: 'calendar', match: ['/calendar'] });
    sales.push({ id: 'viewings-follow-up', href: '/viewings/follow-up', label: 'viewingsFollowUp', match: ['/viewings/follow-up'] });
  }
  if (can('deal.view')) sales.push({ id: 'forecast', href: '/forecast', label: 'forecast', match: ['/forecast'] });
  if (sales.length > 0) sections.push({ id: 'sales', label: 'salesSection', items: sales });

  // Lettings and Rent (SH-3, Phase 3 02). Maintenance staff see the inspections assigned to them.
  const lettings: NavItem[] = [];
  if (can('management_agreement.view')) lettings.push({ id: 'agreements', href: '/agreements', label: 'agreements', match: ['/agreements'] });
  if (can('lease.view')) {
    lettings.push({ id: 'leases', href: '/leases', label: 'leases', match: ['/leases'] });
    lettings.push({ id: 'renewals', href: '/renewals', label: 'renewals', match: ['/renewals'] });
  }
  if (can('inspection.view')) lettings.push({ id: 'inspections', href: '/inspections', label: 'inspections', match: ['/inspections'] });
  if (lettings.length > 0) sections.push({ id: 'lettings', label: 'lettingsSection', items: lettings });

  if (can('rent.view')) {
    const rent: NavItem[] = [
      { id: 'charges', href: '/rent/charges', label: 'charges', match: ['/rent/charges'] },
      { id: 'receipts', href: '/rent/receipts', label: 'receipts', match: ['/rent/receipts', '/rent/imports'] },
    ];
    if (can('payment.allocate')) rent.push({ id: 'to-allocate', href: '/rent/to-allocate', label: 'toAllocate', match: ['/rent/to-allocate'] });
    rent.push({ id: 'arrears', href: '/rent/arrears', label: 'arrears', match: ['/rent/arrears'] });
    if (can('payment.record')) rent.push({ id: 'cheques', href: '/rent/cheques', label: 'cheques', match: ['/rent/cheques'] });
    sections.push({ id: 'rent', label: 'rentSection', items: rent });
  }

  // Maintenance (SH-4): work orders and their queues for staff in scope; My jobs for those who are assigned work.
  const maintenance: NavItem[] = [];
  if (hasMyJobs(can)) maintenance.push({ id: 'my-jobs', href: '/my-jobs', label: 'myJobs', match: ['/my-jobs'] });
  if (hasMaintenance(can)) {
    maintenance.push({ id: 'work-orders', href: '/work-orders', label: 'workOrders', match: ['/work-orders'] });
    maintenance.push({ id: 'approvals', href: '/work-orders?filter[queue]=awaiting_approval', label: 'approvals', match: ['/work-orders'], query: { 'filter[queue]': 'awaiting_approval' } });
    maintenance.push({ id: 'planned', href: '/planned-maintenance', label: 'planned', match: ['/planned-maintenance'] });
    maintenance.push({ id: 'suppliers', href: '/suppliers', label: 'suppliers', match: ['/suppliers'] });
  }
  if (maintenance.length > 0) sections.push({ id: 'maintenance', label: 'maintenanceSection', items: maintenance });

  const properties: NavItem[] = [];
  if (can('property.view')) properties.push({ id: 'properties', href: '/properties', label: 'properties', match: ['/properties'] });
  if (can('listing.view')) properties.push({ id: 'listings', href: '/listings', label: 'listings', match: ['/listings'] });
  if (can('listing.view') || can('property.view')) {
    properties.push({ id: 'map', href: can('listing.view') ? '/map/listings' : '/map/properties', label: 'map', match: ['/map'] });
  }
  if (can('key.view')) properties.push({ id: 'keys', href: '/keys', label: 'keys', match: ['/keys'] });
  if (properties.length > 0) sections.push({ id: 'properties', label: 'propertiesSection', items: properties });

  const settings: NavItem[] = [];
  if (can('property.view')) settings.push({ id: 'property-types', href: '/settings/property-types', label: 'propertyTypes', match: ['/settings/property-types'] });
  if (can('listing.view')) settings.push({ id: 'listing-rules', href: '/settings/listings', label: 'listingRules', match: ['/settings/listings'] });
  if (leads !== undefined && can('settings.manage')) settings.push({ id: 'crm-settings', href: '/settings/crm', label: 'crmSettings', match: ['/settings/crm'] });
  if (can('settings.manage') && can('lease.view')) settings.push({ id: 'lettings-settings', href: '/settings/lettings', label: 'lettingsSettings', match: ['/settings/lettings'] });
  if (can('settings.manage') && hasMaintenance(can)) settings.push({ id: 'maintenance-settings', href: '/settings/maintenance', label: 'maintenanceSettings', match: ['/settings/maintenance'] });
  if (can('property.view')) settings.push({ id: 'storage', href: '/settings/storage', label: 'storage', match: ['/settings/storage'] });
  if (settings.length > 0) sections.push({ id: 'settings', label: 'settings', items: settings });
  return sections;
}

export interface QuickCreateItem {
  id: string;
  href: string;
  label: string;
}

/** "+ New" (SH-1): the common records, filtered by permission. */
export function buildQuickCreate(can: Can): QuickCreateItem[] {
  const items: QuickCreateItem[] = [];
  if (can('lead.create')) items.push({ id: 'lead', href: '/leads/new', label: 'createLead' });
  if (hasCrm(can) && can('contact.create')) items.push({ id: 'contact', href: '/contacts/new', label: 'createContact' });
  if (hasCrm(can)) items.push({ id: 'follow-up', href: '/follow-ups?compose=1', label: 'createFollowUp' });
  if (can('deal.create')) items.push({ id: 'deal', href: '/deals?compose=1', label: 'createDeal' });
  if (can('viewing.manage')) items.push({ id: 'viewing', href: '/calendar?book=1', label: 'createViewing' });
  if (can('lease.create')) items.push({ id: 'lease', href: '/leases/new', label: 'createLease' });
  if (can('maintenance.create') && hasMaintenance(can)) items.push({ id: 'work-order', href: '/work-orders/new', label: 'createWorkOrder' });
  if (can('payment.record')) items.push({ id: 'receipt', href: '/rent/receipts?compose=1', label: 'createReceipt' });
  if (can('property.create')) items.push({ id: 'property', href: '/properties/new', label: 'createProperty' });
  if (can('listing.create')) items.push({ id: 'listing', href: '/listings/new', label: 'createListing' });
  if (can('key.manage')) items.push({ id: 'key-set', href: '/keys/new', label: 'createKeySet' });
  return items;
}

export function isCurrent(item: NavItem, pathname: string, search: URLSearchParams | null = null): boolean {
  const onPath = item.match.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  if (!onPath) return false;
  const view = search?.get('view') ?? null;
  // A saved view is current only on its own query; the register itself only without one.
  if (item.query) return Object.entries(item.query).every(([key, value]) => search?.get(key) === value);
  if (item.id === 'contacts' && pathname === '/contacts') return view === null;
  if (item.id === 'work-orders' && pathname === '/work-orders') return search?.get('filter[queue]') !== 'awaiting_approval';
  return true;
}
