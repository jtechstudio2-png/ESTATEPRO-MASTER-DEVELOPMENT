-- =============================================================================
-- L5: portals — contact-keyed row-level security, portal memberships and
-- invitations, document shares, erasure (migration 0040). Rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;

-- Portal users (identity rows are written by the sign-in role, not the runtime role).
INSERT INTO users (id, email, display_name) VALUES
  ('f1000000-0000-0000-0000-000000000001', 'abena@example.test', 'Abena Darko'),
  ('f1000000-0000-0000-0000-000000000002', 'kofi@example.test',  'Kofi Owusu'),
  ('f1000000-0000-0000-0000-000000000003', 'efua@example.test',  'Efua Sarpong'),
  ('f1000000-0000-0000-0000-000000000004', 'kwesi@example.test', 'Kwesi Appiah');

SET LOCAL ROLE estatepro_app;
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);

-- ------------------------------------------------- permission (W7-D4)
SELECT test_assert(
  (SELECT array_agg(r.key || ':' || rp.scope ORDER BY r.key) FROM role_permissions rp JOIN roles r ON r.id = rp.role_id
    WHERE rp.permission_key = 'portal.invite' AND r.company_id IS NULL)
  = ARRAY['company_owner:all', 'office_admin:all', 'property_manager:office'],
  'portal.invite: owner and admin (all), property manager (office)');

