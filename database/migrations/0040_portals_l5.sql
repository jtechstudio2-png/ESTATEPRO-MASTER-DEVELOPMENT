-- =============================================================================
-- EstatePro · Migration 0040 · Tenant and landlord portals, invitations (L5)
-- =============================================================================
-- Phase 7 milestone L5 (readiness report §6; LET-10, LET-11; P7-D7, P7-D12,
-- P7-D13; wireframes PS-1, PT-1 to PT-4, PL-1, PL-2, PD-1, PI-1; W7-A2,
-- W7-D4):
--
--  1. Permission portal.invite (W7-D4): Own and Adm (all), PM (office).
--  2. Portal invitations: for one contact, to the tenant or landlord portal.
--     The token is issued when the invitation is delivered (only its hash is
--     kept) and can be issued again while the invitation is open. An
--     invitation is accepted or revoked once and is then final. One open
--     invitation per contact.
--  3. Portal memberships: the tenant or landlord system role; a landlord
--     membership always requires multi-factor authentication (P7-D12). One
--     live portal membership per contact.
--  4. Contact-keyed row-level security (P7-D13). The API sets app.contact_id
--     for every portal request; a portal member's request without it sees
--     nothing (fail closed). What a contact sees:
--       - leases where they are a tenant, co-tenant or occupant, guarantor or
--         landlord party with portal access, and leases on units they own or
--         manage through an active agreement (from the day that link began,
--         until the day after it ends, in the property's time zone);
--       - a lease that has ended stays visible, read only, for 12 months
--         after its end date; then it disappears;
--       - guarantors see the lease and its charges (the balance), not its
--         payments;
--       - parties' names (contact rows of the parties of visible leases);
--         never contact methods, identity documents, payment accounts or
--         KYC checks. The S4 landlord listing views read an offer maker's
--         display name only, through app.contact_display_name;
--       - documents only through an active share;
--       - bank accounts only where named in the payment instructions.
--  5. Document shares: only scanned-clean, unarchived documents, only with a
--     contact related to the document's record (a party of its lease, the
--     landlord of its agreement or unit, the contact itself), never a
--     document of a bank account. A share is revoked once and never deleted.
--  6. Erasure (ADR-009): a person with portal access (invited, active or
--     suspended membership) is not erased until it ends; the erasure revokes
--     their open invitations and replaces the invitation email address.
-- The database tests are database/tests/23_portals_l5.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Permission
-- -----------------------------------------------------------------------------
INSERT INTO permissions (key, module, description, is_sensitive) VALUES
  ('portal.invite', 'crm', 'Invite contacts to the tenant and landlord portals, share documents with them and end their portal access', false);

INSERT INTO role_permissions (role_id, permission_key, scope)
SELECT r.id, 'portal.invite', g.scope
  FROM (VALUES ('company_owner', 'all'), ('office_admin', 'all'), ('property_manager', 'office')) AS g (role_key, scope)
  JOIN roles r ON r.key = g.role_key AND r.company_id IS NULL
ON CONFLICT DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. Request context: the portal contact
-- -----------------------------------------------------------------------------
CREATE FUNCTION app.current_contact_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.contact_id', true), '')::uuid
$$;
COMMENT ON FUNCTION app.current_contact_id() IS
  'L5 (P7-D13): the contact of a portal request, set by the API with set_config(''app.contact_id'', …, true). NULL for staff and jobs.';

-- True when the request is a portal request: the contact is set, or the user
-- holds a portal membership in the company (then a missing contact sees nothing).
CREATE FUNCTION app.portal_viewer() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT app.current_contact_id() IS NOT NULL
      OR EXISTS (SELECT 1 FROM company_memberships m
                  WHERE m.company_id = app.current_company_id() AND m.user_id = app.current_user_id()
                    AND m.membership_type = 'portal')
$$;

