-- =============================================================================
-- P8-0: maintenance controls — lifecycle, append-only history, closing,
-- approval integrity, portal isolation, erasure (migration 0042). Rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;

-- Portal users (identity rows are written by the sign-in role, not the runtime role).
INSERT INTO users (id, email, display_name) VALUES
  ('e1000000-0000-0000-0000-000000000001', 'abena.p8@example.test', 'Abena Darko'),
  ('e1000000-0000-0000-0000-000000000002', 'kofi.p8@example.test',  'Kofi Owusu'),
  ('e1000000-0000-0000-0000-000000000003', 'kwesi.p8@example.test', 'Kwesi Appiah'),
  ('e1000000-0000-0000-0000-000000000004', 'ama.p8@example.test',   'Ama Boateng'),
  ('e1000000-0000-0000-0000-000000000005', 'efua.p8@example.test',  'Efua Sarpong');

SET LOCAL ROLE estatepro_app;
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);

-- ------------------------------------------------- fixtures
-- Osu Court (fixtures): Flat 1A let to Abena (LSE-2026-000001), owner Kofi.
-- Added: Flat 2B let to Kwesi; East Legon House owned by Ama; Efua guarantees
-- Abena's lease; Ekow reports by phone; Yaw is a sole-trader plumber; Kojo
-- Plumbing Ltd quotes.
INSERT INTO contacts (id, company_id, contact_type, display_name, organisation_name) VALUES
  ('e5000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'person', 'Kwesi Appiah (tenant 2B)', NULL),
  ('e5000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'person', 'Ama Boateng (landlord East Legon)', NULL),
  ('e5000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'person', 'Efua Sarpong (guarantor)', NULL),
  ('e5000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'person', 'Ekow Mensah (caller)', NULL),
  ('e5000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'person', 'Yaw Fixit (plumber)', NULL),
  ('e5000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000001', 'organisation', 'Kojo Plumbing Ltd', 'Kojo Plumbing Ltd');
INSERT INTO properties (id, company_id, reference, name, property_type_id, office_id, address_id, jurisdiction_code, timezone) VALUES
  ('e7000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'PRP-P8-1', 'East Legon House',
   (SELECT id FROM property_types WHERE code = 'apartment_building' AND company_id IS NULL),
   'a3000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'GH', 'Africa/Accra');
INSERT INTO units (id, company_id, property_id, reference, unit_label) VALUES
  ('e8000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'e7000000-0000-0000-0000-000000000001', 'UNT-P8-1', 'House');
INSERT INTO property_ownerships (company_id, property_id, owner_contact_id, effective_from) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'e7000000-0000-0000-0000-000000000001', 'e5000000-0000-0000-0000-000000000002', '2021-01-01');
INSERT INTO leases (id, company_id, reference, unit_id, jurisdiction_code, lease_type, status, start_date, end_date,
                    currency_code, rent_amount, rent_frequency, rent_due_day, signed_at) VALUES
  ('eb000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'LSE-P8-2B', 'a8000000-0000-0000-0000-000000000002',
   'GH', 'periodic', 'active', '2026-01-01', NULL, 'GHS', 3000, 'monthly', 1, '2025-12-01');
INSERT INTO lease_parties (company_id, lease_id, contact_id, party_role, is_primary) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'eb000000-0000-0000-0000-000000000001', 'e5000000-0000-0000-0000-000000000001', 'tenant', true),
  ('a0000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', 'e5000000-0000-0000-0000-000000000003', 'guarantor', false);
INSERT INTO company_memberships (id, company_id, user_id, role_id, membership_type, contact_id, status, mfa_required) VALUES
  ('e4000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000001',
   (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL), 'portal', 'a5000000-0000-0000-0000-000000000002', 'active', false),
  ('e4000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000002',
   (SELECT id FROM roles WHERE key = 'landlord' AND company_id IS NULL), 'portal', 'a5000000-0000-0000-0000-000000000001', 'active', true),
  ('e4000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000003',
   (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL), 'portal', 'e5000000-0000-0000-0000-000000000001', 'active', false),
  ('e4000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000004',
   (SELECT id FROM roles WHERE key = 'landlord' AND company_id IS NULL), 'portal', 'e5000000-0000-0000-0000-000000000002', 'active', true),
  ('e4000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000005',
   (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL), 'portal', 'e5000000-0000-0000-0000-000000000003', 'active', false);

-- A request: routine priority (platform default), due times as triage would store them.
RESET ROLE;
CREATE TEMP TABLE p8_sla AS SELECT id FROM sla_policies WHERE company_id IS NULL AND priority_code = 'routine';
GRANT SELECT, INSERT, UPDATE, DELETE ON pg_temp.p8_sla TO estatepro_app;
SET LOCAL ROLE estatepro_app;
GRANT SELECT ON p8_sla TO estatepro_app;

INSERT INTO maintenance_requests (id, company_id, reference, property_id, unit_id, lease_id, source, reported_by_contact_id,
                                  reported_by_membership_id, category_code, title, description, sla_policy_id, priority_code,
                                  access_instructions, tenant_availability, response_due_at, resolution_due_at)
SELECT v.id, 'a0000000-0000-0000-0000-000000000001', v.ref, v.prop, v.unit, v.lease, v.src, v.contact, v.member,
       'plumbing', v.title, v.descr, (SELECT id FROM p8_sla), 'routine', v.access, v.avail, now() + interval '3 days', now() + interval '14 days'
  FROM (VALUES
    -- R1: Abena's leak, reported in the tenant portal (staff insert here for the fixture)
    ('ed000000-0000-0000-0000-000000000001'::uuid, 'WO-P8-1', 'a7000000-0000-0000-0000-000000000001'::uuid, 'a8000000-0000-0000-0000-000000000001'::uuid,
     'ab000000-0000-0000-0000-000000000001'::uuid, 'tenant_portal', 'a5000000-0000-0000-0000-000000000002'::uuid, NULL::uuid,
     'Kitchen tap leaking', 'The kitchen tap drips all night.', 'Key with the caretaker', 'Weekday mornings'),
    -- R2: Kwesi's flat, phoned in by staff
    ('ed000000-0000-0000-0000-000000000002', 'WO-P8-2', 'a7000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000002',
     'eb000000-0000-0000-0000-000000000001', 'phone', NULL, 'a4000000-0000-0000-0000-000000000001',
     'Water heater not working', 'No hot water since Monday.', NULL, NULL),
    -- R3: East Legon House (Ama)
    ('ed000000-0000-0000-0000-000000000003', 'WO-P8-3', 'e7000000-0000-0000-0000-000000000001', 'e8000000-0000-0000-0000-000000000001',
     NULL, 'staff', NULL, 'a4000000-0000-0000-0000-000000000001',
     'Gate motor', 'The gate motor stalls.', NULL, NULL),
    -- R4: Osu Court common area, for the lifecycle
    ('ed000000-0000-0000-0000-000000000004', 'WO-P8-4', 'a7000000-0000-0000-0000-000000000001', NULL,
     NULL, 'staff', NULL, 'a4000000-0000-0000-0000-000000000001',
     'Stairwell light', 'Second-floor stairwell light is out.', NULL, NULL),
    -- R5: Ekow phoned about Flat 1A's balcony door
    ('ed000000-0000-0000-0000-000000000005', 'WO-P8-5', 'a7000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000001',
     NULL, 'phone', 'e5000000-0000-0000-0000-000000000004', NULL,
     'Balcony door', 'Ekow says the balcony door will not lock; call him on 024 555 0101.', 'Ring Ekow first', 'Evenings only')) AS v
    (id, ref, prop, unit, lease, src, contact, member, title, descr, access, avail);

-- ------------------------------------------------- 1. lifecycle (P8-D4, §12.4)
SELECT test_expect_error($$INSERT INTO maintenance_requests (company_id, reference, property_id, source, reported_by_membership_id, category_code,
    title, description, sla_policy_id, priority_code, status, response_due_at, resolution_due_at)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'WO-P8-X', 'a7000000-0000-0000-0000-000000000001', 'staff', 'a4000000-0000-0000-0000-000000000001',
    'plumbing', 'x', 'x', (SELECT id FROM p8_sla), 'routine', 'assigned', now(), now())$$,
  '23514', 'a request starts as reported');
SELECT test_assert((SELECT count(*) = 1 AND bool_and(from_status IS NULL AND to_status = 'reported' AND changed_by = 'a4000000-0000-0000-0000-000000000001')
    FROM maintenance_status_history WHERE request_id = 'ed000000-0000-0000-0000-000000000004'),
  'reporting writes the first history row, with the acting member');
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'completed' WHERE id = 'ed000000-0000-0000-0000-000000000004'$$,
  '23514', '§12.4: reported cannot jump to completed');
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'in_progress' WHERE id = 'ed000000-0000-0000-0000-000000000004'$$,
  '23514', '§12.4: reported cannot start without being assigned');
UPDATE maintenance_requests SET status = 'assigned' WHERE id = 'ed000000-0000-0000-0000-000000000004';
-- M3 (0045): work starts with someone assigned.
INSERT INTO maintenance_assignments (company_id, request_id, assignee_membership_id)
VALUES ('a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000004', 'a4000000-0000-0000-0000-000000000001');
UPDATE maintenance_requests SET status = 'in_progress' WHERE id = 'ed000000-0000-0000-0000-000000000004';
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'on_hold' WHERE id = 'ed000000-0000-0000-0000-000000000004'$$,
  '23514', 'on hold needs a reason (0009)');
UPDATE maintenance_requests SET status = 'on_hold', on_hold_reason = 'Waiting for the fitting' WHERE id = 'ed000000-0000-0000-0000-000000000004';
UPDATE maintenance_requests SET status = 'in_progress' WHERE id = 'ed000000-0000-0000-0000-000000000004';
SELECT test_assert((SELECT on_hold_reason IS NULL FROM maintenance_requests WHERE id = 'ed000000-0000-0000-0000-000000000004'),
  'leaving hold clears the hold reason (kept in the history note)');
UPDATE maintenance_requests SET status = 'completed', completed_at = '2001-01-01', completion_note = 'Replaced the washer' WHERE id = 'ed000000-0000-0000-0000-000000000004';
SELECT test_assert((SELECT completed_at > now() - interval '1 minute' FROM maintenance_requests WHERE id = 'ed000000-0000-0000-0000-000000000004'),
  'the database stamps completed_at (a supplied time is ignored)');
UPDATE maintenance_requests SET status = 'in_progress', reopen_reason = 'Still dripping' WHERE id = 'ed000000-0000-0000-0000-000000000004';
SELECT test_assert((SELECT completed_at IS NULL FROM maintenance_requests WHERE id = 'ed000000-0000-0000-0000-000000000004'),
  'P8-D4: "not fixed" reopens the job and clears completed_at');
UPDATE maintenance_requests SET status = 'completed', completion_note = 'Replaced the cartridge' WHERE id = 'ed000000-0000-0000-0000-000000000004';
SELECT test_assert(
  (SELECT array_agg(coalesce(from_status, '-') || '>' || to_status ORDER BY changed_at, id) FROM maintenance_status_history WHERE request_id = 'ed000000-0000-0000-0000-000000000004')
  = ARRAY['->reported', 'reported>assigned', 'assigned>in_progress', 'in_progress>on_hold', 'on_hold>in_progress', 'in_progress>completed', 'completed>in_progress', 'in_progress>completed'],
  'one history row for every status set, in order');
SELECT test_assert((SELECT note FROM maintenance_status_history WHERE request_id = 'ed000000-0000-0000-0000-000000000004' AND to_status = 'on_hold') = 'Waiting for the fitting',
  'the hold reason is kept in the history');
SELECT test_expect_error($$UPDATE maintenance_requests SET reference = 'WO-P8-99' WHERE id = 'ed000000-0000-0000-0000-000000000004'$$,
  '42501', 'the reference is fixed');
SELECT test_expect_error($$UPDATE maintenance_requests SET unit_id = 'a8000000-0000-0000-0000-000000000001' WHERE id = 'ed000000-0000-0000-0000-000000000004'$$,
  '42501', 'the place of a request is fixed');
SELECT test_expect_error($$DELETE FROM maintenance_requests WHERE id = 'ed000000-0000-0000-0000-000000000004'$$,
  '42501', 'a request is never deleted; it is cancelled');

-- ------------------------------------------------- 2. audit trail
SELECT test_expect_error($$INSERT INTO maintenance_status_history (company_id, request_id, from_status, to_status)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000004', 'completed', 'closed')$$,
  '42501', 'history is written by the lifecycle only');
SELECT test_expect_error($$UPDATE maintenance_status_history SET note = 'changed' WHERE request_id = 'ed000000-0000-0000-0000-000000000004'$$,
  '42501', 'history is append-only (update)');
SELECT test_expect_error($$DELETE FROM maintenance_status_history WHERE request_id = 'ed000000-0000-0000-0000-000000000004'$$,
  '42501', 'history is append-only (delete)');

INSERT INTO maintenance_updates (id, company_id, request_id, body, visibility, author_membership_id, author_contact_id) VALUES
  ('ee000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000002', 'Plumber booked', 'internal', 'a4000000-0000-0000-0000-000000000001', NULL),
  ('ee000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000002', 'Visit on Tuesday', 'tenant', 'a4000000-0000-0000-0000-000000000001', NULL),
  ('ee000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000002', 'Quote above your limit', 'landlord', 'a4000000-0000-0000-0000-000000000001', NULL),
  ('ee000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000002', 'Water off 10:00 to 12:00', 'all_parties', 'a4000000-0000-0000-0000-000000000001', NULL),
  ('ee000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000004', 'Bulb replaced', 'internal', 'a4000000-0000-0000-0000-000000000001', NULL),
  ('ee000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000005', 'Ekow called again about the lock', 'internal', NULL, 'e5000000-0000-0000-0000-000000000004');
UPDATE maintenance_updates SET body = 'Plumber booked for Tuesday' WHERE id = 'ee000000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT body = 'Plumber booked for Tuesday' FROM maintenance_updates WHERE id = 'ee000000-0000-0000-0000-000000000001'),
  'an update can be corrected while the request is open');