-- ------------------------------------------------- fixtures
-- Contacts: Efua (guarantor of LSE-2026-000001), Kwesi (tenant of Flat 2B), Adwoa (tenant of two ended leases),
-- Nana (landlord whose ownership of Labone Villa ended yesterday).
INSERT INTO contacts (id, company_id, contact_type, display_name, primary_email, primary_phone_e164) VALUES
  ('f5000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'person', 'Efua Sarpong (guarantor)', 'efua@example.test', '+233200000001'),
  ('f5000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'person', 'Kwesi Appiah (tenant 2B)', 'kwesi@example.test', '+233200000002'),
  ('f5000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'person', 'Adwoa Boakye (former tenant)', 'adwoa@example.test', NULL),
  ('f5000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'person', 'Nana Ofori (former owner)', 'nana@example.test', NULL);
INSERT INTO contact_methods (company_id, contact_id, method_type, value, normalised, is_primary)
SELECT 'a0000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000002', 'email', 'abena@example.test', 'abena@example.test', true;
INSERT INTO properties (id, company_id, reference, name, property_type_id, office_id, address_id, jurisdiction_code, timezone) VALUES
  ('f7000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'PRP-L5-1', 'Labone Villa',
   (SELECT id FROM property_types WHERE code = 'apartment_building' AND company_id IS NULL),
   'a3000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'GH', 'Africa/Accra');
INSERT INTO units (id, company_id, property_id, reference, unit_label) VALUES
  ('f8000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', 'UNT-L5-1', 'Flat 3C'),
  ('f8000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', 'UNT-L5-2', 'Flat 4D'),
  ('f8000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'f7000000-0000-0000-0000-000000000001', 'UNT-L5-3', 'Villa');
INSERT INTO property_ownerships (company_id, property_id, owner_contact_id, effective_from, effective_to) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'f7000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000004', '2020-01-01', current_date - 1);

INSERT INTO leases (id, company_id, reference, unit_id, jurisdiction_code, lease_type, status, start_date, end_date,
                    currency_code, rent_amount, rent_frequency, rent_due_day, signed_at) VALUES
  ('fb000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'LSE-L5-2B', 'a8000000-0000-0000-0000-000000000002',
   'GH', 'periodic', 'active', '2026-01-01', NULL, 'GHS', 3000, 'monthly', 1, '2025-12-01'),
  ('fb000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'LSE-L5-3C', 'f8000000-0000-0000-0000-000000000001',
   'GH', 'fixed_term', 'active', current_date - 700, current_date - 330, 'GHS', 2500, 'monthly', 1, current_date - 710),
  ('fb000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'LSE-L5-4D', 'f8000000-0000-0000-0000-000000000002',
   'GH', 'fixed_term', 'active', current_date - 900, current_date - 400, 'GHS', 2500, 'monthly', 1, current_date - 910),
  ('fb000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'LSE-L5-V', 'f8000000-0000-0000-0000-000000000003',
   'GH', 'periodic', 'active', '2025-01-01', NULL, 'GHS', 8000, 'monthly', 1, '2024-12-01');
UPDATE leases SET status = 'ended', move_out_date = end_date WHERE id IN ('fb000000-0000-0000-0000-000000000002', 'fb000000-0000-0000-0000-000000000003');
INSERT INTO lease_parties (company_id, lease_id, contact_id, party_role, is_primary) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000001', 'guarantor', false),
  ('a0000000-0000-0000-0000-000000000001', 'fb000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000002', 'tenant', true),
  ('a0000000-0000-0000-0000-000000000001', 'fb000000-0000-0000-0000-000000000002', 'f5000000-0000-0000-0000-000000000003', 'tenant', true),
  ('a0000000-0000-0000-0000-000000000001', 'fb000000-0000-0000-0000-000000000003', 'f5000000-0000-0000-0000-000000000003', 'tenant', true),
  ('a0000000-0000-0000-0000-000000000001', 'fb000000-0000-0000-0000-000000000004', 'f5000000-0000-0000-0000-000000000002', 'occupant', false);
INSERT INTO rent_charges (id, company_id, lease_id, charge_type, description, period_start, period_end, due_date, currency_code, amount) VALUES
  ('fc000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'fb000000-0000-0000-0000-000000000001',
   'rent', 'Rent January 2026', '2026-01-01', '2026-01-31', '2026-01-01', 'GHS', 3000);
INSERT INTO payments (id, company_id, reference, payer_contact_id, lease_id, bank_account_id, method_code, currency_code, amount, received_on, status) VALUES
  ('fd000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'RCP-L5-1', 'a5000000-0000-0000-0000-000000000002',
   'ab000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001', 'bank_transfer', 'GHS', 6000, '2026-01-02', 'pending'),
  ('fd000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'RCP-L5-2', 'f5000000-0000-0000-0000-000000000002',
   'fb000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001', 'bank_transfer', 'GHS', 3000, '2026-01-02', 'pending');
SELECT test_assert((SELECT count(*) = 5 FROM leases), 'staff see every lease of the company (no portal contact)');

-- ------------------------------------------------- portal memberships
SELECT test_expect_error($$INSERT INTO company_memberships (company_id, user_id, role_id, membership_type, contact_id, status)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000001', (SELECT id FROM roles WHERE key = 'agent' AND company_id IS NULL),
            'portal', 'a5000000-0000-0000-0000-000000000002', 'active')$$,
  '23514', 'a portal membership has the tenant or landlord role');
SELECT test_expect_error($$INSERT INTO company_memberships (company_id, user_id, role_id, membership_type, contact_id, status)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000002', (SELECT id FROM roles WHERE key = 'landlord' AND company_id IS NULL),
            'portal', 'a5000000-0000-0000-0000-000000000001', 'active')$$,
  '23514', 'P7-D12: a landlord membership requires multi-factor authentication');
SELECT test_expect_error($$INSERT INTO company_memberships (company_id, user_id, role_id, membership_type, status)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000004', (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL),
            'portal', 'active')$$,
  '23514', 'a portal membership belongs to a contact');
INSERT INTO company_memberships (id, company_id, user_id, role_id, membership_type, contact_id, status, mfa_required) VALUES
  ('f4000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000001',
   (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL), 'portal', 'a5000000-0000-0000-0000-000000000002', 'active', false),
  ('f4000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000002',
   (SELECT id FROM roles WHERE key = 'landlord' AND company_id IS NULL), 'portal', 'a5000000-0000-0000-0000-000000000001', 'active', true),
  ('f4000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000003',
   (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL), 'portal', 'f5000000-0000-0000-0000-000000000001', 'active', false);
SELECT test_expect_error($$INSERT INTO company_memberships (company_id, user_id, role_id, membership_type, contact_id, status)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000004', (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL),
            'portal', 'a5000000-0000-0000-0000-000000000002', 'invited')$$,
  '23505', 'one live portal membership per contact');
SELECT test_expect_error($$UPDATE company_memberships SET mfa_required = false WHERE id = 'f4000000-0000-0000-0000-000000000002'$$,
  '23514', 'a landlord cannot turn multi-factor authentication off');
SELECT test_expect_error($$UPDATE company_memberships SET membership_type = 'staff' WHERE id = 'f4000000-0000-0000-0000-000000000001'$$,
  '23514', 'a portal membership never becomes a staff membership');

-- ------------------------------------------------- tenant (Abena, LSE-2026-000001)
SELECT set_config('app.user_id', 'f1000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000002', true);
SELECT test_assert((SELECT array_agg(reference) FROM leases) = ARRAY['LSE-2026-000001'], 'P7-D13: a tenant sees only their own lease');
SELECT test_assert((SELECT count(*) = 2 FROM rent_charges) AND (SELECT count(*) = 1 FROM payments), 'a tenant sees the charges and payments of their lease only');
SELECT test_assert((SELECT array_agg(unit_label) FROM units) = ARRAY['Flat 1A'] AND (SELECT array_agg(name) FROM properties) = ARRAY['Osu Court'],
  'a tenant sees the unit and property of their lease');
SELECT test_assert((SELECT array_agg(id ORDER BY id) FROM contacts)
  = ARRAY['a5000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000002', 'f5000000-0000-0000-0000-000000000001']::uuid[],
  'a tenant sees themself and the parties of their lease (for their names), nobody else');
SELECT test_assert((SELECT count(*) = 0 FROM contacts WHERE id = 'a5000000-0000-0000-0000-000000000003')
  AND app.contact_display_name('a5000000-0000-0000-0000-000000000003') = 'Yaw Adjei (buyer)',
  'the display name of a contact the portal hides is read through app.contact_display_name only (S4 offer makers)');
SELECT test_assert(app.contact_display_name('b5000000-0000-0000-0000-000000000001') IS NULL,
  'app.contact_display_name names no contact of another company');
SELECT test_assert((SELECT count(*) = 0 FROM contact_methods), 'contact methods are never visible in the portal, not even one''s own');
SELECT test_assert((SELECT count(*) = 0 FROM management_agreements), 'a tenant sees no management agreement');
SELECT test_assert((SELECT count(*) = 0 FROM bank_accounts), 'no bank account is visible until it is named in the payment instructions');
SELECT test_assert((SELECT count(*) = 0 FROM documents), 'no document is visible unless shared');

-- ------------------------------------------------- guarantor (Efua)
SELECT set_config('app.user_id', 'f1000000-0000-0000-0000-000000000003', true);
SELECT set_config('app.contact_id', 'f5000000-0000-0000-0000-000000000001', true);
SELECT test_assert((SELECT array_agg(reference) FROM leases) = ARRAY['LSE-2026-000001'], 'a guarantor sees the lease they guarantee');
SELECT test_assert((SELECT count(*) = 2 FROM rent_charges), 'a guarantor sees the charges (the balance)');
SELECT test_assert((SELECT count(*) = 0 FROM payments), 'P7-D13: a guarantor sees no payment detail');

-- ------------------------------------------------- tenant of two leases (Kwesi: tenant of Flat 2B, occupant of the Villa)
SELECT set_config('app.contact_id', 'f5000000-0000-0000-0000-000000000002', true);
SELECT test_assert((SELECT array_agg(reference ORDER BY reference) FROM leases) = ARRAY['LSE-L5-2B', 'LSE-L5-V'], 'a contact sees every lease they are a party to');
SELECT test_assert((SELECT count(*) = 1 FROM payments), 'the payments of their lease');
UPDATE lease_parties SET portal_access = false WHERE lease_id = 'fb000000-0000-0000-0000-000000000004' AND contact_id = 'f5000000-0000-0000-0000-000000000002';
SELECT test_assert((SELECT array_agg(reference) FROM leases) = ARRAY['LSE-L5-2B'], 'a party without portal access does not see the lease');

-- ------------------------------------------------- ended leases (Adwoa): 12 months after the end, then gone
SELECT set_config('app.contact_id', 'f5000000-0000-0000-0000-000000000003', true);
SELECT test_assert((SELECT array_agg(reference) FROM leases) = ARRAY['LSE-L5-3C'],
  'P7-D13: an ended lease stays visible for 12 months after its end date; one ended over 12 months ago does not');

SELECT test_assert(app.portal_access_ended_on('f5000000-0000-0000-0000-000000000003') = (current_date - 400 + interval '12 months')::date,
  'PS-1: the day access to the lease that ended over 12 months ago ended');
SELECT test_assert(app.portal_access_ended_on('a5000000-0000-0000-0000-000000000002') IS NULL, 'no access has ended for a current tenant');

-- ------------------------------------------------- landlord (Kofi owns Osu Court)
SELECT set_config('app.user_id', 'f1000000-0000-0000-0000-000000000002', true);
SELECT set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000001', true);
SELECT test_assert((SELECT array_agg(reference ORDER BY reference) FROM leases) = ARRAY['LSE-2026-000001', 'LSE-L5-2B', 'LSE-L5-3C'],
  'a landlord sees the running leases of their units and those ended within 12 months');
SELECT test_assert((SELECT count(*) = 4 FROM units) AND (SELECT array_agg(name) FROM properties) = ARRAY['Osu Court'],
  'a landlord sees every unit of the property they own, and no other property');
SELECT test_assert((SELECT count(*) = 2 FROM payments), 'a landlord sees the receipts of the leases on their units');
SELECT test_assert(NOT EXISTS (SELECT 1 FROM contacts WHERE id = 'f5000000-0000-0000-0000-000000000004'), 'a landlord does not see other landlords');

-- ------------------------------------------------- ownership ended yesterday (Nana)
SELECT set_config('app.contact_id', 'f5000000-0000-0000-0000-000000000004', true);
SELECT test_assert((SELECT count(*) = 0 FROM properties) AND (SELECT count(*) = 0 FROM leases),
  'landlord access ends the day after the ownership ends (property time zone)');
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.contact_id', '', true);
INSERT INTO contacts (id, company_id, contact_type, display_name) VALUES
  ('f5000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000001', 'person', 'Akua Ofori (co-owner)');
INSERT INTO property_ownerships (company_id, property_id, owner_contact_id, effective_from, effective_to) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'f7000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000006', '2020-01-01', current_date);
SELECT set_config('app.user_id', 'f1000000-0000-0000-0000-000000000002', true);
SELECT set_config('app.contact_id', 'f5000000-0000-0000-0000-000000000006', true);
SELECT test_assert((SELECT array_agg(name) FROM properties) = ARRAY['Labone Villa'] AND (SELECT array_agg(reference) FROM leases) = ARRAY['LSE-L5-V'],
  'on the last day of an ownership the landlord still sees the property and its lease');

