-- =============================================================================
-- P9-0 round 2 (migration 0049): amended decisions P90-D6, D7, D8, D9, D10,
-- D15, D16 and the permission-change audit P90-R11. Runs in company A as
-- estatepro_app unless noted; rolled back. Concurrency: suite 32.
-- Actors: Ama (company owner, a4..01), Kwame (agent, a4..02), Esi (accountant,
-- a4..03), Yaa (office administrator, e4..01), Kojo (property manager, Osu,
-- e4..02), Abena (office accountant, Tema, e4..04), Kwesi (property manager,
-- Tema, e4..05).
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;

-- ------------------------------------------------- fixtures (owner role)
INSERT INTO offices (id, company_id, code, name, country_code, jurisdiction_code, currency_code, locale_code, timezone, address_id) VALUES
  ('a3000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'TEM', 'Tema office', 'GH', 'GH', 'GHS', 'en-GH', 'Africa/Accra',
   'a2000000-0000-0000-0000-000000000001');
INSERT INTO users (id, email, display_name) VALUES
  ('e1000000-0000-0000-0000-000000000001', 'yaa@accrahomes.test', 'Yaa Owusu'),
  ('e1000000-0000-0000-0000-000000000002', 'kojo@accrahomes.test', 'Kojo Mensah'),
  ('e1000000-0000-0000-0000-000000000003', 'efua@accrahomes.test', 'Efua Addo'),
  ('e1000000-0000-0000-0000-000000000004', 'abena@accrahomes.test', 'Abena Sarpong'),
  ('e1000000-0000-0000-0000-000000000005', 'kwesi@accrahomes.test', 'Kwesi Appiah');
-- A company role with office-scoped financial authority (P90-D9).
INSERT INTO roles (id, company_id, key, name, audience) VALUES
  ('e6000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'office_accountant', 'Office accountant', 'staff');
INSERT INTO role_permissions (role_id, permission_key, scope) VALUES
  ('e6000000-0000-0000-0000-000000000001', 'finance.view', 'office'),
  ('e6000000-0000-0000-0000-000000000001', 'finance.post', 'office'),
  ('e6000000-0000-0000-0000-000000000001', 'payout.request', 'office'),
  ('e6000000-0000-0000-0000-000000000001', 'payout.approve', 'office'),
  ('e6000000-0000-0000-0000-000000000001', 'supplier_invoice.approve', 'office'),
  ('e6000000-0000-0000-0000-000000000001', 'period.lock', 'office');
INSERT INTO company_memberships (id, company_id, user_id, role_id, membership_type, status) VALUES
  ('e4000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000001',
   (SELECT id FROM roles WHERE key = 'office_admin' AND company_id IS NULL), 'staff', 'active'),
  ('e4000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000002',
   (SELECT id FROM roles WHERE key = 'property_manager' AND company_id IS NULL), 'staff', 'active'),
  ('e4000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000004',
   'e6000000-0000-0000-0000-000000000001', 'staff', 'active'),
  ('e4000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000005',
   (SELECT id FROM roles WHERE key = 'property_manager' AND company_id IS NULL), 'staff', 'active');
INSERT INTO membership_offices (company_id, membership_id, office_id) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'e4000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000001'),
  ('a0000000-0000-0000-0000-000000000001', 'e4000000-0000-0000-0000-000000000004', 'a3000000-0000-0000-0000-000000000002'),
  ('a0000000-0000-0000-0000-000000000001', 'e4000000-0000-0000-0000-000000000005', 'a3000000-0000-0000-0000-000000000002');
