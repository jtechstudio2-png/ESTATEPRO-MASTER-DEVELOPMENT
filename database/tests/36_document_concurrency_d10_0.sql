-- =============================================================================
-- D10-0: document purge under concurrent and interrupted operations (migration
-- 0050). Two runtime sessions (dblink) race on committed rows, as two members
-- or a member and a job would. Committed rows are removed at the end.
-- =============================================================================
\set ON_ERROR_STOP 1
CREATE EXTENSION IF NOT EXISTS dblink;

-- Each asynchronous result is read until the connection is idle again.
CREATE FUNCTION pg_temp.finish(p_conn text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  outcome text;
BEGIN
  SELECT status INTO outcome FROM dblink_get_result(p_conn, false) AS r(status text);
  PERFORM * FROM dblink_get_result(p_conn, false) AS r(status text);
  RETURN coalesce(nullif(dblink_error_message(p_conn), 'OK'), outcome);
END
$$;

SELECT dblink_connect('a', 'dbname=' || current_database());
SELECT dblink_connect('b', 'dbname=' || current_database());
SELECT dblink_exec(c, 'SET ROLE estatepro_app'),
       dblink_exec(c, $$SET app.company_id = 'a0000000-0000-0000-0000-000000000001'$$),
       dblink_exec(c, $$SET app.user_id = 'a1000000-0000-0000-0000-000000000001'$$)
  FROM unnest(ARRAY['a', 'b']) AS c;

-- Committed fixtures: a policy drafted by Efua (second owner) and approved by
-- Ama; five archived documents whose retention under it has ended.
INSERT INTO users (id, email, display_name) VALUES ('dd100000-0000-0000-0000-000000000011', 'efua.race@example.test', 'Efua Sarpong');
INSERT INTO company_memberships (id, company_id, user_id, role_id, membership_type, status, mfa_required) VALUES
  ('dd400000-0000-0000-0000-000000000011', 'a0000000-0000-0000-0000-000000000001', 'dd100000-0000-0000-0000-000000000011',
   (SELECT id FROM roles WHERE key = 'company_owner' AND company_id IS NULL), 'staff', 'active', false);
INSERT INTO document_retention_policies (id, company_id, code, name, legal_basis, created_by) VALUES
  ('dd500000-0000-0000-0000-000000000011', 'a0000000-0000-0000-0000-000000000001', 'race_files', 'Race files', 'Test record only', 'dd400000-0000-0000-0000-000000000011');
SET ROLE estatepro_app;
SET app.company_id = 'a0000000-0000-0000-0000-000000000001';
SET app.user_id = 'a1000000-0000-0000-0000-000000000001';
UPDATE document_retention_policies SET status = 'approved' WHERE id = 'dd500000-0000-0000-0000-000000000011';
INSERT INTO documents (id, company_id, title, document_type_code, category)
SELECT ('dd900000-0000-0000-0000-0000000000' || n)::uuid, 'a0000000-0000-0000-0000-000000000001', 'Race file ' || n, 'lease', 'legal'
  FROM generate_series(11, 15) n;
INSERT INTO document_versions (id, company_id, document_id, version_no, storage_key, file_name, mime_type, size_bytes, checksum_sha256, scan_status)
SELECT ('dda00000-0000-0000-0000-0000000000' || n)::uuid, 'a0000000-0000-0000-0000-000000000001', ('dd900000-0000-0000-0000-0000000000' || n)::uuid, 1,
       'race/' || n, 'race-' || n || '.pdf', 'application/pdf', n, decode(repeat(n::text, 32), 'hex'), 'clean'
  FROM generate_series(11, 15) n;
UPDATE documents SET current_version_id = replace(id::text, 'dd9', 'dda')::uuid, archived_at = now(), archive_reason = 'Tenancy ended',
       retention_until = current_date - 1, retention_policy_id = 'dd500000-0000-0000-0000-000000000011'
 WHERE id::text LIKE 'dd900000-0000-0000-0000-0000000000%';
SELECT test_assert((SELECT count(*) = 5 FROM documents WHERE id::text LIKE 'dd900000-0000-0000-0000-0000000000%'
                       AND app.document_purge_blockers(company_id, id) = '{}'),
  'fixture: five documents are eligible for purge');

-- ------------------------------------------------- 1. two purges of the same version
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$UPDATE document_versions SET purge_started_at = now(), purge_reason = 'Member A' WHERE id = 'dda00000-0000-0000-0000-000000000011'$$);
SELECT dblink_send_query('b', $$UPDATE document_versions SET purge_started_at = now(), purge_reason = 'Member B' WHERE id = 'dda00000-0000-0000-0000-000000000011'$$);
SELECT pg_sleep(0.3);
SELECT test_assert(dblink_is_busy('b') = 1, 'D10-0: a second purge of the same version waits for the first');
SELECT dblink_exec('a', 'COMMIT');
SELECT test_assert(pg_temp.finish('b') LIKE '%cannot be changed or undone once started%',
  'D10-0: the second purge is refused once the first commits; the first is not overwritten');
