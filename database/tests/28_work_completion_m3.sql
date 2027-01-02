-- =============================================================================
-- M3: work starts with an assignee, completion evidence and "not fixed",
-- closing with "no cost" at 0, assignments ending with the request, photos of
-- a work order (W8-S1), recharges traced to their work order (W8-S3), erasure
-- of photo captions (migration 0045). Rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;

SET LOCAL ROLE estatepro_app;
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);

RESET ROLE;
CREATE TEMP TABLE m3_sla AS SELECT id FROM sla_policies WHERE company_id IS NULL AND priority_code = 'urgent';
GRANT SELECT, INSERT, UPDATE, DELETE ON pg_temp.m3_sla TO estatepro_app;
SET LOCAL ROLE estatepro_app;
GRANT SELECT ON m3_sla TO estatepro_app;

INSERT INTO contacts (id, company_id, contact_type, display_name, organisation_name) VALUES
  ('c3000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'organisation', 'FixIt Plumbing', 'FixIt Plumbing'),
  ('c3000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'person', 'Kwame Neighbour', NULL);
-- 1: Flat 1A (lease LSE-2026-000001), 2: Flat 1B, 3: cancelled with a supplier.
INSERT INTO maintenance_requests (id, company_id, reference, property_id, unit_id, lease_id, source, reported_by_membership_id, category_code, title, description)
VALUES ('c3800000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'WO-M3-1', 'a7000000-0000-0000-0000-000000000001',
        'a8000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', 'staff', 'a4000000-0000-0000-0000-000000000001', 'plumbing', 'Tap', 'Tap drips'),
       ('c3800000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'WO-M3-2', 'a7000000-0000-0000-0000-000000000001',
        'a8000000-0000-0000-0000-000000000002', NULL, 'staff', 'a4000000-0000-0000-0000-000000000001', 'electrical', 'Socket', 'Socket sparks'),
       ('c3800000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'WO-M3-3', 'a7000000-0000-0000-0000-000000000001',
        'a8000000-0000-0000-0000-000000000002', NULL, 'staff', 'a4000000-0000-0000-0000-000000000001', 'plumbing', 'Leak', 'Leak');
UPDATE maintenance_requests SET sla_policy_id = (SELECT id FROM m3_sla), priority_code = 'urgent', response_due_at = now() + interval '1 day',
       resolution_due_at = now() + interval '3 days', triaged_at = now(), status = 'assigned'
 WHERE id IN ('c3800000-0000-0000-0000-000000000001', 'c3800000-0000-0000-0000-000000000002', 'c3800000-0000-0000-0000-000000000003');

-- Documents of the work orders: a photo, a PDF, an invoice; one photo of another work order.
INSERT INTO documents (id, company_id, title, document_type_code, category) VALUES
  ('c3d00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Before', 'maintenance_photo', 'media'),
  ('c3d00000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'Report', 'other', 'other'),
  ('c3d00000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'Invoice', 'invoice', 'financial'),
  ('c3d00000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'Other job', 'maintenance_photo', 'media'),
  ('c3d00000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'Tenant photo', 'maintenance_photo', 'media');
INSERT INTO document_versions (id, company_id, document_id, version_no, storage_key, file_name, mime_type, size_bytes, checksum_sha256) VALUES
  ('c3e00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'c3d00000-0000-0000-0000-000000000001', 1, 'm3/1', 'before.jpg', 'image/jpeg', 10, decode(repeat('01', 32), 'hex')),
  ('c3e00000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'c3d00000-0000-0000-0000-000000000002', 1, 'm3/2', 'report.pdf', 'application/pdf', 10, decode(repeat('02', 32), 'hex')),
  ('c3e00000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'c3d00000-0000-0000-0000-000000000003', 1, 'm3/3', 'invoice.pdf', 'application/pdf', 10, decode(repeat('03', 32), 'hex')),
  ('c3e00000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'c3d00000-0000-0000-0000-000000000004', 1, 'm3/4', 'other.jpg', 'image/jpeg', 10, decode(repeat('04', 32), 'hex')),
  ('c3e00000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'c3d00000-0000-0000-0000-000000000005', 1, 'm3/5', 'tenant.jpg', 'image/jpeg', 10, decode(repeat('05', 32), 'hex'));
UPDATE documents SET current_version_id = replace(id::text, 'c3d', 'c3e')::uuid WHERE id::text LIKE 'c3d00000%';
INSERT INTO document_links (company_id, document_id, entity_type, entity_id) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'c3d00000-0000-0000-0000-000000000001', 'maintenance_request', 'c3800000-0000-0000-0000-000000000001'),
  ('a0000000-0000-0000-0000-000000000001', 'c3d00000-0000-0000-0000-000000000002', 'maintenance_request', 'c3800000-0000-0000-0000-000000000001'),
  ('a0000000-0000-0000-0000-000000000001', 'c3d00000-0000-0000-0000-000000000003', 'maintenance_request', 'c3800000-0000-0000-0000-000000000002'),
  ('a0000000-0000-0000-0000-000000000001', 'c3d00000-0000-0000-0000-000000000004', 'maintenance_request', 'c3800000-0000-0000-0000-000000000002'),
  ('a0000000-0000-0000-0000-000000000001', 'c3d00000-0000-0000-0000-000000000005', 'maintenance_request', 'c3800000-0000-0000-0000-000000000001');

-- ------------------------------------------------- 1. work starts with someone assigned
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'in_progress' WHERE id = 'c3800000-0000-0000-0000-000000000001'$$,
  '23514', 'work starts with someone assigned to it');
INSERT INTO maintenance_assignments (company_id, request_id, assignee_membership_id) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'c3800000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001');
INSERT INTO maintenance_assignments (company_id, request_id, supplier_contact_id) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'c3800000-0000-0000-0000-000000000002', 'c3000000-0000-0000-0000-000000000001'),
  ('a0000000-0000-0000-0000-000000000001', 'c3800000-0000-0000-0000-000000000003', 'c3000000-0000-0000-0000-000000000001');
UPDATE maintenance_requests SET status = 'in_progress' WHERE id IN ('c3800000-0000-0000-0000-000000000001', 'c3800000-0000-0000-0000-000000000002');
SELECT test_assert((SELECT count(*) = 2 FROM maintenance_requests WHERE id IN ('c3800000-0000-0000-0000-000000000001', 'c3800000-0000-0000-0000-000000000002') AND status = 'in_progress'),
  'with an assignee, work starts');

SELECT test_expect_error($$INSERT INTO maintenance_work_logs (company_id, request_id, labour_cost) VALUES ('a0000000-0000-0000-0000-000000000001', 'c3800000-0000-0000-0000-000000000001', 50)$$,
  '23514', 'a labour cost has its currency');
INSERT INTO maintenance_work_logs (company_id, request_id, labour_minutes, labour_cost, currency_code, cost, materials, notes)
VALUES ('a0000000-0000-0000-0000-000000000001', 'c3800000-0000-0000-0000-000000000001', 45, 50, 'GHS', 110,
        '[{"description": "Cartridge", "quantity": "1", "unitCost": "60.00"}]', 'Replaced the cartridge');
SELECT test_assert((SELECT labour_cost = 50 AND cost = 110 FROM maintenance_work_logs WHERE request_id = 'c3800000-0000-0000-0000-000000000001'), 'labour and materials are recorded apart');

-- ------------------------------------------------- 5. photos (W8-S1)
SELECT test_expect_error($$INSERT INTO maintenance_request_documents (company_id, request_id, document_id, stage, created_by)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'c3800000-0000-0000-0000-000000000001', 'c3d00000-0000-0000-0000-000000000004', 'before', 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'a photo is a document of this work order');
SELECT test_expect_error($$INSERT INTO maintenance_request_documents (company_id, request_id, document_id, stage, created_by)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'c3800000-0000-0000-0000-000000000001', 'c3d00000-0000-0000-0000-000000000002', 'evidence', 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'a photo is an image');
SELECT test_expect_error($$INSERT INTO maintenance_request_documents (company_id, request_id, document_id, stage, created_by)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'c3800000-0000-0000-0000-000000000001', 'c3d00000-0000-0000-0000-000000000001', 'during', 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'a photo is taken before, after or as evidence');
SELECT test_expect_error($$INSERT INTO maintenance_request_documents (company_id, request_id, document_id, stage)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'c3800000-0000-0000-0000-000000000001', 'c3d00000-0000-0000-0000-000000000001', 'before')$$,
  '23514', 'a photo records who added it (a member or a contact)');
INSERT INTO maintenance_request_documents (company_id, request_id, document_id, stage, caption, created_by) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'c3800000-0000-0000-0000-000000000001', 'c3d00000-0000-0000-0000-000000000001', 'before', 'Drip under the sink', 'a4000000-0000-0000-0000-000000000001');
INSERT INTO maintenance_request_documents (company_id, request_id, document_id, stage, caption, created_by_contact_id) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'c3800000-0000-0000-0000-000000000001', 'c3d00000-0000-0000-0000-000000000005', 'evidence', 'Taken by Kwame from next door', 'c3000000-0000-0000-0000-000000000002');
SELECT test_expect_error($$UPDATE maintenance_request_documents SET caption = 'Changed' WHERE document_id = 'c3d00000-0000-0000-0000-000000000001'$$,
  '42501', 'a photo is added or removed, not changed');

-- ------------------------------------------------- 2. completion evidence (P8-D16)
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'completed' WHERE id = 'c3800000-0000-0000-0000-000000000001'$$,
  '23514', 'completing records what was done');
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'completed', completion_note = 'Replaced the fuse' WHERE id = 'c3800000-0000-0000-0000-000000000002'$$,
  '23514', 'a supplier''s job is completed with their invoice');
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'completed', completion_note = 'Replaced the fuse', supplier_invoice_document_id = 'c3d00000-0000-0000-0000-000000000002'
    WHERE id = 'c3800000-0000-0000-0000-000000000002'$$,
  '23514', 'the invoice is a document of this work order');
UPDATE maintenance_requests SET status = 'completed', completion_note = 'Replaced the fuse', supplier_invoice_document_id = 'c3d00000-0000-0000-0000-000000000003'
 WHERE id = 'c3800000-0000-0000-0000-000000000002';
SELECT test_expect_error($$UPDATE maintenance_requests SET completion_note = 'Rewritten' WHERE id = 'c3800000-0000-0000-0000-000000000002'$$,
  '42501', 'the completion is not edited afterwards');
UPDATE maintenance_requests SET status = 'completed', completion_note = 'Replaced the washer' WHERE id = 'c3800000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT note = 'Replaced the washer' FROM maintenance_status_history WHERE request_id = 'c3800000-0000-0000-0000-000000000001' AND to_status = 'completed'),
  'the history keeps what was done');