INSERT INTO contacts (id, company_id, contact_type, display_name, organisation_name) VALUES
  ('e5000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'organisation', 'Tema Plumbing (supplier)', 'Tema Plumbing Ltd'),
  ('e5000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'person', 'Akosua Darko (landlord)', NULL);
INSERT INTO properties (id, company_id, reference, name, property_type_id, office_id, address_id, jurisdiction_code, timezone) VALUES
  ('e7000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'PRP-2026-E00001', 'Tema Heights',
   (SELECT id FROM property_types WHERE code = 'apartment_building' AND company_id IS NULL),
   'a3000000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-000000000001', 'GH', 'Africa/Accra');
INSERT INTO bank_accounts (id, company_id, name, account_purpose, country_code, currency_code, office_id) VALUES
  ('eaa00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Client GHS Tema', 'client_money', 'GH', 'GHS',
   'a3000000-0000-0000-0000-000000000002');

SET LOCAL ROLE estatepro_app;
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true);
RESET ROLE;
CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('app.user_id', CASE p_user
    WHEN 'owner' THEN 'a1000000-0000-0000-0000-000000000001' WHEN 'agent' THEN 'a1000000-0000-0000-0000-000000000002'
    WHEN 'accountant' THEN 'a1000000-0000-0000-0000-000000000003' WHEN 'yaa' THEN 'e1000000-0000-0000-0000-000000000001'
    WHEN 'kojo' THEN 'e1000000-0000-0000-0000-000000000002' WHEN 'abena' THEN 'e1000000-0000-0000-0000-000000000004'
    WHEN 'kwesi' THEN 'e1000000-0000-0000-0000-000000000005' END, true),
         set_config('app.access_reason', '', true), set_config('app.source_operation', '', true);
$$;
SET LOCAL ROLE estatepro_app;
RESET ROLE;
CREATE FUNCTION pg_temp.reason(p_reason text, p_operation text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('app.access_reason', p_reason, true), set_config('app.source_operation', coalesce(p_operation, ''), true);
$$;
SET LOCAL ROLE estatepro_app;
-- The latest database audit row for an action and entity.
RESET ROLE;
CREATE FUNCTION pg_temp.last_audit(p_action text, p_entity uuid) RETURNS audit_logs LANGUAGE sql AS $$
  SELECT * FROM audit_logs WHERE action = p_action AND entity_id IS NOT DISTINCT FROM p_entity ORDER BY entry_no DESC LIMIT 1
$$;
SET LOCAL ROLE estatepro_app;

-- ================================================= P90-R11 permission changes
-- ------------------------------------------------- who may change access
SELECT pg_temp.act('owner');
SELECT test_expect_error($$INSERT INTO company_memberships (id, company_id, user_id, role_id, membership_type, status)
  VALUES ('e4000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000003',
          (SELECT id FROM roles WHERE key = 'agent' AND company_id IS NULL), 'staff', 'active')$$,
  '23514', 'P90-R11: an access change records its reason');
SELECT pg_temp.reason('New lettings agent, contract signed 2026-03-01', 'invitation.accept');
INSERT INTO company_memberships (id, company_id, user_id, role_id, membership_type, status)
VALUES ('e4000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000003',
        (SELECT id FROM roles WHERE key = 'agent' AND company_id IS NULL), 'staff', 'active');
SELECT test_assert((SELECT a.actor_type = 'user' AND a.actor_user_id = 'a1000000-0000-0000-0000-000000000001'
                       AND a.actor_membership_id = 'a4000000-0000-0000-0000-000000000001'
                       AND a.company_id = 'a0000000-0000-0000-0000-000000000001'
                       AND a.metadata ->> 'affected_user_id' = 'e1000000-0000-0000-0000-000000000003'
                       AND a.metadata -> 'affected_membership_ids' = '["e4000000-0000-0000-0000-000000000003"]'
                       AND a.metadata ->> 'reason' = 'New lettings agent, contract signed 2026-03-01'
                       AND a.metadata ->> 'source_operation' = 'invitation.accept'
                       AND a.metadata ->> 'source' = 'database' AND a.metadata ->> 'db_role' = 'estatepro_app'
                       AND a.changes -> 'before' IS NULL AND a.changes -> 'after' ->> 'status' = 'active'
                       AND jsonb_array_length(a.changes -> 'permissions_after') = 37 AND a.changes -> 'permissions_before' IS NULL
                       AND a.occurred_at IS NOT NULL
                      FROM pg_temp.last_audit('access.membership_created', 'e4000000-0000-0000-0000-000000000003') a),
  'P90-R11: a new membership is audited with actor, person, membership, new permissions, company, reason, source and time');

SELECT pg_temp.act('agent');
SELECT pg_temp.reason('promote myself');
SELECT test_expect_error($$UPDATE company_memberships SET role_id = (SELECT id FROM roles WHERE key = 'company_owner' AND company_id IS NULL)
  WHERE id = 'a4000000-0000-0000-0000-000000000002'$$, '42501', 'P90-R11: nobody changes their own role');
SELECT test_expect_error($$UPDATE company_memberships SET status = 'suspended' WHERE id = 'e4000000-0000-0000-0000-000000000003'$$,
  '42501', 'P90-R11: a member without user.manage changes nobody''s access');
SELECT test_expect_error($$INSERT INTO membership_offices (company_id, membership_id, office_id)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000002')$$,
  '42501', 'P90-R11: nobody assigns themselves an office');
SELECT test_expect_error($$INSERT INTO role_permissions (role_id, permission_key, scope)
  VALUES ('e6000000-0000-0000-0000-000000000001', 'payout.approve', 'all')$$, '42501', 'P90-R11: role permissions need role.manage');

-- Yaa (office administrator: user.manage company-wide, no finance authority).
SELECT pg_temp.act('yaa');
SELECT pg_temp.reason('Branch reorganisation');
SELECT test_expect_error($$UPDATE company_memberships SET role_id = (SELECT id FROM roles WHERE key = 'accountant' AND company_id IS NULL)
  WHERE id = 'e4000000-0000-0000-0000-000000000003'$$,
  '42501', 'P90-R11: no member gives a role holding permissions they lack (office admin cannot make an accountant)');
SELECT test_expect_error($$UPDATE company_memberships SET role_id = (SELECT id FROM roles WHERE key = 'company_owner' AND company_id IS NULL)
  WHERE id = 'e4000000-0000-0000-0000-000000000003'$$, '42501', 'P90-R11: an office admin cannot make anyone an owner');
SELECT test_expect_error($$UPDATE company_memberships SET status = 'suspended' WHERE id = 'a4000000-0000-0000-0000-000000000001'$$,
  '42501', 'P90-R11: no member suspends or demotes a member who holds authority they lack (the owner)');
SELECT test_expect_error($$UPDATE company_memberships SET status = 'suspended' WHERE id = 'e4000000-0000-0000-0000-000000000004'$$,
  '42501', 'P90-R11: an office admin cannot change a member holding financial authority');
UPDATE company_memberships SET role_id = (SELECT id FROM roles WHERE key = 'maintenance_staff' AND company_id IS NULL)
 WHERE id = 'e4000000-0000-0000-0000-000000000003';
SELECT test_assert((SELECT a.actor_membership_id = 'e4000000-0000-0000-0000-000000000001'
                       AND a.changes -> 'before' ->> 'role_id' = (SELECT id::text FROM roles WHERE key = 'agent' AND company_id IS NULL)
                       AND a.changes -> 'after' ->> 'role_id' = (SELECT id::text FROM roles WHERE key = 'maintenance_staff' AND company_id IS NULL)
                       AND jsonb_array_length(a.changes -> 'permissions_before') = 37
                       AND jsonb_array_length(a.changes -> 'permissions_after') = 7
                       AND a.changes -> 'permissions_after' ? 'maintenance.update:assigned'
                       AND a.metadata ->> 'reason' = 'Branch reorganisation'
                       AND a.metadata ->> 'source_operation' = 'company_memberships.update'
                      FROM pg_temp.last_audit('access.membership_changed', 'e4000000-0000-0000-0000-000000000003') a),
  'P90-R11: a role change is audited with previous and new permissions, actor and reason');
INSERT INTO membership_offices (company_id, membership_id, office_id)
VALUES ('a0000000-0000-0000-0000-000000000001', 'e4000000-0000-0000-0000-000000000003', 'a3000000-0000-0000-0000-000000000002');
SELECT test_assert((SELECT a.action = 'access.office_assigned' AND a.metadata -> 'office_ids' = '["a3000000-0000-0000-0000-000000000002"]'
                       AND a.changes -> 'offices_before' = '[]' AND a.changes -> 'offices_after' = '["a3000000-0000-0000-0000-000000000002"]'
                       AND a.metadata ->> 'affected_user_id' = 'e1000000-0000-0000-0000-000000000003'
                      FROM pg_temp.last_audit('access.office_assigned', 'e4000000-0000-0000-0000-000000000003') a),
  'P90-R11: an office assignment is audited with offices before and after');
SELECT test_expect_error($$DELETE FROM company_memberships WHERE id = 'e4000000-0000-0000-0000-000000000003'$$,
  '42501', 'P90-R11: a staff membership is ended, never deleted');
SELECT test_expect_error($$UPDATE company_memberships SET user_id = 'e1000000-0000-0000-0000-000000000001' WHERE id = 'e4000000-0000-0000-0000-000000000003'$$,
  '42501', 'P90-R11: a membership keeps its person');

-- Kojo (property manager, user.view only) and office-scoped user.manage.
SELECT pg_temp.act('kojo');
SELECT pg_temp.reason('try');
SELECT test_expect_error($$DELETE FROM membership_offices WHERE membership_id = 'e4000000-0000-0000-0000-000000000005'$$,
  '42501', 'P90-R11: removing an office needs user.manage over it');

-- Role permissions: owner holds role.manage company-wide.
SELECT pg_temp.act('owner');
SELECT test_expect_error($$UPDATE role_permissions SET scope = 'all' WHERE role_id = 'e6000000-0000-0000-0000-000000000001' AND permission_key = 'payout.approve'$$,
  '23514', 'P90-R11: a permission change records its reason');
SELECT pg_temp.reason('Tema accountant approves payouts for every office during audit season', 'roles.update');
UPDATE role_permissions SET scope = 'all' WHERE role_id = 'e6000000-0000-0000-0000-000000000001' AND permission_key = 'payout.approve';
SELECT test_assert((SELECT a.changes ->> 'permission_before' = 'payout.approve:office' AND a.changes ->> 'permission_after' = 'payout.approve:all'
                       AND a.metadata -> 'affected_membership_ids' = '["e4000000-0000-0000-0000-000000000004"]'
                       AND a.metadata ->> 'role_id' = 'e6000000-0000-0000-0000-000000000001'
                       AND a.metadata ->> 'source_operation' = 'roles.update'
                      FROM pg_temp.last_audit('access.permission_changed', 'e6000000-0000-0000-0000-000000000001') a),
  'P90-R11: a permission change is audited with the permission before and after and every member it affects');
DELETE FROM role_permissions WHERE role_id = 'e6000000-0000-0000-0000-000000000001' AND permission_key = 'period.lock';
SELECT test_assert((SELECT a.changes ->> 'permission_before' = 'period.lock:office' AND a.changes -> 'permission_after' IS NULL
                      FROM pg_temp.last_audit('access.permission_revoked', 'e6000000-0000-0000-0000-000000000001') a),
  'P90-R11: a revoked permission is audited');
SELECT test_expect_error($$INSERT INTO role_permissions (role_id, permission_key, scope)
  VALUES ((SELECT id FROM roles WHERE key = 'company_owner' AND company_id IS NULL), 'payout.approve', 'all')$$,
  '42501', 'P90-R11: a system role''s permissions are not changed by a company');
UPDATE roles SET name = 'Boss' WHERE key = 'company_owner' AND company_id IS NULL;
SELECT test_assert((SELECT name <> 'Boss' FROM roles WHERE key = 'company_owner' AND company_id IS NULL),
  'P90-R11: a system role is never changed by a company (row-level security)');

-- Esi (accountant, no role.manage) tries to widen a role.
SELECT pg_temp.act('accountant');
SELECT pg_temp.reason('try');
SELECT test_expect_error($$INSERT INTO role_permissions (role_id, permission_key, scope)
  VALUES ('e6000000-0000-0000-0000-000000000001', 'role.manage', 'all')$$, '42501', 'P90-R11: granting a permission needs role.manage');

-- A company role whose permissions the owner holds only for some scope.
RESET ROLE;
INSERT INTO roles (id, company_id, key, name, audience) VALUES
  ('e6000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'delegated_admin', 'Delegated admin', 'staff');
INSERT INTO role_permissions (role_id, permission_key, scope) VALUES
  ('e6000000-0000-0000-0000-000000000002', 'role.manage', 'all'), ('e6000000-0000-0000-0000-000000000002', 'user.manage', 'all');
UPDATE company_memberships SET role_id = 'e6000000-0000-0000-0000-000000000002' WHERE id = 'e4000000-0000-0000-0000-000000000001';
SET LOCAL ROLE estatepro_app;
SELECT pg_temp.act('yaa');
SELECT pg_temp.reason('try');
SELECT test_expect_error($$INSERT INTO role_permissions (role_id, permission_key, scope)
  VALUES ('e6000000-0000-0000-0000-000000000001', 'finance.reverse', 'all')$$,
  '42501', 'P90-R11: no member grants a permission they do not hold (role.manage alone is not enough)');
-- Yaa holds user.manage, so removing it from another role would be allowed:
-- only the own-role rule refuses this.
SELECT test_expect_error($$DELETE FROM role_permissions WHERE role_id = 'e6000000-0000-0000-0000-000000000002' AND permission_key = 'user.manage'$$,
  '42501', 'P90-R11: nobody changes their own role''s permissions, even one they hold (own-role rule)');
SELECT test_expect_error($$UPDATE roles SET name = 'Chief admin' WHERE id = 'e6000000-0000-0000-0000-000000000002'$$,
  '42501', 'P90-R11: nobody changes their own role');

-- ------------------------------------------------- background service: ending portal access only
RESET ROLE;
INSERT INTO users (id, email, display_name) VALUES ('e1000000-0000-0000-0000-000000000009', 'tenant9@example.test', 'Former tenant');
INSERT INTO company_memberships (id, company_id, user_id, role_id, membership_type, contact_id, status) VALUES
  ('e4000000-0000-0000-0000-000000000009', 'a0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000009',
   (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL), 'portal', 'a5000000-0000-0000-0000-000000000002', 'active');
SET LOCAL ROLE estatepro_app;
SELECT set_config('app.user_id', '', true), set_config('app.service', '', true);
SELECT test_expect_error($$UPDATE company_memberships SET status = 'ended', ended_at = now() WHERE id = 'e4000000-0000-0000-0000-000000000009'$$,
  '42501', 'P90-R11: an unnamed caller with nobody signed in changes no portal access');
SELECT set_config('app.service', 'portal-access-job', true);
SELECT test_expect_error($$UPDATE company_memberships SET status = 'ended', mfa_required = true WHERE id = 'e4000000-0000-0000-0000-000000000009'$$,
  '42501', 'P90-R11: the portal-access service changes nothing but the end of access');
UPDATE company_memberships SET status = 'ended', ended_at = now() WHERE id = 'e4000000-0000-0000-0000-000000000009';
SELECT test_expect_error($$UPDATE company_memberships SET status = 'active', ended_at = NULL WHERE id = 'e4000000-0000-0000-0000-000000000009'$$,
  '42501', 'P90-R11: a background service never grants or restores access');
RESET ROLE;
SELECT test_assert((SELECT a.actor_type = 'system' AND a.metadata ->> 'service' = 'portal-access-job'
                       AND a.changes -> 'after' ->> 'status' = 'ended'
                      FROM pg_temp.last_audit('access.membership_changed', 'e4000000-0000-0000-0000-000000000009') a),
  'P90-R11: the end of portal access is audited under the service that ended it');
SELECT set_config('app.service', '', true);

-- ------------------------------------------------- platform and service changes
RESET ROLE;
SET LOCAL ROLE estatepro_platform;
SELECT set_config('app.user_id', '', true), set_config('app.service', 'provisioning', true),
       set_config('app.source_operation', 'company.provision', true), set_config('app.access_reason', 'Company onboarding', true);
INSERT INTO company_memberships (id, company_id, user_id, role_id, membership_type, status)
VALUES ('e4000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000003',
        (SELECT id FROM roles WHERE key = 'agent' AND company_id IS NULL), 'staff', 'invited')
ON CONFLICT (company_id, user_id) DO NOTHING;
UPDATE company_memberships SET status = 'suspended' WHERE id = 'e4000000-0000-0000-0000-000000000003';
RESET ROLE;
SELECT test_assert((SELECT a.actor_type = 'platform_staff' AND a.actor_membership_id IS NULL
                       AND a.metadata ->> 'service' = 'provisioning' AND a.metadata ->> 'db_role' = 'estatepro_platform'
                       AND a.metadata ->> 'source_operation' = 'company.provision' AND a.metadata ->> 'reason' = 'Company onboarding'
                       AND a.changes -> 'before' ->> 'status' = 'active' AND a.changes -> 'after' ->> 'status' = 'suspended'
                      FROM pg_temp.last_audit('access.membership_changed', 'e4000000-0000-0000-0000-000000000003') a),
  'P90-R11: a change by a platform service is audited with the service, database role and source operation');
INSERT INTO platform_staff (user_id, role, is_active) VALUES ('e1000000-0000-0000-0000-000000000005', 'support', true);
SELECT test_assert((SELECT a.metadata ->> 'affected_user_id' = 'e1000000-0000-0000-0000-000000000005' AND a.actor_type = 'system'
                       AND a.metadata ->> 'db_login' IS NOT NULL
                      FROM pg_temp.last_audit('access.platform_staff_created', 'e1000000-0000-0000-0000-000000000005') a),
  'P90-R11: a privileged platform role is audited even when granted by the database owner');

-- ------------------------------------------------- audit integrity
SET LOCAL ROLE estatepro_app;
SELECT pg_temp.act('owner');
SELECT test_expect_error($$UPDATE audit_logs SET metadata = '{}' WHERE action LIKE 'access.%'$$, '42501',
  'P90-R11: the runtime role cannot change an audit record');
SELECT test_expect_error($$DELETE FROM audit_logs WHERE action LIKE 'access.%'$$, '42501',
  'P90-R11: the runtime role cannot delete an audit record');
SELECT test_expect_error($$INSERT INTO audit_logs (company_id, actor_type, actor_user_id, action, entity_type, metadata)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'user', 'a1000000-0000-0000-0000-000000000002', 'access.membership_changed', 'company_memberships', '{}')$$,
  '42501', 'P90-R11: the application cannot forge an access audit record');
SELECT test_expect_error($$INSERT INTO audit_logs (company_id, actor_type, action, entity_type, metadata)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'system', 'payout.approved', 'payouts', '{"source": "database"}')$$,
  '42501', 'P90-R11: the application cannot pose as the database in the audit trail');
SELECT test_expect_error($$SET session_replication_role = replica$$, '42501', 'P90-R11: the runtime role cannot switch triggers off');
SELECT test_expect_error($$ALTER TABLE company_memberships DISABLE TRIGGER company_memberships_privilege_guard$$, '42501',
  'P90-R11: the runtime role cannot disable the access guard');
SELECT test_expect_error($$CREATE OR REPLACE FUNCTION app.access_audit() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NULL; END'$$, '42501',
  'P90-R11: the runtime role cannot replace the audit function');
RESET ROLE;
SET LOCAL ROLE estatepro_platform;
SELECT test_expect_error($$UPDATE audit_logs SET metadata = '{}' WHERE action LIKE 'access.%'$$, '42501',
  'P90-R11: the platform role cannot change an audit record');
SELECT test_expect_error($$DELETE FROM audit_logs WHERE action LIKE 'access.%'$$, '42501',
  'P90-R11: the platform role cannot delete an audit record');
SELECT test_expect_error($$INSERT INTO audit_logs (company_id, actor_type, action, entity_type, metadata)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'platform_staff', 'access.permission_granted', 'role_permissions', '{}')$$,
  '42501', 'P90-R11: the platform role cannot forge an access audit record');