-- -----------------------------------------------------------------------------
-- 3. What a contact may see (SECURITY DEFINER: they read across the tables the
--    policies below restrict, so each filters by the company explicitly)
-- -----------------------------------------------------------------------------
-- Units a contact owns or manages through an active agreement today, in the
-- property's time zone, and the day the earliest current link began.
CREATE FUNCTION app.portal_landlord_units(p_contact uuid)
RETURNS TABLE (unit_id uuid, property_id uuid, since date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT u.id, u.property_id, min(x.since)
    FROM (SELECT o.property_id, o.unit_id, o.effective_from AS since
            FROM property_ownerships o
            JOIN properties p ON p.company_id = o.company_id AND p.id = o.property_id
           WHERE o.company_id = app.current_company_id() AND o.owner_contact_id = p_contact
             AND o.effective_from <= (now() AT TIME ZONE p.timezone)::date
             AND (o.effective_to IS NULL OR o.effective_to >= (now() AT TIME ZONE p.timezone)::date)
          UNION ALL
          SELECT m.property_id, m.unit_id, m.start_date
            FROM management_agreements m
            JOIN properties p ON p.company_id = m.company_id AND p.id = m.property_id
           WHERE m.company_id = app.current_company_id() AND m.landlord_contact_id = p_contact AND m.status = 'active'
             AND m.start_date <= (now() AT TIME ZONE p.timezone)::date
             AND (m.end_date IS NULL OR m.end_date >= (now() AT TIME ZONE p.timezone)::date)) x
    JOIN units u ON u.company_id = app.current_company_id() AND u.property_id = x.property_id AND (x.unit_id IS NULL OR u.id = x.unit_id)
   WHERE p_contact IS NOT NULL
   GROUP BY u.id, u.property_id
$$;
COMMENT ON FUNCTION app.portal_landlord_units(uuid) IS
  'L5 (P7-D13): units a contact owns or manages through an active agreement today (property time zone), with the day the link began.';

-- Leases a contact may see in the portal, and in which capacity:
-- tenant (tenant, co-tenant, occupant), landlord (landlord party, or the unit's
-- owner or agreement landlord) or guarantor. A lease is visible while it runs
-- (active, periodic, under notice) and for 12 months after its end date once
-- it has ended or closed. A unit's landlord sees the leases that had not ended
-- before their link began.
CREATE FUNCTION app.portal_leases(p_contact uuid)
RETURNS TABLE (lease_id uuid, unit_id uuid, property_id uuid, capacity text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH candidates AS (
    SELECT lp.lease_id,
           CASE WHEN lp.party_role IN ('tenant', 'co_tenant', 'occupant') THEN 'tenant'
                WHEN lp.party_role IN ('landlord', 'landlord_agent') THEN 'landlord'
                ELSE 'guarantor' END AS capacity
      FROM lease_parties lp
     WHERE lp.company_id = app.current_company_id() AND lp.contact_id = p_contact AND lp.portal_access
    UNION ALL
    SELECT l.id, 'landlord'
      FROM app.portal_landlord_units(p_contact) a
      JOIN leases l ON l.company_id = app.current_company_id() AND l.unit_id = a.unit_id
     WHERE l.end_date IS NULL OR l.end_date >= a.since
  )
  SELECT DISTINCT ON (l.id) l.id, l.unit_id, u.property_id, c.capacity
    FROM candidates c
    JOIN leases l ON l.company_id = app.current_company_id() AND l.id = c.lease_id
    JOIN units u ON u.company_id = l.company_id AND u.id = l.unit_id
    JOIN properties p ON p.company_id = l.company_id AND p.id = u.property_id
   WHERE p_contact IS NOT NULL
     AND (l.status IN ('active', 'periodic', 'notice_given')
          OR (l.status IN ('ended', 'closed') AND l.end_date IS NOT NULL
              AND l.end_date + interval '12 months' >= (now() AT TIME ZONE p.timezone)::date))
   ORDER BY l.id, CASE c.capacity WHEN 'tenant' THEN 1 WHEN 'landlord' THEN 2 ELSE 3 END
$$;
COMMENT ON FUNCTION app.portal_leases(uuid) IS
  'L5 (P7-D13): leases a contact may see in the portal and the capacity (tenant, landlord, guarantor); ended leases for 12 months after the end date.';

-- The last day of portal access to the contact's most recent lease that is no
-- longer visible because it ended over 12 months ago (PS-1 "access ended on").
CREATE FUNCTION app.portal_access_ended_on(p_contact uuid) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT max((l.end_date + interval '12 months')::date)
    FROM lease_parties lp
    JOIN leases l ON l.company_id = lp.company_id AND l.id = lp.lease_id
    JOIN units u ON u.company_id = l.company_id AND u.id = l.unit_id
    JOIN properties p ON p.company_id = l.company_id AND p.id = u.property_id
   WHERE lp.company_id = app.current_company_id() AND lp.contact_id = p_contact AND lp.portal_access
     AND l.status IN ('ended', 'closed') AND l.end_date IS NOT NULL
     AND l.end_date + interval '12 months' < (now() AT TIME ZONE p.timezone)::date
$$;

-- The current portal contact's visible ids, for the policies (each evaluated once per query).
CREATE FUNCTION app.portal_lease_ids() RETURNS uuid[]
LANGUAGE sql STABLE AS $$
  SELECT coalesce(array_agg(lease_id), '{}') FROM app.portal_leases(app.current_contact_id())
$$;

-- Leases whose payments the contact may see: not those they only guarantee.
CREATE FUNCTION app.portal_payment_lease_ids() RETURNS uuid[]
LANGUAGE sql STABLE AS $$
  SELECT coalesce(array_agg(lease_id), '{}') FROM app.portal_leases(app.current_contact_id()) WHERE capacity <> 'guarantor'
$$;

CREATE FUNCTION app.portal_unit_ids() RETURNS uuid[]
LANGUAGE sql STABLE AS $$
  SELECT coalesce(array_agg(DISTINCT unit_id), '{}')
    FROM (SELECT unit_id FROM app.portal_leases(app.current_contact_id())
          UNION ALL
          SELECT unit_id FROM app.portal_landlord_units(app.current_contact_id())) x
$$;

CREATE FUNCTION app.portal_property_ids() RETURNS uuid[]
LANGUAGE sql STABLE AS $$
  SELECT coalesce(array_agg(DISTINCT property_id), '{}')
    FROM (SELECT property_id FROM app.portal_leases(app.current_contact_id())
          UNION ALL
          SELECT property_id FROM app.portal_landlord_units(app.current_contact_id())) x
$$;

-- The contact themself and the parties of the leases they see (names only are returned).
CREATE FUNCTION app.portal_contact_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT array_agg(DISTINCT id) FROM (
    SELECT app.current_contact_id() AS id
    UNION ALL
    SELECT lp.contact_id FROM lease_parties lp
     WHERE lp.company_id = app.current_company_id() AND lp.lease_id = ANY (app.portal_lease_ids())) x
   WHERE id IS NOT NULL
$$;

-- A contact's display name within the current company, and nothing else of the
-- row. The S4 landlord listing views name the person who made an offer; the
-- portal policy on contacts would hide that row, so those views read the name
-- here instead of widening what a portal member sees of contacts.
CREATE FUNCTION app.contact_display_name(p_contact uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT display_name FROM contacts WHERE id = p_contact AND company_id = app.current_company_id()
$$;

-- Documents with an active share to the contact or to the member's portal membership.
CREATE FUNCTION app.portal_document_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(DISTINCT s.document_id), '{}')
    FROM document_shares s
   WHERE s.company_id = app.current_company_id() AND s.revoked_at IS NULL
     AND (s.expires_at IS NULL OR s.expires_at > now())
     AND (s.shared_with_contact_id = app.current_contact_id()
          OR s.shared_with_membership_id = (SELECT m.id FROM company_memberships m
                                             WHERE m.company_id = app.current_company_id() AND m.user_id = app.current_user_id()))
$$;

-- Bank accounts named in the company's payment instructions (W7-A2).
CREATE FUNCTION app.portal_bank_account_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(DISTINCT (e ->> 'bankAccountId')::uuid), '{}')
    FROM company_settings s
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.value) = 'array' THEN s.value ELSE '[]'::jsonb END) AS e
   WHERE s.company_id = app.current_company_id() AND s.office_id IS NULL AND s.key = 'lettings.payment_instructions'
     AND e ->> 'bankAccountId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
