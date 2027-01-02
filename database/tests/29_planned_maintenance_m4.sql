-- =============================================================================
-- M4: planned-maintenance schedules (recurrence subset, place fixed, kept),
-- planned work orders once per schedule and due date (W8-S5), SLA breaches
-- recorded once at the due time (migration 0046). Rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;

SET LOCAL ROLE estatepro_app;
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);

RESET ROLE;
CREATE TEMP TABLE m4_sla AS SELECT id FROM sla_policies WHERE company_id IS NULL AND priority_code = 'planned';
GRANT SELECT, INSERT, UPDATE, DELETE ON pg_temp.m4_sla TO estatepro_app;
SET LOCAL ROLE estatepro_app;
GRANT SELECT ON m4_sla TO estatepro_app;

-- ------------------------------------------------- 1. schedules
SELECT test_expect_error($$INSERT INTO planned_maintenance (company_id, property_id, title, category_code, recurrence_rule, starts_on, next_due_on)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', 'Generator service', 'electrical', 'FREQ=DAILY;INTERVAL=1', '2027-01-01', '2027-01-01')$$,
  '23514', 'P8-D12: daily is not in the documented subset');
SELECT test_expect_error($$INSERT INTO planned_maintenance (company_id, property_id, title, category_code, recurrence_rule, starts_on, next_due_on)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', 'Generator service', 'electrical', 'FREQ=MONTHLY;INTERVAL=6;BYDAY=MO', '2027-01-01', '2027-01-01')$$,
  '23514', 'P8-D12: only a frequency and an interval');
SELECT test_expect_error($$INSERT INTO planned_maintenance (company_id, property_id, title, category_code, recurrence_rule, starts_on, next_due_on)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', 'Generator service', 'electrical', 'FREQ=MONTHLY;INTERVAL=0', '2027-01-01', '2027-01-01')$$,
  '23514', 'an interval of at least 1');
SELECT test_expect_error($$INSERT INTO planned_maintenance (company_id, property_id, title, category_code, recurrence_rule, starts_on, next_due_on, lead_time_days)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', 'Generator service', 'electrical', 'FREQ=MONTHLY;INTERVAL=6', '2027-01-01', '2027-01-01', 400)$$,
  '23514', 'a lead time of at most a year');
SELECT test_expect_error($$INSERT INTO planned_maintenance (company_id, property_id, title, category_code, recurrence_rule, starts_on, next_due_on)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', 'Generator service', 'electrical', 'FREQ=MONTHLY;INTERVAL=6', '2027-01-01', '2026-12-01')$$,
  '23514', 'the next due date is not before the first');
SELECT test_expect_error($$INSERT INTO planned_maintenance (company_id, property_id, unit_id, title, category_code, recurrence_rule, starts_on, next_due_on)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000002', 'a8000000-0000-0000-0000-000000000001', 'Boiler', 'plumbing', 'FREQ=YEARLY;INTERVAL=1', '2027-01-01', '2027-01-01')$$,
  '23514', 'the unit is of the schedule''s property');
INSERT INTO planned_maintenance (id, company_id, property_id, unit_id, title, category_code, recurrence_rule, starts_on, next_due_on, lead_time_days, created_by)
VALUES ('c4000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000001',
        'Gas safety check', 'plumbing', 'FREQ=YEARLY;INTERVAL=1', '2027-03-31', '2027-03-31', 30, 'a4000000-0000-0000-0000-000000000001'),
       ('c4000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', NULL,
        'Generator service', 'electrical', 'FREQ=MONTHLY;INTERVAL=6', '2027-01-31', '2027-01-31', 14, 'a4000000-0000-0000-0000-000000000001');
SELECT test_assert((SELECT priority_code = 'planned' FROM planned_maintenance WHERE id = 'c4000000-0000-0000-0000-000000000001'), 'planned priority by default');
SELECT test_expect_error($$UPDATE planned_maintenance SET unit_id = 'a8000000-0000-0000-0000-000000000002' WHERE id = 'c4000000-0000-0000-0000-000000000001'$$,
  '42501', 'the place of a schedule is fixed');
