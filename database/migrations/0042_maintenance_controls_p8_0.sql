-- =============================================================================
-- EstatePro · Migration 0042 · Maintenance controls and data protection (P8-0)
-- =============================================================================
-- Phase 8 milestone P8-0 (readiness report §4, approved 13 December 2026 with
-- P8-D1 to P8-D18). Database controls on the maintenance tables of migration
-- 0009 before any work-order feature writes to them:
--
--  1. Lifecycle (P8-D4, specification §12.4). A request starts Reported and
--     moves only along these transitions:
--       reported          → assigned, cancelled
--       assigned          → awaiting_approval, in_progress, cancelled
--       awaiting_approval → assigned (approved, or another quote), cancelled
--       in_progress       → on_hold, completed, cancelled
--       on_hold           → in_progress, cancelled
--       completed         → in_progress (the tenant reports it not fixed), closed
--       closed, cancelled → final (a new request links to the old one)
--     The database stamps completed_at and closed_at, and writes one
--     maintenance_status_history row for every status set, in the same
--     statement. A request is never deleted; it is cancelled. Its reference,
--     place, source and reporter are fixed once reported.
--  2. Audit trail (P8-0.1). maintenance_status_history is append-only and only
--     the lifecycle trigger writes it. Updates (comments) and work logs are
--     not changed once the request is completed: updates are added, work
--     entries are added until the request is closed or cancelled. Only an
--     erasure may blank their text (ADR-009).
--  3. Closing (§7.3 step 7). Closed needs who pays (cost_responsibility) and
--     an actual cost, where 0 is the explicit nil.
--  4. Approval (P8-D9, P8-0.4). An accepted quote's terms are frozen; it may
--     only be rejected afterwards (the landlord said no), and is never
--     deleted. A recorded approval decision (approved or rejected, with who
--     and when) is not rewritten: a new round goes back to pending, which
--     clears the decision, and the change is in the audit log.
--  5. Portal isolation (P8-D10, P8-0.5). Restrictive, contact-keyed policies
--     as L5 (migration 0040): a tenant sees requests on leases they are a
--     tenant of (not as guarantor) and requests they reported; a landlord
--     sees requests on units they own or manage and the quotes of those
--     requests; each sees only updates whose audience includes them, and
--     their own. Internal updates, work logs, planned maintenance and status
--     notes are never visible in the portal. Portal writes are limited to
--     reporting on their own lease or unit, updating a request they see, and
--     posting their own update to their own audience.
--  6. Data protection (ADR-009 extended, P8-D13). Erasure is blocked while
--     the person has an open request they reported, or an active
--     assignment as supplier (open_maintenance). The erasure blanks the
--     description, access instructions and availability of requests they
--     reported and the updates they wrote; the request facts (unit, category,
--     dates, status, costs) are kept as property records.
-- The database tests are database/tests/25_maintenance_controls_p8_0.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Helpers
-- -----------------------------------------------------------------------------
-- The acting member (staff or portal) of the current request; NULL for jobs.
CREATE FUNCTION app.current_membership_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT m.id FROM company_memberships m
   WHERE m.company_id = app.current_company_id() AND m.user_id = app.current_user_id()
$$;
COMMENT ON FUNCTION app.current_membership_id() IS
  'P8-0: the membership of the current user in the current company (staff or portal), from app.company_id and app.user_id; NULL for jobs.';