$$;

-- -----------------------------------------------------------------------------
-- 4. Contact-keyed row-level security (restrictive: added to company isolation)
-- -----------------------------------------------------------------------------
CREATE POLICY portal_contact ON leases AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR id = ANY ((SELECT app.portal_lease_ids())::uuid[]));
CREATE POLICY portal_contact ON lease_parties AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR lease_id = ANY ((SELECT app.portal_lease_ids())::uuid[]));
CREATE POLICY portal_contact ON rent_charges AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR lease_id = ANY ((SELECT app.portal_lease_ids())::uuid[]));
CREATE POLICY portal_contact ON rent_charge_adjustments AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer())
         OR EXISTS (SELECT 1 FROM rent_charges c WHERE c.company_id = rent_charge_adjustments.company_id AND c.id = rent_charge_adjustments.rent_charge_id));
CREATE POLICY portal_contact ON payment_allocations AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer())
         OR EXISTS (SELECT 1 FROM rent_charges c WHERE c.company_id = payment_allocations.company_id AND c.id = payment_allocations.rent_charge_id));
CREATE POLICY portal_contact ON payments AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer())
         OR lease_id = ANY ((SELECT app.portal_payment_lease_ids())::uuid[])
         OR payer_contact_id = (SELECT app.current_contact_id()));
CREATE POLICY portal_contact ON deposits AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR lease_id = ANY ((SELECT app.portal_lease_ids())::uuid[]));
CREATE POLICY portal_contact ON deposit_deductions AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer())
         OR EXISTS (SELECT 1 FROM deposits d WHERE d.company_id = deposit_deductions.company_id AND d.id = deposit_deductions.deposit_id));
CREATE POLICY portal_contact ON inspections AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR lease_id = ANY ((SELECT app.portal_lease_ids())::uuid[]));
CREATE POLICY portal_contact ON inspection_items AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer())
         OR EXISTS (SELECT 1 FROM inspections i WHERE i.company_id = inspection_items.company_id AND i.id = inspection_items.inspection_id));
CREATE POLICY portal_contact ON inspection_item_documents AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer())
         OR EXISTS (SELECT 1 FROM inspection_items i WHERE i.company_id = inspection_item_documents.company_id AND i.id = inspection_item_documents.inspection_item_id));
CREATE POLICY portal_contact ON management_agreements AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR landlord_contact_id = (SELECT app.current_contact_id()));
CREATE POLICY portal_contact ON properties AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR id = ANY ((SELECT app.portal_property_ids())::uuid[]));
CREATE POLICY portal_contact ON units AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR id = ANY ((SELECT app.portal_unit_ids())::uuid[]));
CREATE POLICY portal_contact ON contacts AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR id = ANY ((SELECT app.portal_contact_ids())::uuid[]));
CREATE POLICY portal_contact ON documents AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR id = ANY ((SELECT app.portal_document_ids())::uuid[]));
CREATE POLICY portal_contact ON document_versions AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR document_id = ANY ((SELECT app.portal_document_ids())::uuid[]));
CREATE POLICY portal_contact ON document_links AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR document_id = ANY ((SELECT app.portal_document_ids())::uuid[]));
-- Only the viewer's own active shares (not other people's shares of the same document).
CREATE POLICY portal_contact ON document_shares AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer())
         OR (revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
             AND (shared_with_contact_id = (SELECT app.current_contact_id())
                  OR shared_with_membership_id IN (SELECT m.id FROM company_memberships m
                                                    WHERE m.company_id = document_shares.company_id AND m.user_id = (SELECT app.current_user_id())))));
