-- =============================================================================
-- M1: work orders — triage and the SLA clock, cancelling with a reason, due
-- times on the clock and in working hours, "Under maintenance" linked to its
-- work order (migration 0043). Rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;

SET LOCAL ROLE estatepro_app;
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);

RESET ROLE;
CREATE TEMP TABLE m1_sla AS SELECT priority_code, id FROM sla_policies WHERE company_id IS NULL;
GRANT SELECT, INSERT, UPDATE, DELETE ON pg_temp.m1_sla TO estatepro_app;
SET LOCAL ROLE estatepro_app;
GRANT SELECT ON m1_sla TO estatepro_app;

-- A reported request: no priority yet (§7.3: the clock starts at triage).
INSERT INTO maintenance_requests (id, company_id, reference, property_id, unit_id, source, reported_by_membership_id, category_code, title, description)
VALUES ('d6000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'WO-M1-1', 'a7000000-0000-0000-0000-000000000001',
        'a8000000-0000-0000-0000-000000000002', 'phone', 'a4000000-0000-0000-0000-000000000001', 'plumbing', 'Tap', 'Kitchen tap leaking'),
       ('d6000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'WO-M1-2', 'a7000000-0000-0000-0000-000000000001',
        'a8000000-0000-0000-0000-000000000002', 'staff', 'a4000000-0000-0000-0000-000000000001', 'plumbing', 'Tap again', 'Same tap');
SELECT test_assert((SELECT sla_policy_id IS NULL AND priority_code IS NULL AND response_due_at IS NULL AND triaged_at IS NULL
    FROM maintenance_requests WHERE id = 'd6000000-0000-0000-0000-000000000001'),
  'M1 (§7.3 step 2): a request is reported without a priority or due times');

-- ------------------------------------------------- 1. triage
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'assigned' WHERE id = 'd6000000-0000-0000-0000-000000000001'$$,
  '23514', 'a request is triaged before it is assigned');
SELECT test_expect_error($$UPDATE maintenance_requests SET sla_policy_id = (SELECT id FROM m1_sla WHERE priority_code = 'urgent'), priority_code = 'urgent'
    WHERE id = 'd6000000-0000-0000-0000-000000000001'$$,
  '23514', 'priority, policy and both due times are set together');
SELECT test_expect_error($$UPDATE maintenance_requests SET triaged_at = now() WHERE id = 'd6000000-0000-0000-0000-000000000001'$$,
  '23514', 'a triage time needs the priority it set');
UPDATE maintenance_requests
   SET sla_policy_id = (SELECT id FROM m1_sla WHERE priority_code = 'urgent'), priority_code = 'urgent',
       response_due_at = '2026-12-15 09:00+00', resolution_due_at = '2026-12-17 09:00+00',
       triaged_at = '2026-12-14 09:00+00', triaged_by = 'a4000000-0000-0000-0000-000000000001'
 WHERE id = 'd6000000-0000-0000-0000-000000000001';
SELECT test_expect_error($$UPDATE maintenance_requests SET triaged_at = now() WHERE id = 'd6000000-0000-0000-0000-000000000001'$$,
  '42501', 'the first triage is fixed (a change of priority keeps the clock''s start)');
UPDATE maintenance_requests
   SET sla_policy_id = (SELECT id FROM m1_sla WHERE priority_code = 'emergency'), priority_code = 'emergency',
       response_due_at = '2026-12-14 11:00+00', resolution_due_at = '2026-12-15 09:00+00'
 WHERE id = 'd6000000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT priority_code = 'emergency' AND triaged_at = '2026-12-14 09:00+00' FROM maintenance_requests WHERE id = 'd6000000-0000-0000-0000-000000000001'),
  'a request is re-prioritised from its first triage');
UPDATE maintenance_requests SET status = 'assigned' WHERE id = 'd6000000-0000-0000-0000-000000000001';

-- ------------------------------------------------- 2. cancelling
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'cancelled' WHERE id = 'd6000000-0000-0000-0000-000000000002'$$,
  '23514', 'cancelling needs a reason');
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'cancelled', cancelled_reason = '   ' WHERE id = 'd6000000-0000-0000-0000-000000000002'$$,
  '23514', 'a blank reason is no reason');