RESET ROLE;
SELECT test_expect_error($$UPDATE audit_logs SET metadata = '{}' WHERE action LIKE 'access.%'$$, '42501',
  'P90-R11: even the owner role cannot rewrite an audit record (append-only trigger)');
SELECT test_assert((SELECT bool_and(has_function_privilege('estatepro_app', p.oid, 'EXECUTE') IS FALSE)
                      FROM pg_proc p WHERE p.oid = 'app.access_audit()'::regprocedure),
  'P90-R11: the audit function is not callable by the application');

-- ================================================= P90-D8 period-lock actor
SET LOCAL ROLE estatepro_platform;
SELECT set_config('app.service', '', true);
SELECT test_expect_error($$INSERT INTO financial_periods (company_id, period_start, period_end, status, locked_by, locked_at)
  VALUES ('a0000000-0000-0000-0000-000000000001', '2025-01-01', '2025-01-31', 'locked', 'a4000000-0000-0000-0000-000000000001', now())$$,
  '42501', 'P90-D8: a period locked by a platform service names that service');
SELECT set_config('app.service', 'period-close-worker', true);
INSERT INTO financial_periods (id, company_id, period_start, period_end, status, locked_by, locked_at)
VALUES ('e9f00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', '2025-01-01', '2025-01-31', 'locked',
        'a4000000-0000-0000-0000-000000000001', now());