SELECT test_expect_error($$UPDATE maintenance_updates SET body = 'Bulb and fitting replaced' WHERE id = 'ee000000-0000-0000-0000-000000000005'$$,
  '42501', 'P8-0.1: an update of a completed request is not changed');
SELECT test_expect_error($$DELETE FROM maintenance_updates WHERE id = 'ee000000-0000-0000-0000-000000000005'$$,
  '42501', 'P8-0.1: nor deleted');
INSERT INTO maintenance_updates (company_id, request_id, body, visibility, author_membership_id)
VALUES ('a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000004', 'Correction: the fitting was replaced too', 'internal', 'a4000000-0000-0000-0000-000000000001');
SELECT test_assert((SELECT count(*) = 2 FROM maintenance_updates WHERE request_id = 'ed000000-0000-0000-0000-000000000004'),
  'a correction is a new update');

INSERT INTO maintenance_work_logs (id, company_id, request_id, labour_minutes, currency_code, cost, notes)
VALUES ('ef000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000004', 30, 'GHS', 80, 'LED bulb');
SELECT test_expect_error($$UPDATE maintenance_work_logs SET cost = 40 WHERE id = 'ef000000-0000-0000-0000-000000000001'$$,
  '42501', 'P8-0.1: recorded work is not changed once the request is completed');
