-- =============================================================================
-- EstatePro · Migration 0050 · D10-0 document controls
-- =============================================================================
-- Phase 10 Documents, first milestone (approved). Database controls only:
--   1. Permissions for retention, legal hold, purge and required-document rules.
--   2. Retention policies: company-owned, drafted by one member and approved by
--      another, with the legal basis recorded. None are seeded: no default
--      retention period exists until the periods are legally reviewed.
--   3. Documents: recorded archive, legal hold and retention (date + approved
--      policy), each changed only by a member holding the permission.
--   4. Document versions (issue #4): the record is never deleted; only the
--      content is purged, in two recorded steps (started, completed), and only
--      when the document is archived, not on legal hold, past its retention
--      date, under an approved policy, and the actor is authorised. A version
--      whose purge has started can no longer be downloaded or used.
--   5. Templates: draft → active → retired, content frozen once out of draft,
--      a company-recorded legal review that resets when the content changes,
--      and platform templates limited to non-legal types, never "reviewed".
--   6. Portal members see no templates, rules or retention policies.
--   7. The database writes the audit records of these changes itself; the
--      application cannot write or forge them (audit_logs_origin_guard).
-- Nothing here deletes content on a schedule: there is no purge job. A purge is
-- only possible when a person or a later approved job performs both steps.
-- =============================================================================

BEGIN;

-- ------------------------------------------------- 1. permissions
INSERT INTO permissions (key, module, description, is_sensitive) VALUES
  ('document.retention', 'documents', 'Draft and approve document retention policies and set document retention dates', true),
  ('document.legal_hold', 'documents', 'Place and release legal holds on documents', true),
  ('document.purge', 'documents', 'Permanently remove the content of documents whose retention has ended', true),
  ('document_rule.manage', 'documents', 'Manage required-document checklists', false);

-- Retention, holds and purges are company-owner decisions by default; a company
-- can give them to another role it defines. Checklists follow templates.
INSERT INTO role_permissions (role_id, permission_key, scope)
SELECT r.id, g.permission_key, 'all'
  FROM (VALUES ('company_owner', 'document.retention'), ('company_owner', 'document.legal_hold'), ('company_owner', 'document.purge'),
               ('company_owner', 'document_rule.manage'), ('office_admin', 'document_rule.manage')) AS g (role_key, permission_key)
  JOIN roles r ON r.key = g.role_key AND r.company_id IS NULL;

-- The application member of this request holds the permission company-wide
-- (the database check behind the API's own check). A grant limited to offices
-- or records does not count here: these guards do not know a document's
-- offices, so they fail closed until the API applies office record access
-- (D10-1). Other roles are handled by each guard.
CREATE FUNCTION app.member_may(p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app, pg_temp AS $$
  SELECT app.current_membership_id() IS NOT NULL
     AND app.membership_has_permission(app.current_company_id(), app.current_membership_id(), p_key, ARRAY[]::uuid[])
$$;

CREATE FUNCTION app.require_member_permission(p_key text, p_what text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app, pg_temp AS $$
BEGIN
  IF NOT app.member_may(p_key) THEN
    RAISE EXCEPTION '% needs the % permission company-wide', p_what, p_key USING ERRCODE = 'insufficient_privilege';
  END IF;
END
$$;

-- ------------------------------------------------- 2. retention policies
CREATE TABLE document_retention_policies (
  id            uuid         PRIMARY KEY DEFAULT app.uuid_v7(),
  company_id    uuid         NOT NULL REFERENCES companies (id),
  code          text         NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]*$'),
  name          text         NOT NULL CHECK (btrim(name) <> ''),
  -- The law, regulation, contract or written advice the retention period rests on.
  legal_basis   text         NOT NULL CHECK (btrim(legal_basis) <> ''),
  status        text         NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'retired')),
  created_by    uuid,
  approved_by   uuid,
  approved_at   timestamptz,
  retired_at    timestamptz,
  created_at    timestamptz  NOT NULL DEFAULT now(),
  updated_at    timestamptz  NOT NULL DEFAULT now(),
  version       integer      NOT NULL DEFAULT 1,
  UNIQUE (company_id, id),
  UNIQUE (company_id, code),
  FOREIGN KEY (company_id, created_by) REFERENCES company_memberships (company_id, id),
  FOREIGN KEY (company_id, approved_by) REFERENCES company_memberships (company_id, id),
  CHECK ((status = 'draft') = (approved_at IS NULL)),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  CHECK ((status = 'retired') = (retired_at IS NOT NULL)),
  -- Two people: the approver is never the person who drafted the policy.
  CHECK (approved_by IS NULL OR (created_by IS NOT NULL AND approved_by <> created_by))
);
COMMENT ON TABLE document_retention_policies IS
  'D10-0: company retention policies. None are provided by EstatePro: periods are set by each company on its own legal basis.';

CREATE FUNCTION app.document_retention_policies_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, app, pg_temp AS $$
DECLARE
  is_app boolean := app.invoking_role() = 'estatepro_app';
BEGIN
  IF is_app THEN
    PERFORM app.require_member_permission('document.retention', 'Changing a retention policy');
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'an approved or retired retention policy is kept as evidence' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.approved_by IS NOT NULL OR NEW.retired_at IS NOT NULL THEN
      RAISE EXCEPTION 'a retention policy starts as a draft' USING ERRCODE = 'check_violation';
    END IF;
    IF is_app THEN NEW.created_by := app.current_membership_id(); END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.company_id, NEW.code, NEW.created_by, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.company_id, OLD.code, OLD.created_by, OLD.created_at)
     OR (OLD.status <> 'draft' AND (NEW.name, NEW.legal_basis) IS DISTINCT FROM (OLD.name, OLD.legal_basis))
     OR (OLD.approved_at IS NOT NULL AND (NEW.approved_by, NEW.approved_at) IS DISTINCT FROM (OLD.approved_by, OLD.approved_at)) THEN
    RAISE EXCEPTION 'an approved retention policy cannot be edited; retire it and draft a new one' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- The wording is the drafter's alone, and approval changes nothing but the
  -- status, so the approver never approves wording they wrote.
  IF OLD.status = 'draft' AND (NEW.name, NEW.legal_basis) IS DISTINCT FROM (OLD.name, OLD.legal_basis) THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'a retention policy is approved as drafted; change the draft first' USING ERRCODE = 'check_violation';
    END IF;
    IF is_app AND app.current_membership_id() IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'only the member who drafted a retention policy changes its wording' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF (OLD.status, NEW.status) = ('draft', 'approved') THEN
      IF NOT is_app THEN
        RAISE EXCEPTION 'a retention policy is approved by a member of the company' USING ERRCODE = 'insufficient_privilege';
      END IF;
      NEW.approved_by := app.current_membership_id();
      NEW.approved_at := now();
    ELSIF (OLD.status, NEW.status) = ('approved', 'retired') THEN
      NEW.retired_at := now();
    ELSE
      RAISE EXCEPTION 'a retention policy cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
    END IF;
  ELSIF (NEW.approved_by, NEW.approved_at, NEW.retired_at) IS DISTINCT FROM (OLD.approved_by, OLD.approved_at, OLD.retired_at) THEN
    RAISE EXCEPTION 'approval and retirement are recorded by changing the status' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER document_retention_policies_guard BEFORE INSERT OR UPDATE OR DELETE ON document_retention_policies
  FOR EACH ROW EXECUTE FUNCTION app.document_retention_policies_guard();