CREATE POLICY portal_contact ON bank_accounts AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()) OR id = ANY ((SELECT app.portal_bank_account_ids())::uuid[]));
-- Contact details, identity and payment instruments: never in the portal.
CREATE POLICY portal_contact ON contact_methods AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));
CREATE POLICY portal_contact ON identity_documents AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));
CREATE POLICY portal_contact ON contact_payment_accounts AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));
CREATE POLICY portal_contact ON kyc_checks AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer()));

-- -----------------------------------------------------------------------------
-- 5. Portal invitations
-- -----------------------------------------------------------------------------
ALTER TABLE invitations
  ADD COLUMN portal text CHECK (portal IN ('tenant', 'landlord')),
  ADD COLUMN issued_at timestamptz,
  ADD COLUMN revoked_by uuid,
  ADD COLUMN membership_id uuid,
  ADD CONSTRAINT invitations_revoked_by_fkey FOREIGN KEY (company_id, revoked_by) REFERENCES company_memberships (company_id, id),
  ADD CONSTRAINT invitations_membership_id_fkey FOREIGN KEY (company_id, membership_id) REFERENCES company_memberships (company_id, id),
  ADD CONSTRAINT invitations_portal_contact_check CHECK (portal IS NULL OR contact_id IS NOT NULL),
  -- Staff invitations (portal null) keep their earlier rules: a token from the start, nothing more.
  ADD CONSTRAINT invitations_staff_token_check CHECK (portal IS NOT NULL OR token_hash IS NOT NULL),
  ADD CONSTRAINT invitations_token_issued_check CHECK (portal IS NULL OR (token_hash IS NULL) = (issued_at IS NULL)),
  ADD CONSTRAINT invitations_final_check CHECK (portal IS NULL OR accepted_at IS NULL OR revoked_at IS NULL),
  ADD CONSTRAINT invitations_accepted_check CHECK (portal IS NULL OR (accepted_at IS NULL) = (membership_id IS NULL));
ALTER TABLE invitations ALTER COLUMN token_hash DROP NOT NULL;
COMMENT ON COLUMN invitations.portal IS 'L5: tenant or landlord for a portal invitation (contact_id set); NULL for a staff invitation';
COMMENT ON COLUMN invitations.issued_at IS 'L5: when the current token was issued (at delivery); only its hash is kept';
CREATE UNIQUE INDEX invitations_open_contact_idx ON invitations (company_id, contact_id)
  WHERE contact_id IS NOT NULL AND accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX invitations_revoked_by_fk_idx ON invitations (company_id, revoked_by) WHERE revoked_by IS NOT NULL;
CREATE INDEX invitations_membership_id_fk_idx ON invitations (company_id, membership_id) WHERE membership_id IS NOT NULL;

CREATE FUNCTION app.invitations_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  role_key text;
BEGIN
  -- Staff invitations (portal null, before and after) keep their earlier rules; these are the portal's.
  IF TG_OP = 'DELETE' THEN
    IF OLD.portal IS NULL THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'invitations are kept: revoke instead' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.portal IS NULL AND NEW.portal IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.accepted_at IS NOT NULL OR NEW.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'an invitation starts open' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.portal IS NOT NULL THEN
      SELECT r.key INTO role_key FROM roles r WHERE r.id = NEW.role_id AND r.company_id IS NULL;
      IF role_key IS DISTINCT FROM NEW.portal THEN
        RAISE EXCEPTION 'a % portal invitation has the % role', NEW.portal, NEW.portal USING ERRCODE = 'check_violation', DETAIL = 'invitation-role';
      END IF;
      IF cardinality(NEW.office_ids) > 0 THEN
        RAISE EXCEPTION 'a portal invitation has no offices' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  -- The erasure replaces the address of an accepted or revoked invitation (ADR-009).
  IF app.erasure_in_progress() AND NEW.email IS DISTINCT FROM OLD.email
     AND NEW.email = 'erased-' || NEW.id || '@erased.invalid' AND (NEW.revoked_at IS NOT NULL OR NEW.accepted_at IS NOT NULL) THEN
    NULL;
  ELSIF NEW.email IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'the invitation address is kept' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.role_id IS DISTINCT FROM OLD.role_id
     OR NEW.office_ids IS DISTINCT FROM OLD.office_ids OR NEW.portal IS DISTINCT FROM OLD.portal
     OR NEW.invited_by IS DISTINCT FROM OLD.invited_by OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'an invitation''s terms are kept' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- contact_id changes only when a contact merge moves the invitation.
  IF OLD.accepted_at IS NOT NULL OR OLD.revoked_at IS NOT NULL THEN
    IF NEW.accepted_at IS DISTINCT FROM OLD.accepted_at OR NEW.revoked_at IS DISTINCT FROM OLD.revoked_at
       OR NEW.revoked_by IS DISTINCT FROM OLD.revoked_by OR NEW.membership_id IS DISTINCT FROM OLD.membership_id
       OR NEW.token_hash IS DISTINCT FROM OLD.token_hash OR NEW.issued_at IS DISTINCT FROM OLD.issued_at THEN
      RAISE EXCEPTION 'the invitation was % and is final', CASE WHEN OLD.accepted_at IS NOT NULL THEN 'accepted' ELSE 'revoked' END
        USING ERRCODE = 'insufficient_privilege', DETAIL = 'invitation-final';
    END IF;
  ELSIF NEW.accepted_at IS NOT NULL THEN
    IF NEW.token_hash IS NULL OR NEW.accepted_at > NEW.expires_at OR NEW.token_hash IS DISTINCT FROM OLD.token_hash THEN
      RAISE EXCEPTION 'only an issued, unexpired invitation is accepted' USING ERRCODE = 'check_violation', DETAIL = 'invitation-not-acceptable';
    END IF;
  ELSIF NEW.revoked_at IS NULL AND (NEW.revoked_by IS NOT NULL OR NEW.membership_id IS NOT NULL) THEN
    RAISE EXCEPTION 'an open invitation has no revoker or membership' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER invitations_guard BEFORE INSERT OR UPDATE OR DELETE ON invitations
  FOR EACH ROW EXECUTE FUNCTION app.invitations_guard();

