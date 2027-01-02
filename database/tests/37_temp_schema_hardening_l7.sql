-- =============================================================================
-- L7: temporary tables cannot stand in for the tables database controls read
-- (migration 0051). Runtime roles cannot create temporary tables or create in
-- any schema, and every SECURITY DEFINER function searches pg_temp last, so a
-- look-alike table changes no protected decision.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;

-- 1. No runtime role, and not PUBLIC, may create temporary tables in this database.
SELECT test_assert(NOT EXISTS (
    SELECT 1 FROM pg_roles r
     WHERE r.rolname IN ('estatepro_app', 'estatepro_web', 'estatepro_auth', 'estatepro_platform')
       AND has_database_privilege(r.rolname, current_database(), 'TEMPORARY')),
  'L7: no runtime role holds TEMPORARY on the database');
SELECT test_assert(NOT EXISTS (
    SELECT 1 FROM pg_database d, aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) a
     WHERE d.datname = current_database() AND a.grantee = 0 AND a.privilege_type = 'TEMPORARY'),
  'L7: PUBLIC does not hold TEMPORARY on the database');

SET LOCAL ROLE estatepro_app;
SELECT test_expect_error($$CREATE TEMP TABLE financial_periods (company_id uuid, status text, period_start date, period_end date)$$, '42501',
  'L7: the application role cannot create a temporary table');
RESET ROLE;
SET LOCAL ROLE estatepro_platform;
SELECT test_expect_error($$CREATE TEMP TABLE company_memberships (id uuid)$$, '42501',
  'L7: the platform role cannot create a temporary table');
RESET ROLE;
SET LOCAL ROLE estatepro_web;
SELECT test_expect_error($$CREATE TEMP TABLE x (id uuid)$$, '42501',
  'L7: the web session role cannot create a temporary table');
RESET ROLE;
SET LOCAL ROLE estatepro_auth;
SELECT test_expect_error($$CREATE TEMP TABLE x (id uuid)$$, '42501',
  'L7: the authentication role cannot create a temporary table');
RESET ROLE;

-- 2. No runtime role may create objects in any schema, so none can be put ahead of the real tables.
SELECT test_assert(NOT EXISTS (
    SELECT 1 FROM pg_namespace n CROSS JOIN pg_roles r
     WHERE r.rolname IN ('estatepro_app', 'estatepro_web', 'estatepro_auth', 'estatepro_platform')
       AND has_schema_privilege(r.rolname, n.oid, 'CREATE')),
  'L7: no runtime role can create objects in any schema');

-- 3. Every SECURITY DEFINER function searches the temporary schema last.
SELECT test_assert(NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname IN ('app', 'public') AND p.prosecdef
       AND NOT coalesce((
             SELECT array_position(path, 'pg_temp') = cardinality(path)
               FROM (SELECT string_to_array(replace(substr(c, 13), ' ', ''), ',') AS path
                       FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%') x), false)),
  'L7: every SECURITY DEFINER function searches pg_temp last');

-- 4. Second layer: even a look-alike table made by the database owner and handed to the
--    application role in the same session changes no protected decision.
SET LOCAL session_replication_role = replica;
INSERT INTO financial_periods (company_id, period_start, period_end, status, locked_by, locked_at)
  VALUES ('a0000000-0000-0000-0000-000000000001', '2026-01-01', '2026-01-31', 'locked', 'a4000000-0000-0000-0000-000000000001', now());
SET LOCAL session_replication_role = origin;
CREATE TEMP TABLE financial_periods (company_id uuid, status text, period_start date, period_end date);
CREATE TEMP TABLE company_memberships (id uuid, company_id uuid, user_id uuid);
ALTER TABLE pg_temp.financial_periods OWNER TO estatepro_app;
ALTER TABLE pg_temp.company_memberships OWNER TO estatepro_app;
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);
SET LOCAL ROLE estatepro_app;
SELECT test_expect_error($$SELECT app.assert_period_open('a0000000-0000-0000-0000-000000000001', '2026-01-15')$$, '42501',
  'L7: an empty temporary period table does not open a locked financial period');
SELECT test_assert(app.current_membership_id() = 'a4000000-0000-0000-0000-000000000001',
  'L7: an empty temporary membership table does not hide the member''s real membership');
RESET ROLE;

ROLLBACK;
\echo '37_temp_schema_hardening_l7: all assertions passed'