UPDATE planned_maintenance SET lead_time_days = 21, title = 'Annual gas safety check' WHERE id = 'c4000000-0000-0000-0000-000000000001';
SELECT test_expect_error($$DELETE FROM planned_maintenance WHERE id = 'c4000000-0000-0000-0000-000000000002'$$,
  '42501', 'a schedule is deactivated, not deleted');

-- ------------------------------------------------- 2. planned work orders (W8-S5)
SELECT test_expect_error($$INSERT INTO maintenance_requests (company_id, reference, property_id, unit_id, source, category_code, title, description, planned_maintenance_id)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'WO-M4-X', 'a7000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000001', 'planned', 'plumbing', 'x', 'x',
            'c4000000-0000-0000-0000-000000000001')$$,
  '23514', 'a planned work order names the due date it is for');
SELECT test_expect_error($$INSERT INTO maintenance_requests (company_id, reference, property_id, unit_id, source, category_code, title, description, planned_maintenance_id, planned_due_on)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'WO-M4-X', 'a7000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000002', 'planned', 'plumbing', 'x', 'x',
            'c4000000-0000-0000-0000-000000000001', '2027-03-31')$$,
  '23514', 'a planned work order is at its schedule''s place');
SELECT test_expect_error($$INSERT INTO maintenance_requests (company_id, reference, property_id, unit_id, source, reported_by_membership_id, category_code, title, description, planned_maintenance_id, planned_due_on)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'WO-M4-X', 'a7000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000001', 'staff', 'a4000000-0000-0000-0000-000000000001',
            'plumbing', 'x', 'x', 'c4000000-0000-0000-0000-000000000001', '2027-03-31')$$,
  '23514', 'only a planned source names a schedule');
INSERT INTO maintenance_requests (id, company_id, reference, property_id, unit_id, source, category_code, title, description, planned_maintenance_id, planned_due_on)
VALUES ('c4800000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'WO-M4-1', 'a7000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000001',
        'planned', 'plumbing', 'Annual gas safety check', 'Annual gas safety check', 'c4000000-0000-0000-0000-000000000001', '2027-03-31');
SELECT test_expect_error($$INSERT INTO maintenance_requests (company_id, reference, property_id, unit_id, source, category_code, title, description, planned_maintenance_id, planned_due_on)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'WO-M4-2', 'a7000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000001', 'planned', 'plumbing', 'x', 'x',
            'c4000000-0000-0000-0000-000000000001', '2027-03-31')$$,
  '23505', 'W8-S5: one work order per schedule and due date');
SELECT test_expect_error($$UPDATE maintenance_requests SET planned_due_on = '2028-03-31' WHERE id = 'c4800000-0000-0000-0000-000000000001'$$,
  '42501', 'a work order keeps the due date it was raised for');

-- ------------------------------------------------- 3. SLA breaches
-- Triaged with due times already in the past (as a clock that has run out).
UPDATE maintenance_requests SET sla_policy_id = (SELECT id FROM m4_sla), priority_code = 'planned', triaged_at = now() - interval '10 days',
       response_due_at = now() - interval '3 days', resolution_due_at = now() + interval '20 days'
 WHERE id = 'c4800000-0000-0000-0000-000000000001';
SELECT test_expect_error($$UPDATE maintenance_requests SET resolution_breached_at = resolution_due_at WHERE id = 'c4800000-0000-0000-0000-000000000001'$$,
  '23514', 'a due time still ahead is no breach');
SELECT test_expect_error($$UPDATE maintenance_requests SET response_breached_at = now() WHERE id = 'c4800000-0000-0000-0000-000000000001'$$,
  '23514', 'a breach is recorded at the due time it passed');