UPDATE maintenance_requests SET status = 'cancelled', cancelled_reason = 'Duplicate of WO-M1-1', duplicate_of_id = 'd6000000-0000-0000-0000-000000000001'
 WHERE id = 'd6000000-0000-0000-0000-000000000002';
SELECT test_assert((SELECT note = 'Duplicate of WO-M1-1' FROM maintenance_status_history WHERE request_id = 'd6000000-0000-0000-0000-000000000002' AND to_status = 'cancelled'),
  'the reason is kept in the status history');
SELECT test_assert((SELECT sla_policy_id IS NULL FROM maintenance_requests WHERE id = 'd6000000-0000-0000-0000-000000000002'),
  'a request cancelled before triage never had a priority');

-- ------------------------------------------------- 3. due times (P8-D5, P8-D6)
-- On the clock
SELECT test_assert(app.maintenance_due_at('2026-12-14 09:00+00', 120, false, 'Africa/Accra', NULL) = '2026-12-14 11:00+00',
  'on the clock: two hours later');
SELECT test_assert(app.maintenance_due_at('2026-12-14 09:00+00', 120, true, 'Africa/Accra', NULL) = '2026-12-14 11:00+00',
  'P8-D6: business hours with no working hours set run on the clock');
SELECT test_assert(app.maintenance_due_at('2026-12-14 09:00+00', 120, true, 'Africa/Accra', '{"mon": null}') = '2026-12-14 11:00+00',
  'working hours with no open day run on the clock');
-- Working hours: Accra (UTC+0), Mon–Fri 08:00–17:00, Sat 09:00–13:00
RESET ROLE;
CREATE TEMP TABLE m1_hours AS SELECT '{"mon": {"start": "08:00", "end": "17:00"}, "tue": {"start": "08:00", "end": "17:00"},
  "wed": {"start": "08:00", "end": "17:00"}, "thu": {"start": "08:00", "end": "17:00"}, "fri": {"start": "08:00", "end": "17:00"},
  "sat": {"start": "09:00", "end": "13:00"}, "sun": null}'::jsonb AS hours;
GRANT SELECT, INSERT, UPDATE, DELETE ON pg_temp.m1_hours TO estatepro_app;
SET LOCAL ROLE estatepro_app;
GRANT SELECT ON m1_hours TO estatepro_app;
SELECT test_assert(app.maintenance_due_at('2026-12-14 10:00+00', 180, true, 'Africa/Accra', (SELECT hours FROM m1_hours)) = '2026-12-14 13:00+00',
  'within one working day');
SELECT test_assert(app.maintenance_due_at('2026-12-14 16:00+00', 120, true, 'Africa/Accra', (SELECT hours FROM m1_hours)) = '2026-12-15 09:00+00',
  'the remainder runs into the next working morning');
SELECT test_assert(app.maintenance_due_at('2026-12-14 19:30+00', 60, true, 'Africa/Accra', (SELECT hours FROM m1_hours)) = '2026-12-15 09:00+00',
  'reported after hours: the clock starts at the next opening');
SELECT test_assert(app.maintenance_due_at('2026-12-19 12:00+00', 120, true, 'Africa/Accra', (SELECT hours FROM m1_hours)) = '2026-12-21 09:00+00',
  'Saturday''s short day, closed Sunday, then Monday');
SELECT test_assert(app.maintenance_due_at('2026-12-24 16:00+00', 120, true, 'Africa/Accra', (SELECT hours FROM m1_hours), ARRAY['2026-12-25', '2026-12-26']::date[]) = '2026-12-28 09:00+00',
  'closed dates are skipped (company holidays)');
SELECT test_assert(app.maintenance_due_at('2026-12-14 10:00+00', 4320, true, 'Africa/Accra', (SELECT hours FROM m1_hours)) = '2026-12-23 15:00+00',
  'a routine 72 working hours: 7 h Monday, 9 h a weekday to Friday, 4 h Saturday, 18 h the next Monday and Tuesday, 7 h Wednesday');
