-- =============================================================================
-- D10-0: document controls (migration 0050). Retention policies drafted and
-- approved by two people, retention dates under approved policies, legal holds,
-- recorded archives, the two-step purge of version content (issue #4), template
-- status and legal-review integrity, checklist permissions, portal and company
-- isolation, and audit records written only by the database. Rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;

-- No retention policy, template or checklist rule ships with EstatePro.
SELECT test_assert((SELECT count(*) = 0 FROM document_retention_policies)
  AND (SELECT count(*) = 0 FROM document_templates) AND (SELECT count(*) = 0 FROM required_document_rules),
  'D10-0: no default retention policy, template or checklist rule is seeded');
SELECT test_assert((SELECT bool_and(is_sensitive) FROM permissions WHERE key IN ('document.retention', 'document.legal_hold', 'document.purge'))
  AND (SELECT array_agg(DISTINCT r.key ORDER BY r.key) FROM role_permissions rp JOIN roles r ON r.id = rp.role_id
        WHERE rp.permission_key IN ('document.retention', 'document.legal_hold', 'document.purge')) = ARRAY['company_owner'],
  'retention, legal hold and purge are sensitive permissions held only by the company owner role by default');

-- Efua: a second owner of Accra Homes (the second person for approvals).
-- Abena's tenant portal membership. Company B's owner is Daniel (b4..01).
INSERT INTO users (id, email, display_name) VALUES
  ('dd100000-0000-0000-0000-000000000001', 'efua.d10@example.test', 'Efua Sarpong'),
  ('dd100000-0000-0000-0000-000000000002', 'abena.d10@example.test', 'Abena Darko');
INSERT INTO company_memberships (id, company_id, user_id, role_id, membership_type, contact_id, status, mfa_required) VALUES
  ('dd400000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'dd100000-0000-0000-0000-000000000001',
   (SELECT id FROM roles WHERE key = 'company_owner' AND company_id IS NULL), 'staff', NULL, 'active', false),
  ('dd400000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'dd100000-0000-0000-0000-000000000002',
   (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL), 'portal', 'a5000000-0000-0000-0000-000000000002', 'active', false);

SET LOCAL ROLE estatepro_app;
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);   -- Ama, owner (a4..01)

-- Five documents with one clean version each: D1-D4 for purges, D5 for holds.
INSERT INTO documents (id, company_id, title, document_type_code, category)
SELECT ('dd900000-0000-0000-0000-00000000000' || n)::uuid, 'a0000000-0000-0000-0000-000000000001', 'Old tenancy file ' || n, 'lease', 'legal'
  FROM generate_series(1, 5) n;
INSERT INTO document_versions (id, company_id, document_id, version_no, storage_key, file_name, mime_type, size_bytes, checksum_sha256, scan_status)
SELECT ('dda00000-0000-0000-0000-00000000000' || n)::uuid, 'a0000000-0000-0000-0000-000000000001', ('dd900000-0000-0000-0000-00000000000' || n)::uuid, 1,
       'd10/' || n, 'tenancy-' || n || '.pdf', 'application/pdf', 100 + n, decode(repeat('a' || n, 32), 'hex'), 'clean'
  FROM generate_series(1, 5) n;
UPDATE documents SET current_version_id = replace(id::text, 'dd9', 'dda')::uuid WHERE id::text LIKE 'dd900000%';
SELECT test_assert(app.document_is_clean('a0000000-0000-0000-0000-000000000001', 'dd900000-0000-0000-0000-000000000001'),
  'fixture: D1 is clean and usable');

-- ------------------------------------------------- 1. retention policies
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000002', true);   -- Kwame, agent
SELECT test_expect_error($$INSERT INTO document_retention_policies (company_id, code, name, legal_basis)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'tenancy_files', 'Tenancy files', 'Written advice')$$, '42501',
  'D10-0: a member without document.retention cannot draft a retention policy');
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);
SELECT test_expect_error($$INSERT INTO document_retention_policies (company_id, code, name, legal_basis, status)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'tenancy_files', 'Tenancy files', 'Written advice', 'approved')$$, '23514',
  'a retention policy cannot be created already approved');
SELECT test_expect_error($$INSERT INTO document_retention_policies (company_id, code, name, legal_basis)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'tenancy_files', 'Tenancy files', '  ')$$, '23514',
  'a retention policy states its legal basis');
INSERT INTO document_retention_policies (id, company_id, code, name, legal_basis, created_by) VALUES
  ('dd500000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'tenancy_files', 'Ended tenancy files',
   'Company counsel''s written advice of 2026-11-02 (test record)', 'dd400000-0000-0000-0000-000000000001'),
  ('dd500000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'draft_only', 'Not approved', 'Pending advice', NULL);
SELECT test_assert((SELECT created_by FROM document_retention_policies WHERE id = 'dd500000-0000-0000-0000-000000000001') = 'a4000000-0000-0000-0000-000000000001',
  'the drafter is recorded as the member who drafted it, whatever the request says');
SELECT test_expect_error($$UPDATE document_retention_policies SET status = 'approved' WHERE id = 'dd500000-0000-0000-0000-000000000001'$$, '23514',
  'D10-0: the person who drafted a retention policy cannot approve it');
SELECT set_config('app.user_id', 'dd100000-0000-0000-0000-000000000001', true);   -- Efua, second owner
UPDATE document_retention_policies SET status = 'approved' WHERE id = 'dd500000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT approved_by = 'dd400000-0000-0000-0000-000000000001' AND approved_at IS NOT NULL
                      FROM document_retention_policies WHERE id = 'dd500000-0000-0000-0000-000000000001'),
  'a second authorised member approves it; the approver is recorded');
