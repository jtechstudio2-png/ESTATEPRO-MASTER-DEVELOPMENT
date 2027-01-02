-- =============================================================================
-- M2: assignments (start active on triaged work, end once, never change after),
-- supplier insurance overrides, landlord decisions with reason and evidence,
-- documents of work orders and suppliers, erasure of the landlord's reason
-- (migration 0044). Rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;

SET LOCAL ROLE estatepro_app;
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);

RESET ROLE;
CREATE TEMP TABLE m2_sla AS SELECT id FROM sla_policies WHERE company_id IS NULL AND priority_code = 'urgent';
GRANT SELECT, INSERT, UPDATE, DELETE ON pg_temp.m2_sla TO estatepro_app;
SET LOCAL ROLE estatepro_app;
GRANT SELECT ON m2_sla TO estatepro_app;

INSERT INTO contacts (id, company_id, contact_type, display_name, organisation_name) VALUES
  ('d7000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'organisation', 'CoolAir Ltd', 'CoolAir Ltd'),
  ('d7000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'person', 'Esi Landlady', NULL);
INSERT INTO maintenance_requests (id, company_id, reference, property_id, unit_id, source, reported_by_membership_id, category_code, title, description)
VALUES ('d8000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'WO-M2-1', 'a7000000-0000-0000-0000-000000000001',
        'a8000000-0000-0000-0000-000000000001', 'staff', 'a4000000-0000-0000-0000-000000000001', 'air_conditioning', 'AC', 'AC blows warm'),
       ('d8000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'WO-M2-2', 'a7000000-0000-0000-0000-000000000001',
        'a8000000-0000-0000-0000-000000000002', 'staff', 'a4000000-0000-0000-0000-000000000001', 'plumbing', 'Tap', 'Tap drips');

-- ------------------------------------------------- 1. assignments
SELECT test_expect_error($$INSERT INTO maintenance_assignments (company_id, request_id, supplier_contact_id)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'd8000000-0000-0000-0000-000000000001', 'd7000000-0000-0000-0000-000000000001')$$,
  '23514', 'work is assigned only once the request is triaged');
UPDATE maintenance_requests SET sla_policy_id = (SELECT id FROM m2_sla), priority_code = 'urgent', response_due_at = now() + interval '1 day',
       resolution_due_at = now() + interval '3 days', triaged_at = now()
 WHERE id IN ('d8000000-0000-0000-0000-000000000001', 'd8000000-0000-0000-0000-000000000002');
SELECT test_expect_error($$INSERT INTO maintenance_assignments (company_id, request_id, supplier_contact_id, status)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'd8000000-0000-0000-0000-000000000001', 'd7000000-0000-0000-0000-000000000001', 'completed')$$,
  '23514', 'an assignment starts active');
SELECT test_expect_error($$INSERT INTO maintenance_assignments (company_id, request_id, assignee_membership_id, insurance_override_reason, insurance_override_by)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'd8000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000002', 'x', 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'W8-S6: an insurance override is for a supplier');
SELECT test_expect_error($$INSERT INTO maintenance_assignments (company_id, request_id, supplier_contact_id, insurance_override_reason)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'd8000000-0000-0000-0000-000000000001', 'd7000000-0000-0000-0000-000000000001', 'Urgent and no other supplier')$$,
  '23514', 'W8-S6: an override names who allowed it');
INSERT INTO maintenance_assignments (id, company_id, request_id, supplier_contact_id, insurance_override_reason, insurance_override_by, scheduled_start, scheduled_end)
VALUES ('d9000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'd8000000-0000-0000-0000-000000000001', 'd7000000-0000-0000-0000-000000000001',
        'Urgent and no other supplier', 'a4000000-0000-0000-0000-000000000001', now() + interval '1 day', now() + interval '1 day 2 hours');
SELECT test_expect_error($$INSERT INTO maintenance_assignments (company_id, request_id, assignee_membership_id)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'd8000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000002')$$,
  '23505', 'one active assignment per request (0009)');
UPDATE maintenance_assignments SET scheduled_start = now() + interval '2 days', scheduled_end = now() + interval '2 days 2 hours' WHERE id = 'd9000000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT scheduled_start > now() + interval '1 day 12 hours' FROM maintenance_assignments WHERE id = 'd9000000-0000-0000-0000-000000000001'),
  'the visit of an active assignment can be rescheduled');
SELECT test_expect_error($$UPDATE maintenance_assignments SET supplier_contact_id = 'd7000000-0000-0000-0000-000000000002' WHERE id = 'd9000000-0000-0000-0000-000000000001'$$,
  '42501', 'who is assigned is fixed; reassign instead');