-- -----------------------------------------------------------------------------
-- 1. Lifecycle
-- -----------------------------------------------------------------------------
CREATE FUNCTION app.maintenance_transition_allowed(p_from text, p_to text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT p_from = p_to OR (p_from, p_to) IN (
    ('reported', 'assigned'), ('reported', 'cancelled'),
    ('assigned', 'awaiting_approval'), ('assigned', 'in_progress'), ('assigned', 'cancelled'),
    ('awaiting_approval', 'assigned'), ('awaiting_approval', 'cancelled'),
    ('in_progress', 'on_hold'), ('in_progress', 'completed'), ('in_progress', 'cancelled'),
    ('on_hold', 'in_progress'), ('on_hold', 'cancelled'),
    ('completed', 'in_progress'), ('completed', 'closed'))
$$;
COMMENT ON FUNCTION app.maintenance_transition_allowed(text, text) IS
  'P8-0 (P8-D4, specification §12.4): the work-order status transitions the database allows.';

CREATE FUNCTION app.maintenance_requests_guard() RETURNS trigger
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

  -- An erasure blanks the reporter's words and nothing else, whatever the status (ADR-009).
  IF app.erasure_in_progress() AND NEW.status = OLD.status
     AND (to_jsonb(NEW) - ARRAY['description', 'access_instructions', 'tenant_availability', 'updated_at', 'version'])
       = (to_jsonb(OLD) - ARRAY['description', 'access_instructions', 'tenant_availability', 'updated_at', 'version']) THEN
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
CREATE TRIGGER maintenance_requests_guard BEFORE INSERT OR UPDATE OR DELETE ON maintenance_requests
  FOR EACH ROW EXECUTE FUNCTION app.maintenance_requests_guard();

-- History: one row for every status set, written as the owner: the runtime role
-- has no INSERT on the history, so this trigger is its only writer.
CREATE FUNCTION app.maintenance_requests_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status <> OLD.status THEN
    INSERT INTO maintenance_status_history (company_id, request_id, from_status, to_status, changed_by, note)
    VALUES (NEW.company_id, NEW.id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, NEW.status,
            app.current_membership_id(), CASE WHEN NEW.status = 'on_hold' THEN NEW.on_hold_reason END);
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER maintenance_requests_history AFTER INSERT OR UPDATE OF status ON maintenance_requests
  FOR EACH ROW EXECUTE FUNCTION app.maintenance_requests_history();

-- -----------------------------------------------------------------------------
-- 2. Audit trail
-- -----------------------------------------------------------------------------
CREATE FUNCTION app.maintenance_status_history_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Only from inside the lifecycle trigger (one trigger level up); the
    -- runtime role has no INSERT on this table either.
    IF pg_trigger_depth() < 2 THEN
      RAISE EXCEPTION 'maintenance status history is written by the request lifecycle only'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND app.erasure_in_progress() AND NEW.note = '[Erased]'
     AND (to_jsonb(OLD) - 'note') = (to_jsonb(NEW) - 'note') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% on maintenance_status_history is not allowed: the history is append-only', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;
CREATE TRIGGER maintenance_status_history_guard BEFORE INSERT OR UPDATE OR DELETE ON maintenance_status_history
  FOR EACH ROW EXECUTE FUNCTION app.maintenance_status_history_guard();
REVOKE INSERT, UPDATE, DELETE ON maintenance_status_history FROM estatepro_app;

-- Updates and work logs: editable while the request is open; afterwards
-- corrected by new rows. Only an erasure may blank the text.
CREATE FUNCTION app.maintenance_request_open(p_company uuid, p_request uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM maintenance_requests r
                  WHERE r.company_id = p_company AND r.id = p_request AND r.status NOT IN ('completed', 'closed', 'cancelled'))
$$;

CREATE FUNCTION app.maintenance_updates_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND app.erasure_in_progress() AND NEW.body = '[Erased]'
     AND (to_jsonb(OLD) - 'body') = (to_jsonb(NEW) - 'body') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    RETURN NEW;
  END IF;
  IF (TG_OP = 'UPDATE' AND (NEW.request_id, NEW.company_id) IS DISTINCT FROM (OLD.request_id, OLD.company_id))
     OR NOT app.maintenance_request_open(OLD.company_id, OLD.request_id) THEN
    RAISE EXCEPTION 'an update of a completed, closed or cancelled request is not changed; add a new update'
      USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-update-fixed';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
CREATE TRIGGER maintenance_updates_guard BEFORE INSERT OR UPDATE OR DELETE ON maintenance_updates
  FOR EACH ROW EXECUTE FUNCTION app.maintenance_updates_guard();

CREATE FUNCTION app.maintenance_work_logs_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND app.erasure_in_progress() AND NEW.notes = '[Erased]'
     AND (to_jsonb(OLD) - 'notes') = (to_jsonb(NEW) - 'notes') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- Added (or corrected by a further row) until the request is closed or cancelled.
    IF NOT EXISTS (SELECT 1 FROM maintenance_requests r
                    WHERE r.company_id = NEW.company_id AND r.id = NEW.request_id AND r.status NOT IN ('closed', 'cancelled')) THEN
      RAISE EXCEPTION 'work is not recorded on a closed or cancelled request'
        USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-work-log-closed';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT app.maintenance_request_open(OLD.company_id, OLD.request_id)
     OR (TG_OP = 'UPDATE' AND (NEW.request_id, NEW.company_id) IS DISTINCT FROM (OLD.request_id, OLD.company_id)) THEN
    RAISE EXCEPTION 'recorded work is not changed once the request is completed; add a further entry'
      USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-work-log-fixed';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
CREATE TRIGGER maintenance_work_logs_guard BEFORE INSERT OR UPDATE OR DELETE ON maintenance_work_logs
  FOR EACH ROW EXECUTE FUNCTION app.maintenance_work_logs_guard();

-- -----------------------------------------------------------------------------
-- 3. Closing: who pays and what it cost (0 is the explicit nil)
-- -----------------------------------------------------------------------------
ALTER TABLE maintenance_requests ADD CONSTRAINT maintenance_requests_closed_cost
  CHECK (status <> 'closed' OR (cost_responsibility IS NOT NULL AND actual_cost IS NOT NULL));
ALTER TABLE maintenance_requests ADD CONSTRAINT maintenance_requests_decision_recorded
  CHECK (approval_status NOT IN ('approved', 'rejected')
         OR (approved_at IS NOT NULL AND (approved_by_contact_id IS NOT NULL OR approved_by_membership_id IS NOT NULL)));
COMMENT ON COLUMN maintenance_requests.actual_cost IS
  'What the work cost, in currency_code; required to close (0 is an explicit nil, §7.3 step 7, P8-0)';
COMMENT ON COLUMN maintenance_requests.approved_at IS
  'When the landlord''s decision (approved or rejected) was recorded, with approved_by_*; cleared when a new approval round starts (P8-0)';

-- -----------------------------------------------------------------------------
-- 4. Accepted quotes keep their terms
-- -----------------------------------------------------------------------------
CREATE FUNCTION app.maintenance_quotes_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('accepted', 'rejected') THEN
      RAISE EXCEPTION 'a % quote is kept', OLD.status USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-quote-kept';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'accepted' THEN
    IF NEW.status NOT IN ('accepted', 'rejected')
       OR (NEW.request_id, NEW.supplier_contact_id, NEW.currency_code, NEW.amount, NEW.tax_amount, NEW.valid_until, NEW.document_id)
          IS DISTINCT FROM (OLD.request_id, OLD.supplier_contact_id, OLD.currency_code, OLD.amount, OLD.tax_amount, OLD.valid_until, OLD.document_id) THEN
      RAISE EXCEPTION 'an accepted quote keeps its terms; it can only be rejected'
        USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-quote-fixed';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('rejected', 'expired') AND NEW IS DISTINCT FROM OLD
     AND NOT (app.erasure_in_progress() AND (to_jsonb(OLD) - 'notes') = (to_jsonb(NEW) - 'notes')) THEN
    RAISE EXCEPTION 'a % quote no longer changes', OLD.status USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-quote-final';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER maintenance_quotes_guard BEFORE UPDATE OR DELETE ON maintenance_quotes
  FOR EACH ROW EXECUTE FUNCTION app.maintenance_quotes_guard();

-- -----------------------------------------------------------------------------
-- 5. Portal isolation (restrictive: added to company isolation)
-- -----------------------------------------------------------------------------
-- Requests a contact may see, and as whom: tenant (on a lease they are a tenant,
-- co-tenant or occupant of, or reported by them) or landlord (on a unit they
-- own or manage, or a lease they are the landlord party of).
CREATE FUNCTION app.portal_maintenance(p_contact uuid)
RETURNS TABLE (request_id uuid, capacity text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH leases AS (SELECT pl.lease_id, pl.capacity FROM app.portal_leases(p_contact) pl),
       owned AS (SELECT lu.unit_id, lu.property_id FROM app.portal_landlord_units(p_contact) lu)
  SELECT r.id, 'tenant'::text
    FROM maintenance_requests r
   WHERE p_contact IS NOT NULL AND r.company_id = app.current_company_id()
     AND (r.reported_by_contact_id = p_contact
          OR r.lease_id IN (SELECT lease_id FROM leases WHERE capacity = 'tenant'))
  UNION
  SELECT r.id, 'landlord'::text
    FROM maintenance_requests r
   WHERE p_contact IS NOT NULL AND r.company_id = app.current_company_id()
     AND (r.lease_id IN (SELECT lease_id FROM leases WHERE capacity = 'landlord')
          OR r.unit_id IN (SELECT unit_id FROM owned)
          OR (r.unit_id IS NULL AND r.property_id IN (SELECT property_id FROM owned)))
$$;
COMMENT ON FUNCTION app.portal_maintenance(uuid) IS
  'P8-0 (P8-D10): maintenance requests a portal contact may see, with the capacity (tenant or landlord) they see them in.';

CREATE FUNCTION app.portal_maintenance_ids(p_capacity text DEFAULT NULL) RETURNS uuid[]
LANGUAGE sql STABLE AS $$
  SELECT coalesce(array_agg(DISTINCT request_id), '{}') FROM app.portal_maintenance(app.current_contact_id())
   WHERE p_capacity IS NULL OR capacity = p_capacity
$$;

-- Where a contact may report a problem: a unit of a lease they are a tenant of
-- that is running (not one they only see read-only after it ended), or a unit
-- they own or manage.
CREATE FUNCTION app.portal_may_report(p_contact uuid, p_lease uuid, p_unit uuid, p_property uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p_contact IS NOT NULL AND (
       EXISTS (SELECT 1 FROM app.portal_leases(p_contact) pl
                 JOIN leases l ON l.company_id = app.current_company_id() AND l.id = pl.lease_id
                WHERE pl.capacity = 'tenant' AND pl.lease_id = p_lease AND pl.unit_id = p_unit AND pl.property_id = p_property
                  AND l.status IN ('active', 'periodic', 'notice_given'))
    OR EXISTS (SELECT 1 FROM app.portal_landlord_units(p_contact) lu
                WHERE lu.property_id = p_property AND (p_unit IS NULL OR lu.unit_id = p_unit)))
$$;

CREATE POLICY portal_contact ON maintenance_requests AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR id = ANY ((SELECT app.portal_maintenance_ids())::uuid[]));
CREATE POLICY portal_contact_insert ON maintenance_requests AS RESTRICTIVE FOR INSERT TO estatepro_app
  WITH CHECK (NOT (SELECT app.portal_viewer())
              OR (reported_by_contact_id = (SELECT app.current_contact_id())
                  AND source IN ('tenant_portal', 'landlord_portal')
                  AND app.portal_may_report(reported_by_contact_id, lease_id, unit_id, property_id)));
CREATE POLICY portal_contact_update ON maintenance_requests AS RESTRICTIVE FOR UPDATE TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR id = ANY ((SELECT app.portal_maintenance_ids())::uuid[]))
  WITH CHECK (NOT (SELECT app.portal_viewer()) OR id = ANY ((SELECT app.portal_maintenance_ids())::uuid[]));
CREATE POLICY portal_contact_delete ON maintenance_requests AS RESTRICTIVE FOR DELETE TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));