INSERT INTO maintenance_work_logs (company_id, request_id, labour_minutes, currency_code, cost, notes)
VALUES ('a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000004', 15, 'GHS', 20, 'Fitting');
SELECT test_assert((SELECT count(*) = 2 FROM maintenance_work_logs WHERE request_id = 'ed000000-0000-0000-0000-000000000004'),
  'further work is added until the request is closed');

-- ------------------------------------------------- 3. closing (§7.3 step 7)
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'closed', cost_responsibility = 'landlord' WHERE id = 'ed000000-0000-0000-0000-000000000004'$$,
  '23514', 'closing needs the actual cost (or 0)');
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'closed', currency_code = 'GHS', actual_cost = 100 WHERE id = 'ed000000-0000-0000-0000-000000000004'$$,
  '23514', 'closing needs who pays');
UPDATE maintenance_requests SET status = 'closed', cost_responsibility = 'landlord', currency_code = 'GHS', actual_cost = 100
 WHERE id = 'ed000000-0000-0000-0000-000000000004';
SELECT test_assert((SELECT closed_at IS NOT NULL AND completed_at IS NOT NULL FROM maintenance_requests WHERE id = 'ed000000-0000-0000-0000-000000000004'),
  'the database stamps closed_at');
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'in_progress' WHERE id = 'ed000000-0000-0000-0000-000000000004'$$,
  '23514', 'P8-D4: closed is final (a new request links to the old one)');