SELECT test_expect_error($$DELETE FROM maintenance_request_documents WHERE document_id = 'c3d00000-0000-0000-0000-000000000001'$$,
  '42501', 'the photos of a completed work order are kept as evidence');
UPDATE maintenance_requests SET tenant_confirmed_at = now() WHERE id = 'c3800000-0000-0000-0000-000000000001';
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'in_progress' WHERE id = 'c3800000-0000-0000-0000-000000000001'$$,
  '23514', '"not fixed" needs a reason');
UPDATE maintenance_requests SET status = 'in_progress', reopen_reason = 'Still dripping' WHERE id = 'c3800000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT completion_note IS NULL AND tenant_confirmed_at IS NULL AND completed_at IS NULL FROM maintenance_requests WHERE id = 'c3800000-0000-0000-0000-000000000001'),
  'reopening clears the completion and the tenant''s confirmation');
SELECT test_assert((SELECT note = 'Still dripping' FROM maintenance_status_history WHERE request_id = 'c3800000-0000-0000-0000-000000000001' AND from_status = 'completed'),
  'the history keeps why it was not fixed');
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'on_hold', on_hold_reason = 'Parts', reopen_reason = 'Other' WHERE id = 'c3800000-0000-0000-0000-000000000001'$$,
  '42501', 'the reopen reason is recorded only as the request reopens');