-- -----------------------------------------------------------------------------
-- 6. Portal memberships
-- -----------------------------------------------------------------------------
CREATE UNIQUE INDEX company_memberships_portal_contact_idx ON company_memberships (company_id, contact_id)
  WHERE membership_type = 'portal' AND status <> 'ended';

CREATE FUNCTION app.portal_memberships_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  role_key text;
BEGIN
  IF NEW.membership_type <> 'portal' THEN
    IF TG_OP = 'UPDATE' AND OLD.membership_type = 'portal' THEN
      RAISE EXCEPTION 'a portal membership stays a portal membership' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.membership_type <> 'portal' THEN
    RAISE EXCEPTION 'a staff membership does not become a portal membership' USING ERRCODE = 'check_violation';
  END IF;
  SELECT r.key INTO role_key FROM roles r WHERE r.id = NEW.role_id AND r.company_id IS NULL;
  IF role_key IS NULL OR role_key NOT IN ('tenant', 'landlord') THEN
    RAISE EXCEPTION 'a portal membership has the tenant or landlord role' USING ERRCODE = 'check_violation', DETAIL = 'portal-role';
  END IF;
  IF role_key = 'landlord' AND NOT NEW.mfa_required THEN
    RAISE EXCEPTION 'landlords sign in with multi-factor authentication' USING ERRCODE = 'check_violation', DETAIL = 'portal-mfa';
  END IF;
  IF EXISTS (SELECT 1 FROM membership_offices mo WHERE mo.company_id = NEW.company_id AND mo.membership_id = NEW.id) THEN
    RAISE EXCEPTION 'a portal membership has no offices' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER company_memberships_portal_guard BEFORE INSERT OR UPDATE ON company_memberships
  FOR EACH ROW EXECUTE FUNCTION app.portal_memberships_guard();

-- -----------------------------------------------------------------------------
-- 7. Document shares
-- -----------------------------------------------------------------------------
-- Whether a contact is related to a lease: a party, or the landlord of its unit.
CREATE FUNCTION app.contact_related_to_lease(p_contact uuid, p_lease uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM lease_parties lp WHERE lp.company_id = app.current_company_id() AND lp.lease_id = p_lease AND lp.contact_id = p_contact)
      OR EXISTS (SELECT 1 FROM leases l JOIN app.portal_landlord_units(p_contact) a ON a.unit_id = l.unit_id
                  WHERE l.company_id = app.current_company_id() AND l.id = p_lease)
$$;