SELECT test_expect_error($$UPDATE document_retention_policies SET legal_basis = 'Changed' WHERE id = 'dd500000-0000-0000-0000-000000000001'$$, '42501',
  'an approved retention policy cannot be edited');
SELECT test_expect_error($$UPDATE document_retention_policies SET status = 'draft' WHERE id = 'dd500000-0000-0000-0000-000000000001'$$, '23514',
  'an approved retention policy does not go back to draft');
SELECT test_expect_error($$DELETE FROM document_retention_policies WHERE id = 'dd500000-0000-0000-0000-000000000001'$$, '42501',
  'an approved retention policy is kept');
SELECT test_assert((SELECT count(*) = 2 FROM audit_logs WHERE entity_id = 'dd500000-0000-0000-0000-000000000001'
                       AND action IN ('retention_policy.drafted', 'retention_policy.approved') AND metadata ->> 'source' = 'database'),
  'drafting and approval are audited by the database');
-- Efua did not draft 'draft_only' (Ama did): she cannot rewrite it, nor approve different wording.
SELECT test_expect_error($$UPDATE document_retention_policies SET legal_basis = 'My own wording' WHERE id = 'dd500000-0000-0000-0000-000000000002'$$, '42501',
  'D10-0: only the drafter changes the wording of a draft retention policy');
SELECT test_expect_error($$UPDATE document_retention_policies SET legal_basis = 'My own wording', status = 'approved' WHERE id = 'dd500000-0000-0000-0000-000000000002'$$, '23514',
  'D10-0: an approver cannot change the wording in the same step as approving it');
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);

-- ------------------------------------------------- 2. retention dates
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000002', true);
SELECT test_expect_error($$UPDATE documents SET retention_until = current_date - 1, retention_policy_id = 'dd500000-0000-0000-0000-000000000001',
  retention_set_at = now() WHERE id = 'dd900000-0000-0000-0000-000000000001'$$, '42501',
  'D10-0: a member without document.retention cannot set a retention date');
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);
SELECT test_expect_error($$UPDATE documents SET retention_until = current_date - 1 WHERE id = 'dd900000-0000-0000-0000-000000000001'$$, '23514',
  'D10-0: a retention date needs a retention policy (no default period)');
SELECT test_expect_error($$UPDATE documents SET retention_until = current_date - 1, retention_policy_id = 'dd500000-0000-0000-0000-000000000002'
  WHERE id = 'dd900000-0000-0000-0000-000000000001'$$, '23514',
  'a retention date follows an approved policy, not a draft');
UPDATE documents SET retention_until = current_date - 1, retention_policy_id = 'dd500000-0000-0000-0000-000000000001'
 WHERE id::text LIKE 'dd900000%' AND id <> 'dd900000-0000-0000-0000-000000000003';
UPDATE documents SET retention_until = current_date + 30, retention_policy_id = 'dd500000-0000-0000-0000-000000000001'
 WHERE id = 'dd900000-0000-0000-0000-000000000003';
SELECT test_assert((SELECT bool_and(retention_set_by = 'a4000000-0000-0000-0000-000000000001' AND retention_set_at IS NOT NULL)
                      FROM documents WHERE id::text LIKE 'dd900000%'),
  'an authorised member sets retention dates under the approved policy; who and when are recorded');
SELECT test_assert((SELECT count(*) = 5 FROM audit_logs WHERE entity_id::text LIKE 'dd900000%' AND action = 'document.retention_set'
                       AND metadata ->> 'retentionPolicyId' = 'dd500000-0000-0000-0000-000000000001'),
  'each retention date is audited with its policy');

-- ------------------------------------------------- 3. archive
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000002', true);
SELECT test_expect_error($$UPDATE documents SET archived_at = now(), archive_reason = 'Tenancy ended' WHERE id = 'dd900000-0000-0000-0000-000000000001'$$, '42501',
  'D10-0: a member without document.delete cannot archive a document');
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);
SELECT test_expect_error($$UPDATE documents SET archived_at = now() WHERE id = 'dd900000-0000-0000-0000-000000000001'$$, '23514',
  'an archive states its reason');
UPDATE documents SET archived_at = now() - interval '1 year', archive_reason = 'Tenancy ended'
 WHERE id IN ('dd900000-0000-0000-0000-000000000001', 'dd900000-0000-0000-0000-000000000003', 'dd900000-0000-0000-0000-000000000004', 'dd900000-0000-0000-0000-000000000005');
SELECT test_assert((SELECT bool_and(archived_by = 'a4000000-0000-0000-0000-000000000001' AND archived_at > now() - interval '1 minute')
                      FROM documents WHERE archived_at IS NOT NULL AND id::text LIKE 'dd900000%'),
  'the archive records who archived it and when (the database time, not a back-dated one)');