-- ------------------------------------------------- fail closed; other companies
SELECT set_config('app.user_id', 'f1000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.contact_id', '', true);
SELECT test_assert((SELECT count(*) = 0 FROM leases) AND (SELECT count(*) = 0 FROM contacts) AND (SELECT count(*) = 0 FROM properties),
  'a portal member''s request without its contact sees nothing (fail closed)');
SELECT set_config('app.contact_id', 'b5000000-0000-0000-0000-000000000001', true);
SELECT test_assert((SELECT count(*) = 0 FROM leases) AND (SELECT count(*) = 0 FROM contacts),
  'a contact of another company sees nothing here');
SELECT set_config('app.company_id', 'b0000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000002', true);
SELECT test_assert((SELECT count(*) = 0 FROM leases), 'a contact''s leases are not visible from another company');
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true);

-- ------------------------------------------------- payment instructions (W7-A2)
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.contact_id', '', true);
INSERT INTO bank_accounts (id, company_id, name, account_purpose, country_code, currency_code) VALUES
  ('fa000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Operating account', 'operating', 'GH', 'GHS');
INSERT INTO company_settings (company_id, office_id, key, value) VALUES
  ('a0000000-0000-0000-0000-000000000001', NULL, 'lettings.payment_instructions',
   '[{"bankAccountId": "aa000000-0000-0000-0000-000000000001", "text": "Pay to the client account"}]');
