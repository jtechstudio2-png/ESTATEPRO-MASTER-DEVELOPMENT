-- =============================================================================
-- EstatePro · Migration 0045 · Work, evidence, completion, close and recharge (M3)
-- =============================================================================
-- Phase 8 milestone M3 (readiness report §5.5; MNT-06, MNT-07, §7.3 steps 6
-- and 7; P8-D3, P8-D4, P8-D14, P8-D16; wireframes MR-8 to MR-10, TJ-2, TJ-3;
-- gaps W8-S1 and W8-S3):
--
--  1. Work starts with someone to do it: a request moves into In progress
--     (start, resume, reopen) only with an active assignment. Work logs keep
--     their labour cost apart from the materials.
--  2. Completion evidence (P8-D16). Completing needs a note of what was done
--     and, when a supplier is assigned, their invoice as a document of this
--     work order; both are set as the request completes and are not edited
--     afterwards. "Not fixed" (Completed → In progress) needs a reason and
--     clears the completion and the tenant's confirmation; the status history
--     note keeps the completion note and the reopen reason.
--  3. Closing (§7.3 step 7): "no cost" (none) is an actual cost of 0.
--  4. Assignments end with the request: closing completes the active
--     assignment, cancelling cancels it (new assignment status 'cancelled').
--  5. Photos (W8-S1): a document of the work order linked with a stage
--     (before, after, evidence) and a caption, as W7-S1; images only; added
--     until the request is closed or cancelled, removed only while it is
--     open; captions erased with a contact who wrote them (ADR-009 §7);
--     portal policies as P8-0 (seen with the request, added by a portal
--     member only to a request they see, never changed or removed by them).
--  6. Recharges (W8-S3): rent_charges.maintenance_request_id, only on a
--     repair_recharge charge to the lease of a closed request that the tenant
--     pays for, in its currency and at most its actual cost; one per request;
--     fixed once set.
--  7. Contact merges keep the work order's contacts as recorded (history).
-- The database tests are database/tests/28_work_completion_m3.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 2. Completion evidence and reopening: columns
-- -----------------------------------------------------------------------------
ALTER TABLE maintenance_requests
  ADD COLUMN completion_note text CHECK (char_length(completion_note) BETWEEN 1 AND 2000),
  ADD COLUMN supplier_invoice_document_id uuid,
  ADD COLUMN reopen_reason text CHECK (char_length(reopen_reason) BETWEEN 3 AND 500),
  ADD FOREIGN KEY (company_id, supplier_invoice_document_id) REFERENCES documents (company_id, id);
CREATE INDEX maintenance_requests_invoice_fk_idx ON maintenance_requests (company_id, supplier_invoice_document_id) WHERE supplier_invoice_document_id IS NOT NULL;
COMMENT ON COLUMN maintenance_requests.completion_note IS
  'What was done, recorded as the request completes (P8-D16); kept in the status history note; staff text';
COMMENT ON COLUMN maintenance_requests.supplier_invoice_document_id IS
  'The supplier''s invoice, a document of this work order, required to complete a supplier''s job (P8-D16); posted with Finance (Phase 9)';
COMMENT ON COLUMN maintenance_requests.reopen_reason IS
  'Why the last completion was "not fixed" (Completed → In progress, P8-D4); kept in the status history note; staff text';