-- ------------------------------------------------- 4. legal hold
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000002', true);
SELECT test_expect_error($$UPDATE documents SET legal_hold = true, legal_hold_reason = 'Dispute' WHERE id = 'dd900000-0000-0000-0000-000000000005'$$, '42501',
  'D10-0: a member without document.legal_hold cannot place a legal hold');
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);
SELECT test_expect_error($$UPDATE documents SET legal_hold = true WHERE id = 'dd900000-0000-0000-0000-000000000005'$$, '23514',
  'a legal hold states its reason');
UPDATE documents SET legal_hold = true, legal_hold_reason = 'Deposit dispute DSP-2026-14' WHERE id = 'dd900000-0000-0000-0000-000000000005';
SELECT test_assert((SELECT legal_hold_set_by = 'a4000000-0000-0000-0000-000000000001' AND legal_hold_set_at IS NOT NULL
                      FROM documents WHERE id = 'dd900000-0000-0000-0000-000000000005'),
  'the hold records who placed it and when');
SELECT test_expect_error($$UPDATE documents SET legal_hold_reason = 'Something else' WHERE id = 'dd900000-0000-0000-0000-000000000005'$$, '23514',
  'a hold''s recorded reason is not rewritten');

-- ------------------------------------------------- 5. purge: who and when
SELECT test_assert(app.document_purge_blockers('a0000000-0000-0000-0000-000000000001', 'dd900000-0000-0000-0000-000000000001') = '{}'
  AND app.document_purge_blockers('a0000000-0000-0000-0000-000000000001', 'dd900000-0000-0000-0000-000000000002') = ARRAY['not_archived']
  AND app.document_purge_blockers('a0000000-0000-0000-0000-000000000001', 'dd900000-0000-0000-0000-000000000003') = ARRAY['retention_not_ended']
  AND app.document_purge_blockers('a0000000-0000-0000-0000-000000000001', 'dd900000-0000-0000-0000-000000000005') = ARRAY['legal_hold'],
  'D10-0: the reasons a document cannot be purged are listed (not archived, retention not ended, legal hold)');
SELECT test_expect_error($$UPDATE document_versions SET purge_started_at = now(), purge_reason = 'Retention ended' WHERE id = 'dda00000-0000-0000-0000-000000000002'$$, '23514',
  'issue #4: a document that is not archived is not purged');
SELECT test_expect_error($$UPDATE document_versions SET purge_started_at = now(), purge_reason = 'Retention ended' WHERE id = 'dda00000-0000-0000-0000-000000000003'$$, '23514',
  'issue #4: a document is not purged before its retention date has passed');
SELECT test_expect_error($$UPDATE document_versions SET purge_started_at = now(), purge_reason = 'Retention ended' WHERE id = 'dda00000-0000-0000-0000-000000000005'$$, '23514',
  'issue #4: a document on legal hold is not purged');
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000002', true);
SELECT test_expect_error($$UPDATE document_versions SET purge_started_at = now(), purge_reason = 'Retention ended' WHERE id = 'dda00000-0000-0000-0000-000000000001'$$, '42501',
  'D10-0: a member without document.purge cannot purge, even an eligible document');
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);
SELECT test_expect_error($$UPDATE document_versions SET purge_started_at = now() WHERE id = 'dda00000-0000-0000-0000-000000000001'$$, '23514',
  'a purge states its reason');
SELECT test_expect_error($$UPDATE document_versions SET purge_started_at = now(), purge_reason = 'x', purged_at = now() WHERE id = 'dda00000-0000-0000-0000-000000000001'$$, '23514',
  'a purge is started and completed in two steps, around the storage deletion');
SELECT test_expect_error($$UPDATE document_versions SET purged_at = now() WHERE id = 'dda00000-0000-0000-0000-000000000001'$$, '23514',
  'a purge cannot be completed without being started');

-- A retention policy retired after the date was set no longer permits a purge.
SELECT set_config('app.user_id', 'dd100000-0000-0000-0000-000000000001', true);
INSERT INTO document_retention_policies (id, company_id, code, name, legal_basis) VALUES
  ('dd500000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'retired_later', 'Retired later', 'Old advice');
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);
UPDATE document_retention_policies SET status = 'approved' WHERE id = 'dd500000-0000-0000-0000-000000000003';
UPDATE documents SET retention_until = current_date - 1, retention_policy_id = 'dd500000-0000-0000-0000-000000000003' WHERE id = 'dd900000-0000-0000-0000-000000000004';
UPDATE document_retention_policies SET status = 'retired' WHERE id = 'dd500000-0000-0000-0000-000000000003';
SELECT test_expect_error($$UPDATE document_versions SET purge_started_at = now(), purge_reason = 'Retention ended' WHERE id = 'dda00000-0000-0000-0000-000000000004'$$, '23514',
  'D10-0: a purge needs the document''s policy to be approved now, not only when the date was set');

-- Step 1: Ama starts the purge of D1 (archived, no hold, retention ended, approved policy).
UPDATE document_versions SET purge_started_at = now() - interval '1 day', purge_reason = 'Retention ended under policy tenancy_files',
       purge_started_by = 'dd400000-0000-0000-0000-000000000001'
 WHERE id = 'dda00000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT purge_started_by = 'a4000000-0000-0000-0000-000000000001' AND purge_started_at > now() - interval '1 minute' AND purged_at IS NULL
                      FROM document_versions WHERE id = 'dda00000-0000-0000-0000-000000000001'),
  'issue #4: an authorised member starts the purge; who and when are the database''s record, not the request''s');
