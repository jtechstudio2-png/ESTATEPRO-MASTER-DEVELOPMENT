-- =============================================================================
-- EstatePro · Migration 0044 · Assignment, quotes, supplier insurance, approval (M2)
-- =============================================================================
-- Phase 8 milestone M2 (readiness report §5.3, §5.4; MNT-04, MNT-05; P8-D7,
-- P8-D8, P8-D9; wireframes MR-5 to MR-7, SU-1; gaps W8-S2, W8-S6):
--
--  1. Assignments. A new assignment is active, on a request that is triaged
--     and not finished. An active assignment ends once (completed,
--     reassigned or declined) with its end time; an ended assignment never
--     changes again, so the assignment trail is the history of who did the
--     job. One active assignment per request (0009).
--  2. Supplier insurance overrides (W8-S6, P8-D7). An assignment to a
--     supplier without valid insurance records why and who allowed it;
--     both or neither, and only for supplier assignments.
--  3. Landlord decisions (W8-S2, P8-D9). A round records the amount the
--     landlord is asked about (the accepted quote, else the estimate), fixed
--     from the request to the decision, so an approval covers that amount
--     and no more. A recorded decision keeps its reason and evidence
--     document with it: a rejection always has a reason; all are fixed while
--     the decision stands and cleared by a new round; the evidence is a
--     document of this work order.
--  4. Documents of a work order (quotes, evidence) and of a supplier
--     contact (insurance) through the upload pipeline of W7-A1.
--  5. Erasure (ADR-009 §7): a landlord's approval reason is blanked with
--     them; the decision, its time and evidence link stay.
-- The database tests are database/tests/27_assignment_approval_m2.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Assignments
-- -----------------------------------------------------------------------------
ALTER TABLE maintenance_assignments
  ADD COLUMN insurance_override_reason text,
  ADD COLUMN insurance_override_by uuid,
  ADD FOREIGN KEY (company_id, insurance_override_by) REFERENCES company_memberships (company_id, id),
  ADD CONSTRAINT maintenance_assignments_override_pair
    CHECK ((insurance_override_reason IS NULL) = (insurance_override_by IS NULL)),
  ADD CONSTRAINT maintenance_assignments_override_supplier
    CHECK (insurance_override_reason IS NULL OR supplier_contact_id IS NOT NULL),
  ADD CONSTRAINT maintenance_assignments_ended
    CHECK ((status = 'active') = (ended_at IS NULL));
CREATE INDEX maintenance_assignments_override_by_fk_idx ON maintenance_assignments (company_id, insurance_override_by) WHERE insurance_override_by IS NOT NULL;
COMMENT ON COLUMN maintenance_assignments.insurance_override_reason IS
  'Why a supplier without valid insurance on file was assigned (P8-D7, W8-S6); staff text';

CREATE FUNCTION app.maintenance_assignments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  request_status text;
  triaged boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'an assignment is ended, not deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT r.status, r.sla_policy_id IS NOT NULL INTO request_status, triaged
      FROM maintenance_requests r WHERE r.company_id = NEW.company_id AND r.id = NEW.request_id;
    IF NEW.status <> 'active' THEN
      RAISE EXCEPTION 'an assignment starts active' USING ERRCODE = 'check_violation', DETAIL = 'maintenance-assignment-initial';
    END IF;
    IF NOT triaged OR request_status IN ('completed', 'closed', 'cancelled') THEN
      RAISE EXCEPTION 'work is assigned on a triaged, unfinished request (it is %)', request_status
        USING ERRCODE = 'check_violation', DETAIL = 'maintenance-assignment-request';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'active' THEN
    RAISE EXCEPTION 'an ended assignment no longer changes' USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-assignment-ended';
  END IF;
  IF (NEW.request_id, NEW.assignee_membership_id, NEW.supplier_contact_id, NEW.assigned_by, NEW.assigned_at, NEW.insurance_override_reason, NEW.insurance_override_by)
     IS DISTINCT FROM (OLD.request_id, OLD.assignee_membership_id, OLD.supplier_contact_id, OLD.assigned_by, OLD.assigned_at, OLD.insurance_override_reason, OLD.insurance_override_by) THEN
    RAISE EXCEPTION 'who is assigned, by whom and why are fixed; reassign instead'
      USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-assignment-fixed';
  END IF;
  IF NEW.status <> 'active' AND NEW.ended_at IS NULL THEN
    NEW.ended_at := now();
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER maintenance_assignments_guard BEFORE INSERT OR UPDATE OR DELETE ON maintenance_assignments
  FOR EACH ROW EXECUTE FUNCTION app.maintenance_assignments_guard();