UPDATE maintenance_requests SET status = 'completed', completion_note = 'Replaced the cartridge' WHERE id = 'c3800000-0000-0000-0000-000000000001';

-- ------------------------------------------------- 3. closing: no cost is 0
SELECT test_expect_error($$UPDATE maintenance_requests SET status = 'closed', cost_responsibility = 'none', currency_code = 'GHS', actual_cost = 50
    WHERE id = 'c3800000-0000-0000-0000-000000000002'$$,
  '23514', 'no cost to anyone is an actual cost of 0');

-- ------------------------------------------------- 6. recharges (W8-S3)
SELECT test_expect_error($$INSERT INTO rent_charges (company_id, lease_id, charge_type, description, due_date, currency_code, amount, status, source, maintenance_request_id)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', 'repair_recharge', 'Repair WO-M3-1', '2026-06-01', 'GHS', 100, 'posted', 'manual',
            'c3800000-0000-0000-0000-000000000001')$$,
  '23514', 'a recharge is for a closed work order');
UPDATE maintenance_requests SET status = 'closed', cost_responsibility = 'tenant', currency_code = 'GHS', actual_cost = 240 WHERE id = 'c3800000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT status = 'completed' AND ended_at IS NOT NULL FROM maintenance_assignments WHERE request_id = 'c3800000-0000-0000-0000-000000000001'),
  'closing completes the active assignment');
SELECT test_expect_error($$INSERT INTO rent_charges (company_id, lease_id, charge_type, description, due_date, currency_code, amount, status, source, maintenance_request_id)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', 'fee', 'Repair WO-M3-1', '2026-06-01', 'GHS', 100, 'posted', 'manual',
            'c3800000-0000-0000-0000-000000000001')$$,
  '23514', 'only a repair recharge names a work order');