SELECT test_assert(NOT app.document_is_clean('a0000000-0000-0000-0000-000000000001', 'dd900000-0000-0000-0000-000000000001'),
  'D10-0: once a purge starts the version is no longer usable or downloadable');
SELECT test_expect_error($$UPDATE documents SET legal_hold = true, legal_hold_reason = 'Late claim' WHERE id = 'dd900000-0000-0000-0000-000000000001'$$, '23514',
  'a hold cannot be placed on content already being purged under an approved policy');
SELECT test_expect_error($$UPDATE documents SET archived_at = NULL WHERE id = 'dd900000-0000-0000-0000-000000000001'$$, '23514',
  'a document being purged stays archived');
SELECT test_expect_error($$UPDATE documents SET retention_until = current_date + 365 WHERE id = 'dd900000-0000-0000-0000-000000000001'$$, '23514',
  'the retention basis of a purge is kept as evidence');
SELECT test_expect_error($$UPDATE document_versions SET purge_started_at = NULL, purge_reason = NULL WHERE id = 'dda00000-0000-0000-0000-000000000001'$$, '42501',
  'a started purge cannot be undone');
SELECT test_expect_error($$UPDATE document_versions SET purge_reason = 'Another reason' WHERE id = 'dda00000-0000-0000-0000-000000000001'$$, '42501',
  'a started purge''s reason is not rewritten');
SELECT test_expect_error($$INSERT INTO document_versions (company_id, document_id, version_no, storage_key, file_name, mime_type, size_bytes, checksum_sha256)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'dd900000-0000-0000-0000-000000000001', 2, 'd10/1b', 'again.pdf', 'application/pdf', 5, decode(repeat('ff', 32), 'hex'))$$, '23514',
  'a document being purged takes no new versions');

-- Step 2: after the storage object is deleted, the purge is completed.
UPDATE document_versions SET purged_at = now() - interval '2 days' WHERE id = 'dda00000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT purged_at >= purge_started_at AND purged_at > now() - interval '1 minute' FROM document_versions WHERE id = 'dda00000-0000-0000-0000-000000000001'),
  'the purge is completed at the database''s time, never before it started');
SELECT test_expect_error($$UPDATE document_versions SET purged_at = now() + interval '1 day' WHERE id = 'dda00000-0000-0000-0000-000000000001'$$, '42501',
  'a completed purge is final');
SELECT test_assert((SELECT storage_key = 'd10/1' AND file_name = 'tenancy-1.pdf' AND checksum_sha256 = decode(repeat('a1', 32), 'hex') AND size_bytes = 101
                      FROM document_versions WHERE id = 'dda00000-0000-0000-0000-000000000001'),
  'issue #4: the version record stays as evidence of what was removed');
SELECT test_assert((SELECT count(*) = 2 FROM audit_logs WHERE entity_id = 'dd900000-0000-0000-0000-000000000001'
                       AND action IN ('document.purge_started', 'document.purged')
                       AND metadata ->> 'checksumSha256' = repeat('a1', 32) AND metadata ->> 'versionId' = 'dda00000-0000-0000-0000-000000000001'
                       AND metadata ->> 'source' = 'database' AND actor_membership_id = 'a4000000-0000-0000-0000-000000000001'),
  'both purge steps are audited by the database with the version and its checksum');
SELECT test_expect_error($$DELETE FROM document_versions WHERE id = 'dda00000-0000-0000-0000-000000000001'$$, '42501',
  'issue #4: a version record is never deleted, purged or not');

-- ------------------------------------------------- 6. existing version rules still hold
SELECT test_expect_error($$UPDATE document_versions SET file_name = 'renamed.pdf' WHERE id = 'dda00000-0000-0000-0000-000000000002'$$, '42501',
  'an uploaded version''s file and checksum never change');
SELECT test_expect_error($$UPDATE document_versions SET scan_status = 'infected' WHERE id = 'dda00000-0000-0000-0000-000000000002'$$, '23514',
  'a final scan result still cannot change');
SELECT test_expect_error($$INSERT INTO audit_logs (company_id, actor_type, action, entity_type, entity_id)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'user', 'document.purged', 'document', 'dd900000-0000-0000-0000-000000000002')$$, '42501',
  'D10-0: the application cannot write a purge, hold, retention or archive audit record itself');
SELECT test_expect_error($$INSERT INTO audit_logs (company_id, actor_type, action, entity_type, entity_id)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'user', 'template.activated', 'document_template', 'dd900000-0000-0000-0000-000000000002')$$, '42501',
  'nor a template audit record');

-- ------------------------------------------------- 7. only a member or the platform service purges
RESET ROLE;
SELECT test_expect_error($$UPDATE document_versions SET purge_started_at = now(), purge_reason = 'x' WHERE id = 'dda00000-0000-0000-0000-000000000004'$$, '42501',
  'D10-0: a database login other than a member or the platform service cannot purge');
UPDATE documents SET retention_policy_id = 'dd500000-0000-0000-0000-000000000001' WHERE id = 'dd900000-0000-0000-0000-000000000004';
SET LOCAL ROLE estatepro_platform;
SELECT test_expect_error($$UPDATE documents SET legal_hold = true, legal_hold_reason = 'Platform' WHERE id = 'dd900000-0000-0000-0000-000000000004'$$, '42501',
  'the platform service cannot place legal holds: those are the company''s decisions');