-- Whether a contact is related to the record a document belongs to.
CREATE FUNCTION app.contact_related_to(p_contact uuid, p_entity_type text, p_entity_id uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT CASE p_entity_type
    WHEN 'contact' THEN p_entity_id = p_contact
    WHEN 'lease' THEN app.contact_related_to_lease(p_contact, p_entity_id)
    WHEN 'deposit' THEN EXISTS (SELECT 1 FROM deposits d WHERE d.company_id = app.current_company_id() AND d.id = p_entity_id
                                  AND app.contact_related_to_lease(p_contact, d.lease_id))
    WHEN 'inspection' THEN EXISTS (SELECT 1 FROM inspections i WHERE i.company_id = app.current_company_id() AND i.id = p_entity_id
                                     AND ((i.lease_id IS NOT NULL AND app.contact_related_to_lease(p_contact, i.lease_id))
                                          OR i.unit_id IN (SELECT unit_id FROM app.portal_landlord_units(p_contact))
                                          OR (i.unit_id IS NULL AND i.property_id IN (SELECT property_id FROM app.portal_landlord_units(p_contact)))))
    WHEN 'management_agreement' THEN EXISTS (SELECT 1 FROM management_agreements m WHERE m.company_id = app.current_company_id()
                                                AND m.id = p_entity_id AND m.landlord_contact_id = p_contact)
    WHEN 'property' THEN p_entity_id IN (SELECT property_id FROM app.portal_landlord_units(p_contact))
    WHEN 'unit' THEN p_entity_id IN (SELECT unit_id FROM app.portal_landlord_units(p_contact))
    ELSE false
  END
$$;
COMMENT ON FUNCTION app.contact_related_to(uuid, text, uuid) IS
  'L5: whether a contact is related to a record a document belongs to (party of the lease, landlord of the agreement, unit or property, or the contact itself).';

CREATE FUNCTION app.document_shares_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  doc documents%ROWTYPE;
  scan text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'document shares are kept: revoke instead' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    -- shared_with_contact_id changes only when a contact merge moves the share.
    IF NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.document_id IS DISTINCT FROM OLD.document_id
       OR NEW.shared_with_membership_id IS DISTINCT FROM OLD.shared_with_membership_id OR NEW.permission IS DISTINCT FROM OLD.permission
       OR NEW.shared_by IS DISTINCT FROM OLD.shared_by OR NEW.shared_at IS DISTINCT FROM OLD.shared_at
       OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
       OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at)
       OR (OLD.revoked_at IS NULL AND NEW.revoked_at IS NULL AND NEW.shared_with_contact_id IS NOT DISTINCT FROM OLD.shared_with_contact_id) THEN
      RAISE EXCEPTION 'a document share is only revoked, once' USING ERRCODE = 'insufficient_privilege', DETAIL = 'document-share-final';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'a document share starts active' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO doc FROM documents WHERE company_id = NEW.company_id AND id = NEW.document_id;
  SELECT v.scan_status INTO scan FROM document_versions v WHERE v.company_id = NEW.company_id AND v.id = doc.current_version_id;
  IF doc.archived_at IS NOT NULL OR scan IS DISTINCT FROM 'clean' THEN
    RAISE EXCEPTION 'only a current, scanned-clean document is shared' USING ERRCODE = 'check_violation', DETAIL = 'document-share-not-clean';
  END IF;
  IF EXISTS (SELECT 1 FROM document_links dl WHERE dl.company_id = NEW.company_id AND dl.document_id = NEW.document_id AND dl.entity_type = 'bank_account') THEN
    RAISE EXCEPTION 'documents of bank accounts are never shared' USING ERRCODE = 'check_violation', DETAIL = 'document-share-bank-account';
  END IF;
  IF NEW.shared_with_contact_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM document_links dl
        WHERE dl.company_id = NEW.company_id AND dl.document_id = NEW.document_id
          AND app.contact_related_to(NEW.shared_with_contact_id, dl.entity_type, dl.entity_id)) THEN
    RAISE EXCEPTION 'the contact is not related to the document''s records' USING ERRCODE = 'check_violation', DETAIL = 'document-share-unrelated';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER document_shares_guard BEFORE INSERT OR UPDATE OR DELETE ON document_shares
  FOR EACH ROW EXECUTE FUNCTION app.document_shares_guard();
CREATE INDEX document_shares_document_idx ON document_shares (company_id, document_id) WHERE revoked_at IS NULL;

-- -----------------------------------------------------------------------------
-- 8. Erasure (ADR-009): portal access blocks; invitations revoked and blanked
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.contact_erasure_blockers(p_contact uuid) RETURNS text[]
LANGUAGE plpgsql STABLE AS $$
DECLARE
  company uuid := app.current_company_id();
  kind text;
  blockers text[] := '{}';
  subjects uuid[];
  lease_ids uuid[];