UPDATE maintenance_requests SET response_breached_at = response_due_at WHERE id = 'c4800000-0000-0000-0000-000000000001';
SELECT test_expect_error($$UPDATE maintenance_requests SET response_breached_at = NULL WHERE id = 'c4800000-0000-0000-0000-000000000001'$$,
  '42501', 'a recorded breach is kept');
UPDATE maintenance_requests SET response_due_at = now() + interval '1 day', resolution_due_at = now() + interval '30 days' WHERE id = 'c4800000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT response_breached_at IS NOT NULL FROM maintenance_requests WHERE id = 'c4800000-0000-0000-0000-000000000001'),
  'a later change of priority keeps the breach recorded');
-- A late response records its breach as it happens; an on-time one none.
INSERT INTO maintenance_requests (id, company_id, reference, property_id, source, reported_by_membership_id, category_code, title, description,
                                  sla_policy_id, priority_code, triaged_at, response_due_at, resolution_due_at)
VALUES ('c4800000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'WO-M4-3', 'a7000000-0000-0000-0000-000000000001', 'staff',
        'a4000000-0000-0000-0000-000000000001', 'plumbing', 'Late', 'Late', (SELECT id FROM m4_sla), 'planned', now() - interval '5 days', now() - interval '1 day', now() + interval '1 day'),
       ('c4800000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'WO-M4-4', 'a7000000-0000-0000-0000-000000000001', 'staff',
        'a4000000-0000-0000-0000-000000000001', 'plumbing', 'On time', 'On time', (SELECT id FROM m4_sla), 'planned', now(), now() + interval '1 day', now() + interval '2 days');
UPDATE maintenance_requests SET first_responded_at = now() WHERE id IN ('c4800000-0000-0000-0000-000000000002', 'c4800000-0000-0000-0000-000000000003');
SELECT test_assert((SELECT response_breached_at = response_due_at FROM maintenance_requests WHERE id = 'c4800000-0000-0000-0000-000000000002'),
  'a late response records its breach at the due time');
SELECT test_assert((SELECT response_breached_at IS NULL FROM maintenance_requests WHERE id = 'c4800000-0000-0000-0000-000000000003'),
  'an on-time response is no breach');
SELECT test_expect_error($$UPDATE maintenance_requests SET response_breached_at = response_due_at WHERE id = 'c4800000-0000-0000-0000-000000000003'$$,
  '23514', 'a response in time cannot be marked breached');
-- A late completion records the resolution breach.
UPDATE maintenance_requests SET resolution_due_at = now() - interval '1 hour', response_due_at = now() - interval '2 hours' WHERE id = 'c4800000-0000-0000-0000-000000000003';
INSERT INTO maintenance_assignments (company_id, request_id, assignee_membership_id)
VALUES ('a0000000-0000-0000-0000-000000000001', 'c4800000-0000-0000-0000-000000000003', 'a4000000-0000-0000-0000-000000000001');
UPDATE maintenance_requests SET status = 'assigned' WHERE id = 'c4800000-0000-0000-0000-000000000003';
UPDATE maintenance_requests SET status = 'in_progress' WHERE id = 'c4800000-0000-0000-0000-000000000003';
UPDATE maintenance_requests SET status = 'completed', completion_note = 'Done' WHERE id = 'c4800000-0000-0000-0000-000000000003';
SELECT test_assert((SELECT resolution_breached_at = resolution_due_at FROM maintenance_requests WHERE id = 'c4800000-0000-0000-0000-000000000003'),
  'a late completion records the resolution breach');

-- ------------------------------------------------- 4. isolation
SELECT set_config('app.company_id', 'b0000000-0000-0000-0000-000000000001', true);
SELECT test_assert((SELECT count(*) = 0 FROM planned_maintenance WHERE id IN ('c4000000-0000-0000-0000-000000000001', 'c4000000-0000-0000-0000-000000000002')),
  'company isolation: another company sees no schedules');

ROLLBACK;
