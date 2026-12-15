-- =============================================================================
-- EstatePro · Migration 0047 · Portal repairs, landlord approvals, photos (M5)
-- =============================================================================
-- Phase 8 milestone M5 (readiness report §6; LET-10, LET-11 remainders;
-- P8-D9, P8-D10, P8-D13; wireframes PT-5, PT-6, PL-3, PL-4, TJ-1 to TJ-3).
-- Portal users reach the same work orders, rules and workflow as staff
-- (P8-0 to M4); this migration adds only what the portal needs on top:
--
--  1. Documents a portal contact sees (app.portal_document_ids): those shared
--     with them (L5), and now also the photos of work orders they see, the
--     quote documents of work orders they see as landlord, and documents they
--     uploaded themselves.
--  2. Portal uploads are limited (defence in depth for the API): a portal
--     member starts, sees and confirms only their own upload sessions, for a
--     photo of a work order they see; the documents, versions and links they
--     create are maintenance photos linked to such a work order.
--  3. A landlord decides in the portal (P8-D9): app.portal_decide_approval
--     records the decision of the landlord named by the work order's
--     management agreement, on a work order awaiting their approval, and
--     rejects the accepted quote with a rejection (which the portal member
--     may not change directly, P8-0).
--  4. A tenant confirms a repair: "confirmed fixed" is recorded only on
--     completed work, once, and cleared only by reopening (M3).
--  5. Names only: who is assigned to a work order the contact sees, and who
--     quoted on one they decide on; supplier records stay out of the portal.
--  6. app.portal_maintenance (P8-0) answers from the indexes: each way a
--     contact reaches a work order is its own branch, so the row-level
--     policies of the portal stay fast with 100,000 work orders. What it
--     returns is unchanged.
-- The database tests are database/tests/30_portal_repairs_m5.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Documents a portal contact sees
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.portal_document_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH me AS (
    SELECT app.current_contact_id() AS contact,
           (SELECT m.id FROM company_memberships m WHERE m.company_id = app.current_company_id() AND m.user_id = app.current_user_id()) AS membership
  ), visible AS (
    SELECT request_id, capacity FROM app.portal_maintenance((SELECT contact FROM me))
  )
  SELECT coalesce(array_agg(DISTINCT id), '{}') FROM (
    SELECT s.document_id AS id
      FROM document_shares s
     WHERE s.company_id = app.current_company_id() AND s.revoked_at IS NULL
       AND (s.expires_at IS NULL OR s.expires_at > now())
       AND (s.shared_with_contact_id = (SELECT contact FROM me) OR s.shared_with_membership_id = (SELECT membership FROM me))
    UNION
    -- M5: photos of the work orders the contact sees.
    SELECT p.document_id FROM maintenance_request_documents p
     WHERE p.company_id = app.current_company_id() AND p.request_id IN (SELECT request_id FROM visible)
    UNION
    -- M5: the quotes of work orders the contact sees as landlord (the approval they decide on).
    SELECT q.document_id FROM maintenance_quotes q
     WHERE q.company_id = app.current_company_id() AND q.document_id IS NOT NULL
       AND q.request_id IN (SELECT request_id FROM visible WHERE capacity = 'landlord')
    UNION
    -- M5: documents the portal member uploaded themselves.
    SELECT d.id FROM documents d
     WHERE d.company_id = app.current_company_id() AND (SELECT membership FROM me) IS NOT NULL AND d.created_by = (SELECT membership FROM me)
  ) x
$$;
COMMENT ON FUNCTION app.portal_document_ids() IS
  'Documents a portal contact sees: shared with them (L5); photos of work orders they see, quotes of work orders they see as landlord, and their own uploads (M5).';

-- -----------------------------------------------------------------------------
-- 2. Portal uploads: maintenance photos of visible work orders only
-- -----------------------------------------------------------------------------
CREATE POLICY portal_contact ON document_upload_sessions AS RESTRICTIVE FOR ALL TO estatepro_app
  USING (NOT (SELECT app.portal_viewer())
         OR (created_by = (SELECT app.current_membership_id()) AND entity_type = 'maintenance_request' AND document_type_code = 'maintenance_photo'
             AND entity_id = ANY ((SELECT app.portal_maintenance_ids())::uuid[])))
  WITH CHECK (NOT (SELECT app.portal_viewer())
              OR (created_by = (SELECT app.current_membership_id()) AND entity_type = 'maintenance_request' AND document_type_code = 'maintenance_photo'
                  AND entity_id = ANY ((SELECT app.portal_maintenance_ids())::uuid[])));
CREATE POLICY portal_contact_insert ON documents AS RESTRICTIVE FOR INSERT TO estatepro_app
  WITH CHECK (NOT (SELECT app.portal_viewer()) OR (document_type_code = 'maintenance_photo' AND created_by = (SELECT app.current_membership_id())));