RESET ROLE;
SELECT test_assert((SELECT a.actor_type = 'platform_staff' AND a.metadata ->> 'service' = 'period-close-worker'
                       AND a.changes ->> 'on_behalf_of' = 'a4000000-0000-0000-0000-000000000001'
                      FROM audit_logs a WHERE a.entity_id = 'e9f00000-0000-0000-0000-000000000001' ORDER BY entry_no DESC LIMIT 1),
  'P90-D8: the audit names the service that locked the period and the member on whose behalf');
SET LOCAL ROLE estatepro_app;
SELECT pg_temp.act('accountant');
INSERT INTO financial_periods (id, company_id, period_start, period_end, status, locked_by, locked_at)
VALUES ('e9f00000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', '2025-02-01', '2025-02-28', 'locked',
        'a4000000-0000-0000-0000-000000000003', now());
SELECT test_assert((SELECT a.actor_type = 'user' AND a.actor_membership_id = 'a4000000-0000-0000-0000-000000000003'
                      FROM audit_logs a WHERE a.entity_id = 'e9f00000-0000-0000-0000-000000000002' ORDER BY entry_no DESC LIMIT 1),
  'P90-D8: a period locked by a member is audited under that member');

-- ================================================= P90-D9 office-scoped authority
SELECT pg_temp.act('owner');
INSERT INTO supplier_invoices (id, company_id, supplier_contact_id, invoice_number, invoice_date, currency_code, amount, tax_amount,
                               chargeable_to, property_id, created_by) VALUES
  ('e9400000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'e5000000-0000-0000-0000-000000000001', 'TP-1',
   '2026-03-06', 'GHS', 100, 0, 'agency', 'a7000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001'),
  ('e9400000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'e5000000-0000-0000-0000-000000000001', 'TP-2',
   '2026-03-06', 'GHS', 100, 0, 'agency', 'e7000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001');