-- Updates: only those whose audience includes the viewer's capacity, and their own.
CREATE POLICY portal_contact ON maintenance_updates AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer())
         OR author_contact_id = (SELECT app.current_contact_id())
         OR (visibility IN ('tenant', 'all_parties') AND request_id = ANY ((SELECT app.portal_maintenance_ids('tenant'))::uuid[]))
         OR (visibility IN ('landlord', 'all_parties') AND request_id = ANY ((SELECT app.portal_maintenance_ids('landlord'))::uuid[])));
CREATE POLICY portal_contact_insert ON maintenance_updates AS RESTRICTIVE FOR INSERT TO estatepro_app
  WITH CHECK (NOT (SELECT app.portal_viewer())
              OR (author_contact_id = (SELECT app.current_contact_id()) AND author_membership_id IS NULL
                  AND ((visibility = 'tenant' AND request_id = ANY ((SELECT app.portal_maintenance_ids('tenant'))::uuid[]))
                       OR (visibility = 'landlord' AND request_id = ANY ((SELECT app.portal_maintenance_ids('landlord'))::uuid[])))));
CREATE POLICY portal_contact_change ON maintenance_updates AS RESTRICTIVE FOR UPDATE TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));
CREATE POLICY portal_contact_delete ON maintenance_updates AS RESTRICTIVE FOR DELETE TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));