SELECT test_expect_error($$UPDATE maintenance_requests SET actual_cost = 90 WHERE id = 'ed000000-0000-0000-0000-000000000004'$$,
  '42501', 'a closed request no longer changes');
SELECT test_expect_error($$INSERT INTO maintenance_work_logs (company_id, request_id, labour_minutes) VALUES ('a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000004', 5)$$,
  '42501', 'no work is recorded on a closed request');
INSERT INTO maintenance_requests (id, company_id, reference, property_id, source, reported_by_membership_id, category_code, title, description,
                                  sla_policy_id, priority_code, response_due_at, resolution_due_at, duplicate_of_id)
VALUES ('ed000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000001', 'WO-P8-6', 'a7000000-0000-0000-0000-000000000001', 'staff',
        'a4000000-0000-0000-0000-000000000001', 'electrical', 'Stairwell light again', 'Out again', (SELECT id FROM p8_sla), 'routine', now(), now(), NULL);
UPDATE maintenance_requests SET status = 'cancelled', cancelled_reason = 'Duplicate of WO-P8-4' WHERE id = 'ed000000-0000-0000-0000-000000000006';
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'reported' WHERE id = 'ed000000-0000-0000-0000-000000000006'$$,
  '23514', 'cancelled is final');
SELECT test_assert(app.maintenance_transition_allowed('closed', 'closed') AND NOT app.maintenance_transition_allowed('cancelled', 'assigned')
  AND app.maintenance_transition_allowed('awaiting_approval', 'assigned') AND NOT app.maintenance_transition_allowed('on_hold', 'completed'),
  'the transition table matches §12.4');