SELECT set_config('app.user_id', 'f1000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000002', true);
SELECT test_assert((SELECT array_agg(name) FROM bank_accounts) = ARRAY['Client account GHS'], 'only the accounts named in the payment instructions are visible');

-- ------------------------------------------------- document shares
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.contact_id', '', true);
INSERT INTO documents (id, company_id, title, document_type_code, category) VALUES
  ('fe000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Tenancy agreement', 'lease', 'legal'),
  ('fe000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'Bank mandate', 'lease', 'legal'),
  ('fe000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'Draft schedule', 'lease', 'legal');
INSERT INTO document_versions (id, company_id, document_id, version_no, storage_key, file_name, mime_type, size_bytes, checksum_sha256) VALUES
  ('fe100000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'fe000000-0000-0000-0000-000000000001', 1,
   'a0000000-0000-0000-0000-000000000001/documents/l5-1', 'lease.pdf', 'application/pdf', 1000, decode(repeat('01', 32), 'hex')),
  ('fe100000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'fe000000-0000-0000-0000-000000000002', 1,
   'a0000000-0000-0000-0000-000000000001/documents/l5-2', 'mandate.pdf', 'application/pdf', 1000, decode(repeat('02', 32), 'hex')),
  ('fe100000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'fe000000-0000-0000-0000-000000000003', 1,
   'a0000000-0000-0000-0000-000000000001/documents/l5-3', 'draft.pdf', 'application/pdf', 1000, decode(repeat('03', 32), 'hex'));
UPDATE documents SET current_version_id = replace(id::text, 'fe000000', 'fe100000')::uuid WHERE id::text LIKE 'fe000000%';
UPDATE document_versions SET scan_status = 'clean' WHERE id IN ('fe100000-0000-0000-0000-000000000001', 'fe100000-0000-0000-0000-000000000002');
INSERT INTO document_links (company_id, document_id, entity_type, entity_id) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'fe000000-0000-0000-0000-000000000001', 'lease', 'ab000000-0000-0000-0000-000000000001'),
  ('a0000000-0000-0000-0000-000000000001', 'fe000000-0000-0000-0000-000000000002', 'lease', 'ab000000-0000-0000-0000-000000000001'),
  ('a0000000-0000-0000-0000-000000000001', 'fe000000-0000-0000-0000-000000000002', 'bank_account', 'aa000000-0000-0000-0000-000000000001'),
  ('a0000000-0000-0000-0000-000000000001', 'fe000000-0000-0000-0000-000000000003', 'lease', 'ab000000-0000-0000-0000-000000000001');
SELECT test_expect_error($$INSERT INTO document_shares (company_id, document_id, shared_with_contact_id, permission, shared_by)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'fe000000-0000-0000-0000-000000000003', 'a5000000-0000-0000-0000-000000000002', 'download', 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'a document whose scan has not passed is never shared');
SELECT test_expect_error($$INSERT INTO document_shares (company_id, document_id, shared_with_contact_id, permission, shared_by)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'fe000000-0000-0000-0000-000000000002', 'a5000000-0000-0000-0000-000000000002', 'download', 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'a document of a bank account is never shared');
SELECT test_expect_error($$INSERT INTO document_shares (company_id, document_id, shared_with_contact_id, permission, shared_by)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'fe000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000003', 'download', 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'a document is shared only with a contact related to its record');
INSERT INTO document_shares (id, company_id, document_id, shared_with_contact_id, permission, shared_by) VALUES
  ('ff000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'fe000000-0000-0000-0000-000000000001',
   'a5000000-0000-0000-0000-000000000002', 'download', 'a4000000-0000-0000-0000-000000000001'),
  ('ff000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'fe000000-0000-0000-0000-000000000001',
   'a5000000-0000-0000-0000-000000000001', 'view', 'a4000000-0000-0000-0000-000000000001');
SELECT test_assert(true, 'a clean lease document is shared with the tenant and with the landlord of the unit');
SELECT set_config('app.user_id', 'f1000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000002', true);
SELECT test_assert((SELECT array_agg(title) FROM documents) = ARRAY['Tenancy agreement'] AND (SELECT count(*) = 1 FROM document_versions)
                   AND (SELECT count(*) = 1 FROM document_shares) AND (SELECT count(*) = 1 FROM document_links),
  'PD-1: the tenant sees the shared document, its version and link, and only their own share');
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.contact_id', '', true);
UPDATE document_shares SET revoked_at = now() WHERE id = 'ff000000-0000-0000-0000-000000000001';
SELECT test_expect_error($$UPDATE document_shares SET revoked_at = now() - interval '1 day' WHERE id = 'ff000000-0000-0000-0000-000000000001'$$,
  '42501', 'a share is revoked once');
SELECT test_expect_error($$UPDATE document_shares SET permission = 'download' WHERE id = 'ff000000-0000-0000-0000-000000000002'$$,
  '42501', 'a share''s terms do not change');
SELECT test_expect_error($$DELETE FROM document_shares WHERE id = 'ff000000-0000-0000-0000-000000000002'$$,
  '42501', 'a share is never deleted');
SELECT set_config('app.user_id', 'f1000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000002', true);
SELECT test_assert((SELECT count(*) = 0 FROM documents), 'a revoked share hides the document');

-- ------------------------------------------------- portal invitations
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.contact_id', '', true);
SELECT test_expect_error($$INSERT INTO invitations (company_id, email, role_id, contact_id, portal, invited_by, expires_at)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'kwesi@example.test', (SELECT id FROM roles WHERE key = 'landlord' AND company_id IS NULL),
            'f5000000-0000-0000-0000-000000000002', 'tenant', 'a4000000-0000-0000-0000-000000000001', now() + interval '7 days')$$,
  '23514', 'a tenant portal invitation has the tenant role');