CREATE TRIGGER document_retention_policies_touch BEFORE UPDATE ON document_retention_policies
  FOR EACH ROW EXECUTE FUNCTION app.touch_row();

-- ------------------------------------------------- 3. documents: archive, legal hold, retention
-- The purge record of each version (used by the document guard; rules in section 4).
ALTER TABLE document_versions
  ADD COLUMN purge_started_at  timestamptz,
  ADD COLUMN purge_started_by  uuid,
  ADD COLUMN purge_reason      text,
  ADD COLUMN purged_at         timestamptz,
  ADD CONSTRAINT document_versions_purge_started_by_fkey FOREIGN KEY (company_id, purge_started_by) REFERENCES company_memberships (company_id, id),
  ADD CONSTRAINT document_versions_purge_reason CHECK ((purge_started_at IS NULL) = (nullif(btrim(purge_reason), '') IS NULL)),
  ADD CONSTRAINT document_versions_purge_order CHECK (purged_at IS NULL OR (purge_started_at IS NOT NULL AND purged_at >= purge_started_at)),
  ADD CONSTRAINT document_versions_purge_by CHECK (purge_started_by IS NULL OR purge_started_at IS NOT NULL);
ALTER TABLE documents
  ADD COLUMN archived_by          uuid,
  ADD COLUMN archive_reason       text,
  ADD COLUMN legal_hold_reason    text,
  ADD COLUMN legal_hold_set_by    uuid,
  ADD COLUMN legal_hold_set_at    timestamptz,
  ADD COLUMN retention_policy_id  uuid,
  ADD COLUMN retention_set_by     uuid,
  ADD COLUMN retention_set_at     timestamptz;
-- Archives and holds recorded before reasons were required keep a stated placeholder.
UPDATE documents SET archive_reason = 'Archived before archive reasons were recorded' WHERE archived_at IS NOT NULL;
UPDATE documents SET legal_hold_reason = 'Held before hold reasons were recorded', legal_hold_set_at = now() WHERE legal_hold;
-- A retention date with no approved policy cannot be made valid here and is not
-- silently dropped: the constraint below stops the migration if one exists.
ALTER TABLE documents
  ADD CONSTRAINT documents_archived_by_fkey FOREIGN KEY (company_id, archived_by) REFERENCES company_memberships (company_id, id),
  ADD CONSTRAINT documents_legal_hold_set_by_fkey FOREIGN KEY (company_id, legal_hold_set_by) REFERENCES company_memberships (company_id, id),
  ADD CONSTRAINT documents_retention_set_by_fkey FOREIGN KEY (company_id, retention_set_by) REFERENCES company_memberships (company_id, id),
  ADD CONSTRAINT documents_retention_policy_fkey FOREIGN KEY (company_id, retention_policy_id) REFERENCES document_retention_policies (company_id, id),
  ADD CONSTRAINT documents_archive_reason CHECK ((archived_at IS NULL) = (nullif(btrim(archive_reason), '') IS NULL)),
  ADD CONSTRAINT documents_legal_hold_reason CHECK (legal_hold = (nullif(btrim(legal_hold_reason), '') IS NOT NULL) AND legal_hold = (legal_hold_set_at IS NOT NULL)),
  ADD CONSTRAINT documents_retention_policy CHECK ((retention_until IS NULL) = (retention_policy_id IS NULL) AND (retention_until IS NULL) = (retention_set_at IS NULL));