-- ------------------------------------------------- 4. quotes and approval (P8-D9)
UPDATE maintenance_requests SET status = 'assigned' WHERE id = 'ed000000-0000-0000-0000-000000000002';
INSERT INTO maintenance_quotes (id, company_id, request_id, supplier_contact_id, currency_code, amount, tax_amount, status)
VALUES ('ec000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000002',
        'e5000000-0000-0000-0000-000000000006', 'GHS', 2400, 0, 'submitted'),
       ('ec000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000002',
        'e5000000-0000-0000-0000-000000000006', 'GHS', 2900, 0, 'submitted');
UPDATE maintenance_quotes SET amount = 2300 WHERE id = 'ec000000-0000-0000-0000-000000000001';
UPDATE maintenance_quotes SET status = 'accepted' WHERE id = 'ec000000-0000-0000-0000-000000000001';
UPDATE maintenance_quotes SET status = 'rejected' WHERE id = 'ec000000-0000-0000-0000-000000000002';
SELECT test_expect_error($$UPDATE maintenance_quotes SET amount = 2000 WHERE id = 'ec000000-0000-0000-0000-000000000001'$$,
  '42501', 'P8-0.4: an accepted quote keeps its amount');
SELECT test_expect_error($$UPDATE maintenance_quotes SET currency_code = 'USD' WHERE id = 'ec000000-0000-0000-0000-000000000001'$$,
  '42501', 'P8-0.4: and its currency');
SELECT test_expect_error($$UPDATE maintenance_quotes SET status = 'submitted' WHERE id = 'ec000000-0000-0000-0000-000000000001'$$,
  '42501', 'an accepted quote can only be rejected');
SELECT test_expect_error($$DELETE FROM maintenance_quotes WHERE id = 'ec000000-0000-0000-0000-000000000001'$$,
  '42501', 'an accepted quote is kept');
SELECT test_expect_error($$UPDATE maintenance_quotes SET amount = 1 WHERE id = 'ec000000-0000-0000-0000-000000000002'$$,
  '42501', 'a rejected quote no longer changes');

-- M3 (0045): assigned first, so the start below is refused for the pending approval alone.
INSERT INTO maintenance_assignments (company_id, request_id, supplier_contact_id, scheduled_start, scheduled_end)
VALUES ('a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000002', 'e5000000-0000-0000-0000-000000000006', now() + interval '1 day', now() + interval '1 day 2 hours');
UPDATE maintenance_requests SET status = 'awaiting_approval', approval_status = 'pending', currency_code = 'GHS', estimated_cost = 2300
 WHERE id = 'ed000000-0000-0000-0000-000000000002';
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'in_progress' WHERE id = 'ed000000-0000-0000-0000-000000000002'$$,
  '23514', 'work cannot start while approval is pending');
SELECT test_expect_error($$UPDATE maintenance_requests SET approval_status = 'approved' WHERE id = 'ed000000-0000-0000-0000-000000000002'$$,
  '23514', 'an approval records who and when');
UPDATE maintenance_requests SET approval_status = 'approved', approved_at = now(), approved_by_contact_id = 'a5000000-0000-0000-0000-000000000001', status = 'assigned'
 WHERE id = 'ed000000-0000-0000-0000-000000000002';
SELECT test_expect_error($$UPDATE maintenance_requests SET approved_by_contact_id = 'e5000000-0000-0000-0000-000000000002' WHERE id = 'ed000000-0000-0000-0000-000000000002'$$,
  '42501', 'P8-0.4: a recorded approval is not rewritten');
SELECT test_expect_error($$UPDATE maintenance_requests SET approval_status = 'rejected' WHERE id = 'ed000000-0000-0000-0000-000000000002'$$,
  '23514', 'approved does not turn into rejected; a new round goes back to pending');
UPDATE maintenance_requests SET approval_status = 'pending', status = 'awaiting_approval' WHERE id = 'ed000000-0000-0000-0000-000000000002';
SELECT test_assert((SELECT approved_at IS NULL AND approved_by_contact_id IS NULL FROM maintenance_requests WHERE id = 'ed000000-0000-0000-0000-000000000002'),
  'a new approval round clears the previous decision (kept in the audit log)');
UPDATE maintenance_requests SET approval_status = 'approved', approved_at = now(), approved_by_contact_id = 'a5000000-0000-0000-0000-000000000001', status = 'assigned'
 WHERE id = 'ed000000-0000-0000-0000-000000000002';
INSERT INTO maintenance_work_logs (company_id, request_id, labour_minutes, notes)
VALUES ('a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000002', 60, 'Internal: heater element ordered');

