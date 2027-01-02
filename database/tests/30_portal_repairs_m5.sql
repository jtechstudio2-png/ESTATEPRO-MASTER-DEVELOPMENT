-- =============================================================================
-- M5: documents a portal contact sees (photos, quotes, own uploads), portal
-- uploads limited to maintenance photos of visible work orders, the landlord's
-- portal decision (only theirs, only when pending, the quote rejected with a
-- rejection), and the tenant's confirmation (migration 0047). Rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;

INSERT INTO users (id, email, display_name) VALUES
  ('f1000000-0000-0000-0000-000000000001', 'abena.m5@example.test', 'Abena Darko'),
  ('f1000000-0000-0000-0000-000000000002', 'kofi.m5@example.test',  'Kofi Owusu'),
  ('f1000000-0000-0000-0000-000000000003', 'ama.m5@example.test',   'Ama Boateng');

SET LOCAL ROLE estatepro_app;
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);

RESET ROLE;
CREATE TEMP TABLE m5_sla AS SELECT id FROM sla_policies WHERE company_id IS NULL AND priority_code = 'urgent';
GRANT SELECT, INSERT, UPDATE, DELETE ON pg_temp.m5_sla TO estatepro_app;
SET LOCAL ROLE estatepro_app;
GRANT SELECT ON m5_sla TO estatepro_app;