CREATE INDEX documents_retention_idx ON documents (company_id, retention_until) WHERE retention_until IS NOT NULL AND NOT legal_hold;

-- Whether any version of the document has started or finished purging.
CREATE FUNCTION app.document_purge_started(p_company uuid, p_document uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM document_versions v WHERE v.company_id = p_company AND v.document_id = p_document AND v.purge_started_at IS NOT NULL)
$$;

-- The same, after waiting for a purge being started on the document (which
-- holds the document row FOR UPDATE): a new version cannot slip past it.
CREATE FUNCTION app.document_purge_started_locked(p_company uuid, p_document uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app, pg_temp AS $$
BEGIN
  PERFORM 1 FROM documents d WHERE d.company_id = p_company AND d.id = p_document FOR KEY SHARE;
  RETURN app.document_purge_started(p_company, p_document);
END
$$;

CREATE FUNCTION app.documents_controls_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, app, pg_temp AS $$
DECLARE
  is_app boolean := app.invoking_role() = 'estatepro_app';
  is_platform boolean := app.invoking_role() = 'estatepro_platform';
  hold_changed boolean := (NEW.legal_hold, NEW.legal_hold_reason, NEW.legal_hold_set_by, NEW.legal_hold_set_at)
                          IS DISTINCT FROM (OLD.legal_hold, OLD.legal_hold_reason, OLD.legal_hold_set_by, OLD.legal_hold_set_at);
  retention_changed boolean := (NEW.retention_until, NEW.retention_policy_id, NEW.retention_set_by, NEW.retention_set_at)
                               IS DISTINCT FROM (OLD.retention_until, OLD.retention_policy_id, OLD.retention_set_by, OLD.retention_set_at);
  archive_changed boolean := (NEW.archived_at, NEW.archived_by, NEW.archive_reason) IS DISTINCT FROM (OLD.archived_at, OLD.archived_by, OLD.archive_reason);
  purging boolean;
  policy_status text;
BEGIN
  IF NOT (hold_changed OR retention_changed OR archive_changed) THEN
    RETURN NEW;
  END IF;
  -- The platform service may archive (with a reason); holds and retention are the company's legal decisions.
  IF is_platform AND (hold_changed OR retention_changed) THEN
    RAISE EXCEPTION 'legal hold and retention are decisions of the company' USING ERRCODE = 'insufficient_privilege';
  END IF;
  purging := app.document_purge_started(OLD.company_id, OLD.id);

  IF hold_changed THEN
    IF is_app THEN PERFORM app.require_member_permission('document.legal_hold', 'A legal hold'); END IF;
    IF NEW.legal_hold AND NOT OLD.legal_hold THEN
      IF purging THEN
        RAISE EXCEPTION 'the content of this document is already being purged under an approved retention policy' USING ERRCODE = 'check_violation';
      END IF;
      NEW.legal_hold_set_at := now();
      IF is_app THEN NEW.legal_hold_set_by := app.current_membership_id(); END IF;
    ELSIF NOT NEW.legal_hold AND OLD.legal_hold THEN
      NEW.legal_hold_reason := NULL;
      NEW.legal_hold_set_by := NULL;
      NEW.legal_hold_set_at := NULL;
    ELSE
      RAISE EXCEPTION 'a legal hold is recorded once; release it and place a new one to change it' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF retention_changed THEN
    IF is_app THEN PERFORM app.require_member_permission('document.retention', 'A retention date'); END IF;
    IF purging THEN
      RAISE EXCEPTION 'the retention of a document being purged is kept as evidence' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.retention_policy_id IS NOT NULL THEN
      SELECT p.status INTO policy_status FROM document_retention_policies p
       WHERE p.company_id = NEW.company_id AND p.id = NEW.retention_policy_id FOR SHARE;
      IF policy_status IS DISTINCT FROM 'approved' THEN
        RAISE EXCEPTION 'a retention date follows an approved retention policy' USING ERRCODE = 'check_violation';
      END IF;
      NEW.retention_set_at := now();
      NEW.retention_set_by := CASE WHEN is_app THEN app.current_membership_id() END;
    ELSE
      NEW.retention_set_at := NULL;
      NEW.retention_set_by := NULL;
    END IF;
  END IF;

  IF archive_changed THEN
    IF is_app THEN PERFORM app.require_member_permission('document.delete', 'Archiving a document'); END IF;
    IF NEW.archived_at IS NOT NULL AND OLD.archived_at IS NULL THEN
      NEW.archived_at := now();
      NEW.archived_by := CASE WHEN is_app THEN app.current_membership_id() END;
    ELSIF NEW.archived_at IS NULL AND OLD.archived_at IS NOT NULL THEN
      IF purging THEN
        RAISE EXCEPTION 'a document whose content is purged stays archived' USING ERRCODE = 'check_violation';
      END IF;
      NEW.archived_by := NULL;
      NEW.archive_reason := NULL;
    ELSE
      RAISE EXCEPTION 'an archive is recorded once; restore the document and archive it again to change it' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER documents_controls_guard BEFORE UPDATE ON documents
  FOR EACH ROW EXECUTE FUNCTION app.documents_controls_guard();

-- A new document starts with no archive, hold or retention: each is then set
-- by an update above, with its permission, attribution and audit record.
CREATE FUNCTION app.documents_controls_insert_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, app, pg_temp AS $$
BEGIN
  IF app.invoking_role() IN ('estatepro_app', 'estatepro_platform')
     AND (NEW.legal_hold OR NEW.archived_at IS NOT NULL OR NEW.retention_until IS NOT NULL
          OR num_nonnulls(NEW.archived_by, NEW.archive_reason, NEW.legal_hold_reason, NEW.legal_hold_set_by, NEW.legal_hold_set_at,
                          NEW.retention_policy_id, NEW.retention_set_by, NEW.retention_set_at) > 0) THEN
    RAISE EXCEPTION 'a new document has no archive, legal hold or retention yet; record them afterwards' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER documents_controls_insert_guard BEFORE INSERT ON documents
  FOR EACH ROW EXECUTE FUNCTION app.documents_controls_insert_guard();

-- ------------------------------------------------- 4. document versions: purge (issue #4)
-- Versions whose purge started but never completed (an interrupted purge).
CREATE INDEX document_versions_purge_pending_idx ON document_versions (company_id, purge_started_at) WHERE purge_started_at IS NOT NULL AND purged_at IS NULL;

-- Why the content of a document may not be purged now; empty when it may. The
-- guard below reads the same facts from the locked document row.
CREATE FUNCTION app.document_purge_blockers(p_archived_at timestamptz, p_legal_hold boolean, p_retention_until date, p_policy_status text)
RETURNS text[]
LANGUAGE sql STABLE SET search_path = pg_catalog, public, app, pg_temp AS $$
  SELECT array_remove(ARRAY[
    CASE WHEN p_archived_at IS NULL THEN 'not_archived' END,
    CASE WHEN p_legal_hold THEN 'legal_hold' END,
    CASE WHEN p_retention_until IS NULL THEN 'no_retention_date' END,
    CASE WHEN p_retention_until IS NOT NULL AND p_retention_until >= current_date THEN 'retention_not_ended' END,
    CASE WHEN p_retention_until IS NOT NULL AND p_policy_status IS DISTINCT FROM 'approved' THEN 'policy_not_approved' END
  ], NULL)
$$;

-- The same answer for one document, for the application to show before asking
-- (with scan_pending while a version not yet purged is still being scanned).
CREATE FUNCTION app.document_purge_blockers(p_company uuid, p_document uuid) RETURNS text[]
LANGUAGE sql STABLE SET search_path = pg_catalog, public, app, pg_temp AS $$
  SELECT app.document_purge_blockers(d.archived_at, d.legal_hold, d.retention_until, p.status)
         || CASE WHEN EXISTS (SELECT 1 FROM document_versions v WHERE v.company_id = d.company_id AND v.document_id = d.id
                                 AND v.scan_status = 'pending' AND v.purge_started_at IS NULL) THEN ARRAY['scan_pending'] ELSE ARRAY[]::text[] END
    FROM documents d
    LEFT JOIN document_retention_policies p ON p.company_id = d.company_id AND p.id = d.retention_policy_id
   WHERE d.company_id = p_company AND d.id = p_document
$$;

CREATE FUNCTION app.document_versions_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, app, pg_temp AS $$
DECLARE
  role text := app.invoking_role();
  fixed_old jsonb;
  fixed_new jsonb;
  doc record;
  policy_status text;
  blockers text[];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'document versions are kept as evidence; a purge removes the content, not the record' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF app.document_purge_started_locked(NEW.company_id, NEW.document_id) THEN
      RAISE EXCEPTION 'a document whose content is purged takes no new versions' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.purge_started_at IS NOT NULL OR NEW.purged_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new version has not been purged' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- Everything but the scan result and the purge record is fixed once uploaded.
  fixed_old := to_jsonb(OLD) - ARRAY['scan_status', 'scanned_at', 'purge_started_at', 'purge_started_by', 'purge_reason', 'purged_at'];
  fixed_new := to_jsonb(NEW) - ARRAY['scan_status', 'scanned_at', 'purge_started_at', 'purge_started_by', 'purge_reason', 'purged_at'];
  IF fixed_old IS DISTINCT FROM fixed_new THEN
    RAISE EXCEPTION 'document_versions row % cannot be edited; upload a new version instead', OLD.id USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.purge_started_at IS NOT NULL THEN
    IF (NEW.purge_started_at, NEW.purge_started_by, NEW.purge_reason) IS DISTINCT FROM (OLD.purge_started_at, OLD.purge_started_by, OLD.purge_reason)
       OR (OLD.purged_at IS NOT NULL AND NEW.purged_at IS DISTINCT FROM OLD.purged_at)
       OR (NEW.scan_status, NEW.scanned_at) IS DISTINCT FROM (OLD.scan_status, OLD.scanned_at) THEN
      RAISE EXCEPTION 'a purge cannot be changed or undone once started' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;

  IF OLD.purge_started_at IS NULL AND NEW.purge_started_at IS NOT NULL THEN
    -- Step 1: start. The document row is locked, so a legal hold or a new
    -- retention date committed first is seen here, and one arriving later waits.
    IF role = 'estatepro_app' THEN
      PERFORM app.require_member_permission('document.purge', 'Purging a document');
      NEW.purge_started_by := app.current_membership_id();
    ELSIF role <> 'estatepro_platform' THEN
      RAISE EXCEPTION 'a purge is performed by an authorised member or the platform service' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.purged_at IS NOT NULL THEN
      RAISE EXCEPTION 'a purge is started, then completed once the content is deleted from storage' USING ERRCODE = 'check_violation';
    END IF;
    -- The scan of a pending version finishes first (it releases the upload's storage reservation).
    IF OLD.scan_status = 'pending' OR NEW.scan_status = 'pending' THEN
      RAISE EXCEPTION 'this document cannot be purged: scan_pending' USING ERRCODE = 'check_violation';
    END IF;
    SELECT d.archived_at, d.legal_hold, d.retention_until, d.retention_policy_id INTO doc
      FROM documents d WHERE d.company_id = NEW.company_id AND d.id = NEW.document_id FOR UPDATE;
    IF doc.retention_policy_id IS NOT NULL THEN
      SELECT p.status INTO policy_status FROM document_retention_policies p
       WHERE p.company_id = NEW.company_id AND p.id = doc.retention_policy_id FOR SHARE;
    END IF;
    blockers := app.document_purge_blockers(doc.archived_at, doc.legal_hold, doc.retention_until, policy_status);
    IF cardinality(blockers) > 0 THEN
      RAISE EXCEPTION 'this document cannot be purged: %', array_to_string(blockers, ', ') USING ERRCODE = 'check_violation';
    END IF;
    NEW.purge_started_at := now();
  ELSIF OLD.purged_at IS NULL AND NEW.purged_at IS NOT NULL THEN
    -- Step 2: complete, after the content is deleted from storage. Repeating
    -- the deletion is harmless, so an interrupted purge is finished by re-running it.
    IF role = 'estatepro_app' THEN
      PERFORM app.require_member_permission('document.purge', 'Purging a document');
    ELSIF role <> 'estatepro_platform' THEN
      RAISE EXCEPTION 'a purge is performed by an authorised member or the platform service' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF OLD.purge_started_at IS NULL THEN
      RAISE EXCEPTION 'a purge is started, then completed once the content is deleted from storage' USING ERRCODE = 'check_violation';
    END IF;
    NEW.purged_at := greatest(now(), OLD.purge_started_at);
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER document_versions_immutable ON document_versions;
CREATE TRIGGER document_versions_immutable BEFORE INSERT OR UPDATE OR DELETE ON document_versions
  FOR EACH ROW EXECUTE FUNCTION app.document_versions_guard();

-- A version whose purge has started is not usable: lease and agreement
-- activation, evidence and portal views all ask this function.
CREATE OR REPLACE FUNCTION app.document_is_clean(p_company uuid, p_document uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, app, pg_temp AS $$
  SELECT coalesce((SELECT v.scan_status = 'clean' AND v.purge_started_at IS NULL
                     FROM documents d JOIN document_versions v ON v.company_id = d.company_id AND v.id = d.current_version_id
                    WHERE d.company_id = p_company AND d.id = p_document), false)
$$;

-- ------------------------------------------------- 5. templates: status, content, legal review
ALTER TABLE document_templates
  ADD COLUMN legal_review_status  text  NOT NULL DEFAULT 'not_reviewed' CHECK (legal_review_status IN ('not_reviewed', 'reviewed')),
  ADD COLUMN legal_reviewed_by    uuid,
  ADD COLUMN legal_reviewed_at    timestamptz,
  ADD COLUMN activated_by         uuid,
  ADD COLUMN activated_at         timestamptz,
  ADD COLUMN retired_at           timestamptz;
-- Templates made active or retired before these dates were recorded take their
-- last change as the date. A platform template of a legal type cannot be made
-- valid here and is not silently changed: the check below stops the migration
-- if one exists (none is seeded).
UPDATE document_templates SET activated_at = updated_at WHERE status = 'active';
UPDATE document_templates SET retired_at = updated_at WHERE status = 'retired';
ALTER TABLE document_templates
  ADD CONSTRAINT document_templates_legal_reviewed_by_fkey FOREIGN KEY (company_id, legal_reviewed_by) REFERENCES company_memberships (company_id, id),
  ADD CONSTRAINT document_templates_activated_by_fkey FOREIGN KEY (company_id, activated_by) REFERENCES company_memberships (company_id, id),
  -- "Reviewed" records who in the company attested a legal review and what it
  -- covered. EstatePro itself reviews no template wording.
  ADD CONSTRAINT document_templates_legal_review CHECK ((legal_review_status = 'reviewed') = (legal_reviewed_at IS NOT NULL)
    AND (legal_review_status = 'not_reviewed' OR (legal_reviewed_by IS NOT NULL AND nullif(btrim(legal_review_note), '') IS NOT NULL))),
  -- Platform templates are non-legal structural examples and are never marked reviewed.
  ADD CONSTRAINT document_templates_platform_non_legal CHECK (company_id IS NOT NULL
    OR (legal_review_status = 'not_reviewed' AND template_type IN ('rent_receipt', 'landlord_statement', 'inspection_report', 'email', 'sms'))),
  ADD CONSTRAINT document_templates_activated CHECK (status <> 'active' OR activated_at IS NOT NULL),
  ADD CONSTRAINT document_templates_retired CHECK ((status = 'retired') = (retired_at IS NOT NULL));

CREATE FUNCTION app.document_templates_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, app, pg_temp AS $$
DECLARE
  is_app boolean := app.invoking_role() = 'estatepro_app';
BEGIN
  IF is_app THEN
    PERFORM app.require_member_permission('template.manage', 'Changing a template');
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'a template that was used is kept; retire it instead' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.legal_review_status <> 'not_reviewed' OR NEW.activated_at IS NOT NULL OR NEW.retired_at IS NOT NULL THEN
      RAISE EXCEPTION 'a template starts as an unreviewed draft' USING ERRCODE = 'check_violation';
    END IF;
    IF is_app THEN NEW.created_by := app.current_membership_id(); END IF;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.company_id, NEW.code, NEW.template_type, NEW.jurisdiction_code, NEW.usage, NEW.locale_code, NEW.version_no, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.company_id, OLD.code, OLD.template_type, OLD.jurisdiction_code, OLD.usage, OLD.locale_code, OLD.version_no, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'a template''s identity cannot change; create a new version' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status <> 'draft'
     AND (NEW.name, NEW.body_storage_key, NEW.body_inline, NEW.merge_schema, NEW.supersedes_id, NEW.effective_from,
          NEW.legal_review_status, NEW.legal_review_note, NEW.legal_reviewed_by, NEW.legal_reviewed_at, NEW.activated_by, NEW.activated_at)
         IS DISTINCT FROM (OLD.name, OLD.body_storage_key, OLD.body_inline, OLD.merge_schema, OLD.supersedes_id, OLD.effective_from,
          OLD.legal_review_status, OLD.legal_review_note, OLD.legal_reviewed_by, OLD.legal_reviewed_at, OLD.activated_by, OLD.activated_at) THEN
    RAISE EXCEPTION 'an active or retired template cannot be edited; create a new version' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF OLD.status = 'draft' THEN
    -- A change to the content of a reviewed draft withdraws the review.
    IF (NEW.body_storage_key, NEW.body_inline, NEW.merge_schema) IS DISTINCT FROM (OLD.body_storage_key, OLD.body_inline, OLD.merge_schema)
       AND OLD.legal_review_status = 'reviewed' THEN
      NEW.legal_review_status := 'not_reviewed';
      NEW.legal_reviewed_by := NULL;
      NEW.legal_reviewed_at := NULL;
    ELSIF NEW.legal_review_status = 'reviewed' AND OLD.legal_review_status = 'not_reviewed' THEN
      IF NOT is_app THEN
        RAISE EXCEPTION 'a legal review is recorded by a member of the company' USING ERRCODE = 'insufficient_privilege';
      END IF;
      NEW.legal_reviewed_by := app.current_membership_id();
      NEW.legal_reviewed_at := now();
    ELSIF NEW.legal_review_status = 'not_reviewed' AND OLD.legal_review_status = 'reviewed' THEN
      NEW.legal_reviewed_by := NULL;
      NEW.legal_reviewed_at := NULL;
    ELSIF OLD.legal_review_status = 'reviewed' AND NEW.legal_review_note IS DISTINCT FROM OLD.legal_review_note THEN
      RAISE EXCEPTION 'a recorded legal review keeps its note; withdraw the review and record a new one' USING ERRCODE = 'check_violation';
    ELSIF (NEW.legal_reviewed_by, NEW.legal_reviewed_at) IS DISTINCT FROM (OLD.legal_reviewed_by, OLD.legal_reviewed_at) THEN
      RAISE EXCEPTION 'a legal review is recorded by changing its status' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF (OLD.status, NEW.status) = ('draft', 'active') THEN
      NEW.activated_at := now();
      NEW.activated_by := CASE WHEN is_app THEN app.current_membership_id() END;
    ELSIF (OLD.status, NEW.status) IN (('draft', 'retired'), ('active', 'retired')) THEN
      NEW.retired_at := now();
    ELSE
      RAISE EXCEPTION 'a template cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
    END IF;
  ELSIF (NEW.activated_by, NEW.activated_at, NEW.retired_at) IS DISTINCT FROM (OLD.activated_by, OLD.activated_at, OLD.retired_at) THEN
    RAISE EXCEPTION 'activation and retirement are recorded by changing the status' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER document_templates_guard BEFORE INSERT OR UPDATE OR DELETE ON document_templates
  FOR EACH ROW EXECUTE FUNCTION app.document_templates_guard();

-- ------------------------------------------------- 6. required-document rules: who may change them
CREATE FUNCTION app.required_document_rules_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, app, pg_temp AS $$
BEGIN
  IF app.invoking_role() = 'estatepro_app' THEN
    PERFORM app.require_member_permission('document_rule.manage', 'Changing a required-document rule');
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
CREATE TRIGGER required_document_rules_guard BEFORE INSERT OR UPDATE OR DELETE ON required_document_rules
  FOR EACH ROW EXECUTE FUNCTION app.required_document_rules_guard();

-- ------------------------------------------------- 7. row-level security, portal isolation, grants
-- Templates and rules already read platform rows and the company's own, and
-- write only the company's own (migration 0013). Retention policies are
-- company-owned. None of the three is visible in the portals.
ALTER TABLE document_retention_policies ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_isolation ON document_retention_policies FOR ALL TO estatepro_app
  USING (company_id = app.current_company_id()) WITH CHECK (company_id = app.current_company_id());
CREATE POLICY portal_contact ON document_retention_policies AS RESTRICTIVE FOR ALL TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));
CREATE POLICY portal_contact ON document_templates AS RESTRICTIVE FOR ALL TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));
CREATE POLICY portal_contact ON required_document_rules AS RESTRICTIVE FOR ALL TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));
GRANT SELECT, INSERT, UPDATE, DELETE ON document_retention_policies TO estatepro_app, estatepro_platform;