SELECT test_expect_error($$UPDATE documents SET retention_until = current_date + 1 WHERE id = 'dd900000-0000-0000-0000-000000000004'$$, '42501',
  'nor change retention dates');
UPDATE document_versions SET purge_started_at = now(), purge_reason = 'Approved purge request' WHERE id = 'dda00000-0000-0000-0000-000000000004';
SELECT test_assert((SELECT purge_started_by IS NULL FROM document_versions WHERE id = 'dda00000-0000-0000-0000-000000000004')
  AND (SELECT actor_type = 'platform_staff' FROM audit_logs WHERE entity_id = 'dd900000-0000-0000-0000-000000000004' AND action = 'document.purge_started'),
  'the platform service can perform a purge of an eligible document, audited as the platform');
SELECT test_expect_error($$DELETE FROM document_versions WHERE id = 'dda00000-0000-0000-0000-000000000004'$$, '42501',
  'the platform service cannot delete a version record either');
RESET ROLE;
SET LOCAL ROLE estatepro_app;

-- ------------------------------------------------- 8. company and portal isolation
SELECT set_config('app.company_id', 'b0000000-0000-0000-0000-000000000001', true), set_config('app.user_id', 'b1000000-0000-0000-0000-000000000001', true);
SELECT test_assert((SELECT count(*) = 0 FROM document_retention_policies) AND (SELECT count(*) = 0 FROM documents WHERE id::text LIKE 'dd900000%'),
  'D10-0: another company sees none of these policies or documents');
WITH touched AS (UPDATE document_versions SET purge_started_at = now(), purge_reason = 'x' WHERE id = 'dda00000-0000-0000-0000-000000000003' RETURNING 1)
SELECT test_assert((SELECT count(*) = 0 FROM touched), 'another company cannot start a purge of this company''s documents (row-level security)');
WITH touched AS (UPDATE documents SET legal_hold = false WHERE id = 'dd900000-0000-0000-0000-000000000005' RETURNING 1)
SELECT test_assert((SELECT count(*) = 0 FROM touched), 'nor release its legal holds');
INSERT INTO documents (id, company_id, title, document_type_code, category) VALUES
  ('dd900000-0000-0000-0000-000000000009', 'b0000000-0000-0000-0000-000000000001', 'London file', 'lease', 'legal');
SELECT test_expect_error($$UPDATE documents SET retention_until = current_date, retention_policy_id = 'dd500000-0000-0000-0000-000000000001'
  WHERE id = 'dd900000-0000-0000-0000-000000000009'$$, '23514',
  'another company cannot place its documents under this company''s policy');
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true), set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);

-- D2 (current, clean) is shared with Abena and put on hold: her portal can read it, but she cannot release the hold.
INSERT INTO document_links (company_id, document_id, entity_type, entity_id)
VALUES ('a0000000-0000-0000-0000-000000000001', 'dd900000-0000-0000-0000-000000000002', 'lease', 'ab000000-0000-0000-0000-000000000001');
INSERT INTO document_shares (company_id, document_id, shared_with_contact_id, permission, shared_by)
VALUES ('a0000000-0000-0000-0000-000000000001', 'dd900000-0000-0000-0000-000000000002', 'a5000000-0000-0000-0000-000000000002', 'view', 'a4000000-0000-0000-0000-000000000001');
UPDATE documents SET legal_hold = true, legal_hold_reason = 'Tenant complaint' WHERE id = 'dd900000-0000-0000-0000-000000000002';
SELECT set_config('app.user_id', 'dd100000-0000-0000-0000-000000000002', true), set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000002', true);
SELECT test_assert((SELECT count(*) = 0 FROM document_retention_policies) AND (SELECT count(*) = 1 FROM documents WHERE id = 'dd900000-0000-0000-0000-000000000002'),
  'D10-0: a portal member sees the document shared with them but no retention policies');
WITH touched AS (UPDATE documents SET legal_hold = false WHERE id = 'dd900000-0000-0000-0000-000000000002' RETURNING 1)
SELECT test_assert((SELECT count(*) = 0 FROM touched), 'a portal member cannot release a hold on a document shared with them (no portal writes to documents)');
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true), set_config('app.contact_id', '', true);
SELECT test_assert((SELECT legal_hold FROM documents WHERE id = 'dd900000-0000-0000-0000-000000000002'), 'the hold is still in place');

-- ------------------------------------------------- 9. legal hold release
UPDATE documents SET legal_hold = false WHERE id = 'dd900000-0000-0000-0000-000000000005';
SELECT test_assert((SELECT legal_hold_reason IS NULL AND legal_hold_set_by IS NULL FROM documents WHERE id = 'dd900000-0000-0000-0000-000000000005')
  AND (SELECT count(*) = 1 FROM audit_logs WHERE entity_id = 'dd900000-0000-0000-0000-000000000005' AND action = 'document.legal_hold_released'
        AND metadata ->> 'legalHoldReason' = 'Deposit dispute DSP-2026-14'),
  'releasing a hold clears it on the document; the audit record keeps the hold''s reason');