CREATE FUNCTION app.maintenance_work_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  supplier_job boolean;
BEGIN
  -- An erasure touches none of these columns; the 0042 guard limits what it changes.
  IF app.erasure_in_progress() AND NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;
  -- 1. Into In progress only with someone assigned.
  IF NEW.status = 'in_progress' AND OLD.status <> 'in_progress'
     AND NOT EXISTS (SELECT 1 FROM maintenance_assignments a
                      WHERE a.company_id = NEW.company_id AND a.request_id = NEW.id AND a.status = 'active') THEN
    RAISE EXCEPTION 'work starts with someone assigned to it' USING ERRCODE = 'check_violation', DETAIL = 'maintenance-start-assignee';
  END IF;
  IF NEW.status = 'completed' AND OLD.status <> 'completed' THEN
    -- 2. Completing: what was done, and the invoice of a supplier's job.
    IF NEW.completion_note IS NULL THEN
      RAISE EXCEPTION 'completing a request records what was done' USING ERRCODE = 'check_violation', DETAIL = 'maintenance-completion-note';
    END IF;
    SELECT EXISTS (SELECT 1 FROM maintenance_assignments a
                    WHERE a.company_id = NEW.company_id AND a.request_id = NEW.id AND a.status = 'active' AND a.supplier_contact_id IS NOT NULL)
      INTO supplier_job;
    IF supplier_job AND NEW.supplier_invoice_document_id IS NULL THEN
      RAISE EXCEPTION 'a supplier''s job is completed with their invoice' USING ERRCODE = 'check_violation', DETAIL = 'maintenance-completion-invoice';
    END IF;
    IF NEW.supplier_invoice_document_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM document_links k WHERE k.company_id = NEW.company_id AND k.document_id = NEW.supplier_invoice_document_id
                          AND k.entity_type = 'maintenance_request' AND k.entity_id = NEW.id) THEN
      RAISE EXCEPTION 'the invoice is a document of this work order' USING ERRCODE = 'check_violation', DETAIL = 'maintenance-completion-invoice';
    END IF;
  ELSIF NEW.status = 'in_progress' AND OLD.status = 'completed' THEN
    -- "Not fixed": a reason; the completion and the tenant's confirmation no longer stand.
    IF NEW.reopen_reason IS NULL OR NEW.reopen_reason IS NOT DISTINCT FROM OLD.reopen_reason THEN
      RAISE EXCEPTION 'reopening a completed request needs its reason' USING ERRCODE = 'check_violation', DETAIL = 'maintenance-reopen-reason';
    END IF;
    NEW.completion_note := NULL;
    NEW.supplier_invoice_document_id := NULL;
    NEW.tenant_confirmed_at := NULL;
  ELSIF (NEW.completion_note, NEW.supplier_invoice_document_id, NEW.reopen_reason)
        IS DISTINCT FROM (OLD.completion_note, OLD.supplier_invoice_document_id, OLD.reopen_reason) THEN
    RAISE EXCEPTION 'the completion note, invoice and reopen reason are recorded as the request completes or reopens'
      USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-completion-fixed';
  END IF;
  -- 3. "No cost" is a cost of 0.
  IF NEW.status = 'closed' AND OLD.status <> 'closed' AND NEW.cost_responsibility = 'none' AND NEW.actual_cost <> 0 THEN
    RAISE EXCEPTION 'a request with no cost to anyone has an actual cost of 0' USING ERRCODE = 'check_violation', DETAIL = 'maintenance-close-nil';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER maintenance_requests_work_guard BEFORE UPDATE ON maintenance_requests
  FOR EACH ROW EXECUTE FUNCTION app.maintenance_work_guard();

-- The history note keeps the hold reason, the cancel reason (0043), the
-- completion note and the reopen reason; each row is stamped with the moment
-- of its change.
CREATE OR REPLACE FUNCTION app.maintenance_requests_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status <> OLD.status THEN
    -- changed_at is the moment of the change (not the transaction start), so several changes in one transaction keep their order.
    INSERT INTO maintenance_status_history (company_id, request_id, from_status, to_status, changed_at, changed_by, note)
    VALUES (NEW.company_id, NEW.id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, NEW.status, clock_timestamp(),
            app.current_membership_id(),
            CASE WHEN NEW.status = 'on_hold' THEN NEW.on_hold_reason
                 WHEN NEW.status = 'cancelled' THEN NEW.cancelled_reason
                 WHEN NEW.status = 'completed' THEN NEW.completion_note
                 WHEN TG_OP = 'UPDATE' AND NEW.status = 'in_progress' AND OLD.status = 'completed' THEN NEW.reopen_reason END);
  END IF;
  RETURN NULL;
END
$$;

-- Work logs (MNT-06): the labour cost apart from the materials; the cost is their sum, in the log's currency.
ALTER TABLE maintenance_work_logs
  ADD COLUMN labour_cost numeric(19,4) CHECK (labour_cost >= 0),
  ADD CONSTRAINT maintenance_work_logs_labour_currency CHECK (labour_cost IS NULL OR currency_code IS NOT NULL),
  ADD CONSTRAINT maintenance_work_logs_materials_array CHECK (jsonb_typeof(materials) = 'array');