SELECT test_expect_error($$INSERT INTO invitations (company_id, email, role_id, portal, invited_by, expires_at)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'kwesi@example.test', (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL),
            'tenant', 'a4000000-0000-0000-0000-000000000001', now() + interval '7 days')$$,
  '23514', 'a portal invitation is for a contact');
INSERT INTO invitations (id, company_id, email, role_id, contact_id, portal, invited_by, expires_at) VALUES
  ('f9000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'kwesi@example.test',
   (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL), 'f5000000-0000-0000-0000-000000000002', 'tenant',
   'a4000000-0000-0000-0000-000000000001', now() + interval '7 days');
SELECT test_expect_error($$INSERT INTO invitations (company_id, email, role_id, contact_id, portal, invited_by, expires_at)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'kwesi.other@example.test', (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL),
            'f5000000-0000-0000-0000-000000000002', 'tenant', 'a4000000-0000-0000-0000-000000000001', now() + interval '7 days')$$,
  '23505', 'one open invitation per contact');
INSERT INTO company_memberships (id, company_id, user_id, role_id, membership_type, contact_id, status) VALUES
  ('f4000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000004',
   (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL), 'portal', 'f5000000-0000-0000-0000-000000000002', 'active');
SELECT test_expect_error($$UPDATE invitations SET accepted_at = now(), membership_id = 'f4000000-0000-0000-0000-000000000004' WHERE id = 'f9000000-0000-0000-0000-000000000001'$$,
  '23514', 'an invitation whose token was never issued is not accepted');