-- ------------------------------------------------- 5. portal isolation (P8-D10)
-- Tenant Abena (Flat 1A)
SELECT set_config('app.user_id', 'e1000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000002', true);
SELECT test_assert((SELECT array_agg(reference ORDER BY reference) FROM maintenance_requests) = ARRAY['WO-P8-1'],
  'a tenant sees the requests on their lease and those they reported, nothing else (not Ekow''s call on the same flat)');
SELECT test_assert((SELECT count(*) = 0 FROM maintenance_quotes) AND (SELECT count(*) = 0 FROM maintenance_work_logs) AND (SELECT count(*) = 0 FROM planned_maintenance),
  'a tenant sees no quotes, work logs or planned maintenance');
INSERT INTO maintenance_requests (id, company_id, reference, property_id, unit_id, lease_id, source, reported_by_contact_id, category_code, title, description,
                                  sla_policy_id, priority_code, response_due_at, resolution_due_at)
VALUES ('ed000000-0000-0000-0000-000000000007', 'a0000000-0000-0000-0000-000000000001', 'WO-P8-7', 'a7000000-0000-0000-0000-000000000001',
        'a8000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', 'tenant_portal', 'a5000000-0000-0000-0000-000000000002',
        'electrical', 'Socket sparks', 'The socket by the window sparks.', (SELECT id FROM p8_sla), 'routine', now(), now());
SELECT test_assert((SELECT count(*) = 1 FROM maintenance_status_history WHERE request_id = 'ed000000-0000-0000-0000-000000000007'),
  'a tenant reports a problem on their own lease; the history row is written for them');
SELECT test_expect_error($$INSERT INTO maintenance_requests (company_id, reference, property_id, unit_id, lease_id, source, reported_by_contact_id, category_code, title, description,
    sla_policy_id, priority_code, response_due_at, resolution_due_at)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'WO-P8-8', 'a7000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000002',
    'eb000000-0000-0000-0000-000000000001', 'tenant_portal', 'a5000000-0000-0000-0000-000000000002', 'plumbing', 'x', 'x', (SELECT id FROM p8_sla), 'routine', now(), now())$$,
  '42501', 'a tenant cannot report on someone else''s lease');
SELECT test_expect_error($$INSERT INTO maintenance_requests (company_id, reference, property_id, unit_id, lease_id, source, reported_by_contact_id, category_code, title, description,
    sla_policy_id, priority_code, response_due_at, resolution_due_at)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'WO-P8-9', 'a7000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000001',
    'ab000000-0000-0000-0000-000000000001', 'phone', 'a5000000-0000-0000-0000-000000000002', 'plumbing', 'x', 'x', (SELECT id FROM p8_sla), 'routine', now(), now())$$,
  '42501', 'a portal report is marked as one (the source cannot be a staff channel)');
SELECT test_expect_error($$INSERT INTO maintenance_requests (company_id, reference, property_id, unit_id, lease_id, source, reported_by_contact_id, category_code, title, description,
    sla_policy_id, priority_code, response_due_at, resolution_due_at)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'WO-P8-10', 'a7000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000001',
    'ab000000-0000-0000-0000-000000000001', 'tenant_portal', 'e5000000-0000-0000-0000-000000000001', 'plumbing', 'x', 'x', (SELECT id FROM p8_sla), 'routine', now(), now())$$,
  '42501', 'a tenant reports in their own name only');
INSERT INTO maintenance_updates (company_id, request_id, body, visibility, author_contact_id)
VALUES ('a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000001', 'Still dripping', 'tenant', 'a5000000-0000-0000-0000-000000000002');
SELECT test_expect_error($$INSERT INTO maintenance_updates (company_id, request_id, body, visibility, author_contact_id)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000001', 'x', 'internal', 'a5000000-0000-0000-0000-000000000002')$$,
  '42501', 'a tenant cannot post an internal note');
SELECT test_expect_error($$INSERT INTO maintenance_updates (company_id, request_id, body, visibility, author_contact_id)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000001', 'x', 'landlord', 'a5000000-0000-0000-0000-000000000002')$$,
  '42501', 'a tenant cannot post to the landlord''s audience');
SELECT test_expect_error($$INSERT INTO maintenance_updates (company_id, request_id, body, visibility, author_contact_id)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000002', 'x', 'tenant', 'a5000000-0000-0000-0000-000000000002')$$,
  '42501', 'a tenant cannot post on a request they do not see');
SELECT test_expect_error($$INSERT INTO maintenance_assignments (company_id, request_id, supplier_contact_id)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000001', 'e5000000-0000-0000-0000-000000000006')$$,
  '42501', 'portal members never assign');
WITH u AS (UPDATE maintenance_requests SET title = 'Changed' WHERE id = 'ed000000-0000-0000-0000-000000000002' RETURNING 1)
SELECT test_assert(count(*) = 0, 'a tenant cannot change a request they do not see') FROM u;