-- Doha (UTC+3), Sun–Thu 08:00–16:00
SELECT test_assert(app.maintenance_due_at('2026-12-17 12:00+00', 120, true, 'Asia/Qatar',
    '{"sun": {"start": "08:00", "end": "16:00"}, "mon": {"start": "08:00", "end": "16:00"}, "tue": {"start": "08:00", "end": "16:00"}, "wed": {"start": "08:00", "end": "16:00"}, "thu": {"start": "08:00", "end": "16:00"}}')
  = '2026-12-20 06:00+00',
  'the property''s time zone and week: Thursday 15:00 Doha leaves one hour, closed Friday and Saturday, due Sunday 09:00 Doha');
-- London across the clock change (Europe/London, 09:00–17:00 every day)
SELECT test_assert(app.maintenance_due_at('2027-03-27 16:00+00', 120, true, 'Europe/London',
    '{"mon": {"start": "09:00", "end": "17:00"}, "tue": {"start": "09:00", "end": "17:00"}, "wed": {"start": "09:00", "end": "17:00"}, "thu": {"start": "09:00", "end": "17:00"}, "fri": {"start": "09:00", "end": "17:00"}, "sat": {"start": "09:00", "end": "17:00"}, "sun": {"start": "09:00", "end": "17:00"}}')
  = '2027-03-28 09:00+00',
  'summer time: Saturday 16:00 GMT leaves one hour; Sunday opens 09:00 BST (08:00 UTC), due 10:00 BST');
SELECT test_expect_error($$SELECT app.maintenance_due_at(now(), -5, false, 'UTC', NULL)$$, '23514', 'minutes are never negative');

-- ------------------------------------------------- 4. "Under maintenance" names its work order (W8-S4)
SELECT test_expect_error($$UPDATE units SET availability_request_id = 'd6000000-0000-0000-0000-000000000001' WHERE id = 'a8000000-0000-0000-0000-000000000002'$$,
  '23514', 'only a unit under maintenance names a work order');
UPDATE units SET availability = 'under_maintenance', availability_request_id = 'd6000000-0000-0000-0000-000000000001' WHERE id = 'a8000000-0000-0000-0000-000000000002';
SELECT test_assert((SELECT availability_request_id = 'd6000000-0000-0000-0000-000000000001' FROM units WHERE id = 'a8000000-0000-0000-0000-000000000002'),
  'P8-D14: Flat 2B is under maintenance for WO-M1-1');
SELECT test_expect_error($$UPDATE units SET availability = 'under_maintenance', availability_request_id = 'd6000000-0000-0000-0000-000000000001' WHERE id = 'a8000000-0000-0000-0000-000000000001'$$,
  '23514', 'a unit names only a work order on that unit');
UPDATE units SET availability_request_id = NULL WHERE id = 'a8000000-0000-0000-0000-000000000002';
SELECT test_expect_error($$UPDATE units SET availability_request_id = 'd6000000-0000-0000-0000-000000000002' WHERE id = 'a8000000-0000-0000-0000-000000000002'$$,
  '23514', 'a unit names only an open work order (not a cancelled one)');
UPDATE units SET availability_request_id = 'd6000000-0000-0000-0000-000000000001' WHERE id = 'a8000000-0000-0000-0000-000000000002';
SELECT test_expect_error($$UPDATE units SET availability = 'available' WHERE id = 'a8000000-0000-0000-0000-000000000002'$$,
  '23514', 'making the unit available clears the link in the same change');
UPDATE units SET availability = 'available', availability_request_id = NULL WHERE id = 'a8000000-0000-0000-0000-000000000002';
SELECT test_assert((SELECT availability = 'available' AND availability_request_id IS NULL FROM units WHERE id = 'a8000000-0000-0000-0000-000000000002'),
  'a person makes the unit available again');

-- Another company sees none of it
SELECT set_config('app.company_id', 'b0000000-0000-0000-0000-000000000001', true);
SELECT test_assert((SELECT count(*) = 0 FROM maintenance_requests WHERE reference LIKE 'WO-M1-%'), 'company isolation');

ROLLBACK;
