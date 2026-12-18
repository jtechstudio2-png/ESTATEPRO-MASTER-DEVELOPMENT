import { describe, expect, it } from 'vitest';

import { share } from '@/components/maintenance/dashboard';
import { durationParts } from '@/components/maintenance/labels';
import { fromUnit, toUnit } from '@/components/maintenance/settings';
import { workOrderQuery } from '@/components/maintenance/work-orders';
import { buildNavigation, buildQuickCreate, hasMaintenance, hasMaintenanceDashboard, hasMyJobs, isCurrent, landingPath } from '@/components/shell/navigation';
import type { Grant } from '@/lib/session-types';

/** Maintenance grants of the system roles (migration 0014), plus what the shell reads. */
const ROLES: Record<string, Record<string, Grant['scope']>> = {
  company_owner: { 'maintenance.view': 'all', 'maintenance.create': 'all', 'maintenance.update': 'all', 'maintenance.assign': 'all', 'maintenance.approve': 'all', 'maintenance.close': 'all', 'settings.manage': 'all', 'user.manage': 'all', 'property.view': 'all' },
  property_manager: { 'maintenance.view': 'office', 'maintenance.create': 'office', 'maintenance.update': 'office', 'maintenance.assign': 'office', 'maintenance.approve': 'office', 'maintenance.close': 'office', 'property.view': 'office', 'rent.view': 'office' },
  agent: { 'maintenance.view': 'own', 'maintenance.create': 'own', 'property.view': 'office', 'lead.view': 'own' },
  accountant: { 'maintenance.view': 'all', 'property.view': 'all', 'rent.view': 'all' },
  maintenance_staff: { 'maintenance.view': 'assigned', 'maintenance.update': 'assigned', 'property.view': 'assigned', 'inspection.view': 'assigned' },
  tenant: { 'maintenance.view': 'linked', 'maintenance.create': 'linked', 'property.view': 'linked' },
};

const can = (role: string) => (permission: string) => {
  const scope = ROLES[role]![permission];
  return scope ? { key: permission, scope, isSensitive: false } : undefined;
};
const ids = (role: string) => buildNavigation(can(role)).flatMap((section) => section.items.map((item) => item.id));

describe('maintenance navigation (SH-4)', () => {
  it('gives staff in scope the Maintenance section, and Maintenance Staff only My jobs', () => {
    expect(ids('company_owner')).toEqual(expect.arrayContaining(['my-jobs', 'work-orders', 'approvals', 'planned', 'suppliers', 'maintenance-settings']));
    expect(ids('property_manager')).toEqual(expect.arrayContaining(['my-jobs', 'work-orders', 'approvals', 'planned', 'suppliers']));
    expect(ids('property_manager')).not.toContain('maintenance-settings');
    // Agents see their own work orders; they are not assigned work.
    expect(ids('agent')).toEqual(expect.arrayContaining(['work-orders']));
    expect(ids('agent')).not.toContain('my-jobs');
    expect(ids('accountant')).toContain('work-orders');
    expect(ids('accountant')).not.toContain('my-jobs');
    const tech = ids('maintenance_staff');
    expect(tech).toContain('my-jobs');
    for (const id of ['work-orders', 'approvals', 'planned', 'suppliers']) expect(tech).not.toContain(id);
    for (const id of ['my-jobs', 'work-orders', 'approvals']) expect(ids('tenant')).not.toContain(id);
  });

  it('decides who works maintenance and who is assigned jobs by scope', () => {
    expect(hasMaintenance(can('property_manager'))).toBe(true);
    expect(hasMaintenance(can('maintenance_staff'))).toBe(false);
    expect(hasMaintenance(can('tenant'))).toBe(false);
    expect(hasMyJobs(can('maintenance_staff'))).toBe(true);
    expect(hasMyJobs(can('company_owner'))).toBe(true);
    expect(hasMyJobs(can('agent'))).toBe(false);
    expect(hasMyJobs(can('tenant'))).toBe(false);
  });

  it('offers the maintenance dashboard (MD-1) to staff with office or company scope only (M7)', () => {
    for (const role of ['company_owner', 'property_manager', 'accountant']) {
      expect(hasMaintenanceDashboard(can(role)), role).toBe(true);
      expect(ids(role), role).toContain('maintenance-dashboard');
    }
    for (const role of ['agent', 'maintenance_staff', 'tenant']) {
      expect(hasMaintenanceDashboard(can(role)), role).toBe(false);
      expect(ids(role), role).not.toContain('maintenance-dashboard');
    }
    // The property manager's start page stays the rent dashboard (RD-1); MD-1 is added to their home section.
    expect(landingPath(can('property_manager'))).toBe('/dashboards/rent');
  });

  it('starts Maintenance Staff on My jobs, with only My jobs on the phone bar', async () => {
    expect(landingPath(can('maintenance_staff'))).toBe('/my-jobs');
    expect(landingPath(can('company_owner'))).toBe('/dashboards/admin');
    const { bottomItems } = await import('@/components/shell/app-shell');
    const items = buildNavigation(can('maintenance_staff')).flatMap((section) => section.items);
    expect(bottomItems(items, '/my-jobs').map((item) => item.id)).toEqual(['my-jobs']);
  });

  it('offers "Report a problem" to staff who report maintenance', () => {
    expect(buildQuickCreate(can('property_manager')).map((item) => item.id)).toContain('work-order');
    expect(buildQuickCreate(can('maintenance_staff')).map((item) => item.id)).not.toContain('work-order');
    expect(buildQuickCreate(can('tenant')).map((item) => item.id)).not.toContain('work-order');
  });

  it('marks Approvals current on its queue and Work orders otherwise', () => {
    const items = buildNavigation(can('property_manager')).flatMap((section) => section.items);
    const workOrders = items.find((item) => item.id === 'work-orders')!;
    const approvals = items.find((item) => item.id === 'approvals')!;
    const queue = new URLSearchParams({ 'filter[queue]': 'awaiting_approval' });
    expect(isCurrent(approvals, '/work-orders', queue)).toBe(true);
    expect(isCurrent(workOrders, '/work-orders', queue)).toBe(false);
    expect(isCurrent(workOrders, '/work-orders', new URLSearchParams())).toBe(true);
    expect(isCurrent(approvals, '/work-orders', new URLSearchParams())).toBe(false);
    expect(isCurrent(workOrders, '/work-orders/123', new URLSearchParams())).toBe(true);
  });
});