-- -----------------------------------------------------------------------------
-- 3. Landlord decisions: reason and evidence (W8-S2)
-- -----------------------------------------------------------------------------
ALTER TABLE maintenance_requests
  ADD COLUMN approval_amount numeric(19,4) CHECK (approval_amount >= 0),
  ADD COLUMN approval_currency_code char(3) REFERENCES currencies (code),
  ADD COLUMN approval_reason text,
  ADD COLUMN approval_document_id uuid,
  ADD FOREIGN KEY (company_id, approval_document_id) REFERENCES documents (company_id, id),
  ADD CONSTRAINT maintenance_requests_approval_amount_pair
    CHECK ((approval_amount IS NULL) = (approval_currency_code IS NULL)),
  ADD CONSTRAINT maintenance_requests_approval_amount_round
    CHECK (approval_status <> 'not_required' OR approval_amount IS NULL),
  ADD CONSTRAINT maintenance_requests_rejection_reason
    CHECK (approval_status <> 'rejected' OR approval_reason IS NOT NULL),
  ADD CONSTRAINT maintenance_requests_decision_details
    CHECK (approval_status IN ('approved', 'rejected') OR (approval_reason IS NULL AND approval_document_id IS NULL));
CREATE INDEX maintenance_requests_approval_document_fk_idx ON maintenance_requests (company_id, approval_document_id) WHERE approval_document_id IS NOT NULL;
COMMENT ON COLUMN maintenance_requests.approval_amount IS
  'The amount (tax included) the landlord is asked to approve in this round, fixed until the next round; an approval covers up to it (P8-D9, M2)';
COMMENT ON COLUMN maintenance_requests.approval_reason IS
  'The landlord''s reason with their decision (required to reject, P8-D9, W8-S2); erased with the landlord (ADR-009 §7)';
COMMENT ON COLUMN maintenance_requests.approval_document_id IS
  'Evidence of a decision recorded by staff (the landlord''s written approval or rejection), a document of this work order';

CREATE FUNCTION app.maintenance_requests_approval_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- No approval needed: no round, nothing of one kept.
  IF NEW.approval_status = 'not_required' THEN
    NEW.approval_amount := NULL;
    NEW.approval_currency_code := NULL;
    NEW.approval_reason := NULL;
    NEW.approval_document_id := NULL;
    RETURN NEW;
  END IF;
  -- A new round clears the previous decision's details; its amount is set as it opens and then fixed.
  IF NEW.approval_status = 'pending' THEN
    NEW.approval_reason := NULL;
    NEW.approval_document_id := NULL;
    IF OLD.approval_status = 'pending'
       AND (NEW.approval_amount, NEW.approval_currency_code) IS DISTINCT FROM (OLD.approval_amount, OLD.approval_currency_code) THEN
      RAISE EXCEPTION 'the amount the landlord is asked about is fixed for the round'
        USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-approval-amount-fixed';
    END IF;
    RETURN NEW;
  END IF;
  -- A decision is on the amount asked.
  IF (NEW.approval_amount, NEW.approval_currency_code) IS DISTINCT FROM (OLD.approval_amount, OLD.approval_currency_code) THEN
    RAISE EXCEPTION 'a decision is on the amount the landlord was asked about'
      USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-approval-amount-fixed';
  END IF;
  IF OLD.approval_status = NEW.approval_status
     AND (NEW.approval_reason, NEW.approval_document_id) IS DISTINCT FROM (OLD.approval_reason, OLD.approval_document_id)
     AND NOT (app.erasure_in_progress() AND NEW.approval_reason = '[Erased]' AND NEW.approval_document_id IS NOT DISTINCT FROM OLD.approval_document_id) THEN
    RAISE EXCEPTION 'a recorded decision keeps its reason and evidence; start a new approval round'
      USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-approval-fixed';
  END IF;
  IF NEW.approval_document_id IS NOT NULL AND NEW.approval_document_id IS DISTINCT FROM OLD.approval_document_id
     AND NOT EXISTS (SELECT 1 FROM document_links k WHERE k.company_id = NEW.company_id AND k.document_id = NEW.approval_document_id
                        AND k.entity_type = 'maintenance_request' AND k.entity_id = NEW.id) THEN
    RAISE EXCEPTION 'the evidence is a document of this work order' USING ERRCODE = 'check_violation', DETAIL = 'maintenance-approval-document';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER maintenance_requests_approval_guard
  BEFORE UPDATE OF approval_status, approval_amount, approval_currency_code, approval_reason, approval_document_id ON maintenance_requests
  FOR EACH ROW EXECUTE FUNCTION app.maintenance_requests_approval_guard();