-- Abena (tenant, Flat 1A), Kofi (owner of Osu Court, landlord of its agreement), Ama (another landlord).
INSERT INTO contacts (id, company_id, contact_type, display_name, organisation_name) VALUES
  ('f5000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'person', 'Ama Boateng', NULL),
  ('f5000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'organisation', 'Pipe Pros', 'Pipe Pros');
INSERT INTO company_memberships (id, company_id, user_id, role_id, membership_type, contact_id, status, mfa_required) VALUES
  ('f4000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000001',
   (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL), 'portal', 'a5000000-0000-0000-0000-000000000002', 'active', false),
  ('f4000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000002',
   (SELECT id FROM roles WHERE key = 'landlord' AND company_id IS NULL), 'portal', 'a5000000-0000-0000-0000-000000000001', 'active', true),
  ('f4000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000003',
   (SELECT id FROM roles WHERE key = 'landlord' AND company_id IS NULL), 'portal', 'f5000000-0000-0000-0000-000000000001', 'active', true);
INSERT INTO management_agreements (id, company_id, reference, landlord_contact_id, property_id, service_level, status, currency_code, fee_basis, fee_fixed_amount, start_date, expense_approval_limit)
VALUES ('f6000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'MA-M5-1', 'a5000000-0000-0000-0000-000000000001',
        'a7000000-0000-0000-0000-000000000001', 'fully_managed', 'active', 'GHS', 'one_off', 100, '2026-01-01', 100);

-- Two work orders on Flat 1A, each with an accepted quote of 500 awaiting Kofi's decision.
INSERT INTO maintenance_requests (id, company_id, reference, property_id, unit_id, lease_id, source, reported_by_contact_id, category_code, title, description,
                                  sla_policy_id, priority_code, triaged_at, response_due_at, resolution_due_at, currency_code, estimated_cost)
SELECT ('f8000000-0000-0000-0000-00000000000' || n)::uuid, 'a0000000-0000-0000-0000-000000000001', 'WO-M5-' || n, 'a7000000-0000-0000-0000-000000000001',
       'a8000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', 'tenant_portal', 'a5000000-0000-0000-0000-000000000002', 'plumbing', 'Leak', 'Leak under the sink',
       (SELECT id FROM m5_sla), 'urgent', now(), now() + interval '1 day', now() + interval '3 days', 'GHS', 500
  FROM generate_series(1, 2) n;
INSERT INTO maintenance_assignments (company_id, request_id, assignee_membership_id)
SELECT 'a0000000-0000-0000-0000-000000000001', ('f8000000-0000-0000-0000-00000000000' || n)::uuid, 'a4000000-0000-0000-0000-000000000001' FROM generate_series(1, 2) n;
INSERT INTO documents (id, company_id, title, document_type_code, category) VALUES
  ('f9000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Before', 'maintenance_photo', 'media'),
  ('f9000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'Quote', 'quote', 'financial'),
  ('f9000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'Internal report', 'other', 'other');
INSERT INTO document_versions (id, company_id, document_id, version_no, storage_key, file_name, mime_type, size_bytes, checksum_sha256) VALUES
  ('fa000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'f9000000-0000-0000-0000-000000000001', 1, 'm5/1', 'before.jpg', 'image/jpeg', 10, decode(repeat('11', 32), 'hex')),
  ('fa000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'f9000000-0000-0000-0000-000000000002', 1, 'm5/2', 'quote.pdf', 'application/pdf', 10, decode(repeat('12', 32), 'hex')),
  ('fa000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'f9000000-0000-0000-0000-000000000003', 1, 'm5/3', 'report.pdf', 'application/pdf', 10, decode(repeat('13', 32), 'hex'));
UPDATE documents SET current_version_id = replace(id::text, 'f9', 'fa')::uuid WHERE id::text LIKE 'f9000000%';
INSERT INTO document_links (company_id, document_id, entity_type, entity_id)
SELECT 'a0000000-0000-0000-0000-000000000001', d, 'maintenance_request', 'f8000000-0000-0000-0000-000000000001'
  FROM unnest(ARRAY['f9000000-0000-0000-0000-000000000001', 'f9000000-0000-0000-0000-000000000002', 'f9000000-0000-0000-0000-000000000003']::uuid[]) d;
INSERT INTO maintenance_request_documents (company_id, request_id, document_id, stage, created_by)
VALUES ('a0000000-0000-0000-0000-000000000001', 'f8000000-0000-0000-0000-000000000001', 'f9000000-0000-0000-0000-000000000001', 'before', 'a4000000-0000-0000-0000-000000000001');
INSERT INTO maintenance_quotes (id, company_id, request_id, supplier_contact_id, currency_code, amount, document_id, status)
SELECT ('fb000000-0000-0000-0000-00000000000' || n)::uuid, 'a0000000-0000-0000-0000-000000000001', ('f8000000-0000-0000-0000-00000000000' || n)::uuid,
       'f5000000-0000-0000-0000-000000000002', 'GHS', 500, CASE WHEN n = 1 THEN 'f9000000-0000-0000-0000-000000000002'::uuid END, 'accepted'
  FROM generate_series(1, 2) n;
UPDATE maintenance_requests SET status = 'assigned' WHERE id::text LIKE 'f8000000%';
UPDATE maintenance_requests SET status = 'awaiting_approval', approval_status = 'pending', approval_amount = 500, approval_currency_code = 'GHS' WHERE id::text LIKE 'f8000000%';

-- ------------------------------------------------- 1. documents a portal contact sees
SELECT set_config('app.user_id', 'f1000000-0000-0000-0000-000000000001', true), set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000002', true);
SELECT test_assert((SELECT array_agg(id ORDER BY id) FROM documents WHERE id::text LIKE 'f9000000%') = ARRAY['f9000000-0000-0000-0000-000000000001']::uuid[],
  'P8-D10: the tenant sees the photo of their repair, not its quote or internal documents');
SELECT set_config('app.user_id', 'f1000000-0000-0000-0000-000000000002', true), set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000001', true);
SELECT test_assert((SELECT array_agg(id ORDER BY id) FROM documents WHERE id::text LIKE 'f9000000%') = ARRAY['f9000000-0000-0000-0000-000000000001', 'f9000000-0000-0000-0000-000000000002']::uuid[],
  'the landlord also sees the quote they decide on');
SELECT set_config('app.user_id', 'f1000000-0000-0000-0000-000000000003', true), set_config('app.contact_id', 'f5000000-0000-0000-0000-000000000001', true);
SELECT test_assert((SELECT count(*) = 0 FROM documents WHERE id::text LIKE 'f9000000%'), 'another landlord sees none of them');

-- ------------------------------------------------- 2. portal uploads
SELECT set_config('app.user_id', 'f1000000-0000-0000-0000-000000000001', true), set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000002', true);
INSERT INTO document_upload_sessions (id, company_id, entity_type, entity_id, title, document_type_code, category, file_name, declared_mime, declared_size, sha256, storage_key, expires_at, created_by)
VALUES ('fc000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'maintenance_request', 'f8000000-0000-0000-0000-000000000001', 'Drip', 'maintenance_photo', 'media',
        'drip.jpg', 'image/jpeg', 10, decode(repeat('21', 32), 'hex'), 'm5/u1', now() + interval '1 hour', 'f4000000-0000-0000-0000-000000000001');
SELECT test_assert((SELECT count(*) = 1 FROM document_upload_sessions WHERE id = 'fc000000-0000-0000-0000-000000000001'), 'a tenant starts a photo upload for their repair');
SELECT test_expect_error($$INSERT INTO document_upload_sessions (company_id, entity_type, entity_id, title, document_type_code, category, file_name, declared_mime, declared_size, sha256, storage_key, expires_at, created_by)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'maintenance_request', 'f8000000-0000-0000-0000-000000000001', 'Lease', 'lease', 'legal', 'l.pdf', 'application/pdf', 10, decode(repeat('22', 32), 'hex'), 'm5/u2', now() + interval '1 hour', 'f4000000-0000-0000-0000-000000000001')$$,
  '42501', 'only maintenance photos are uploaded in the portal');
SELECT test_expect_error($$INSERT INTO document_upload_sessions (company_id, entity_type, entity_id, title, document_type_code, category, file_name, declared_mime, declared_size, sha256, storage_key, expires_at, created_by)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'lease', 'ab000000-0000-0000-0000-000000000001', 'Photo', 'maintenance_photo', 'media', 'p.jpg', 'image/jpeg', 10, decode(repeat('23', 32), 'hex'), 'm5/u3', now() + interval '1 hour', 'f4000000-0000-0000-0000-000000000001')$$,
  '42501', 'only to a work order');
SELECT test_expect_error($$INSERT INTO document_upload_sessions (company_id, entity_type, entity_id, title, document_type_code, category, file_name, declared_mime, declared_size, sha256, storage_key, expires_at, created_by)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'maintenance_request', 'f8000000-0000-0000-0000-000000000001', 'Photo', 'maintenance_photo', 'media', 'p.jpg', 'image/jpeg', 10, decode(repeat('24', 32), 'hex'), 'm5/u4', now() + interval '1 hour', 'f4000000-0000-0000-0000-000000000002')$$,
  '42501', 'and as themselves');
INSERT INTO documents (id, company_id, title, document_type_code, category, created_by)
VALUES ('f9000000-0000-0000-0000-000000000010', 'a0000000-0000-0000-0000-000000000001', 'Drip', 'maintenance_photo', 'media', 'f4000000-0000-0000-0000-000000000001');
INSERT INTO document_versions (id, company_id, document_id, version_no, storage_key, file_name, mime_type, size_bytes, checksum_sha256, uploaded_by)
VALUES ('fa000000-0000-0000-0000-000000000010', 'a0000000-0000-0000-0000-000000000001', 'f9000000-0000-0000-0000-000000000010', 1, 'm5/u1', 'drip.jpg', 'image/jpeg', 10, decode(repeat('21', 32), 'hex'), 'f4000000-0000-0000-0000-000000000001');
UPDATE documents SET current_version_id = 'fa000000-0000-0000-0000-000000000010' WHERE id = 'f9000000-0000-0000-0000-000000000010';
INSERT INTO document_links (company_id, document_id, entity_type, entity_id, linked_by)
VALUES ('a0000000-0000-0000-0000-000000000001', 'f9000000-0000-0000-0000-000000000010', 'maintenance_request', 'f8000000-0000-0000-0000-000000000001', 'f4000000-0000-0000-0000-000000000001');
INSERT INTO maintenance_request_documents (company_id, request_id, document_id, stage, caption, created_by_contact_id)
VALUES ('a0000000-0000-0000-0000-000000000001', 'f8000000-0000-0000-0000-000000000001', 'f9000000-0000-0000-0000-000000000010', 'evidence', 'Drip at night', 'a5000000-0000-0000-0000-000000000002');
SELECT test_assert((SELECT current_version_id IS NOT NULL FROM documents WHERE id = 'f9000000-0000-0000-0000-000000000010'), 'the tenant records their photo and sees it');
SELECT test_expect_error($$INSERT INTO documents (company_id, title, document_type_code, category, created_by) VALUES ('a0000000-0000-0000-0000-000000000001', 'x', 'lease', 'legal', 'f4000000-0000-0000-0000-000000000001')$$,
  '42501', 'a portal member creates maintenance photos only');
SELECT test_expect_error($$INSERT INTO document_links (company_id, document_id, entity_type, entity_id, linked_by) VALUES ('a0000000-0000-0000-0000-000000000001', 'f9000000-0000-0000-0000-000000000010', 'lease', 'ab000000-0000-0000-0000-000000000001', 'f4000000-0000-0000-0000-000000000001')$$,
  '42501', 'and links them to a work order only');
UPDATE documents SET title = 'Renamed' WHERE id = 'f9000000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT title = 'Before' FROM documents WHERE id = 'f9000000-0000-0000-0000-000000000001'),
  'a portal member does not change staff documents (the update reaches no row)');

-- ------------------------------------------------- 3. the landlord's portal decision
SELECT test_expect_error($$SELECT app.portal_decide_approval('f8000000-0000-0000-0000-000000000001', 'approved', NULL)$$,
  '42501', 'a tenant does not decide');
SELECT set_config('app.user_id', 'f1000000-0000-0000-0000-000000000003', true), set_config('app.contact_id', 'f5000000-0000-0000-0000-000000000001', true);
SELECT test_expect_error($$SELECT app.portal_decide_approval('f8000000-0000-0000-0000-000000000001', 'approved', NULL)$$,
  '42501', 'P8-D9: only the landlord of the work order''s agreement decides');
SELECT set_config('app.user_id', 'f1000000-0000-0000-0000-000000000002', true), set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000001', true);
SELECT test_expect_error($$SELECT app.portal_decide_approval('f8000000-0000-0000-0000-000000000001', 'maybe', NULL)$$,
  '23514', 'approved or rejected');
SELECT test_expect_error($$SELECT app.portal_decide_approval('f8000000-0000-0000-0000-000000000001', 'rejected', '  ')$$,
  '23514', 'a rejection needs the landlord''s reason');
SELECT app.portal_decide_approval('f8000000-0000-0000-0000-000000000001', 'approved', NULL);
SELECT test_assert((SELECT status = 'assigned' AND approval_status = 'approved' AND approved_by_contact_id = 'a5000000-0000-0000-0000-000000000001'
                           AND approved_by_membership_id IS NULL AND approved_at IS NOT NULL AND approval_amount = 500
                      FROM maintenance_requests WHERE id = 'f8000000-0000-0000-0000-000000000001'),
  'the landlord''s approval is recorded as theirs, on the amount asked; the work order goes back to Assigned');
SELECT test_assert((SELECT changed_by = 'f4000000-0000-0000-0000-000000000002' FROM maintenance_status_history
                     WHERE request_id = 'f8000000-0000-0000-0000-000000000001' AND from_status = 'awaiting_approval'),
  'the history names the landlord''s portal membership');
SELECT test_expect_error($$SELECT app.portal_decide_approval('f8000000-0000-0000-0000-000000000001', 'rejected', 'Changed my mind')$$,
  '23514', 'a decided work order is not decided again');
SELECT app.portal_decide_approval('f8000000-0000-0000-0000-000000000002', 'rejected', 'Too expensive; get a second quote');
SELECT test_assert((SELECT approval_status = 'rejected' AND approval_reason = 'Too expensive; get a second quote' FROM maintenance_requests WHERE id = 'f8000000-0000-0000-0000-000000000002')
                   AND (SELECT status = 'rejected' FROM maintenance_quotes WHERE id = 'fb000000-0000-0000-0000-000000000002'),
  'a rejection keeps the reason and rejects the accepted quote');
UPDATE maintenance_quotes SET notes = 'Changed by the landlord' WHERE id = 'fb000000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT notes IS NULL FROM maintenance_quotes WHERE id = 'fb000000-0000-0000-0000-000000000001'),
  'outside the decision, the landlord changes no quote (P8-0: the update reaches no row)');

-- ------------------------------------------------- 3b. names only
SELECT test_assert((SELECT count(*) = 0 FROM contacts WHERE id = 'f5000000-0000-0000-0000-000000000002'), 'the supplier''s contact record stays out of the portal');
SELECT test_assert((SELECT count(*) = 2 FROM app.portal_quote_suppliers(ARRAY['f8000000-0000-0000-0000-000000000001', 'f8000000-0000-0000-0000-000000000002']::uuid[]) WHERE name = 'Pipe Pros'),
  'the landlord sees who quoted, by name');
SELECT test_assert((SELECT count(*) = 2 FROM app.portal_maintenance_assignees(ARRAY['f8000000-0000-0000-0000-000000000001', 'f8000000-0000-0000-0000-000000000002']::uuid[])),
  'and who is assigned');
SELECT set_config('app.user_id', 'f1000000-0000-0000-0000-000000000003', true), set_config('app.contact_id', 'f5000000-0000-0000-0000-000000000001', true);
SELECT test_assert((SELECT count(*) = 0 FROM app.portal_maintenance_assignees(ARRAY['f8000000-0000-0000-0000-000000000001']::uuid[]))
                   AND (SELECT count(*) = 0 FROM app.portal_quote_suppliers(ARRAY['f8000000-0000-0000-0000-000000000001']::uuid[])),
  'another landlord gets no names');
SELECT set_config('app.user_id', 'f1000000-0000-0000-0000-000000000001', true), set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000002', true);
SELECT test_assert((SELECT count(*) = 0 FROM app.portal_quote_suppliers(ARRAY['f8000000-0000-0000-0000-000000000001']::uuid[])), 'a tenant gets no quote suppliers');

-- ------------------------------------------------- 4. the tenant's confirmation
SELECT set_config('app.user_id', 'f1000000-0000-0000-0000-000000000001', true), set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000002', true);
SELECT test_expect_error($$UPDATE maintenance_requests SET tenant_confirmed_at = now() WHERE id = 'f8000000-0000-0000-0000-000000000001'$$,
  '23514', 'only completed work is confirmed fixed');
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true), set_config('app.contact_id', '', true);
UPDATE maintenance_requests SET status = 'in_progress' WHERE id = 'f8000000-0000-0000-0000-000000000001';
UPDATE maintenance_requests SET status = 'completed', completion_note = 'Replaced the trap' WHERE id = 'f8000000-0000-0000-0000-000000000001';
SELECT set_config('app.user_id', 'f1000000-0000-0000-0000-000000000001', true), set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000002', true);
UPDATE maintenance_requests SET tenant_confirmed_at = now() WHERE id = 'f8000000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT tenant_confirmed_at IS NOT NULL FROM maintenance_requests WHERE id = 'f8000000-0000-0000-0000-000000000001'), 'the tenant confirms completed work');
SELECT test_expect_error($$UPDATE maintenance_requests SET tenant_confirmed_at = now() - interval '1 day' WHERE id = 'f8000000-0000-0000-0000-000000000001'$$,
  '42501', 'a confirmation is recorded once');
SELECT test_expect_error($$UPDATE maintenance_requests SET tenant_confirmed_at = NULL WHERE id = 'f8000000-0000-0000-0000-000000000001'$$,
  '42501', 'and cleared only by reopening');
UPDATE maintenance_requests SET status = 'in_progress', reopen_reason = 'Reported not fixed by the tenant' WHERE id = 'f8000000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT tenant_confirmed_at IS NULL AND status = 'in_progress' FROM maintenance_requests WHERE id = 'f8000000-0000-0000-0000-000000000001'),
  'P8-D4: "not fixed" in the portal reopens the work and clears the confirmation');

ROLLBACK;
