-- =============================================================================
-- 0051 — L7: temporary tables cannot stand in for the tables database controls read
--
-- PostgreSQL resolves an unqualified table name in the session's temporary
-- schema first unless the search path lists pg_temp explicitly. Before this
-- migration every runtime role could create temporary tables (PostgreSQL
-- grants TEMPORARY on a database to PUBLIC by default), so a session running
-- SQL as a runtime role could create an empty or edited look-alike of a
-- table a control reads and defeat the control. Shown on 0050: a temporary
-- financial_periods table let app.assert_period_open accept a date inside a
-- locked period. The same applied to the 37 older SECURITY DEFINER functions
-- listed below (finance actor, scope and period checks, finance and access
-- audit, portal visibility, memberships, erasure) and to the invoker trigger
-- guards, which read tables with the caller's search path.
--
--   1. TEMPORARY on this database is revoked from PUBLIC and from every
--      runtime role. No runtime role uses temporary tables (checked in the
--      API and worker; the tests that use them run as the database owner).
--      Without it no runtime session can create anything in pg_temp, and no
--      runtime role can create in any other schema (tested), so no relation
--      can be put ahead of the real tables for either definer or invoker
--      functions.
--   2. As a second layer, every older SECURITY DEFINER function searches
--      pg_temp last; 0050 already did this for its own functions.
--
-- No table, data, policy or function body changes. Rollback:
-- database/rollback/0051_temp_schema_hardening_l7.down.sql
-- =============================================================================

BEGIN;

DO $$
BEGIN
  EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC, estatepro_app, estatepro_web, estatepro_auth, estatepro_platform',
                 current_database());
END
$$;

-- A login that cannot revoke database privileges gets only a warning from REVOKE; fail instead.
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['estatepro_app', 'estatepro_web', 'estatepro_auth', 'estatepro_platform'] LOOP
    IF has_database_privilege(r, current_database(), 'TEMPORARY') THEN
      RAISE EXCEPTION 'L7: % still holds TEMPORARY on database %', r, current_database();
    END IF;
  END LOOP;
END
$$;

ALTER FUNCTION app.enforce_shared_reference() SET search_path = public, app, pg_temp;
ALTER FUNCTION app.deals_sync_stage_class() SET search_path = public, app, pg_temp;
ALTER FUNCTION app.assert_period_open(uuid, date) SET search_path = public, app, pg_temp;
ALTER FUNCTION app.inherit_company_id() SET search_path = public, app, pg_temp;
ALTER FUNCTION app.redact_property_note(uuid, uuid) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.erase_contact(uuid) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.deals_record_stage() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.deals_record_owner() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.portal_viewer() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.portal_landlord_units(uuid) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.portal_leases(uuid) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.portal_access_ended_on(uuid) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.portal_contact_ids() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.contact_display_name(uuid) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.portal_document_ids() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.portal_bank_account_ids() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.current_membership_id() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.maintenance_requests_history() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.maintenance_request_open(uuid, uuid) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.portal_maintenance(uuid) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.portal_may_report(uuid, uuid, uuid, uuid) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.portal_decide_approval(uuid, text, text) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.portal_maintenance_assignees(uuid[]) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.portal_quote_suppliers(uuid[]) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.assert_finance_actor(uuid, uuid, text, text) SET search_path = pg_catalog, public, app, pg_temp;
ALTER FUNCTION app.assert_recorded_by_self(uuid, text) SET search_path = pg_catalog, public, app, pg_temp;
ALTER FUNCTION app.postings_mark_reversed() SET search_path = pg_catalog, public, app, pg_temp;
ALTER FUNCTION app.finance_audit() SET search_path = pg_catalog, public, app, pg_temp;
ALTER FUNCTION app.audit_actor_type() SET search_path = pg_catalog, public, app, pg_temp;
ALTER FUNCTION app.assert_finance_scope(uuid, uuid, text, uuid[], text) SET search_path = pg_catalog, public, app, pg_temp;
ALTER FUNCTION app.property_office(uuid, uuid) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.bank_account_office(uuid, uuid) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.payee_hold_hours(uuid) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.role_permission_list(uuid) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.membership_office_list(uuid, uuid) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.can_assign_role(uuid, uuid, uuid) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION app.access_audit() SET search_path = pg_catalog, public, app, pg_temp;

COMMIT;