-- Status history (without notes, which the API leaves out) and assignments (the
-- scheduled visit) of visible requests; quotes for landlords only; work logs and
-- planned maintenance never. Portal members write none of these.
CREATE POLICY portal_contact ON maintenance_status_history AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR request_id = ANY ((SELECT app.portal_maintenance_ids())::uuid[]));
CREATE POLICY portal_contact ON maintenance_assignments AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR request_id = ANY ((SELECT app.portal_maintenance_ids())::uuid[]));
CREATE POLICY portal_contact_insert ON maintenance_assignments AS RESTRICTIVE FOR INSERT TO estatepro_app
  WITH CHECK (NOT (SELECT app.portal_viewer()));
CREATE POLICY portal_contact_update ON maintenance_assignments AS RESTRICTIVE FOR UPDATE TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));
CREATE POLICY portal_contact_delete ON maintenance_assignments AS RESTRICTIVE FOR DELETE TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));
CREATE POLICY portal_contact ON maintenance_quotes AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR request_id = ANY ((SELECT app.portal_maintenance_ids('landlord'))::uuid[]));
CREATE POLICY portal_contact_insert ON maintenance_quotes AS RESTRICTIVE FOR INSERT TO estatepro_app
  WITH CHECK (NOT (SELECT app.portal_viewer()));