COMMENT ON COLUMN maintenance_work_logs.labour_cost IS
  'Labour charged for this entry, in currency_code; cost = labour_cost + materials (M3)';

-- -----------------------------------------------------------------------------
-- 4. Assignments end with the request
-- -----------------------------------------------------------------------------
ALTER TABLE maintenance_assignments DROP CONSTRAINT maintenance_assignments_status_check;
ALTER TABLE maintenance_assignments ADD CONSTRAINT maintenance_assignments_status_check
  CHECK (status IN ('active', 'completed', 'reassigned', 'declined', 'cancelled'));

CREATE FUNCTION app.maintenance_requests_end_assignments() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE maintenance_assignments
     SET status = CASE NEW.status WHEN 'closed' THEN 'completed' ELSE 'cancelled' END
   WHERE company_id = NEW.company_id AND request_id = NEW.id AND status = 'active';
  RETURN NULL;
END
$$;
CREATE TRIGGER maintenance_requests_end_assignments AFTER UPDATE OF status ON maintenance_requests
  FOR EACH ROW WHEN (NEW.status IN ('closed', 'cancelled') AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION app.maintenance_requests_end_assignments();

-- -----------------------------------------------------------------------------
-- 5. Photos of a work order (W8-S1)
-- -----------------------------------------------------------------------------
CREATE TABLE maintenance_request_documents (
  company_id             uuid         NOT NULL,
  request_id             uuid         NOT NULL,
  document_id            uuid         NOT NULL,
  stage                  text         NOT NULL CHECK (stage IN ('before', 'after', 'evidence')),
  caption                text         CHECK (char_length(caption) BETWEEN 1 AND 200),
  created_by             uuid,
  created_by_contact_id  uuid,
  created_at             timestamptz  NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, request_id, document_id),
  FOREIGN KEY (company_id, request_id) REFERENCES maintenance_requests (company_id, id),
  FOREIGN KEY (company_id, document_id) REFERENCES documents (company_id, id),
  FOREIGN KEY (company_id, created_by) REFERENCES company_memberships (company_id, id),
  FOREIGN KEY (company_id, created_by_contact_id) REFERENCES contacts (company_id, id),
  CHECK ((created_by IS NULL) <> (created_by_contact_id IS NULL))
);
COMMENT ON TABLE maintenance_request_documents IS
  'Photos of a work order (W8-S1): scanned images of the work order with a stage and a caption; kept as evidence (P8-D13)';
CREATE INDEX maintenance_request_documents_document_idx ON maintenance_request_documents (company_id, document_id);
CREATE INDEX maintenance_request_documents_created_by_idx ON maintenance_request_documents (company_id, created_by) WHERE created_by IS NOT NULL;
CREATE INDEX maintenance_request_documents_contact_idx ON maintenance_request_documents (company_id, created_by_contact_id) WHERE created_by_contact_id IS NOT NULL;
ALTER TABLE maintenance_request_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance_request_documents FORCE ROW LEVEL SECURITY;
CREATE POLICY company_isolation ON maintenance_request_documents FOR ALL TO estatepro_app
  USING (company_id = app.current_company_id()) WITH CHECK (company_id = app.current_company_id());
-- Portal members (P8-0.5): see the photos of requests they see; add their own to such a request; never change or remove one.
CREATE POLICY portal_contact ON maintenance_request_documents AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR request_id = ANY ((SELECT app.portal_maintenance_ids())::uuid[]));
CREATE POLICY portal_contact_insert ON maintenance_request_documents AS RESTRICTIVE FOR INSERT TO estatepro_app
  WITH CHECK (NOT (SELECT app.portal_viewer())
              OR (created_by_contact_id = (SELECT app.current_contact_id()) AND created_by IS NULL
                  AND request_id = ANY ((SELECT app.portal_maintenance_ids())::uuid[])));
CREATE POLICY portal_contact_update ON maintenance_request_documents AS RESTRICTIVE FOR UPDATE TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));
CREATE POLICY portal_contact_delete ON maintenance_request_documents AS RESTRICTIVE FOR DELETE TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));
GRANT SELECT, INSERT, UPDATE, DELETE ON maintenance_request_documents TO estatepro_app;
GRANT SELECT ON maintenance_request_documents TO estatepro_platform;