SELECT pg_temp.act('abena');
SELECT test_expect_error($$UPDATE supplier_invoices SET status = 'approved', approved_by = 'e4000000-0000-0000-0000-000000000004' WHERE id = 'e9400000-0000-0000-0000-000000000001'$$,
  '42501', 'P90-D9: an office accountant cannot approve an invoice of another office''s property');
UPDATE supplier_invoices SET status = 'approved', approved_by = 'e4000000-0000-0000-0000-000000000004' WHERE id = 'e9400000-0000-0000-0000-000000000002';
SELECT test_assert((SELECT status = 'approved' FROM supplier_invoices WHERE id = 'e9400000-0000-0000-0000-000000000002'),
  'P90-D9: an office accountant approves an invoice of their own office');
-- Abena's role regains period.lock for her office, so only the scope rule
-- can refuse the company-wide lock below.
RESET ROLE;
INSERT INTO role_permissions (role_id, permission_key, scope) VALUES ('e6000000-0000-0000-0000-000000000001', 'period.lock', 'office');
SET LOCAL ROLE estatepro_app;
SELECT test_assert(app.membership_has_permission('a0000000-0000-0000-0000-000000000001', 'e4000000-0000-0000-0000-000000000004', 'period.lock',
                                                 ARRAY['a3000000-0000-0000-0000-000000000002']::uuid[]),
  'P90-D9: Abena holds period.lock for the Tema office');
SELECT test_expect_error($$INSERT INTO financial_periods (company_id, period_start, period_end, status, locked_by, locked_at)
  VALUES ('a0000000-0000-0000-0000-000000000001', '2025-03-01', '2025-03-31', 'locked', 'e4000000-0000-0000-0000-000000000004', now())$$,
  '42501', 'P90-D9: locking a period needs company-wide authority (office-scoped period.lock is not enough)');
SELECT pg_temp.act('accountant');
UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'e9400000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT status = 'approved' FROM supplier_invoices WHERE id = 'e9400000-0000-0000-0000-000000000001'),
  'P90-D9: company-wide oversight is preserved for an authorised role');

-- ================================================= P90-D10 changed payee details
SELECT pg_temp.act('agent');
SELECT test_expect_error($$INSERT INTO contact_payment_accounts (company_id, contact_id, account_type, account_name, provider_name, country_code, currency_code, account_number_encrypted, last4)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'e5000000-0000-0000-0000-000000000002', 'bank', 'A Darko', 'GCB', 'GH', 'GHS', '\x00', '1111')$$,
  '42501', 'P90-D10: payee details are recorded only by a member holding bank_details.manage');