UPDATE invitations SET token_hash = decode(repeat('aa', 32), 'hex'), issued_at = now() WHERE id = 'f9000000-0000-0000-0000-000000000001';
UPDATE invitations SET token_hash = decode(repeat('bb', 32), 'hex'), issued_at = now() WHERE id = 'f9000000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT token_hash = decode(repeat('bb', 32), 'hex') FROM invitations WHERE id = 'f9000000-0000-0000-0000-000000000001'),
  'resending an open invitation issues a new token (only its hash is kept)');
SELECT test_expect_error($$UPDATE invitations SET email = 'someone@example.test' WHERE id = 'f9000000-0000-0000-0000-000000000001'$$,
  '42501', 'the invitation address is kept');
SELECT test_expect_error($$UPDATE invitations SET expires_at = now() + interval '30 days' WHERE id = 'f9000000-0000-0000-0000-000000000001'$$,
  '42501', 'an invitation''s expiry is kept');
UPDATE invitations SET accepted_at = now(), membership_id = 'f4000000-0000-0000-0000-000000000004' WHERE id = 'f9000000-0000-0000-0000-000000000001';
SELECT test_expect_error($$UPDATE invitations SET revoked_at = now(), revoked_by = 'a4000000-0000-0000-0000-000000000001' WHERE id = 'f9000000-0000-0000-0000-000000000001'$$,
  '42501', 'an accepted invitation is final');
SELECT test_expect_error($$DELETE FROM invitations WHERE id = 'f9000000-0000-0000-0000-000000000001'$$,
  '42501', 'invitations are kept');
INSERT INTO invitations (id, company_id, email, role_id, contact_id, portal, invited_by, expires_at, token_hash, issued_at) VALUES
  ('f9000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'adwoa@example.test',
   (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL), 'f5000000-0000-0000-0000-000000000003', 'tenant',
   'a4000000-0000-0000-0000-000000000001', now() - interval '1 second', decode(repeat('cc', 32), 'hex'), now() - interval '8 days');
SELECT test_expect_error($$UPDATE invitations SET accepted_at = now(), membership_id = 'f4000000-0000-0000-0000-000000000004' WHERE id = 'f9000000-0000-0000-0000-000000000002'$$,
  '23514', 'an expired invitation is not accepted');