SELECT test_assert((SELECT purge_reason = 'Member A' FROM document_versions WHERE id = 'dda00000-0000-0000-0000-000000000011')
  AND (SELECT count(*) = 1 FROM audit_logs WHERE entity_id = 'dd900000-0000-0000-0000-000000000011' AND action = 'document.purge_started'),
  'one purge is recorded and audited once');

-- A job-style start (only rows not yet started) simply finds nothing to do.
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$UPDATE document_versions SET purge_started_at = now(), purge_reason = 'Run 1' WHERE id = 'dda00000-0000-0000-0000-000000000012' AND purge_started_at IS NULL$$);
SELECT dblink_send_query('b', $$UPDATE document_versions SET purge_started_at = now(), purge_reason = 'Run 2' WHERE id = 'dda00000-0000-0000-0000-000000000012' AND purge_started_at IS NULL$$);
SELECT pg_sleep(0.3);
SELECT dblink_exec('a', 'COMMIT');
SELECT test_assert(pg_temp.finish('b') = 'UPDATE 0', 'a second run that starts only unstarted purges changes nothing');

-- ------------------------------------------------- 2. legal hold against purge
-- The hold commits first: the purge, which waits on the document, then sees it.
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$UPDATE documents SET legal_hold = true, legal_hold_reason = 'Claim received' WHERE id = 'dd900000-0000-0000-0000-000000000013'$$);
SELECT dblink_send_query('b', $$UPDATE document_versions SET purge_started_at = now(), purge_reason = 'Retention ended' WHERE id = 'dda00000-0000-0000-0000-000000000013'$$);
SELECT pg_sleep(0.3);
SELECT test_assert(dblink_is_busy('b') = 1, 'D10-0: a purge waits for a legal hold being placed on the document');
SELECT dblink_exec('a', 'COMMIT');
SELECT test_assert(pg_temp.finish('b') LIKE '%cannot be purged: legal_hold%', 'D10-0: the purge then sees the hold and is refused');
SELECT test_assert((SELECT purge_started_at IS NULL FROM document_versions WHERE id = 'dda00000-0000-0000-0000-000000000013'), 'the held content is untouched');

-- The purge starts first: the hold, which waits on the document, then sees it.
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$UPDATE document_versions SET purge_started_at = now(), purge_reason = 'Retention ended' WHERE id = 'dda00000-0000-0000-0000-000000000014'$$);
SELECT dblink_send_query('b', $$UPDATE documents SET legal_hold = true, legal_hold_reason = 'Late claim' WHERE id = 'dd900000-0000-0000-0000-000000000014'$$);
SELECT pg_sleep(0.3);
SELECT test_assert(dblink_is_busy('b') = 1, 'D10-0: a legal hold waits for a purge being started on the document');
SELECT dblink_exec('a', 'COMMIT');
SELECT test_assert(pg_temp.finish('b') LIKE '%already being purged%', 'D10-0: the hold is then refused with the reason; neither change is lost silently');

-- A new version waits for a purge being started on its document, then is refused.
-- (The claim on D13 is settled: its hold is released first.)
SELECT dblink_exec('a', $$UPDATE documents SET legal_hold = false WHERE id = 'dd900000-0000-0000-0000-000000000013'$$);
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$UPDATE document_versions SET purge_started_at = now(), purge_reason = 'Retention ended' WHERE id = 'dda00000-0000-0000-0000-000000000013'$$);
SELECT dblink_send_query('b', $$INSERT INTO document_versions (company_id, document_id, version_no, storage_key, file_name, mime_type, size_bytes, checksum_sha256)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'dd900000-0000-0000-0000-000000000013', 2, 'race/13b', 'race-13b.pdf', 'application/pdf', 1, decode(repeat('cd', 32), 'hex'))$$);
SELECT pg_sleep(0.3);
SELECT test_assert(dblink_is_busy('b') = 1, 'D10-0: a new version waits for a purge being started on its document');
SELECT dblink_exec('a', 'COMMIT');
SELECT test_assert(pg_temp.finish('b') LIKE '%takes no new versions%', 'D10-0: the new version is then refused; the purged document gains no unpurged content');