CREATE FUNCTION app.maintenance_request_documents_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  request_status text;
  row_company uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.company_id ELSE NEW.company_id END;
  row_request uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.request_id ELSE NEW.request_id END;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF app.erasure_in_progress() AND NEW.caption = '[Erased]' AND (to_jsonb(OLD) - 'caption') = (to_jsonb(NEW) - 'caption') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'a photo is added or removed, not changed' USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-photo-fixed';
  END IF;
  SELECT r.status INTO request_status FROM maintenance_requests r WHERE r.company_id = row_company AND r.id = row_request;
  IF TG_OP = 'DELETE' THEN
    IF request_status IN ('completed', 'closed', 'cancelled') THEN
      RAISE EXCEPTION 'the photos of a % work order are kept as evidence', request_status
        USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-photo-kept';
    END IF;
    RETURN OLD;
  END IF;
  IF request_status IN ('closed', 'cancelled') THEN
    RAISE EXCEPTION 'a % work order takes no more photos', request_status USING ERRCODE = 'check_violation', DETAIL = 'maintenance-photo-final';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM document_links k WHERE k.company_id = NEW.company_id AND k.document_id = NEW.document_id
                    AND k.entity_type = 'maintenance_request' AND k.entity_id = NEW.request_id) THEN
    RAISE EXCEPTION 'the photo is not a document of this work order' USING ERRCODE = 'check_violation', DETAIL = 'maintenance-photo-document';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM documents d JOIN document_versions v ON v.company_id = d.company_id AND v.id = d.current_version_id
                  WHERE d.company_id = NEW.company_id AND d.id = NEW.document_id AND v.mime_type LIKE 'image/%') THEN
    RAISE EXCEPTION 'a photo is an image' USING ERRCODE = 'check_violation', DETAIL = 'maintenance-photo-image';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER maintenance_request_documents_guard BEFORE INSERT OR UPDATE OR DELETE ON maintenance_request_documents
  FOR EACH ROW EXECUTE FUNCTION app.maintenance_request_documents_guard();

INSERT INTO picklist_values (list_key, code, label, country_code, sort_order) VALUES
  ('document_type', 'maintenance_photo', 'Maintenance photo', NULL, 21);

-- -----------------------------------------------------------------------------
-- 5b. Contact merges (wireframe C-4): a work order records who reported,
--     approved, quoted, was assigned or added a photo at the time. Those
--     references stay with the contact as recorded (history), as the updates'
--     authors do: the P8-0 and M2 rules keep them fixed, and the erasure
--     blockers already follow merged contacts. Planned maintenance (a
--     future schedule) still follows the kept contact.
-- -----------------------------------------------------------------------------
UPDATE contact_reference_columns SET handling = 'history', reason = 'Repair reporter, as recorded on the work order (fixed once reported, P8-0)'
 WHERE table_name = 'maintenance_requests' AND column_name = 'reported_by_contact_id';
UPDATE contact_reference_columns SET handling = 'history', reason = 'Landlord who decided, as recorded with the decision (P8-0, W8-S2)'
 WHERE table_name = 'maintenance_requests' AND column_name = 'approved_by_contact_id';
UPDATE contact_reference_columns SET handling = 'history', reason = 'Supplier assigned, as recorded in the assignment trail (M2)'
 WHERE table_name = 'maintenance_assignments' AND column_name = 'supplier_contact_id';
UPDATE contact_reference_columns SET handling = 'history', reason = 'Supplier who quoted, as recorded with the quote (P8-0.4)'
 WHERE table_name = 'maintenance_quotes' AND column_name = 'supplier_contact_id';
INSERT INTO contact_reference_columns (table_name, column_name, handling, reason) VALUES
  ('maintenance_request_documents', 'created_by_contact_id', 'history', 'Who added a work order photo, as recorded (W8-S1)');

-- -----------------------------------------------------------------------------
-- 6. Recharges (W8-S3)
-- -----------------------------------------------------------------------------
ALTER TABLE rent_charges
  ADD COLUMN maintenance_request_id uuid,
  ADD FOREIGN KEY (company_id, maintenance_request_id) REFERENCES maintenance_requests (company_id, id),
  ADD CONSTRAINT rent_charges_recharge_type CHECK (maintenance_request_id IS NULL OR charge_type = 'repair_recharge');