-- ------------------------------------------------- 8. audit records written by the database
CREATE FUNCTION app.document_controls_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app, pg_temp AS $$
DECLARE
  new_j jsonb := to_jsonb(NEW);
  old_j jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
  entity text;
  events text[] := '{}';
  details jsonb;
  event text;
BEGIN
  -- Only the four tables of this migration (a same-named table elsewhere, such
  -- as a temporary one, is never audited as if it were one of them).
  IF TG_TABLE_SCHEMA <> 'public' OR TG_TABLE_NAME NOT IN ('documents', 'document_versions', 'document_retention_policies', 'document_templates') THEN
    RAISE EXCEPTION 'document_controls_audit is attached to the document tables only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_TABLE_NAME = 'documents' THEN
    entity := 'document';
    IF (new_j ->> 'legal_hold')::boolean AND NOT (old_j ->> 'legal_hold')::boolean THEN events := array_append(events, 'document.legal_hold_placed'); END IF;
    IF NOT (new_j ->> 'legal_hold')::boolean AND (old_j ->> 'legal_hold')::boolean THEN events := array_append(events, 'document.legal_hold_released'); END IF;
    IF (new_j -> 'retention_until', new_j -> 'retention_policy_id') IS DISTINCT FROM (old_j -> 'retention_until', old_j -> 'retention_policy_id') THEN
      events := array_append(events, CASE WHEN new_j ->> 'retention_until' IS NULL THEN 'document.retention_cleared' ELSE 'document.retention_set' END);
    END IF;
    IF new_j ->> 'archived_at' IS NOT NULL AND old_j ->> 'archived_at' IS NULL THEN events := array_append(events, 'document.archived'); END IF;
    IF new_j ->> 'archived_at' IS NULL AND old_j ->> 'archived_at' IS NOT NULL THEN events := array_append(events, 'document.restored'); END IF;
    details := jsonb_build_object(
      -- A released hold keeps the reason it was placed for (JSON null is not SQL NULL).
      'legalHoldReason', coalesce(nullif(new_j -> 'legal_hold_reason', 'null'::jsonb), old_j -> 'legal_hold_reason'),
      'retentionUntil', new_j -> 'retention_until', 'previousRetentionUntil', old_j -> 'retention_until',
      'retentionPolicyId', new_j -> 'retention_policy_id', 'archiveReason', new_j -> 'archive_reason');
  ELSIF TG_TABLE_NAME = 'document_versions' THEN
    entity := 'document';
    IF new_j ->> 'purge_started_at' IS NOT NULL AND old_j ->> 'purge_started_at' IS NULL THEN events := array_append(events, 'document.purge_started'); END IF;
    IF new_j ->> 'purged_at' IS NOT NULL AND old_j ->> 'purged_at' IS NULL THEN events := array_append(events, 'document.purged'); END IF;
    -- What was removed stays identifiable: version number and file checksum.
    details := jsonb_build_object('versionId', new_j -> 'id', 'versionNo', new_j -> 'version_no', 'reason', new_j -> 'purge_reason',
                                  'checksumSha256', encode(NEW.checksum_sha256, 'hex'), 'sizeBytes', new_j -> 'size_bytes');
    new_j := jsonb_set(new_j, '{id}', new_j -> 'document_id');
  ELSIF TG_TABLE_NAME = 'document_retention_policies' THEN
    entity := 'document_retention_policy';
    IF TG_OP = 'INSERT' THEN events := array_append(events, 'retention_policy.drafted');
    ELSIF new_j ->> 'status' IS DISTINCT FROM old_j ->> 'status' THEN events := array_append(events, ('retention_policy.' || (new_j ->> 'status')));
    END IF;
    details := jsonb_build_object('code', new_j -> 'code', 'legalBasis', new_j -> 'legal_basis');
  ELSE
    entity := 'document_template';
    IF TG_OP = 'INSERT' THEN events := array_append(events, 'template.drafted');
    ELSE
      IF new_j ->> 'legal_review_status' IS DISTINCT FROM old_j ->> 'legal_review_status' THEN
        events := array_append(events, CASE WHEN new_j ->> 'legal_review_status' = 'reviewed' THEN 'template.review_recorded' ELSE 'template.review_withdrawn' END);
      END IF;
      IF new_j ->> 'status' IS DISTINCT FROM old_j ->> 'status' THEN events := array_append(events, ('template.' || CASE new_j ->> 'status' WHEN 'active' THEN 'activated' ELSE 'retired' END)); END IF;
    END IF;
    details := jsonb_build_object('code', new_j -> 'code', 'versionNo', new_j -> 'version_no', 'templateType', new_j -> 'template_type',
                                  'localeCode', new_j -> 'locale_code', 'jurisdictionCode', new_j -> 'jurisdiction_code',
                                  'legalReviewStatus', new_j -> 'legal_review_status');
  END IF;
  -- Platform templates (no company) are audited under no company.
  FOREACH event IN ARRAY events LOOP
    INSERT INTO audit_logs (company_id, actor_type, actor_user_id, actor_membership_id, action, entity_type, entity_id, metadata)
    VALUES ((new_j ->> 'company_id')::uuid, app.audit_actor_type(), app.current_user_id(),
            CASE WHEN app.invoking_role() = 'estatepro_app' THEN app.current_membership_id() END,
            event, entity, (new_j ->> 'id')::uuid,
            jsonb_strip_nulls(details) || jsonb_build_object('source', 'database'));
  END LOOP;
  RETURN NULL;