SELECT test_expect_error($$INSERT INTO rent_charges (company_id, lease_id, charge_type, description, due_date, currency_code, amount, status, source, maintenance_request_id)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', 'repair_recharge', 'Repair WO-M3-1', '2026-06-01', 'GHS', 240.01, 'posted', 'manual',
            'c3800000-0000-0000-0000-000000000001')$$,
  '23514', 'a recharge is at most the actual cost');
INSERT INTO rent_charges (id, company_id, lease_id, charge_type, description, due_date, currency_code, amount, status, source, maintenance_request_id)
VALUES ('c3c00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', 'repair_recharge', 'Repair WO-M3-1',
        '2026-06-01', 'GHS', 240, 'posted', 'manual', 'c3800000-0000-0000-0000-000000000001');
SELECT test_expect_error($$INSERT INTO rent_charges (company_id, lease_id, charge_type, description, due_date, currency_code, amount, status, source, maintenance_request_id)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', 'repair_recharge', 'Again', '2026-06-01', 'GHS', 1, 'posted', 'manual',
            'c3800000-0000-0000-0000-000000000001')$$,
  '23505', 'one recharge per work order');
SELECT test_expect_error($$UPDATE rent_charges SET maintenance_request_id = NULL WHERE id = 'c3c00000-0000-0000-0000-000000000001'$$,
  '42501', 'a recharge stays with its work order');
SELECT test_expect_error($$INSERT INTO maintenance_request_documents (company_id, request_id, document_id, stage, created_by)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'c3800000-0000-0000-0000-000000000001', 'c3d00000-0000-0000-0000-000000000001', 'after', 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'a closed work order takes no more photos');
-- The landlord pays for WO-M3-2: no recharge.
UPDATE maintenance_requests SET status = 'closed', cost_responsibility = 'landlord', currency_code = 'GHS', actual_cost = 80 WHERE id = 'c3800000-0000-0000-0000-000000000002';
SELECT test_expect_error($$INSERT INTO rent_charges (company_id, lease_id, charge_type, description, due_date, currency_code, amount, status, source, maintenance_request_id)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', 'repair_recharge', 'Repair WO-M3-2', '2026-06-01', 'GHS', 10, 'posted', 'manual',
            'c3800000-0000-0000-0000-000000000002')$$,
  '23514', 'only work the tenant pays for, on their lease, is recharged');

-- ------------------------------------------------- 4. cancelling ends the assignment
UPDATE maintenance_requests SET status = 'cancelled', cancelled_reason = 'Tenant fixed it' WHERE id = 'c3800000-0000-0000-0000-000000000003';
SELECT test_assert((SELECT status = 'cancelled' AND ended_at IS NOT NULL FROM maintenance_assignments WHERE request_id = 'c3800000-0000-0000-0000-000000000003'),
  'cancelling cancels the active assignment');
SELECT test_assert(NOT ('open_maintenance' = ANY (app.contact_erasure_blockers('c3000000-0000-0000-0000-000000000001'))),
  'a supplier whose jobs were closed or cancelled has no open maintenance holding their erasure');

-- ------------------------------------------------- 5b. contact merges keep the work order's contacts
INSERT INTO contacts (id, company_id, contact_type, display_name, organisation_name) VALUES
  ('c3000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'organisation', 'FixIt Plumbing Ltd', 'FixIt Plumbing Ltd');
SELECT test_assert((SELECT app.merge_contact_references('c3000000-0000-0000-0000-000000000003', 'c3000000-0000-0000-0000-000000000001') IS NOT NULL),
  'C-4: a supplier with work orders is merged');
SELECT test_assert((SELECT count(*) = 2 FROM maintenance_assignments WHERE supplier_contact_id = 'c3000000-0000-0000-0000-000000000001'),
  'the assignment trail keeps the supplier as recorded');

-- ------------------------------------------------- 7. erasure of captions
SELECT test_expect_error($$UPDATE maintenance_request_documents SET caption = '[Erased]' WHERE document_id = 'c3d00000-0000-0000-0000-000000000005'$$,
  '42501', 'outside an erasure a caption is not blanked');
SELECT test_assert((SELECT (app.erase_contact('c3000000-0000-0000-0000-000000000002') ->> 'maintenance_photo_captions')::int = 1),
  'ADR-009 §7: the erasure blanks the captions the person wrote');
SELECT test_assert((SELECT caption = '[Erased]' FROM maintenance_request_documents WHERE document_id = 'c3d00000-0000-0000-0000-000000000005')
    AND (SELECT caption = 'Drip under the sink' FROM maintenance_request_documents WHERE document_id = 'c3d00000-0000-0000-0000-000000000001'),
  'P8-D13: the photo stays as evidence; staff captions are kept');
ROLLBACK;