-- The P8-0 guard, with the approval reason among the words an erasure may blank on a finished request.
CREATE OR REPLACE FUNCTION app.maintenance_requests_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'maintenance request % cannot be deleted; cancel it instead', OLD.id
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'reported' THEN
      RAISE EXCEPTION 'a maintenance request starts as reported, not %', NEW.status
        USING ERRCODE = 'check_violation', DETAIL = 'maintenance-initial-status';
    END IF;
    NEW.completed_at := NULL;
    NEW.closed_at := NULL;
    RETURN NEW;
  END IF;

  -- An erasure blanks the reporter's and the landlord's words and nothing else, whatever the status (ADR-009 §7; M2: approval_reason).
  IF app.erasure_in_progress() AND NEW.status = OLD.status
     AND (to_jsonb(NEW) - ARRAY['description', 'access_instructions', 'tenant_availability', 'approval_reason', 'updated_at', 'version'])
       = (to_jsonb(OLD) - ARRAY['description', 'access_instructions', 'tenant_availability', 'approval_reason', 'updated_at', 'version']) THEN
    RETURN NEW;
  END IF;
  IF NOT app.maintenance_transition_allowed(OLD.status, NEW.status) THEN
    RAISE EXCEPTION 'a maintenance request cannot move from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', DETAIL = 'maintenance-transition';
  END IF;
  IF OLD.status IN ('closed', 'cancelled') THEN
    RAISE EXCEPTION 'maintenance request % is % and no longer changes', OLD.id, OLD.status
      USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-final';
  END IF;
  -- The reference, place and source of a request are fixed once reported.
  IF (NEW.reference, NEW.property_id, NEW.unit_id, NEW.source, NEW.reported_at, NEW.reported_by_contact_id, NEW.reported_by_membership_id)
     IS DISTINCT FROM (OLD.reference, OLD.property_id, OLD.unit_id, OLD.source, OLD.reported_at, OLD.reported_by_contact_id, OLD.reported_by_membership_id) THEN
    RAISE EXCEPTION 'the reference, property, unit, source and reporter of a maintenance request are fixed'
      USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-fixed-fields';
  END IF;

  -- Timestamps of the lifecycle are the database's.
  IF NEW.status = 'completed' AND OLD.status <> 'completed' THEN
    NEW.completed_at := now();
  ELSIF NEW.status = 'in_progress' AND OLD.status = 'completed' THEN
    NEW.completed_at := NULL;              -- reopened: not fixed
  ELSIF NEW.status = OLD.status THEN
    NEW.completed_at := OLD.completed_at;
  END IF;
  IF NEW.status = 'closed' AND OLD.status <> 'closed' THEN
    NEW.closed_at := now();
  ELSIF NEW.status = OLD.status THEN
    NEW.closed_at := OLD.closed_at;
  END IF;
  IF NEW.status <> 'on_hold' AND OLD.status = 'on_hold' THEN
    NEW.on_hold_reason := NULL;
  END IF;

  -- Approval decisions (P8-D9): not rewritten; a new round goes back to pending.
  IF OLD.approval_status IN ('approved', 'rejected') AND NEW.approval_status = OLD.approval_status
     AND (NEW.approved_at, NEW.approved_by_contact_id, NEW.approved_by_membership_id)
         IS DISTINCT FROM (OLD.approved_at, OLD.approved_by_contact_id, OLD.approved_by_membership_id) THEN
    RAISE EXCEPTION 'a recorded approval decision is not changed; start a new approval round'
      USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-approval-fixed';
  END IF;
  IF OLD.approval_status <> NEW.approval_status
     AND (OLD.approval_status, NEW.approval_status) NOT IN (
       ('not_required', 'pending'), ('pending', 'approved'), ('pending', 'rejected'), ('pending', 'not_required'),
       ('approved', 'pending'), ('rejected', 'pending')) THEN
    RAISE EXCEPTION 'approval cannot move from % to %', OLD.approval_status, NEW.approval_status
      USING ERRCODE = 'check_violation', DETAIL = 'maintenance-approval-transition';
  END IF;
  IF NEW.approval_status IN ('pending', 'not_required') THEN
    NEW.approved_at := NULL;
    NEW.approved_by_contact_id := NULL;
    NEW.approved_by_membership_id := NULL;
  END IF;
  RETURN NEW;
END
$$;

-- -----------------------------------------------------------------------------
-- 4. Documents of a work order and of a supplier
-- -----------------------------------------------------------------------------
ALTER TABLE document_upload_sessions DROP CONSTRAINT document_upload_sessions_entity_type_check;
ALTER TABLE document_upload_sessions ADD CONSTRAINT document_upload_sessions_entity_type_check
  CHECK (entity_type IN ('lease', 'management_agreement', 'bank_account', 'inspection', 'maintenance_request', 'contact'));
INSERT INTO picklist_values (list_key, code, label, country_code, sort_order) VALUES
  ('document_type', 'quote', 'Quote', NULL, 19),
  ('document_type', 'approval_evidence', 'Approval or rejection (written)', NULL, 20);

-- -----------------------------------------------------------------------------
-- 5. Erasure: the landlord's approval reason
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
  RETURN counts || jsonb_build_object('touched', to_jsonb(request_ids || update_ids || decided_ids));
END;
$$;
REVOKE ALL ON FUNCTION app.erase_contact_maintenance(uuid, uuid[]) FROM PUBLIC;