-- Guarantor Efua (guarantees Abena's lease): no repair requests
SELECT set_config('app.user_id', 'e1000000-0000-0000-0000-000000000005', true);
SELECT set_config('app.contact_id', 'e5000000-0000-0000-0000-000000000003', true);
SELECT test_assert((SELECT count(*) = 0 FROM maintenance_requests), 'a guarantor sees no repair requests');

-- Tenant Kwesi (Flat 2B)
SELECT set_config('app.user_id', 'e1000000-0000-0000-0000-000000000003', true);
SELECT set_config('app.contact_id', 'e5000000-0000-0000-0000-000000000001', true);
SELECT test_assert((SELECT array_agg(reference) FROM maintenance_requests) = ARRAY['WO-P8-2'], 'a second tenant sees only their own flat''s request');
SELECT test_assert((SELECT array_agg(body ORDER BY body) FROM maintenance_updates) = ARRAY['Visit on Tuesday', 'Water off 10:00 to 12:00'],
  'a tenant sees the tenant and all-parties updates, never the internal or landlord ones');
SELECT test_assert((SELECT count(*) = 1 FROM maintenance_assignments) AND (SELECT count(*) = 0 FROM maintenance_quotes) AND (SELECT count(*) = 0 FROM maintenance_work_logs),
  'a tenant sees the scheduled visit, not quotes or work logs');
SELECT test_assert((SELECT count(*) > 0 FROM maintenance_status_history) AND (SELECT bool_and(request_id = 'ed000000-0000-0000-0000-000000000002') FROM maintenance_status_history),
  'a tenant sees the status history of their request only');

-- Landlord Kofi (Osu Court: Flat 1A, Flat 2B, common areas)
SELECT set_config('app.user_id', 'e1000000-0000-0000-0000-000000000002', true);
SELECT set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000001', true);
SELECT test_assert((SELECT array_agg(reference ORDER BY reference) FROM maintenance_requests)
  = ARRAY['WO-P8-1', 'WO-P8-2', 'WO-P8-4', 'WO-P8-5', 'WO-P8-6', 'WO-P8-7'],
  'a landlord sees the requests on the units and common areas they own, not another landlord''s');
SELECT test_assert((SELECT array_agg(body ORDER BY body) FROM maintenance_updates WHERE request_id = 'ed000000-0000-0000-0000-000000000002')
  = ARRAY['Quote above your limit', 'Water off 10:00 to 12:00'], 'a landlord sees the landlord and all-parties updates');
SELECT test_assert((SELECT count(*) = 2 FROM maintenance_quotes), 'a landlord sees the quotes of their requests (for approval)');
WITH u AS (UPDATE maintenance_quotes SET notes = 'x' WHERE id = 'ec000000-0000-0000-0000-000000000001' RETURNING 1)
SELECT test_assert(count(*) = 0, 'a landlord never edits a quote (no row is writable to them)') FROM u;
SELECT test_expect_error($$INSERT INTO maintenance_quotes (company_id, request_id, supplier_contact_id, currency_code, amount)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000002', 'e5000000-0000-0000-0000-000000000006', 'GHS', 1)$$,
  '42501', 'nor adds one');
UPDATE maintenance_requests SET approval_status = 'pending', status = 'awaiting_approval' WHERE id = 'ed000000-0000-0000-0000-000000000002';
UPDATE maintenance_requests SET approval_status = 'approved', approved_at = now(), approved_by_contact_id = 'a5000000-0000-0000-0000-000000000001', status = 'assigned'
 WHERE id = 'ed000000-0000-0000-0000-000000000002';
SELECT test_assert((SELECT approval_status = 'approved' FROM maintenance_requests WHERE id = 'ed000000-0000-0000-0000-000000000002'),
  'a landlord records their approval on a request they see');

-- Landlord Ama (East Legon House)
SELECT set_config('app.user_id', 'e1000000-0000-0000-0000-000000000004', true);
SELECT set_config('app.contact_id', 'e5000000-0000-0000-0000-000000000002', true);
SELECT test_assert((SELECT array_agg(reference) FROM maintenance_requests) = ARRAY['WO-P8-3'], 'a second landlord sees only their property''s request');
SELECT test_assert((SELECT count(*) = 0 FROM maintenance_quotes) AND (SELECT count(*) = 0 FROM maintenance_updates), 'and none of the others'' quotes or updates');

-- A portal member without a contact in context sees nothing (fail closed, as L5)
SELECT set_config('app.contact_id', '', true);
SELECT test_assert((SELECT count(*) = 0 FROM maintenance_requests), 'a portal request without its contact sees no requests');

-- Another company sees nothing of company A
SELECT set_config('app.company_id', 'b0000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.user_id', 'b1000000-0000-0000-0000-000000000001', true);
SELECT test_assert((SELECT count(*) = 0 FROM maintenance_requests) AND (SELECT count(*) = 0 FROM maintenance_status_history),
  'company isolation: another company sees no requests or history');

-- ------------------------------------------------- 6. erasure (ADR-009, P8-D13)
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);
SELECT test_assert(app.contact_erasure_blockers('e5000000-0000-0000-0000-000000000004') = ARRAY['open_maintenance'],
  'P8-D13: a person with an open request they reported is not erased');