CREATE POLICY portal_contact_update ON maintenance_quotes AS RESTRICTIVE FOR UPDATE TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));
CREATE POLICY portal_contact_delete ON maintenance_quotes AS RESTRICTIVE FOR DELETE TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));
CREATE POLICY portal_contact ON maintenance_work_logs AS RESTRICTIVE FOR ALL TO estatepro_app
  USING (NOT (SELECT app.portal_viewer())) WITH CHECK (NOT (SELECT app.portal_viewer()));
CREATE POLICY portal_contact ON planned_maintenance AS RESTRICTIVE FOR ALL TO estatepro_app
  USING (NOT (SELECT app.portal_viewer())) WITH CHECK (NOT (SELECT app.portal_viewer()));

-- -----------------------------------------------------------------------------
-- 6. Data protection (ADR-009 extended to maintenance records, P8-D13)
-- -----------------------------------------------------------------------------
-- open_maintenance: an open request the person reported, or an active
-- assignment to them as supplier. Added to the ADR-009 blockers.
CREATE FUNCTION app.contact_maintenance_blockers(p_contact uuid) RETURNS text[]
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN EXISTS (
           SELECT 1 FROM maintenance_requests r
            WHERE r.company_id = app.current_company_id() AND r.status NOT IN ('closed', 'cancelled')
              AND r.reported_by_contact_id IN (SELECT c.id FROM contacts c WHERE c.company_id = app.current_company_id()
                                                AND (c.id = p_contact OR c.merged_into_contact_id = p_contact)))
         OR EXISTS (
           SELECT 1 FROM maintenance_assignments a
            WHERE a.company_id = app.current_company_id() AND a.status = 'active'
              AND a.supplier_contact_id IN (SELECT c.id FROM contacts c WHERE c.company_id = app.current_company_id()
                                             AND (c.id = p_contact OR c.merged_into_contact_id = p_contact)))
       THEN ARRAY['open_maintenance'] ELSE '{}'::text[] END