SELECT pg_temp.act('owner');
SELECT test_expect_error($$INSERT INTO contact_payment_accounts (company_id, contact_id, account_type, account_name, provider_name, country_code, currency_code, account_number_encrypted, last4, verified_at, verified_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'e5000000-0000-0000-0000-000000000002', 'bank', 'A Darko', 'GCB', 'GH', 'GHS', '\x00', '1111', now(), 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'P90-D10: new payee details are never verified by the person who records them');
INSERT INTO contact_payment_accounts (id, company_id, contact_id, account_type, account_name, provider_name, country_code, currency_code, account_number_encrypted, last4)
VALUES ('eb000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'e5000000-0000-0000-0000-000000000002', 'bank', 'A Darko', 'GCB', 'GH', 'GHS', '\x00', '1111');
SELECT test_assert((SELECT changed_by = 'a4000000-0000-0000-0000-000000000001' AND changed_at IS NOT NULL AND verified_at IS NULL
                      FROM contact_payment_accounts WHERE id = 'eb000000-0000-0000-0000-000000000001'),
  'P90-D10: the database records who entered the details and when');
SELECT test_expect_error($$UPDATE contact_payment_accounts SET verified_by = 'a4000000-0000-0000-0000-000000000001' WHERE id = 'eb000000-0000-0000-0000-000000000001'$$,
  '23514', 'P90-D10: the person who entered the details cannot verify them');
SELECT test_expect_error($$UPDATE contact_payment_accounts SET verified_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'eb000000-0000-0000-0000-000000000001'$$,
  '42501', 'P90-D10: a verification is recorded by the signed-in member, never in another''s name');
SELECT pg_temp.act('accountant');
UPDATE contact_payment_accounts SET verified_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'eb000000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT verified_at IS NOT NULL FROM contact_payment_accounts WHERE id = 'eb000000-0000-0000-0000-000000000001'),
  'P90-D10: a second member verifies the details independently');
-- A payout to the newly verified account is held.
RESET ROLE;
INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
VALUES ('e9c00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', '2026-03-01', 'GHS', 'payment',
        'e9c00000-0000-0000-0000-000000000001', 'test.receipt', 'Rent Akosua');
INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, contact_id, bank_account_id, entry_date, currency_code, debit, credit, description) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'e9c00000-0000-0000-0000-000000000001', 'client_bank', 'bank', NULL, 'eaa00000-0000-0000-0000-000000000001', '2026-03-01', 'GHS', 900, 0, 'Rent'),
  ('a0000000-0000-0000-0000-000000000001', 'e9c00000-0000-0000-0000-000000000001', 'landlord_ledger', 'landlord', 'e5000000-0000-0000-0000-000000000002', NULL, '2026-03-01', 'GHS', 0, 900, 'Rent');
UPDATE postings SET status = 'posted' WHERE id = 'e9c00000-0000-0000-0000-000000000001';
SET LOCAL ROLE estatepro_app;
SELECT pg_temp.act('owner');
INSERT INTO payouts (id, company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by) VALUES
  ('e9600000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'PAY-E-1', 'e5000000-0000-0000-0000-000000000002', 'landlord',
   'eaa00000-0000-0000-0000-000000000001', 'eb000000-0000-0000-0000-000000000001', 'GHS', 300, 'a4000000-0000-0000-0000-000000000001'),
  ('e9600000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'PAY-E-2', 'e5000000-0000-0000-0000-000000000002', 'landlord',
   'eaa00000-0000-0000-0000-000000000001', 'eb000000-0000-0000-0000-000000000001', 'GHS', 200, 'a4000000-0000-0000-0000-000000000001');
SELECT pg_temp.act('accountant');
SELECT test_expect_error($$UPDATE payouts SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'e9600000-0000-0000-0000-000000000001'$$,
  '23514', 'P90-D10: a payout to changed details waits for the hold (24 hours by default)');
SELECT pg_temp.act('owner');
SELECT test_expect_error($$INSERT INTO company_settings (company_id, key, value) VALUES ('a0000000-0000-0000-0000-000000000001', 'finance.payee_change_hold_hours', '1')$$,
  '23514', 'P90-R11: a finance setting change records its reason');
SELECT pg_temp.reason('Shorter hold agreed with the accountant');
INSERT INTO company_settings (company_id, key, value) VALUES ('a0000000-0000-0000-0000-000000000001', 'finance.payee_change_hold_hours', '1');
SELECT test_assert(app.payee_hold_hours('a0000000-0000-0000-0000-000000000001') = 1
  AND (SELECT a.changes ->> 'after' = '1' AND a.metadata ->> 'reason' = 'Shorter hold agreed with the accountant'
         FROM audit_logs a WHERE a.action = 'finance_setting.created' ORDER BY entry_no DESC LIMIT 1),
  'P90-D10: the hold is configurable and every change to it is audited');
SELECT pg_temp.act('kojo');
SELECT pg_temp.reason('try');
SELECT test_expect_error($$UPDATE company_settings SET value = '0' WHERE key = 'finance.payee_change_hold_hours'$$, '42501',
  'P90-D10: only a member approving payouts company-wide changes the hold');
RESET ROLE;
UPDATE contact_payment_accounts SET changed_at = now() - interval '2 hours', verified_at = now() - interval '1 hour'
 WHERE id = 'eb000000-0000-0000-0000-000000000001';
SET LOCAL ROLE estatepro_app;
SELECT pg_temp.act('accountant');
UPDATE payouts SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'e9600000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT status = 'approved' FROM payouts WHERE id = 'e9600000-0000-0000-0000-000000000001'),
  'P90-D10: after the hold the payout is approved');
-- Changing the details again clears the verification and restarts the hold.
SELECT pg_temp.act('owner');
UPDATE contact_payment_accounts SET account_number_encrypted = '\x01', last4 = '2222' WHERE id = 'eb000000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT verified_at IS NULL AND verified_by IS NULL AND changed_by = 'a4000000-0000-0000-0000-000000000001' AND changed_at > now() - interval '1 minute'
                      FROM contact_payment_accounts WHERE id = 'eb000000-0000-0000-0000-000000000001'),
  'P90-D10: a change of details clears the verification and restarts the hold');
SELECT test_expect_error($$UPDATE contact_payment_accounts SET changed_at = now() - interval '9 days' WHERE id = 'eb000000-0000-0000-0000-000000000001'$$,
  '42501', 'P90-D10: the time of the change is kept by the database');
SELECT pg_temp.act('accountant');
SELECT test_expect_error($$UPDATE payouts SET status = 'sent' WHERE id = 'e9600000-0000-0000-0000-000000000001'$$,
  '23514', 'P90-D10: an approved payout is not sent to details changed after approval until re-verified and held');

-- ================================================= P90-D16 reservation and priority
SELECT test_assert(app.landlord_available_funds('a0000000-0000-0000-0000-000000000001', 'e5000000-0000-0000-0000-000000000002', 'GHS') = 400,
  'P90-D16: available = 900 balance - 300 approved - 200 pending');