CREATE POLICY portal_contact_update ON documents AS RESTRICTIVE FOR UPDATE TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR (document_type_code = 'maintenance_photo' AND created_by = (SELECT app.current_membership_id())))
  WITH CHECK (NOT (SELECT app.portal_viewer()) OR (document_type_code = 'maintenance_photo' AND created_by = (SELECT app.current_membership_id())));
CREATE POLICY portal_contact_delete ON documents AS RESTRICTIVE FOR DELETE TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));
CREATE POLICY portal_contact_insert ON document_versions AS RESTRICTIVE FOR INSERT TO estatepro_app
  WITH CHECK (NOT (SELECT app.portal_viewer()) OR uploaded_by = (SELECT app.current_membership_id()));
CREATE POLICY portal_contact_change ON document_versions AS RESTRICTIVE FOR UPDATE TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));
CREATE POLICY portal_contact_insert ON document_links AS RESTRICTIVE FOR INSERT TO estatepro_app
  WITH CHECK (NOT (SELECT app.portal_viewer())
              OR (entity_type = 'maintenance_request' AND linked_by = (SELECT app.current_membership_id())
                  AND entity_id = ANY ((SELECT app.portal_maintenance_ids())::uuid[])));
CREATE POLICY portal_contact_change ON document_links AS RESTRICTIVE FOR UPDATE TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));
CREATE POLICY portal_contact_delete ON document_links AS RESTRICTIVE FOR DELETE TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));