$$;

-- The ADR-009 blockers (migration 0040) with the maintenance blocker added.
ALTER FUNCTION app.contact_erasure_blockers(uuid) RENAME TO contact_erasure_blockers_l5;
CREATE FUNCTION app.contact_erasure_blockers(p_contact uuid) RETURNS text[]
LANGUAGE sql STABLE AS $$
  SELECT app.contact_erasure_blockers_l5(p_contact) || app.contact_maintenance_blockers(p_contact)
$$;
COMMENT ON FUNCTION app.contact_erasure_blockers(uuid) IS
  'Erasure blockers of a person: ADR-008, ADR-009 (lettings, L5 portal access) and open_maintenance (P8-0).';
GRANT EXECUTE ON FUNCTION app.contact_erasure_blockers(uuid) TO estatepro_app;

-- Erasure of maintenance records about the person: their words go, the facts stay.
CREATE FUNCTION app.erase_contact_maintenance(company uuid, subjects uuid[]) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  request_ids uuid[];
  update_ids uuid[];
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

  UPDATE maintenance_requests
     SET description = '[Erased]', access_instructions = NULL, tenant_availability = NULL
   WHERE company_id = company AND id = ANY (request_ids)
     AND (description <> '[Erased]' OR access_instructions IS NOT NULL OR tenant_availability IS NOT NULL);
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN counts := counts || jsonb_build_object('maintenance_requests', n); END IF;
  UPDATE maintenance_updates SET body = '[Erased]' WHERE company_id = company AND id = ANY (update_ids) AND body <> '[Erased]';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN counts := counts || jsonb_build_object('maintenance_updates', n); END IF;
  RETURN counts || jsonb_build_object('touched', to_jsonb(request_ids || update_ids));
END;
$$;
REVOKE ALL ON FUNCTION app.erase_contact_maintenance(uuid, uuid[]) FROM PUBLIC;

-- erase_contact (0035) calls erase_contact_tenancy (0040) and merges its counts
-- and touched ids; the maintenance erasure joins it there, in the same transaction.
ALTER FUNCTION app.erase_contact_tenancy(uuid, uuid[]) RENAME TO erase_contact_tenancy_l5;
CREATE FUNCTION app.erase_contact_tenancy(company uuid, subjects uuid[]) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  tenancy jsonb := app.erase_contact_tenancy_l5(company, subjects);
  maintenance jsonb := app.erase_contact_maintenance(company, subjects);
BEGIN
  RETURN (tenancy - 'touched') || (maintenance - 'touched')
      || jsonb_build_object('touched', coalesce(tenancy -> 'touched', '[]'::jsonb) || coalesce(maintenance -> 'touched', '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION app.erase_contact_tenancy(uuid, uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.erase_contact_tenancy_l5(uuid, uuid[]) FROM PUBLIC;

-- The free text erased above may hold personal data; say so where it is kept (#35).
COMMENT ON COLUMN maintenance_requests.description IS
  'What is wrong, as reported; no personal details beyond what the job needs (#35). Erased with the reporter (ADR-009, P8-D13)';
COMMENT ON COLUMN maintenance_requests.access_instructions IS
  'How to get in (key holder, codes); shown only to the active assignee and staff (P8-D10). Erased with the reporter (P8-D13)';
COMMENT ON COLUMN maintenance_requests.tenant_availability IS
  'When the occupant is available; erased with the reporter (P8-D13)';
COMMENT ON COLUMN maintenance_updates.body IS
  'Comment or progress note for its audience (visibility); erased when written by a contact who is erased (P8-D13)';