SELECT test_assert(app.landlord_available_funds('a0000000-0000-0000-0000-000000000001', 'e5000000-0000-0000-0000-000000000002', 'GHS',
                                                'e9600000-0000-0000-0000-000000000002') = 600,
  'P90-D16: at its approval a request is checked against committed obligations and earlier requests only');
SELECT test_expect_error($$UPDATE payouts SET status = 'cancelled' WHERE id = 'e9600000-0000-0000-0000-000000000001'$$,
  '23514', 'P90-D16: an approved payout is not cancelled silently (a reason is required)');
SELECT pg_temp.act('kojo');
SELECT test_expect_error($$UPDATE payouts SET status = 'cancelled', cancellation_reason = 'x', cancelled_by = 'e4000000-0000-0000-0000-000000000002' WHERE id = 'e9600000-0000-0000-0000-000000000001'$$,
  '42501', 'P90-D16: cancelling an approved payout needs payout.approve');
SELECT pg_temp.act('accountant');
UPDATE payouts SET status = 'cancelled', cancellation_reason = 'Landlord asked to hold funds for repairs', cancelled_by = 'a4000000-0000-0000-0000-000000000003'
 WHERE id = 'e9600000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT a.changes ->> 'reason' = 'Landlord asked to hold funds for repairs'
                      FROM audit_logs a WHERE a.entity_id = 'e9600000-0000-0000-0000-000000000001' ORDER BY entry_no DESC LIMIT 1),
  'P90-D16: the cancellation of an approved payout is audited with its reason');

-- ================================================= P90-D6 opening bank balance
SELECT pg_temp.act('accountant');
SELECT test_expect_error($$INSERT INTO bank_statement_batches (company_id, bank_account_id, currency_code, statement_start, statement_end, opening_balance, closing_balance, created_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'eaa00000-0000-0000-0000-000000000001', 'GHS', '2026-03-01', '2026-03-31', 0, 900, 'a4000000-0000-0000-0000-000000000003')$$,
  '23514', 'P90-D6: the first statement is not trusted without an approved opening balance');
SELECT test_expect_error($$INSERT INTO bank_opening_balances (company_id, bank_account_id, balance_date, balance, currency_code, evidence_reference, prepared_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'eaa00000-0000-0000-0000-000000000001', '2026-02-28', 0, 'GHS', ' ', 'a4000000-0000-0000-0000-000000000003')$$,
  '23514', 'P90-D6: an opening balance cites its evidence');
SELECT test_expect_error($$INSERT INTO bank_opening_balances (company_id, bank_account_id, balance_date, balance, currency_code, evidence_reference, prepared_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'eaa00000-0000-0000-0000-000000000001', '2026-02-28', 0, 'USD', 'Bank letter', 'a4000000-0000-0000-0000-000000000003')$$,
  '23514', 'P90-D6: an opening balance is in the account''s currency');
INSERT INTO bank_opening_balances (id, company_id, bank_account_id, balance_date, balance, currency_code, evidence_reference, prepared_by)
VALUES ('e9a10000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'eaa00000-0000-0000-0000-000000000001', '2026-02-28', 0, 'GHS',
        'Bank confirmation letter GCB/2026/0228', 'a4000000-0000-0000-0000-000000000003');
SELECT test_expect_error($$UPDATE bank_opening_balances SET status = 'approved', decided_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'e9a10000-0000-0000-0000-000000000001'$$,
  '23514', 'P90-D6: the preparer does not approve their own opening balance');
SELECT test_expect_error($$INSERT INTO bank_statement_batches (company_id, bank_account_id, currency_code, statement_start, statement_end, opening_balance, closing_balance, created_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'eaa00000-0000-0000-0000-000000000001', 'GHS', '2026-03-01', '2026-03-31', 0, 900, 'a4000000-0000-0000-0000-000000000003')$$,
  '23514', 'P90-D6: a proposed (unapproved) opening balance is not enough');
SELECT pg_temp.act('abena');
UPDATE bank_opening_balances SET status = 'approved', decided_by = 'e4000000-0000-0000-0000-000000000004' WHERE id = 'e9a10000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT status = 'approved' AND decided_at IS NOT NULL FROM bank_opening_balances WHERE id = 'e9a10000-0000-0000-0000-000000000001')
  AND (SELECT a.actor_membership_id = 'e4000000-0000-0000-0000-000000000004' FROM pg_temp.last_audit('opening_balance.approved', 'e9a10000-0000-0000-0000-000000000001') a),
  'P90-D6: a second member with finance.post over the account''s office approves it, and the approval is audited');
SELECT test_expect_error($$UPDATE bank_opening_balances SET decision_reason = 'changed' WHERE id = 'e9a10000-0000-0000-0000-000000000001'$$,
  '42501', 'P90-D6: an approved opening balance is final');
SELECT test_expect_error($$DELETE FROM bank_opening_balances WHERE id = 'e9a10000-0000-0000-0000-000000000001'$$, '42501',
  'P90-D6: an opening balance is never deleted');
SELECT pg_temp.act('accountant');
SELECT test_expect_error($$INSERT INTO bank_statement_batches (company_id, bank_account_id, currency_code, statement_start, statement_end, opening_balance, closing_balance, created_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'eaa00000-0000-0000-0000-000000000001', 'GHS', '2026-03-01', '2026-03-31', 50, 950, 'a4000000-0000-0000-0000-000000000003')$$,
  '23514', 'P90-D6: the first statement opens at the approved balance');
SELECT test_expect_error($$INSERT INTO bank_statement_batches (company_id, bank_account_id, currency_code, statement_start, statement_end, opening_balance, closing_balance, created_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'eaa00000-0000-0000-0000-000000000001', 'GHS', '2026-03-05', '2026-03-31', 0, 900, 'a4000000-0000-0000-0000-000000000003')$$,
  '23514', 'P90-D6: the first statement starts the day after the approved balance');
INSERT INTO bank_statement_batches (id, company_id, bank_account_id, currency_code, statement_start, statement_end, opening_balance, closing_balance, created_by)
VALUES ('e9900000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'eaa00000-0000-0000-0000-000000000001', 'GHS',
        '2026-03-01', '2026-03-31', 0, 1000, 'a4000000-0000-0000-0000-000000000003');