CREATE UNIQUE INDEX rent_charges_one_recharge_idx ON rent_charges (company_id, maintenance_request_id) WHERE maintenance_request_id IS NOT NULL;
COMMENT ON COLUMN rent_charges.maintenance_request_id IS
  'The work order a repair recharge bills the tenant for (W8-S3, P8-D3): a closed request the tenant pays, on this lease; fixed once set';

CREATE FUNCTION app.rent_charges_recharge_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.maintenance_request_id IS DISTINCT FROM OLD.maintenance_request_id THEN
      RAISE EXCEPTION 'a recharge stays with its work order' USING ERRCODE = 'insufficient_privilege', DETAIL = 'recharge-request-fixed';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.maintenance_request_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM maintenance_requests r
        WHERE r.company_id = NEW.company_id AND r.id = NEW.maintenance_request_id
          AND r.status = 'closed' AND r.cost_responsibility = 'tenant' AND r.lease_id = NEW.lease_id
          AND r.currency_code = NEW.currency_code AND NEW.amount <= r.actual_cost) THEN
    RAISE EXCEPTION 'a recharge is for a closed work order the tenant pays, on its lease, in its currency and at most its cost'
      USING ERRCODE = 'check_violation', DETAIL = 'recharge-request';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER rent_charges_recharge_guard BEFORE INSERT OR UPDATE OF maintenance_request_id ON rent_charges
  FOR EACH ROW EXECUTE FUNCTION app.rent_charges_recharge_guard();

-- -----------------------------------------------------------------------------
-- 7. Erasure (ADR-009 §7): photo captions written by the person
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.erase_contact_maintenance(company uuid, subjects uuid[]) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  request_ids uuid[];
  update_ids uuid[];
  decided_ids uuid[];
  n bigint;
  counts jsonb := '{}'::jsonb;
BEGIN
  IF NOT app.erasure_in_progress() THEN
    RAISE EXCEPTION 'only an erasure may call this' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT coalesce(array_agg(id), '{}') INTO request_ids FROM maintenance_requests
   WHERE company_id = company AND reported_by_contact_id = ANY (subjects);
  SELECT coalesce(array_agg(id), '{}') INTO update_ids FROM maintenance_updates
   WHERE company_id = company AND author_contact_id = ANY (subjects);
  SELECT coalesce(array_agg(id), '{}') INTO decided_ids FROM maintenance_requests
   WHERE company_id = company AND approved_by_contact_id = ANY (subjects) AND approval_reason IS NOT NULL;

  UPDATE maintenance_requests
     SET description = '[Erased]', access_instructions = NULL, tenant_availability = NULL
   WHERE company_id = company AND id = ANY (request_ids)
     AND (description <> '[Erased]' OR access_instructions IS NOT NULL OR tenant_availability IS NOT NULL);
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN counts := counts || jsonb_build_object('maintenance_requests', n); END IF;
  UPDATE maintenance_requests SET approval_reason = '[Erased]'
   WHERE company_id = company AND id = ANY (decided_ids) AND approval_reason <> '[Erased]';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN counts := counts || jsonb_build_object('maintenance_approvals', n); END IF;
  UPDATE maintenance_updates SET body = '[Erased]' WHERE company_id = company AND id = ANY (update_ids) AND body <> '[Erased]';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN counts := counts || jsonb_build_object('maintenance_updates', n); END IF;
  -- M3: the person's photo captions; the photos stay as evidence (P8-D13).
  UPDATE maintenance_request_documents SET caption = '[Erased]'
   WHERE company_id = company AND created_by_contact_id = ANY (subjects) AND caption IS NOT NULL AND caption <> '[Erased]';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN counts := counts || jsonb_build_object('maintenance_photo_captions', n); END IF;
  RETURN counts || jsonb_build_object('touched', to_jsonb(request_ids || update_ids || decided_ids));
END;
$$;
REVOKE ALL ON FUNCTION app.erase_contact_maintenance(uuid, uuid[]) FROM PUBLIC;