SELECT test_expect_error($$UPDATE maintenance_assignments SET insurance_override_reason = 'changed' WHERE id = 'd9000000-0000-0000-0000-000000000001'$$,
  '42501', 'the override reason is fixed');
UPDATE maintenance_assignments SET status = 'reassigned' WHERE id = 'd9000000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT ended_at IS NOT NULL FROM maintenance_assignments WHERE id = 'd9000000-0000-0000-0000-000000000001'),
  'ending an assignment stamps its end');
SELECT test_expect_error($$UPDATE maintenance_assignments SET status = 'active', ended_at = NULL WHERE id = 'd9000000-0000-0000-0000-000000000001'$$,
  '42501', 'an ended assignment never changes again');
SELECT test_expect_error($$DELETE FROM maintenance_assignments WHERE id = 'd9000000-0000-0000-0000-000000000001'$$,
  '42501', 'assignments are ended, not deleted');
INSERT INTO maintenance_assignments (id, company_id, request_id, assignee_membership_id)
VALUES ('d9000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'd8000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000002');
SELECT test_assert((SELECT count(*) = 2 FROM maintenance_assignments WHERE request_id = 'd8000000-0000-0000-0000-000000000001'),
  'the assignment trail keeps who had the job before');
UPDATE maintenance_requests SET status = 'assigned' WHERE id = 'd8000000-0000-0000-0000-000000000001';

-- ------------------------------------------------- 3. landlord decisions (W8-S2)
-- Evidence: a document of this work order.
INSERT INTO documents (id, company_id, title, document_type_code, category) VALUES
  ('da000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Approval email', 'approval_evidence', 'other'),
  ('da000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'Other job email', 'approval_evidence', 'other');
INSERT INTO document_links (company_id, document_id, entity_type, entity_id) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'da000000-0000-0000-0000-000000000001', 'maintenance_request', 'd8000000-0000-0000-0000-000000000001'),
  ('a0000000-0000-0000-0000-000000000001', 'da000000-0000-0000-0000-000000000002', 'maintenance_request', 'd8000000-0000-0000-0000-000000000002');
UPDATE maintenance_requests SET approval_amount = 2300, approval_currency_code = 'GHS' WHERE id = 'd8000000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT approval_amount IS NULL FROM maintenance_requests WHERE id = 'd8000000-0000-0000-0000-000000000001'),
  'without a round no amount is kept');
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'awaiting_approval', approval_status = 'pending', approval_amount = 2300
    WHERE id = 'd8000000-0000-0000-0000-000000000001'$$,
  '23514', 'the amount asked and its currency go together');
UPDATE maintenance_requests SET status = 'awaiting_approval', approval_status = 'pending', approval_amount = 2300, approval_currency_code = 'GHS'
 WHERE id = 'd8000000-0000-0000-0000-000000000001';
SELECT test_expect_error($$UPDATE maintenance_requests SET approval_amount = 2000 WHERE id = 'd8000000-0000-0000-0000-000000000001'$$,
  '42501', 'the amount the landlord is asked about is fixed for the round');
SELECT test_expect_error($$UPDATE maintenance_requests SET approval_status = 'approved', approved_at = now(), approved_by_contact_id = 'd7000000-0000-0000-0000-000000000002',
       approval_amount = 9999, status = 'assigned' WHERE id = 'd8000000-0000-0000-0000-000000000001'$$,
  '42501', 'a decision is on the amount asked');
SELECT test_expect_error($$UPDATE maintenance_requests SET approval_status = 'rejected', approved_at = now(), approved_by_contact_id = 'd7000000-0000-0000-0000-000000000002', status = 'assigned'
    WHERE id = 'd8000000-0000-0000-0000-000000000001'$$,
  '23514', 'W8-S2: a rejection has a reason');
SELECT test_expect_error($$UPDATE maintenance_requests SET approval_status = 'approved', approved_at = now(), approved_by_contact_id = 'd7000000-0000-0000-0000-000000000002',
       approval_document_id = 'da000000-0000-0000-0000-000000000002', status = 'assigned' WHERE id = 'd8000000-0000-0000-0000-000000000001'$$,
  '23514', 'the evidence is a document of this work order');
SELECT test_expect_error($$UPDATE maintenance_requests SET approval_status = 'approved', approved_at = now(), approved_by_contact_id = 'd7000000-0000-0000-0000-000000000002',
       approval_reason = 'x', status = 'assigned', approval_document_id = NULL WHERE id = 'd8000000-0000-0000-0000-000000000002'$$,
  '23514', 'a decision is recorded only on a request awaiting it (approval moves from pending)');