END
$$;
CREATE TRIGGER documents_controls_audit AFTER UPDATE ON documents FOR EACH ROW EXECUTE FUNCTION app.document_controls_audit();
CREATE TRIGGER document_versions_purge_audit AFTER UPDATE ON document_versions FOR EACH ROW EXECUTE FUNCTION app.document_controls_audit();
CREATE TRIGGER document_retention_policies_audit AFTER INSERT OR UPDATE ON document_retention_policies FOR EACH ROW EXECUTE FUNCTION app.document_controls_audit();
CREATE TRIGGER document_templates_audit AFTER INSERT OR UPDATE ON document_templates FOR EACH ROW EXECUTE FUNCTION app.document_controls_audit();

-- The application cannot write records that only the database writes.
CREATE OR REPLACE FUNCTION app.audit_logs_origin_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, app, pg_temp AS $$
BEGIN
  IF current_user IN ('estatepro_app', 'estatepro_platform', 'estatepro_auth')
     AND (NEW.action LIKE 'access.%' OR NEW.action LIKE 'finance_setting.%' OR NEW.action LIKE 'retention_policy.%' OR NEW.action LIKE 'template.%'
          OR NEW.action IN ('document.legal_hold_placed', 'document.legal_hold_released', 'document.retention_set', 'document.retention_cleared',
                            'document.archived', 'document.restored', 'document.purge_started', 'document.purged')
          OR NEW.metadata ->> 'source' = 'database') THEN
    RAISE EXCEPTION 'audit records of the database are written only by the database' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

-- ------------------------------------------------- 9. function privileges
-- Every function above searches the session's temporary schema last, so a temporary table cannot
-- stand in for the tables it reads or writes. The 0049 permission check these controls rely on gets
-- the same setting (both overloads).
ALTER FUNCTION app.membership_has_permission(uuid, uuid, text) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.membership_has_permission(uuid, uuid, text, uuid[]) SET search_path = pg_catalog, public, pg_temp;

-- SECURITY DEFINER functions run only where granted (as in migration 0049).
-- The audit trigger function is executed by its triggers, never called.
REVOKE EXECUTE ON FUNCTION app.document_controls_audit(), app.member_may(text), app.require_member_permission(text, text),
  app.document_purge_started(uuid, uuid), app.document_purge_started_locked(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.member_may(text), app.require_member_permission(text, text),
  app.document_purge_started(uuid, uuid), app.document_purge_started_locked(uuid, uuid) TO estatepro_app, estatepro_platform;

COMMIT;