BEGIN
  SELECT contact_type INTO kind FROM contacts WHERE company_id = company AND id = p_contact;
  IF kind IS NULL THEN
    RETURN blockers;
  END IF;
  IF kind <> 'person' THEN
    blockers := blockers || 'organisation'::text;
  END IF;
  -- Merged-away records of the person are erased with them, so their records count too.
  SELECT array_agg(c.id) INTO subjects FROM contacts c
   WHERE c.company_id = company AND (c.id = p_contact OR c.merged_into_contact_id = p_contact);
  SELECT blockers || coalesce(array_agg(DISTINCT b), '{}') INTO blockers
    FROM unnest(subjects) AS s(id) CROSS JOIN LATERAL unnest(app.contact_merge_blockers(s.id)) AS b
   WHERE b NOT IN ('lease_parties', 'payments', 'management_agreements');
  -- A party to a deal that is still open (ADR-008).
  IF EXISTS (
       SELECT 1 FROM deals d
        WHERE d.company_id = company AND d.status = 'open' AND d.archived_at IS NULL
          AND (d.primary_contact_id = ANY (subjects)
               OR EXISTS (SELECT 1 FROM deal_parties p WHERE p.company_id = company AND p.deal_id = d.id AND p.contact_id = ANY (subjects)))) THEN
    blockers := blockers || 'open_deal'::text;
  END IF;
  -- A party to a recorded sale that is open, or completed and within its retention period (ADR-008).
  IF EXISTS (
       SELECT 1 FROM sales_transactions t
         JOIN deals d ON d.company_id = t.company_id AND d.id = t.deal_id
         JOIN units u ON u.company_id = t.company_id AND u.id = t.unit_id
         JOIN properties pr ON pr.company_id = u.company_id AND pr.id = u.property_id
        WHERE t.company_id = company
          AND (d.primary_contact_id = ANY (subjects)
               OR EXISTS (SELECT 1 FROM deal_parties p WHERE p.company_id = company AND p.deal_id = d.id AND p.contact_id = ANY (subjects)))
          AND (t.status IN ('pending', 'exchanged')
               OR (t.status = 'completed' AND (
                     app.jurisdiction_rule(pr.jurisdiction_code, 'sales_records_retention_years', current_date) IS NULL
                     OR jsonb_typeof(app.jurisdiction_rule(pr.jurisdiction_code, 'sales_records_retention_years', current_date)) <> 'number'
                     OR t.completed_on + make_interval(years => (app.jurisdiction_rule(pr.jurisdiction_code, 'sales_records_retention_years', current_date))::text::int) > current_date)))) THEN
    blockers := blockers || 'sale_record'::text;
  END IF;

  -- Lettings (ADR-009).
  SELECT coalesce(array_agg(DISTINCT lp.lease_id), '{}') INTO lease_ids FROM lease_parties lp
   WHERE lp.company_id = company AND lp.contact_id = ANY (subjects);
  -- A lease that has not closed: in preparation, running, under notice, or ended but not settled.
  IF EXISTS (SELECT 1 FROM leases l WHERE l.company_id = company AND l.id = ANY (lease_ids)
                AND l.status IN ('draft', 'pending_signature', 'active', 'periodic', 'notice_given', 'ended')) THEN
    blockers := blockers || 'live_lease'::text;
  END IF;
  -- Money still owed on a lease of theirs, or received from them and not yet allocated.
  -- The same sum as rent_charge_balances, per charge, so only this person's charges are read.
  IF EXISTS (SELECT 1 FROM rent_charges c
              WHERE c.company_id = company AND c.lease_id = ANY (lease_ids) AND c.status = 'posted'
                AND c.total_amount
                    + (SELECT coalesce(sum(j.amount), 0) FROM rent_charge_adjustments j WHERE j.company_id = company AND j.rent_charge_id = c.id)
                    - (SELECT coalesce(sum(a.amount), 0) FROM payment_allocations a WHERE a.company_id = company AND a.rent_charge_id = c.id) <> 0)
     OR EXISTS (SELECT 1 FROM payments p
                 WHERE p.company_id = company AND p.payer_contact_id = ANY (subjects) AND p.status = 'cleared'
                   AND p.amount > coalesce((SELECT sum(a.amount) FROM payment_allocations a
                                             WHERE a.company_id = company AND a.payment_id = p.id), 0)) THEN
    blockers := blockers || 'open_balance'::text;
  END IF;
  -- A deposit not yet returned or forfeited.
  IF EXISTS (SELECT 1 FROM deposits d WHERE d.company_id = company AND d.lease_id = ANY (lease_ids)
                AND d.status NOT IN ('returned', 'forfeited')) THEN
    blockers := blockers || 'deposit_held'::text;
  END IF;
  -- Landlord of a management agreement that has not ended.
  IF EXISTS (SELECT 1 FROM management_agreements m WHERE m.company_id = company AND m.landlord_contact_id = ANY (subjects)
                AND m.status IN ('draft', 'active', 'suspended')) THEN
    blockers := blockers || 'management_agreement'::text;
  END IF;
  -- Records within their retention period: closed or cancelled leases with money recorded,
  -- receipts from the person, and ended management agreements.
  IF EXISTS (SELECT 1 FROM leases l
              WHERE l.company_id = company AND l.id = ANY (lease_ids) AND l.status IN ('closed', 'cancelled')
                AND (EXISTS (SELECT 1 FROM rent_charges c WHERE c.company_id = company AND c.lease_id = l.id)
                     OR EXISTS (SELECT 1 FROM payments p WHERE p.company_id = company AND p.lease_id = l.id)
                     OR EXISTS (SELECT 1 FROM deposits d WHERE d.company_id = company AND d.lease_id = l.id))
                AND app.tenancy_retained(l.jurisdiction_code, coalesce(l.move_out_date, l.end_date, l.updated_at::date)))
     OR EXISTS (SELECT 1 FROM payments p
                  JOIN bank_accounts ba ON ba.company_id = p.company_id AND ba.id = p.bank_account_id
                  LEFT JOIN leases l ON l.company_id = p.company_id AND l.id = p.lease_id
                 WHERE p.company_id = company AND p.payer_contact_id = ANY (subjects)
                   AND app.tenancy_retained(coalesce(l.jurisdiction_code, ba.country_code), p.received_on))
     OR EXISTS (SELECT 1 FROM management_agreements m
                  JOIN properties pr ON pr.company_id = m.company_id AND pr.id = m.property_id
                 WHERE m.company_id = company AND m.landlord_contact_id = ANY (subjects) AND m.status = 'ended'
                   AND app.tenancy_retained(pr.jurisdiction_code, coalesce(m.end_date, m.updated_at::date))) THEN
    blockers := blockers || 'tenancy_record'::text;
  END IF;
  -- Portal access that has not ended (L5): remove it first.
  IF EXISTS (SELECT 1 FROM company_memberships m WHERE m.company_id = company AND m.contact_id = ANY (subjects)
                AND m.membership_type = 'portal' AND m.status <> 'ended') THEN
    blockers := blockers || 'portal_access'::text;
  END IF;
  RETURN blockers;
END;
$$;

CREATE OR REPLACE FUNCTION app.erase_contact_tenancy(company uuid, subjects uuid[]) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  lease_ids uuid[];
  payment_ids uuid[];
  deposit_ids uuid[];
  inspection_ids uuid[];
  charge_ids uuid[];
  invitation_ids uuid[];
  n bigint;
  counts jsonb := '{}'::jsonb;