-- ------------------------------------------------- 10. templates
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000002', true);
SELECT test_expect_error($$INSERT INTO document_templates (company_id, template_type, locale_code, code, name, body_inline)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'rent_receipt', 'en-GH', 'receipt', 'Receipt', '<p>{{amount}}</p>')$$, '42501',
  'D10-0: a member without template.manage cannot create a template');
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);
SELECT test_expect_error($$INSERT INTO document_templates (company_id, template_type, locale_code, code, name, body_inline, status)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'rent_receipt', 'en-GH', 'receipt', 'Receipt', '<p>{{amount}}</p>', 'active')$$, '23514',
  'a template starts as a draft');
SELECT test_expect_error($$INSERT INTO document_templates (company_id, template_type, locale_code, code, name, body_inline, legal_review_status)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'lease_agreement', 'en-GH', 'lease', 'Lease', '<p>{{rent}}</p>', 'reviewed')$$, '23514',
  'a template starts unreviewed');
INSERT INTO document_templates (id, company_id, template_type, jurisdiction_code, locale_code, code, name, body_inline, created_by) VALUES
  ('dd600000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'lease_agreement', 'GH', 'en-GH', 'residential_lease', 'Residential lease', '<p>{{rent}}</p>', NULL);
SELECT test_assert((SELECT created_by = 'a4000000-0000-0000-0000-000000000001' AND legal_review_status = 'not_reviewed'
                      FROM document_templates WHERE id = 'dd600000-0000-0000-0000-000000000001'),
  'a company template is a draft labelled not reviewed, created by the member');
SELECT test_expect_error($$UPDATE document_templates SET legal_review_status = 'reviewed' WHERE id = 'dd600000-0000-0000-0000-000000000001'$$, '23514',
  'D10-0: a legal review is recorded with a note of what was reviewed');
UPDATE document_templates SET legal_review_status = 'reviewed', legal_review_note = 'Reviewed by company counsel for Ghana residential lets (test)'
 WHERE id = 'dd600000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT legal_reviewed_by = 'a4000000-0000-0000-0000-000000000001' AND legal_reviewed_at IS NOT NULL
                      FROM document_templates WHERE id = 'dd600000-0000-0000-0000-000000000001'),
  'the company member who recorded the review is kept');
SELECT test_expect_error($$UPDATE document_templates SET legal_review_note = 'A wider review' WHERE id = 'dd600000-0000-0000-0000-000000000001'$$, '23514',
  'D10-0: a recorded review keeps the note its reviewer wrote');
UPDATE document_templates SET body_inline = '<p>{{rent}} {{deposit}}</p>' WHERE id = 'dd600000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT legal_review_status = 'not_reviewed' AND legal_reviewed_by IS NULL FROM document_templates WHERE id = 'dd600000-0000-0000-0000-000000000001'),
  'D10-0: changing the wording of a reviewed draft withdraws the review');
UPDATE document_templates SET status = 'active' WHERE id = 'dd600000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT activated_by = 'a4000000-0000-0000-0000-000000000001' AND activated_at IS NOT NULL FROM document_templates WHERE id = 'dd600000-0000-0000-0000-000000000001'),
  'activation records who and when');
SELECT test_expect_error($$UPDATE document_templates SET body_inline = '<p>changed</p>' WHERE id = 'dd600000-0000-0000-0000-000000000001'$$, '42501',
  'D10-0: an active template''s wording cannot change');
SELECT test_expect_error($$UPDATE document_templates SET legal_review_status = 'reviewed', legal_review_note = 'late' WHERE id = 'dd600000-0000-0000-0000-000000000001'$$, '42501',
  'nor can its review status');
SELECT test_expect_error($$UPDATE document_templates SET version_no = 9 WHERE id = 'dd600000-0000-0000-0000-000000000001'$$, '42501',
  'a template''s identity and version number never change');
SELECT test_expect_error($$UPDATE document_templates SET status = 'draft' WHERE id = 'dd600000-0000-0000-0000-000000000001'$$, '23514',
  'an active template does not go back to draft');
INSERT INTO document_templates (id, company_id, template_type, jurisdiction_code, locale_code, code, name, body_inline, version_no, supersedes_id) VALUES
  ('dd600000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'lease_agreement', 'GH', 'en-GH', 'residential_lease', 'Residential lease', '<p>v2</p>', 2,
   'dd600000-0000-0000-0000-000000000001');
SELECT test_expect_error($$UPDATE document_templates SET status = 'active' WHERE id = 'dd600000-0000-0000-0000-000000000002'$$, '23505',
  'one active version per template code, jurisdiction and language');
UPDATE document_templates SET status = 'retired' WHERE id = 'dd600000-0000-0000-0000-000000000001';
UPDATE document_templates SET status = 'active' WHERE id = 'dd600000-0000-0000-0000-000000000002';
SELECT test_expect_error($$UPDATE document_templates SET status = 'active' WHERE id = 'dd600000-0000-0000-0000-000000000001'$$, '23514',
  'a retired template is not reactivated');
SELECT test_expect_error($$DELETE FROM document_templates WHERE id = 'dd600000-0000-0000-0000-000000000001'$$, '42501',
  'a template that was used is kept');