describe('maintenance helpers', () => {
  it('shows SLA performance as a share of what was measured, nothing when nothing was', () => {
    expect(share(12, 15)).toEqual({ percent: 0.8, met: 12, measured: 15 });
    expect(share(0, 3)).toEqual({ percent: 0, met: 0, measured: 3 });
    expect(share(0, 0)).toBeNull();
  });

  it('words an SLA clock in the largest sensible unit, never zero', () => {
    expect(durationParts(0)).toEqual({ value: 1, unit: 'minute' });
    expect(durationParts(40)).toEqual({ value: 40, unit: 'minute' });
    expect(durationParts(-40)).toEqual({ value: 40, unit: 'minute' });
    expect(durationParts(90)).toEqual({ value: 2, unit: 'hour' });
    expect(durationParts(47 * 60)).toEqual({ value: 47, unit: 'hour' });
    expect(durationParts(3 * 1440)).toEqual({ value: 3, unit: 'day' });
  });

  it('shows SLA targets in whole days, hours or minutes and reads them back', () => {
    expect(toUnit(1440 * 14)).toEqual({ value: '14', unit: 'days' });
    expect(toUnit(120)).toEqual({ value: '2', unit: 'hours' });
    expect(toUnit(90)).toEqual({ value: '90', unit: 'minutes' });
    expect(fromUnit('2', 'hours')).toBe(120);
    expect(fromUnit('14', 'days')).toBe(20160);
    expect(fromUnit('0', 'hours')).toBeNull();
    expect(fromUnit('1.5', 'hours')).toBeNull();
    expect(fromUnit('', 'minutes')).toBeNull();
  });

  it('hides closed and cancelled work unless asked, and keeps a fixed record filter', () => {
    const get = (values: Record<string, string>) => (key: string) => values[key] ?? null;
    expect(workOrderQuery(get({})).toString()).toBe('filter%5Bopen%5D=true&sort=due');
    expect(workOrderQuery(get({ show: 'closed', sort: '-reportedAt' })).get('filter[open]')).toBe('false');
    expect(workOrderQuery(get({ show: 'all' })).has('filter[open]')).toBe(false);
    // A status or a queue chosen: shown as asked, whatever "show" says.
    expect(workOrderQuery(get({ 'filter[status]': 'closed' })).has('filter[open]')).toBe(false);
    expect(workOrderQuery(get({ 'filter[queue]': 'unassigned', q: 'tap' })).toString()).toBe('q=tap&filter%5Bqueue%5D=unassigned&sort=due');
    expect(workOrderQuery(get({}), { 'filter[propertyId]': 'p1' }).get('filter[propertyId]')).toBe('p1');
  });
});