-- ------------------------------------------------- 3. interrupted purges
-- Interrupted before the start commits (the session is lost): nothing changes.
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$UPDATE document_versions SET purge_started_at = now(), purge_reason = 'Lost session' WHERE id = 'dda00000-0000-0000-0000-000000000015'$$);
SELECT dblink_disconnect('a');
SELECT test_assert((SELECT purge_started_at IS NULL FROM document_versions WHERE id = 'dda00000-0000-0000-0000-000000000015')
  AND NOT EXISTS (SELECT 1 FROM audit_logs WHERE entity_id = 'dd900000-0000-0000-0000-000000000015' AND action LIKE 'document.purge%')
  AND app.document_is_clean('a0000000-0000-0000-0000-000000000001', 'dd900000-0000-0000-0000-000000000015'),
  'D10-0: a purge interrupted before it is recorded leaves the version unchanged and unaudited');
RESET ROLE;   -- only a superuser opens a dblink connection without a password
SELECT dblink_connect('a', 'dbname=' || current_database());
SET ROLE estatepro_app;
SELECT dblink_exec('a', 'SET ROLE estatepro_app'), dblink_exec('a', $$SET app.company_id = 'a0000000-0000-0000-0000-000000000001'$$),
       dblink_exec('a', $$SET app.user_id = 'a1000000-0000-0000-0000-000000000001'$$);

-- Interrupted after the start, before completion (storage deletion failed or the
-- worker stopped): the content is already unusable and the purge stays pending.
SELECT test_assert((SELECT count(*) = 4 FROM document_versions WHERE id::text LIKE 'dda00000-0000-0000-0000-0000000000%' AND purge_started_at IS NOT NULL AND purged_at IS NULL)
  AND NOT app.document_is_clean('a0000000-0000-0000-0000-000000000001', 'dd900000-0000-0000-0000-000000000011'),
  'D10-0: a purge interrupted after it started stays visible as pending and its content is not usable');
-- Re-running completes it; two completions racing record one.
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$UPDATE document_versions SET purged_at = now() WHERE id = 'dda00000-0000-0000-0000-000000000011' AND purged_at IS NULL$$);
SELECT dblink_send_query('b', $$UPDATE document_versions SET purged_at = now() WHERE id = 'dda00000-0000-0000-0000-000000000011'$$);
SELECT pg_sleep(0.3);
SELECT dblink_exec('a', 'COMMIT');
SELECT test_assert(pg_temp.finish('b') LIKE '%cannot be changed or undone once started%', 'D10-0: a second completion is refused; the first stands');
SELECT test_assert((SELECT count(*) = 1 FROM audit_logs WHERE entity_id = 'dd900000-0000-0000-0000-000000000011' AND action = 'document.purged'),
  'the completed purge is audited once');
SELECT test_assert((SELECT dblink_exec('b', $$UPDATE document_versions SET purged_at = now() WHERE id = 'dda00000-0000-0000-0000-000000000011' AND purged_at IS NULL$$)) = 'UPDATE 0',
  'a repeated completion run finds nothing left to do');

-- ------------------------------------------------- clean-up
SELECT dblink_disconnect('a'), dblink_disconnect('b');
RESET ROLE;
RESET app.user_id;
RESET app.company_id;
SET session_replication_role = replica;  -- the evidence guards would refuse the clean-up
DELETE FROM audit_logs WHERE entity_id::text LIKE 'dd9%' OR entity_id::text LIKE 'dd5%';
UPDATE documents SET current_version_id = NULL WHERE id::text LIKE 'dd9%';
DELETE FROM document_versions WHERE id::text LIKE 'dda%';
DELETE FROM documents WHERE id::text LIKE 'dd9%';
DELETE FROM document_retention_policies WHERE id::text LIKE 'dd5%';
DELETE FROM company_memberships WHERE id::text LIKE 'dd4%';
DELETE FROM users WHERE id::text LIKE 'dd1%';
SET session_replication_role = origin;
SELECT test_assert((SELECT count(*) = 0 FROM documents WHERE id::text LIKE 'dd9%') AND (SELECT count(*) = 0 FROM document_retention_policies WHERE id::text LIKE 'dd5%'),
  'clean-up: no committed document rows remain');
DROP EXTENSION dblink;
\echo '36_document_concurrency_d10_0: all assertions passed'