-- ------------------------------------------------- erasure (ADR-009)
SELECT test_assert('portal_access' = ANY (app.contact_erasure_blockers('f5000000-0000-0000-0000-000000000003')) IS NOT TRUE,
  'an invitation alone does not block erasure');
INSERT INTO contacts (id, company_id, contact_type, display_name, primary_email) VALUES
  ('f5000000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'person', 'Ekow Mensah (invited)', 'ekow@example.test');
SELECT test_expect_error($$INSERT INTO company_memberships (company_id, user_id, role_id, membership_type, contact_id, status)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000003', (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL),
            'portal', 'f5000000-0000-0000-0000-000000000005', 'invited')$$,
  '23505', 'a user who is staff in the company holds no second (portal) membership there');
INSERT INTO company_memberships (id, company_id, user_id, role_id, membership_type, contact_id, status) VALUES
  ('f4000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001',
   (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL), 'portal', 'f5000000-0000-0000-0000-000000000005', 'active');
SELECT test_assert(app.contact_erasure_blockers('f5000000-0000-0000-0000-000000000005') = ARRAY['portal_access'],
  'ADR-009: a person whose portal access has not ended is not erased');
UPDATE company_memberships SET status = 'ended', ended_at = now() WHERE id = 'f4000000-0000-0000-0000-000000000006';
SELECT test_assert(cardinality(app.contact_erasure_blockers('f5000000-0000-0000-0000-000000000005')) = 0, 'once the portal access has ended, the erasure may run');
INSERT INTO invitations (id, company_id, email, role_id, contact_id, portal, invited_by, expires_at) VALUES
  ('f9000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'ekow@example.test',
   (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL), 'f5000000-0000-0000-0000-000000000005', 'tenant',
   'a4000000-0000-0000-0000-000000000001', now() + interval '7 days');
SELECT test_expect_error($$UPDATE invitations SET email = 'erased-f9000000-0000-0000-0000-000000000003@erased.invalid' WHERE id = 'f9000000-0000-0000-0000-000000000003'$$,
  '42501', 'outside an erasure the address cannot be replaced');
SELECT test_assert((SELECT (app.erase_contact('f5000000-0000-0000-0000-000000000005') ->> 'invitations')::int = 1),
  'ADR-009: the erasure reports the invitations it blanked');
SELECT test_assert(
  (SELECT revoked_at IS NOT NULL AND email = 'erased-f9000000-0000-0000-0000-000000000003@erased.invalid' FROM invitations WHERE id = 'f9000000-0000-0000-0000-000000000003'),
  'ADR-009: the erasure revokes the open invitation and replaces its address');

-- ------------------------------------------------- staff invitations keep their earlier rules
INSERT INTO invitations (id, company_id, email, role_id, token_hash, invited_by, expires_at) VALUES
  ('f9000000-0000-0000-0000-000000000010', 'a0000000-0000-0000-0000-000000000001', 'new.agent@example.test',
   (SELECT id FROM roles WHERE key = 'agent' AND company_id IS NULL), '\x0102'::bytea, 'a4000000-0000-0000-0000-000000000001', now() + interval '7 days');
SELECT test_assert((SELECT issued_at IS NULL AND membership_id IS NULL FROM invitations WHERE id = 'f9000000-0000-0000-0000-000000000010'),
  'a staff invitation is created with its token, as before L5 (no issue time, no membership link)');
SELECT test_expect_error($$INSERT INTO invitations (company_id, email, role_id, invited_by, expires_at) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'no.token@example.test', (SELECT id FROM roles WHERE key = 'agent' AND company_id IS NULL),
   'a4000000-0000-0000-0000-000000000001', now() + interval '7 days')$$,
  '23514', 'a staff invitation still needs its token');
UPDATE invitations SET accepted_at = now() WHERE id = 'f9000000-0000-0000-0000-000000000010';
SELECT test_assert((SELECT accepted_at IS NOT NULL FROM invitations WHERE id = 'f9000000-0000-0000-0000-000000000010'),
  'a staff invitation is accepted without a portal membership link');
SELECT test_expect_error($$UPDATE invitations SET portal = 'tenant' WHERE id = 'f9000000-0000-0000-0000-000000000010'$$,
  '42501', 'a staff invitation does not become a portal invitation');

ROLLBACK;