SELECT test_assert((SELECT array_agg(action ORDER BY action) FROM audit_logs WHERE entity_id = 'dd600000-0000-0000-0000-000000000001')
  = ARRAY['template.activated', 'template.drafted', 'template.retired', 'template.review_recorded', 'template.review_withdrawn'],
  'template drafting, review, activation and retirement are audited by the database');

-- Platform templates: non-legal structural examples only, never "reviewed".
RESET ROLE;
SELECT test_expect_error($$INSERT INTO document_templates (company_id, template_type, locale_code, code, name, body_inline)
  VALUES (NULL, 'lease_agreement', 'en-GH', 'platform_lease', 'Lease', '<p>x</p>')$$, '23514',
  'D10-0: EstatePro cannot ship a legal template (lease, agreement, notice...) as a platform default');
SELECT test_expect_error($$INSERT INTO document_templates (company_id, template_type, locale_code, code, name, body_inline)
  VALUES (NULL, 'notice', 'en-GH', 'platform_notice', 'Notice', '<p>x</p>')$$, '23514',
  'nor a notice');
INSERT INTO document_templates (id, company_id, template_type, locale_code, code, name, body_inline) VALUES
  ('dd600000-0000-0000-0000-000000000003', NULL, 'rent_receipt', 'en-GH', 'receipt_example', 'Receipt layout example', '<p>{{amount}}</p>');
SET LOCAL ROLE estatepro_app;
SELECT test_assert((SELECT count(*) = 1 FROM document_templates WHERE id = 'dd600000-0000-0000-0000-000000000003'),
  'a non-legal structural example can be a platform template, readable by companies');
UPDATE document_templates SET name = 'Changed' WHERE id = 'dd600000-0000-0000-0000-000000000003';
SELECT test_assert((SELECT name = 'Receipt layout example' FROM document_templates WHERE id = 'dd600000-0000-0000-0000-000000000003'),
  'a company cannot change a platform template (row-level security)');
SELECT set_config('app.user_id', 'dd100000-0000-0000-0000-000000000002', true), set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000002', true);
SELECT test_assert((SELECT count(*) = 0 FROM document_templates),
  'D10-0: a portal member sees no templates, not even platform examples');
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true), set_config('app.contact_id', '', true);

-- ------------------------------------------------- 11. required-document rules
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000002', true);
SELECT test_expect_error($$INSERT INTO required_document_rules (company_id, jurisdiction_code, applies_to, document_type_code)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'GH', 'lease', 'identity')$$, '42501',
  'D10-0: a member without document_rule.manage cannot change a checklist rule');
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);
INSERT INTO required_document_rules (id, company_id, jurisdiction_code, applies_to, document_type_code)
VALUES ('dd700000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'GH', 'lease', 'identity');
SELECT set_config('app.user_id', 'dd100000-0000-0000-0000-000000000002', true), set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000002', true);
SELECT test_assert((SELECT count(*) = 0 FROM required_document_rules), 'a portal member sees no checklist rules');
SELECT set_config('app.company_id', 'b0000000-0000-0000-0000-000000000001', true), set_config('app.user_id', 'b1000000-0000-0000-0000-000000000001', true),
       set_config('app.contact_id', '', true);
SELECT test_assert((SELECT count(*) = 0 FROM required_document_rules), 'another company sees none of this company''s checklist rules');


-- ------------------------------------------------- 12. review corrections
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true), set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);
-- A document starts with no hold, archive or retention (these need their own permission, actor and audit).
SELECT test_expect_error($$INSERT INTO documents (company_id, title, document_type_code, category, legal_hold, legal_hold_reason, legal_hold_set_at)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'Preset hold', 'lease', 'legal', true, 'x', now())$$, '23514',
  'D10-0: a document cannot be created already on legal hold');
SELECT test_expect_error($$INSERT INTO documents (company_id, title, document_type_code, category, archived_at, archive_reason)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'Preset archive', 'lease', 'legal', now(), 'x')$$, '23514',
  'nor already archived');
SELECT test_expect_error($$INSERT INTO documents (company_id, title, document_type_code, category, retention_until, retention_policy_id, retention_set_at)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'Preset retention', 'lease', 'legal', current_date - 1, 'dd500000-0000-0000-0000-000000000001', now())$$, '23514',
  'nor with a retention date');

-- A version still being scanned is not purged (its scan finishes and releases the upload first).
INSERT INTO documents (id, company_id, title, document_type_code, category)
VALUES ('dd900000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000001', 'Pending scan', 'lease', 'legal');
INSERT INTO document_versions (id, company_id, document_id, version_no, storage_key, file_name, mime_type, size_bytes, checksum_sha256)
VALUES ('dda00000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000001', 'dd900000-0000-0000-0000-000000000006', 1,
        'd10/6', 'pending.pdf', 'application/pdf', 106, decode(repeat('a6', 32), 'hex'));
UPDATE documents SET current_version_id = 'dda00000-0000-0000-0000-000000000006', archived_at = now(), archive_reason = 'Duplicate',
       retention_until = current_date - 1, retention_policy_id = 'dd500000-0000-0000-0000-000000000001'
 WHERE id = 'dd900000-0000-0000-0000-000000000006';
SELECT test_assert(app.document_purge_blockers('a0000000-0000-0000-0000-000000000001', 'dd900000-0000-0000-0000-000000000006') = ARRAY['scan_pending'],
  'the purge blockers show a scan still in progress');