-- -----------------------------------------------------------------------------
-- 3. A landlord decides in the portal (P8-D9)
-- -----------------------------------------------------------------------------
CREATE FUNCTION app.portal_decide_approval(p_request uuid, p_decision text, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  company uuid := app.current_company_id();
  contact uuid := app.current_contact_id();
  req record;
  today date;
  landlord uuid;
BEGIN
  IF company IS NULL OR contact IS NULL OR NOT EXISTS (
       SELECT 1 FROM company_memberships m JOIN roles r ON r.id = m.role_id
        WHERE m.company_id = company AND m.user_id = app.current_user_id() AND m.membership_type = 'portal' AND m.status = 'active'
          AND m.contact_id = contact AND r.key = 'landlord') THEN
    RAISE EXCEPTION 'a landlord portal member decides' USING ERRCODE = 'insufficient_privilege', DETAIL = 'portal-approval-landlord';
  END IF;
  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'approved or rejected' USING ERRCODE = 'check_violation', DETAIL = 'portal-approval-decision';
  END IF;
  SELECT r.id, r.status, r.approval_status, r.property_id, r.unit_id, p.timezone INTO req
    FROM maintenance_requests r JOIN properties p ON p.company_id = r.company_id AND p.id = r.property_id
   WHERE r.company_id = company AND r.id = p_request
   FOR UPDATE OF r;
  IF req.id IS NULL OR req.status <> 'awaiting_approval' OR req.approval_status <> 'pending' THEN
    RAISE EXCEPTION 'this work order is not waiting for a decision' USING ERRCODE = 'check_violation', DETAIL = 'portal-approval-not-pending';
  END IF;
  -- The landlord of the management agreement in force: the unit's own, else the whole property's (M2-D6).
  today := (now() AT TIME ZONE req.timezone)::date;
  SELECT m.landlord_contact_id INTO landlord
    FROM management_agreements m
   WHERE m.company_id = company AND m.property_id = req.property_id AND m.status = 'active'
     AND m.start_date <= today AND (m.end_date IS NULL OR m.end_date >= today)
     AND (CASE WHEN req.unit_id IS NULL THEN m.unit_id IS NULL ELSE (m.unit_id = req.unit_id OR m.unit_id IS NULL) END)
   ORDER BY m.unit_id IS NULL
   LIMIT 1;
  IF landlord IS DISTINCT FROM contact THEN
    RAISE EXCEPTION 'only the landlord of this work order decides' USING ERRCODE = 'insufficient_privilege', DETAIL = 'portal-approval-not-landlord';
  END IF;
  UPDATE maintenance_requests
     SET approval_status = p_decision, approved_at = now(), approved_by_contact_id = contact, approved_by_membership_id = NULL,
         approval_reason = nullif(btrim(coalesce(p_reason, '')), ''), status = 'assigned'
   WHERE company_id = company AND id = p_request;
  IF p_decision = 'rejected' THEN
    UPDATE maintenance_quotes SET status = 'rejected' WHERE company_id = company AND request_id = p_request AND status = 'accepted';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION app.portal_decide_approval(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.portal_decide_approval(uuid, text, text) TO estatepro_app;
COMMENT ON FUNCTION app.portal_decide_approval(uuid, text, text) IS
  'P8-D9, M5: the landlord of the work order''s management agreement approves or rejects (with a reason) in the portal; a rejection also rejects the accepted quote.';

-- -----------------------------------------------------------------------------
-- 3b. Names a portal contact sees on their work orders (names only, P8-D10):
--     who is assigned (a supplier is named for access), and the suppliers who
--     quoted on work orders they see as landlord. Supplier contact records stay
--     out of the portal.
-- -----------------------------------------------------------------------------
CREATE FUNCTION app.portal_maintenance_assignees(p_requests uuid[]) RETURNS TABLE (request_id uuid, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT a.request_id, coalesce(c.display_name, u.display_name)
    FROM maintenance_assignments a
    LEFT JOIN contacts c ON c.company_id = a.company_id AND c.id = a.supplier_contact_id
    LEFT JOIN company_memberships m ON m.company_id = a.company_id AND m.id = a.assignee_membership_id
    LEFT JOIN users u ON u.id = m.user_id
   WHERE a.company_id = app.current_company_id() AND a.status = 'active' AND a.request_id = ANY (p_requests)
     AND a.request_id IN (SELECT pm.request_id FROM app.portal_maintenance(app.current_contact_id()) pm)
$$;
CREATE FUNCTION app.portal_quote_suppliers(p_requests uuid[]) RETURNS TABLE (quote_id uuid, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT q.id, c.display_name
    FROM maintenance_quotes q JOIN contacts c ON c.company_id = q.company_id AND c.id = q.supplier_contact_id
   WHERE q.company_id = app.current_company_id() AND q.request_id = ANY (p_requests)
     AND q.request_id IN (SELECT pm.request_id FROM app.portal_maintenance(app.current_contact_id()) pm WHERE pm.capacity = 'landlord')
$$;
GRANT EXECUTE ON FUNCTION app.portal_maintenance_assignees(uuid[]) TO estatepro_app;
GRANT EXECUTE ON FUNCTION app.portal_quote_suppliers(uuid[]) TO estatepro_app;

-- -----------------------------------------------------------------------------
-- 4. A tenant confirms a repair
-- -----------------------------------------------------------------------------
CREATE FUNCTION app.maintenance_confirm_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.tenant_confirmed_at IS DISTINCT FROM OLD.tenant_confirmed_at THEN
    IF OLD.tenant_confirmed_at IS NOT NULL AND NEW.tenant_confirmed_at IS NOT NULL THEN
      RAISE EXCEPTION 'a confirmation is recorded once' USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-confirm-fixed';
    END IF;
    IF NEW.tenant_confirmed_at IS NOT NULL AND (NEW.status <> 'completed' OR OLD.status <> 'completed') THEN
      RAISE EXCEPTION 'only completed work is confirmed fixed' USING ERRCODE = 'check_violation', DETAIL = 'maintenance-confirm-completed';
    END IF;
    -- Cleared only by reopening (the M3 work guard clears it then).
    IF NEW.tenant_confirmed_at IS NULL AND NOT (OLD.status = 'completed' AND NEW.status = 'in_progress') THEN
      RAISE EXCEPTION 'a confirmation is cleared only by reopening the work' USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-confirm-fixed';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER maintenance_requests_confirm_guard BEFORE UPDATE OF tenant_confirmed_at ON maintenance_requests
  FOR EACH ROW EXECUTE FUNCTION app.maintenance_confirm_guard();

-- -----------------------------------------------------------------------------
-- 6. Work orders a portal contact sees, from the indexes (same result as P8-0)
-- -----------------------------------------------------------------------------
-- The P8-0 body joined its conditions with OR, which read every work order of
-- the company on each portal query (the policies call it). One branch per way
-- in uses the indexes on the reporter, the lease, the unit and the property.
CREATE OR REPLACE FUNCTION app.portal_maintenance(p_contact uuid)
RETURNS TABLE (request_id uuid, capacity text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH leases AS (SELECT pl.lease_id, pl.capacity FROM app.portal_leases(p_contact) pl),
       owned AS (SELECT lu.unit_id, lu.property_id FROM app.portal_landlord_units(p_contact) lu)
  SELECT r.id, 'tenant'::text FROM maintenance_requests r
   WHERE p_contact IS NOT NULL AND r.company_id = app.current_company_id() AND r.reported_by_contact_id = p_contact
  UNION
  SELECT r.id, 'tenant'::text FROM maintenance_requests r
   WHERE p_contact IS NOT NULL AND r.company_id = app.current_company_id()
     AND r.lease_id IN (SELECT lease_id FROM leases WHERE capacity = 'tenant')
  UNION
  SELECT r.id, 'landlord'::text FROM maintenance_requests r
   WHERE p_contact IS NOT NULL AND r.company_id = app.current_company_id()
     AND r.lease_id IN (SELECT lease_id FROM leases WHERE capacity = 'landlord')
  UNION
  SELECT r.id, 'landlord'::text FROM maintenance_requests r
   WHERE p_contact IS NOT NULL AND r.company_id = app.current_company_id()
     AND r.unit_id IN (SELECT unit_id FROM owned)
  UNION
  SELECT r.id, 'landlord'::text FROM maintenance_requests r
   WHERE p_contact IS NOT NULL AND r.company_id = app.current_company_id()
     AND r.unit_id IS NULL AND r.property_id IN (SELECT property_id FROM owned)
$$;