UPDATE maintenance_requests SET approval_status = 'rejected', approved_at = now(), approved_by_contact_id = 'd7000000-0000-0000-0000-000000000002',
       approved_by_membership_id = 'a4000000-0000-0000-0000-000000000001', approval_reason = 'Too expensive; get another quote',
       approval_document_id = 'da000000-0000-0000-0000-000000000001', status = 'assigned'
 WHERE id = 'd8000000-0000-0000-0000-000000000001';
SELECT test_expect_error($$UPDATE maintenance_requests SET approval_reason = 'Changed my mind' WHERE id = 'd8000000-0000-0000-0000-000000000001'$$,
  '42501', 'a recorded decision keeps its reason');
SELECT test_assert((SELECT approval_amount = 2300 AND approval_currency_code = 'GHS' FROM maintenance_requests WHERE id = 'd8000000-0000-0000-0000-000000000001'),
  'the decision keeps the amount it was on');
SELECT test_expect_error($$UPDATE maintenance_requests SET approval_amount = 1 WHERE id = 'd8000000-0000-0000-0000-000000000001'$$,
  '42501', 'nor is the amount of a decision changed');
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'in_progress' WHERE id = 'd8000000-0000-0000-0000-000000000001'$$,
  '23514', 'work does not start after a rejection (0009)');
UPDATE maintenance_requests SET approval_status = 'pending', status = 'awaiting_approval', approval_amount = 1800 WHERE id = 'd8000000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT approval_reason IS NULL AND approval_document_id IS NULL AND approved_at IS NULL AND approval_amount = 1800 FROM maintenance_requests WHERE id = 'd8000000-0000-0000-0000-000000000001'),
  'a new round clears the previous decision''s details (kept in the audit log) and asks about its own amount');
UPDATE maintenance_requests SET approval_status = 'approved', approved_at = now(), approved_by_contact_id = 'd7000000-0000-0000-0000-000000000002',
       approval_reason = 'Go ahead', status = 'assigned' WHERE id = 'd8000000-0000-0000-0000-000000000001';

-- ------------------------------------------------- 4. documents of work orders and suppliers
INSERT INTO document_upload_sessions (company_id, entity_type, entity_id, title, document_type_code, category, file_name, declared_mime, declared_size, sha256, storage_key, expires_at, created_by)
VALUES ('a0000000-0000-0000-0000-000000000001', 'maintenance_request', 'd8000000-0000-0000-0000-000000000001', 'Quote', 'quote', 'other', 'quote.pdf', 'application/pdf', 10, decode(repeat('ab', 32), 'hex'), 'k/1', now() + interval '1 hour', 'a4000000-0000-0000-0000-000000000001'),
       ('a0000000-0000-0000-0000-000000000001', 'contact', 'd7000000-0000-0000-0000-000000000001', 'Insurance', 'insurance', 'other', 'policy.pdf', 'application/pdf', 10, decode(repeat('cd', 32), 'hex'), 'k/2', now() + interval '1 hour', 'a4000000-0000-0000-0000-000000000001');
SELECT test_assert((SELECT count(*) = 2 FROM document_upload_sessions WHERE storage_key IN ('k/1', 'k/2')), 'uploads to a work order and to a supplier contact');
SELECT test_assert((SELECT count(*) = 2 FROM picklist_values WHERE list_key = 'document_type' AND code IN ('quote', 'approval_evidence')), 'quote and approval evidence document types');

-- ------------------------------------------------- 5. erasure of the landlord's reason
SELECT test_expect_error($$UPDATE maintenance_requests SET approval_reason = '[Erased]' WHERE id = 'd8000000-0000-0000-0000-000000000001'$$,
  '42501', 'outside an erasure the reason is not blanked');
SELECT test_assert((SELECT (app.erase_contact('d7000000-0000-0000-0000-000000000002') ->> 'maintenance_approvals')::int = 1),
  'ADR-009 §7: the erasure reports the decisions whose reason it blanked');
SELECT test_assert((SELECT approval_reason = '[Erased]' AND approval_status = 'approved' AND approved_by_contact_id = 'd7000000-0000-0000-0000-000000000002'
    FROM maintenance_requests WHERE id = 'd8000000-0000-0000-0000-000000000001'),
  'the landlord''s words go; the decision, who and when stay');

ROLLBACK;