SELECT test_expect_error($$UPDATE document_versions SET purge_started_at = now(), purge_reason = 'Retention ended' WHERE id = 'dda00000-0000-0000-0000-000000000006'$$, '23514',
  'D10-0: a version whose scan is still pending cannot be purged');
UPDATE document_versions SET scan_status = 'clean', scanned_at = now() WHERE id = 'dda00000-0000-0000-0000-000000000006';
SELECT test_assert(app.document_purge_blockers('a0000000-0000-0000-0000-000000000001', 'dd900000-0000-0000-0000-000000000006') = '{}',
  'once scanned, it may be purged');

-- A grant limited to offices does not satisfy these database checks (fail closed until the API checks offices).
RESET ROLE;
INSERT INTO roles (id, company_id, key, name, audience) VALUES
  ('dd800000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'office_records', 'Office records', 'staff');
INSERT INTO role_permissions (role_id, permission_key, scope) VALUES ('dd800000-0000-0000-0000-000000000001', 'document.legal_hold', 'office');
INSERT INTO users (id, email, display_name) VALUES ('dd100000-0000-0000-0000-000000000003', 'kojo.d10@example.test', 'Kojo Asante');
INSERT INTO company_memberships (id, company_id, user_id, role_id, membership_type, status, mfa_required) VALUES
  ('dd400000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'dd100000-0000-0000-0000-000000000003',
   'dd800000-0000-0000-0000-000000000001', 'staff', 'active', false);
SET LOCAL ROLE estatepro_app;
SELECT set_config('app.user_id', 'dd100000-0000-0000-0000-000000000003', true);
SELECT test_expect_error($$UPDATE documents SET legal_hold = true, legal_hold_reason = 'Claim' WHERE id = 'dd900000-0000-0000-0000-000000000003'$$, '42501',
  'D10-0: an office-scoped legal-hold grant is refused by the database');
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);

-- The audit function runs only from its own triggers: the application cannot attach it elsewhere.
SELECT test_assert(NOT has_function_privilege('estatepro_app', 'app.document_controls_audit()', 'EXECUTE'),
  'D10-0: the application role cannot execute the database audit function');
-- Since 0051 the runtime roles cannot create temporary tables (suite 37), so the database owner
-- creates each look-alike and hands it to the application role, as if the application had made it.
RESET ROLE;
CREATE TEMP TABLE document_retention_policies (id uuid, company_id uuid, status text);
ALTER TABLE pg_temp.document_retention_policies OWNER TO estatepro_app;
SET LOCAL ROLE estatepro_app;
SELECT test_expect_error($$CREATE TRIGGER forged AFTER INSERT ON pg_temp.document_retention_policies FOR EACH ROW EXECUTE FUNCTION app.document_controls_audit()$$, '42501',
  'nor attach it to a look-alike table to forge audit records');
DROP TABLE pg_temp.document_retention_policies;

-- Temporary tables cannot stand in for the tables the controls read: the draft policy stays a draft,
-- and D1's purge stays started, whatever a session's own look-alike tables say.
RESET ROLE;
CREATE TEMP TABLE document_retention_policies AS SELECT * FROM public.document_retention_policies;
ALTER TABLE pg_temp.document_retention_policies OWNER TO estatepro_app;
SET LOCAL ROLE estatepro_app;
UPDATE pg_temp.document_retention_policies SET status = 'approved';
SELECT test_expect_error($$UPDATE documents SET retention_until = current_date + 30, retention_policy_id = 'dd500000-0000-0000-0000-000000000002' WHERE id = 'dd900000-0000-0000-0000-000000000003'$$, '23514',
  'D10-0: a temporary look-alike policy table does not make a draft policy approved');
RESET ROLE;
CREATE TEMP TABLE document_versions (LIKE public.document_versions);
ALTER TABLE pg_temp.document_versions OWNER TO estatepro_app;
SET LOCAL ROLE estatepro_app;
SELECT test_assert(app.document_purge_started('a0000000-0000-0000-0000-000000000001', 'dd900000-0000-0000-0000-000000000001'),
  'D10-0: an empty temporary version table does not hide a started purge');
SELECT test_expect_error($$UPDATE documents SET archived_at = NULL WHERE id = 'dd900000-0000-0000-0000-000000000001'$$, '23514',
  'nor lets a document being purged be restored');
DROP TABLE pg_temp.document_retention_policies, pg_temp.document_versions;
SELECT test_assert(NOT EXISTS (
    SELECT 1 FROM pg_proc p
     WHERE p.pronamespace = 'app'::regnamespace
       AND p.proname IN ('member_may', 'require_member_permission', 'document_retention_policies_guard', 'document_purge_started',
                         'document_purge_started_locked', 'documents_controls_guard', 'documents_controls_insert_guard', 'document_purge_blockers',
                         'document_versions_guard', 'document_is_clean', 'document_templates_guard', 'required_document_rules_guard',
                         'document_controls_audit', 'audit_logs_origin_guard', 'membership_has_permission')
       AND NOT coalesce(array_to_string(p.proconfig, ',') LIKE '%search_path=%pg_temp', false)),
  'D10-0: every document-control function searches the temporary schema last');

ROLLBACK;
\echo '35_document_controls_d10_0: all assertions passed'