INSERT INTO bank_statement_lines (id, company_id, bank_account_id, batch_id, line_date, currency_code, amount, description, fingerprint) VALUES
  ('e9800000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'eaa00000-0000-0000-0000-000000000001',
   'e9900000-0000-0000-0000-000000000001', '2026-03-01', 'GHS', 900, 'Rent Akosua', '\xe1'),
  ('e9800000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'eaa00000-0000-0000-0000-000000000001',
   'e9900000-0000-0000-0000-000000000001', '2026-03-20', 'GHS', 100, 'Unknown credit', '\xe2');
UPDATE bank_statement_batches SET status = 'closed' WHERE id = 'e9900000-0000-0000-0000-000000000001';

-- ================================================= P90-D15 matching states
INSERT INTO payments (id, company_id, reference, payer_contact_id, lease_id, bank_account_id, method_code, currency_code, amount, received_on, status, value_date)
VALUES ('e9e00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'RCP-E-1', 'a5000000-0000-0000-0000-000000000002',
        'ab000000-0000-0000-0000-000000000001', 'eaa00000-0000-0000-0000-000000000001', 'bank_transfer', 'GHS', 600, '2026-03-01', 'cleared', '2026-03-01');
INSERT INTO bank_matches (company_id, bank_statement_line_id, payment_id, amount, matched_by)
VALUES ('a0000000-0000-0000-0000-000000000001', 'e9800000-0000-0000-0000-000000000001', 'e9e00000-0000-0000-0000-000000000001', 600,
        'a4000000-0000-0000-0000-000000000003');
SELECT test_assert((SELECT match_state = 'partly_matched' AND matched_amount = 600 AND unmatched_amount = 300
                      FROM bank_statement_line_matching WHERE bank_statement_line_id = 'e9800000-0000-0000-0000-000000000001')
               AND (SELECT match_state = 'unmatched' AND matched_amount = 0 AND unmatched_amount = 100
                      FROM bank_statement_line_matching WHERE bank_statement_line_id = 'e9800000-0000-0000-0000-000000000002'),
  'P90-D15: partly matched and unmatched amounts are reported apart');
SELECT set_config('app.company_id', 'b0000000-0000-0000-0000-000000000001', true);
SELECT test_assert((SELECT count(*) FROM bank_statement_line_matching) = 0,
  'P90-D15: the report runs with the reader''s rights (security_invoker): another company sees nothing');
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true);

-- ================================================= P90-D14 one matching model per line
SELECT test_expect_error($$UPDATE bank_statement_lines SET matched_payment_id = 'e9e00000-0000-0000-0000-000000000001' WHERE id = 'e9800000-0000-0000-0000-000000000002'$$,
  '23514', 'P90-D14: a line imported in a batch is matched only through match records');

-- ================================================= P90-D7 reconciliation differences
SELECT pg_temp.act('accountant');
INSERT INTO bank_reconciliations (id, company_id, bank_account_id, period_start, period_end, currency_code, statement_balance, ledger_balance, prepared_by)
VALUES ('e9700000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'eaa00000-0000-0000-0000-000000000001', '2026-03-01', '2026-03-31',
        'GHS', 0, 0, 'a4000000-0000-0000-0000-000000000003');
SELECT test_assert((SELECT unmatched_line_count = 2 AND difference_amount <> 0 AND outcome IS NULL
                      FROM bank_reconciliations WHERE id = 'e9700000-0000-0000-0000-000000000001'),
  'P90-D7: the difference and unmatched lines are quantified by the database');
SELECT test_expect_error($$UPDATE bank_reconciliations SET difference_explanation = 'x', difference_approved_by = 'e4000000-0000-0000-0000-000000000004',
  difference_approved_amount = difference_amount WHERE id = 'e9700000-0000-0000-0000-000000000001'$$,
  '23514', 'P90-D7: a difference is approved only at completion');
SELECT pg_temp.act('abena');
SELECT test_expect_error($$UPDATE bank_reconciliations SET status = 'completed', reviewed_by = 'e4000000-0000-0000-0000-000000000004' WHERE id = 'e9700000-0000-0000-0000-000000000001'$$,
  '23514', 'P90-D7: an unresolved difference is never completed as a zero-difference reconciliation');
SELECT test_expect_error($$UPDATE bank_reconciliations SET status = 'completed', reviewed_by = 'e4000000-0000-0000-0000-000000000004',
  difference_explanation = 'Unidentified credit under investigation', difference_approved_by = 'e4000000-0000-0000-0000-000000000004',
  difference_approved_amount = difference_amount - 1 WHERE id = 'e9700000-0000-0000-0000-000000000001'$$,
  '23514', 'P90-D7: the approved amount must equal the quantified difference');
SELECT test_expect_error($$UPDATE bank_reconciliations SET status = 'completed', reviewed_by = 'e4000000-0000-0000-0000-000000000004',
  difference_approved_by = 'e4000000-0000-0000-0000-000000000004', difference_approved_amount = difference_amount
  WHERE id = 'e9700000-0000-0000-0000-000000000001'$$,
  '23514', 'P90-D7: an approved difference is explained');
UPDATE bank_reconciliations SET status = 'completed', reviewed_by = 'e4000000-0000-0000-0000-000000000004',
  difference_explanation = 'Unidentified credit under investigation; payment RCP-E-1 short by 300',
  difference_approved_by = 'e4000000-0000-0000-0000-000000000004', difference_approved_amount = difference_amount
 WHERE id = 'e9700000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT outcome = 'difference_approved' AND difference_approved_at IS NOT NULL AND unmatched_line_count = 2
                      FROM bank_reconciliations WHERE id = 'e9700000-0000-0000-0000-000000000001')
  AND (SELECT a.changes ->> 'outcome' = 'difference_approved' FROM audit_logs a
        WHERE a.entity_id = 'e9700000-0000-0000-0000-000000000001' ORDER BY entry_no DESC LIMIT 1),
  'P90-D7: the reconciliation completes as an approved difference, never as balanced, and the outcome is audited');

-- ================================================= isolation (P90-R13) in-transaction check
SELECT test_assert(current_setting('transaction_isolation') = 'read committed', 'suite runs at READ COMMITTED');

ROLLBACK;
