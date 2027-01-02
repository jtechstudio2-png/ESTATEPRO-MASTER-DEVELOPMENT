-- =============================================================================
-- Rollback of migration 0051 (L7: temporary-table hardening).
--
-- NOT applied by database/scripts/verify.sh or any deployment step. Run only
-- on a decision to withdraw it, by a database owner:
--   psql -X -v ON_ERROR_STOP=1 -d <database> -f database/rollback/0051_temp_schema_hardening_l7.down.sql
--
-- Rolling back reopens the weakness 0051 closes: every runtime role can again
-- create temporary tables, and the older SECURITY DEFINER functions search
-- them first. It returns the schema and database privileges to their 0050
-- state (tested).
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;

DO $$
BEGIN
  EXECUTE format('GRANT TEMPORARY ON DATABASE %I TO PUBLIC', current_database());
END
$$;

ALTER FUNCTION app.enforce_shared_reference() SET search_path = public, app;
ALTER FUNCTION app.deals_sync_stage_class() SET search_path = public, app;
ALTER FUNCTION app.assert_period_open(uuid, date) SET search_path = public, app;
ALTER FUNCTION app.inherit_company_id() SET search_path = public, app;
ALTER FUNCTION app.redact_property_note(uuid, uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION app.erase_contact(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION app.deals_record_stage() SET search_path = pg_catalog, public;
ALTER FUNCTION app.deals_record_owner() SET search_path = pg_catalog, public;
ALTER FUNCTION app.portal_viewer() SET search_path = pg_catalog, public;
ALTER FUNCTION app.portal_landlord_units(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION app.portal_leases(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION app.portal_access_ended_on(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION app.portal_contact_ids() SET search_path = pg_catalog, public;
ALTER FUNCTION app.contact_display_name(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION app.portal_document_ids() SET search_path = pg_catalog, public;
ALTER FUNCTION app.portal_bank_account_ids() SET search_path = pg_catalog, public;
ALTER FUNCTION app.current_membership_id() SET search_path = pg_catalog, public;
ALTER FUNCTION app.maintenance_requests_history() SET search_path = pg_catalog, public;
ALTER FUNCTION app.maintenance_request_open(uuid, uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION app.portal_maintenance(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION app.portal_may_report(uuid, uuid, uuid, uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION app.portal_decide_approval(uuid, text, text) SET search_path = pg_catalog, public;
ALTER FUNCTION app.portal_maintenance_assignees(uuid[]) SET search_path = pg_catalog, public;
ALTER FUNCTION app.portal_quote_suppliers(uuid[]) SET search_path = pg_catalog, public;
ALTER FUNCTION app.assert_finance_actor(uuid, uuid, text, text) SET search_path = pg_catalog, public, app;
ALTER FUNCTION app.assert_recorded_by_self(uuid, text) SET search_path = pg_catalog, public, app;
ALTER FUNCTION app.postings_mark_reversed() SET search_path = pg_catalog, public, app;
ALTER FUNCTION app.finance_audit() SET search_path = pg_catalog, public, app;
ALTER FUNCTION app.audit_actor_type() SET search_path = pg_catalog, public, app;
ALTER FUNCTION app.assert_finance_scope(uuid, uuid, text, uuid[], text) SET search_path = pg_catalog, public, app;
ALTER FUNCTION app.property_office(uuid, uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION app.bank_account_office(uuid, uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION app.payee_hold_hours(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION app.role_permission_list(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION app.membership_office_list(uuid, uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION app.can_assign_role(uuid, uuid, uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION app.access_audit() SET search_path = pg_catalog, public, app;

COMMIT;