SELECT test_assert(app.contact_erasure_blockers('e5000000-0000-0000-0000-000000000005') = '{}'::text[], 'a supplier without active work may be erased');
INSERT INTO maintenance_assignments (id, company_id, request_id, supplier_contact_id)
VALUES ('ea000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'ed000000-0000-0000-0000-000000000003', 'e5000000-0000-0000-0000-000000000005');
SELECT test_assert(app.contact_erasure_blockers('e5000000-0000-0000-0000-000000000005') = ARRAY['open_maintenance'],
  'P8-D13: a sole trader with an active assignment is not erased');
UPDATE maintenance_assignments SET status = 'completed', ended_at = now() WHERE id = 'ea000000-0000-0000-0000-000000000001';
SELECT test_assert(app.contact_erasure_blockers('e5000000-0000-0000-0000-000000000005') = '{}'::text[], 'once the assignment ends, the erasure may run');
SELECT test_assert('live_lease' = ANY (app.contact_erasure_blockers('a5000000-0000-0000-0000-000000000002'))
  AND 'open_maintenance' = ANY (app.contact_erasure_blockers('a5000000-0000-0000-0000-000000000002')),
  'the maintenance blocker is added to the ADR-009 blockers, which still apply');
SELECT test_expect_error($$SELECT app.erase_contact('e5000000-0000-0000-0000-000000000004')$$,
  '23514', 'the erasure refuses while the request is open');
UPDATE maintenance_requests SET status = 'cancelled', cancelled_reason = 'Fixed by the caretaker' WHERE id = 'ed000000-0000-0000-0000-000000000005';
SELECT test_expect_error($$UPDATE maintenance_requests SET description = '[Erased]' WHERE id = 'ed000000-0000-0000-0000-000000000005'$$,
  '42501', 'outside an erasure a cancelled request does not change');
SELECT test_expect_error($$SELECT app.erase_contact_maintenance('a0000000-0000-0000-0000-000000000001', ARRAY['e5000000-0000-0000-0000-000000000004']::uuid[])$$,
  '42501', 'the maintenance erasure runs inside an erasure only');
SELECT test_assert((SELECT (app.erase_contact('e5000000-0000-0000-0000-000000000004') ->> 'maintenance_requests')::int = 1),
  'ADR-009: the erasure reports the maintenance requests it blanked');
SELECT test_assert(
  (SELECT description = '[Erased]' AND access_instructions IS NULL AND tenant_availability IS NULL
          AND title = 'Balcony door' AND category_code = 'plumbing' AND status = 'cancelled' AND reported_by_contact_id = 'e5000000-0000-0000-0000-000000000004'
     FROM maintenance_requests WHERE id = 'ed000000-0000-0000-0000-000000000005'),
  'P8-D13: the reporter''s words go; the facts of the job stay as a property record');
SELECT test_assert((SELECT body = '[Erased]' FROM maintenance_updates WHERE id = 'ee000000-0000-0000-0000-000000000006'),
  'P8-D13: updates the person wrote are blanked');
SELECT test_assert((SELECT count(*) = 2 FROM maintenance_status_history WHERE request_id = 'ed000000-0000-0000-0000-000000000005'),
  'the history of the job is kept');
SELECT test_assert((SELECT description = 'The kitchen tap drips all night.' FROM maintenance_requests WHERE id = 'ed000000-0000-0000-0000-000000000001'),
  'other people''s requests are untouched');

-- ------------------------------------------------- catalogue
SELECT test_assert((SELECT bool_and(relrowsecurity) FROM pg_class WHERE relname IN ('maintenance_requests', 'maintenance_updates', 'maintenance_status_history',
    'maintenance_assignments', 'maintenance_quotes', 'maintenance_work_logs', 'planned_maintenance')),
  'row-level security stays enabled on every maintenance table');
SELECT test_assert(NOT has_table_privilege('estatepro_app', 'maintenance_status_history', 'INSERT')
  AND NOT has_table_privilege('estatepro_app', 'maintenance_status_history', 'UPDATE')
  AND NOT has_table_privilege('estatepro_app', 'maintenance_status_history', 'DELETE'),
  'the runtime role cannot write the history directly');

ROLLBACK;
