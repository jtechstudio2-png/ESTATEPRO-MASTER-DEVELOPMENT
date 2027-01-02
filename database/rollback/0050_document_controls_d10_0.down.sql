-- =============================================================================
-- Rollback of migration 0050 (D10-0 document controls: retention policies,
-- legal hold, archive, two-step content purge, template status and legal
-- review, portal denial, database-written audit).
--
-- NOT applied by database/scripts/verify.sh or any deployment step. Run only
-- on a decision to withdraw D10-0, by a database owner, after a backup:
--   1. deploy an API built before D10-0 (one that does not read the purge
--      columns): the D10-0 API fails once those columns are dropped;
--   2. then run:
--   psql -X -v ON_ERROR_STOP=1 -d <database> -f database/rollback/0050_document_controls_d10_0.down.sql
--
-- It returns the schema to its 0049 state (tested: a database built from 0001
-- to 0050 and then rolled back has the same schema dump and permission
-- catalogue as one built from 0001 to 0049).
--
-- It refuses to run while D10-0 evidence or controls are in use:
--   * a version whose purge has started: its content is gone, and without
--     0050 the version would again be reported as downloadable;
--   * a retention policy: the approved basis of retention dates would be lost;
--   * a template with a recorded legal review: it would lose its label.
-- The tables checked are locked first, so none can be written between the
-- check and the drop. Audit records written by 0050 stay in audit_logs
-- (append-only). Archive, hold and retention reasons and actors recorded on
-- documents are dropped with their columns; the audit records keep them.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;

LOCK TABLE documents, document_versions, document_retention_policies, document_templates, required_document_rules IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM document_versions WHERE purge_started_at IS NOT NULL) THEN
    RAISE EXCEPTION 'rollback refused: document content has been or is being purged';
  END IF;
  IF EXISTS (SELECT 1 FROM document_retention_policies) THEN
    RAISE EXCEPTION 'rollback refused: retention policies are recorded; export them and record the decision first';
  END IF;
  IF EXISTS (SELECT 1 FROM document_templates WHERE legal_review_status = 'reviewed') THEN
    RAISE EXCEPTION 'rollback refused: templates carry a recorded legal review';
  END IF;
END
$$;

-- Audit and guards.
DROP TRIGGER documents_controls_audit ON documents;
DROP TRIGGER document_versions_purge_audit ON document_versions;
DROP TRIGGER document_templates_audit ON document_templates;
DROP TRIGGER documents_controls_guard ON documents;
DROP TRIGGER documents_controls_insert_guard ON documents;
DROP TRIGGER document_templates_guard ON document_templates;
DROP TRIGGER required_document_rules_guard ON required_document_rules;
DROP TRIGGER document_versions_immutable ON document_versions;
CREATE TRIGGER document_versions_immutable BEFORE UPDATE OR DELETE ON document_versions
  FOR EACH ROW EXECUTE FUNCTION app.freeze_when_posted('scan_status', 'pending,clean,infected,failed', 'scan_status,scanned_at');

ALTER FUNCTION app.membership_has_permission(uuid, uuid, text) SET search_path = pg_catalog, public;
ALTER FUNCTION app.membership_has_permission(uuid, uuid, text, uuid[]) SET search_path = pg_catalog, public;

CREATE OR REPLACE FUNCTION app.audit_logs_origin_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_user IN ('estatepro_app', 'estatepro_platform', 'estatepro_auth')
     AND (NEW.action LIKE 'access.%' OR NEW.action LIKE 'finance_setting.%' OR NEW.metadata ->> 'source' = 'database') THEN
    RAISE EXCEPTION 'audit records of the database are written only by the database' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION app.document_is_clean(p_company uuid, p_document uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT v.scan_status = 'clean'
                     FROM documents d JOIN document_versions v ON v.company_id = d.company_id AND v.id = d.current_version_id
                    WHERE d.company_id = p_company AND d.id = p_document), false)
$$;

-- Portal denial on pre-existing tables.
DROP POLICY portal_contact ON document_templates;
DROP POLICY portal_contact ON required_document_rules;

-- Templates.
ALTER TABLE document_templates
  DROP CONSTRAINT document_templates_legal_review,
  DROP CONSTRAINT document_templates_platform_non_legal,
  DROP CONSTRAINT document_templates_activated,
  DROP CONSTRAINT document_templates_retired,
  DROP COLUMN legal_review_status,
  DROP COLUMN legal_reviewed_by,
  DROP COLUMN legal_reviewed_at,
  DROP COLUMN activated_by,
  DROP COLUMN activated_at,
  DROP COLUMN retired_at;

-- Document versions and documents.
DROP INDEX document_versions_purge_pending_idx;
ALTER TABLE document_versions
  DROP COLUMN purge_started_at,
  DROP COLUMN purge_started_by,
  DROP COLUMN purge_reason,
  DROP COLUMN purged_at;
DROP INDEX documents_retention_idx;
ALTER TABLE documents
  DROP COLUMN archived_by,
  DROP COLUMN archive_reason,
  DROP COLUMN legal_hold_reason,
  DROP COLUMN legal_hold_set_by,
  DROP COLUMN legal_hold_set_at,
  DROP COLUMN retention_policy_id,
  DROP COLUMN retention_set_by,
  DROP COLUMN retention_set_at;

DROP TABLE document_retention_policies;

DROP FUNCTION app.document_controls_audit();
DROP FUNCTION app.documents_controls_guard();
DROP FUNCTION app.documents_controls_insert_guard();
DROP FUNCTION app.document_versions_guard();
DROP FUNCTION app.document_templates_guard();
DROP FUNCTION app.required_document_rules_guard();
DROP FUNCTION app.document_retention_policies_guard();
DROP FUNCTION app.document_purge_blockers(uuid, uuid);
DROP FUNCTION app.document_purge_blockers(timestamptz, boolean, date, text);
DROP FUNCTION app.document_purge_started_locked(uuid, uuid);
DROP FUNCTION app.document_purge_started(uuid, uuid);
DROP FUNCTION app.require_member_permission(text, text);
DROP FUNCTION app.member_may(text);

-- Permissions (and any grant of them, including to company-defined roles).
DELETE FROM role_permissions WHERE permission_key IN ('document.retention', 'document.legal_hold', 'document.purge', 'document_rule.manage');
DELETE FROM permissions WHERE key IN ('document.retention', 'document.legal_hold', 'document.purge', 'document_rule.manage');

COMMIT;