BEGIN
  IF NOT app.erasure_in_progress() THEN
    RAISE EXCEPTION 'only an erasure may call this' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT coalesce(array_agg(DISTINCT lease_id), '{}') INTO lease_ids FROM lease_parties
   WHERE company_id = company AND contact_id = ANY (subjects);
  SELECT coalesce(array_agg(id), '{}') INTO payment_ids FROM payments
   WHERE company_id = company AND payer_contact_id = ANY (subjects);
  SELECT coalesce(array_agg(id), '{}') INTO deposit_ids FROM deposits WHERE company_id = company AND lease_id = ANY (lease_ids);
  SELECT coalesce(array_agg(id), '{}') INTO inspection_ids FROM inspections WHERE company_id = company AND lease_id = ANY (lease_ids);
  SELECT coalesce(array_agg(id), '{}') INTO charge_ids FROM rent_charges WHERE company_id = company AND lease_id = ANY (lease_ids);
  SELECT coalesce(array_agg(id), '{}') INTO invitation_ids FROM invitations WHERE company_id = company AND contact_id = ANY (subjects);

  UPDATE leases
     SET ended_reason = CASE WHEN ended_reason IS NULL THEN NULL ELSE '[Erased]' END, custom_fields = '{}'::jsonb
   WHERE company_id = company AND id = ANY (lease_ids) AND (ended_reason IS NOT NULL OR custom_fields <> '{}'::jsonb);
  IF cardinality(lease_ids) > 0 THEN counts := counts || jsonb_build_object('leases', cardinality(lease_ids)); END IF;
  UPDATE arrears_actions SET notes = '[Erased]' WHERE company_id = company AND lease_id = ANY (lease_ids) AND notes IS NOT NULL;
  UPDATE rent_reviews SET notes = '[Erased]' WHERE company_id = company AND lease_id = ANY (lease_ids) AND notes IS NOT NULL;
  UPDATE rent_charges SET waived_reason = '[Erased]' WHERE company_id = company AND id = ANY (charge_ids) AND waived_reason IS NOT NULL;
  UPDATE rent_charge_adjustments SET reason = '[Erased]' WHERE company_id = company AND rent_charge_id = ANY (charge_ids) AND reason <> '[Erased]';
  UPDATE inspections
     SET summary = CASE WHEN summary IS NULL THEN NULL ELSE '[Erased]' END,
         cancelled_reason = CASE WHEN cancelled_reason IS NULL THEN NULL ELSE '[Erased]' END
   WHERE company_id = company AND id = ANY (inspection_ids)
     AND (summary IS DISTINCT FROM '[Erased]' OR cancelled_reason IS DISTINCT FROM '[Erased]')
     AND (summary IS NOT NULL OR cancelled_reason IS NOT NULL);
  UPDATE inspection_items SET notes = '[Erased]' WHERE company_id = company AND inspection_id = ANY (inspection_ids) AND notes IS NOT NULL AND notes <> '[Erased]';
  UPDATE inspection_item_documents d SET caption = '[Erased]'
    FROM inspection_items i
   WHERE d.company_id = company AND i.company_id = company AND i.id = d.inspection_item_id AND i.inspection_id = ANY (inspection_ids)
     AND d.caption IS NOT NULL AND d.caption <> '[Erased]';
  UPDATE deposit_deductions SET description = '[Erased]' WHERE company_id = company AND deposit_id = ANY (deposit_ids) AND description <> '[Erased]';
  UPDATE payment_plans SET closed_reason = '[Erased]' WHERE company_id = company AND lease_id = ANY (lease_ids) AND closed_reason IS NOT NULL;

  UPDATE payments
     SET notes = CASE WHEN notes IS NULL THEN NULL ELSE '[Erased]' END,
         status_reason = CASE WHEN status_reason IS NULL THEN NULL ELSE '[Erased]' END,
         instrument_number = NULL, instrument_bank = NULL
   WHERE company_id = company AND id = ANY (payment_ids)
     AND (notes IS NOT NULL OR status_reason IS NOT NULL OR instrument_number IS NOT NULL OR instrument_bank IS NOT NULL);
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN counts := counts || jsonb_build_object('payments', n); END IF;

  -- Bank-file lines carry the payer's words (reference, description): erased; date and amount kept.
  UPDATE payment_import_lines
     SET reference = CASE WHEN reference IS NULL THEN NULL ELSE '[Erased]' END,
         description = CASE WHEN description IS NULL THEN NULL ELSE '[Erased]' END
   WHERE company_id = company
     AND (payer_contact_id = ANY (subjects) OR lease_id = ANY (lease_ids) OR payment_id = ANY (payment_ids))
     AND (reference IS DISTINCT FROM '[Erased]' OR description IS DISTINCT FROM '[Erased]')
     AND (reference IS NOT NULL OR description IS NOT NULL);
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN counts := counts || jsonb_build_object('bank_file_lines', n); END IF;

  -- Portal invitations (L5): open ones are revoked; every address is replaced.
  UPDATE invitations SET revoked_at = now() WHERE company_id = company AND id = ANY (invitation_ids) AND accepted_at IS NULL AND revoked_at IS NULL;
  UPDATE invitations SET email = 'erased-' || id || '@erased.invalid'
   WHERE company_id = company AND id = ANY (invitation_ids) AND email <> 'erased-' || id || '@erased.invalid';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN counts := counts || jsonb_build_object('invitations', n); END IF;

  RETURN counts || jsonb_build_object('touched', to_jsonb(lease_ids || payment_ids || deposit_ids || inspection_ids || charge_ids || invitation_ids));
END;
$$;
REVOKE ALL ON FUNCTION app.erase_contact_tenancy(uuid, uuid[]) FROM PUBLIC;
