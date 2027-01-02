-- =============================================================================
-- P9-0 review corrections (PR #59): one regression test per confirmed
-- finding, each written to fail against the code reviewed and pass after the
-- correction, plus the combined behaviour of the corrected rules. Runs in
-- company A as estatepro_app unless noted; rolled back. The race between a
-- payout approval and an invoice approval is in suite 32.
-- Actors: Ama (company owner, a4..01), Kwame (agent, a4..02), Esi
-- (accountant, a4..03), Adwoa (accountant, f4..01).
-- Yaw Boateng (landlord) owns Adenta Villa through an active GHS agreement
-- with no float; Kpone Electrical is a supplier.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;

-- ------------------------------------------------- fixtures (owner role)
INSERT INTO users (id, email, display_name) VALUES
  ('f1000000-0000-0000-0000-000000000001', 'adwoa@accrahomes.test', 'Adwoa Asante');
INSERT INTO company_memberships (id, company_id, user_id, role_id, membership_type, status) VALUES
  ('f4000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000001',
   (SELECT id FROM roles WHERE key = 'accountant' AND company_id IS NULL), 'staff', 'active');
INSERT INTO contacts (id, company_id, contact_type, display_name, organisation_name) VALUES
  ('f5000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'person', 'Yaw Boateng (landlord Adenta)', NULL),
  ('f5000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'organisation', 'Kpone Electrical Ltd', 'Kpone Electrical Ltd'),
  ('f5000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'person', 'Kofi Owusu (landlord Tema)', NULL),
  ('f5000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'person', 'Esi Ankrah (landlord Osu)', NULL);
INSERT INTO properties (id, company_id, reference, name, property_type_id, office_id, address_id, jurisdiction_code, timezone) VALUES
  ('f7000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'PRP-P9-R1', 'Adenta Villa',
   (SELECT id FROM property_types WHERE code = 'apartment_building' AND company_id IS NULL),
   'a3000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'GH', 'Africa/Accra'),
  ('f7000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'PRP-P9-R2', 'Tema Court',
   (SELECT id FROM property_types WHERE code = 'apartment_building' AND company_id IS NULL),
   'a3000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'GH', 'Africa/Accra'),
  ('f7000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'PRP-P9-R3', 'Osu House',
   (SELECT id FROM property_types WHERE code = 'apartment_building' AND company_id IS NULL),
   'a3000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'GH', 'Africa/Accra');
INSERT INTO management_agreements (id, company_id, reference, landlord_contact_id, property_id, service_level, status, currency_code,
                                   fee_basis, fee_percent, start_date, float_amount, expense_approval_limit) VALUES
  ('f9d00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'MGT-P9-R1', 'f5000000-0000-0000-0000-000000000001',
   'f7000000-0000-0000-0000-000000000001', 'fully_managed', 'active', 'GHS', 'percent_of_rent_collected', 10, '2026-01-01', 0, NULL),
  ('f9d00000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'MGT-P9-R2', 'f5000000-0000-0000-0000-000000000003',
   'f7000000-0000-0000-0000-000000000002', 'fully_managed', 'active', 'GHS', 'percent_of_rent_collected', 10, '2026-01-01', 0, NULL),
  ('f9d00000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'MGT-P9-R3', 'f5000000-0000-0000-0000-000000000004',
   'f7000000-0000-0000-0000-000000000003', 'fully_managed', 'active', 'GHS', 'percent_of_rent_collected', 10, '2026-01-01', 0, NULL);
INSERT INTO bank_accounts (id, company_id, name, account_purpose, country_code, currency_code) VALUES
  ('f9a00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Operating GHS (review)', 'operating', 'GH', 'GHS');
INSERT INTO contact_payment_accounts (id, company_id, contact_id, account_type, account_name, provider_name, country_code, currency_code,
                                      account_number_encrypted, last4, verified_at, verified_by, changed_at, changed_by) VALUES
  ('f9b00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000001', 'bank', 'Yaw Boateng', 'GCB', 'GH', 'GHS', '\x00', '7777', now() - interval '29 days', 'a4000000-0000-0000-0000-000000000001', now() - interval '30 days', 'a4000000-0000-0000-0000-000000000003'),
  ('f9b00000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000002', 'bank', 'Kpone Electrical', 'GCB', 'GH', 'GHS', '\x00', '8888', now() - interval '29 days', 'a4000000-0000-0000-0000-000000000001', now() - interval '30 days', 'a4000000-0000-0000-0000-000000000003'),
  ('f9b00000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000003', 'bank', 'Kofi Owusu', 'GCB', 'GH', 'GHS', '\x00', '9999', now() - interval '29 days', 'a4000000-0000-0000-0000-000000000001', now() - interval '30 days', 'a4000000-0000-0000-0000-000000000003');

SET LOCAL ROLE estatepro_app;
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true);
RESET ROLE;
CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('app.user_id', CASE p_user
    WHEN 'owner' THEN 'a1000000-0000-0000-0000-000000000001' WHEN 'agent' THEN 'a1000000-0000-0000-0000-000000000002'
    WHEN 'accountant' THEN 'a1000000-0000-0000-0000-000000000003' WHEN 'adwoa' THEN 'f1000000-0000-0000-0000-000000000001' END, true)::void
$$;
SET LOCAL ROLE estatepro_app;
-- Builds and completes a posting from JSON lines [{a, c, b, dr|cr}].
RESET ROLE;
CREATE FUNCTION pg_temp.post(p_id uuid, p_date date, p_source text, p_lines jsonb, p_source_id uuid DEFAULT NULL,
                             p_rule text DEFAULT 'test.rule') RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE
  l jsonb;
BEGIN
  INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
  VALUES (p_id, app.current_company_id(), p_date, 'GHS', p_source, coalesce(p_source_id, p_id), p_rule, 'Test ' || p_source);
  FOR l IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, contact_id, bank_account_id, entry_date,
                                currency_code, debit, credit, description)
    SELECT app.current_company_id(), p_id, a.code, a.ledger_type, (l ->> 'c')::uuid, (l ->> 'b')::uuid, p_date, 'GHS',
           coalesce((l ->> 'dr')::numeric, 0), coalesce((l ->> 'cr')::numeric, 0), 'Test line'
      FROM ledger_accounts a WHERE a.code = l ->> 'a';
  END LOOP;
  UPDATE postings SET status = 'posted' WHERE id = p_id;
  RETURN p_id;
END
$$;
SET LOCAL ROLE estatepro_app;
RESET ROLE;
CREATE FUNCTION pg_temp.available() RETURNS numeric LANGUAGE sql AS $$
  SELECT app.landlord_available_funds('a0000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000001', 'GHS')
$$;
SET LOCAL ROLE estatepro_app;
RESET ROLE;
CREATE FUNCTION pg_temp.last_audit(p_action text, p_entity uuid) RETURNS audit_logs LANGUAGE sql AS $$
  SELECT * FROM audit_logs WHERE action = p_action AND entity_id = p_entity ORDER BY entry_no DESC LIMIT 1
$$;
SET LOCAL ROLE estatepro_app;

SELECT pg_temp.act('owner');
-- Yaw's March rent: 1,000 into the client GHS account.
SELECT pg_temp.post('f9c00000-0000-0000-0000-000000000001', '2026-03-02', 'payment',
  '[{"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "dr": 1000},
    {"a": "landlord_ledger", "c": "f5000000-0000-0000-0000-000000000001", "cr": 1000}]');

-- ================================================= finding 1: approval separation
INSERT INTO supplier_invoices (id, company_id, supplier_contact_id, invoice_number, invoice_date, currency_code, amount, tax_amount,
                               chargeable_to, created_by) VALUES
  ('f9400000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000002', 'KE-1',
   '2026-03-03', 'GHS', 100, 0, 'agency', 'a4000000-0000-0000-0000-000000000001');
SELECT test_expect_error($$UPDATE supplier_invoices SET created_by = 'a4000000-0000-0000-0000-000000000003', status = 'approved',
                                 approved_by = 'a4000000-0000-0000-0000-000000000001' WHERE id = 'f9400000-0000-0000-0000-000000000001'$$,
  '42501', 'finding 1: the member who entered an invoice cannot approve it by naming another entrant in the same statement');
SELECT test_expect_error($$UPDATE supplier_invoices SET created_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9400000-0000-0000-0000-000000000001'$$,
  '42501', 'finding 1: who entered a received invoice never changes (so a later approval cannot exploit it)');
SELECT pg_temp.act('accountant');
UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9400000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT status = 'approved' AND created_by = 'a4000000-0000-0000-0000-000000000001'
                      FROM supplier_invoices WHERE id = 'f9400000-0000-0000-0000-000000000001'),
  'finding 1: a second member still approves the invoice, and the entrant stays on record');

SELECT pg_temp.act('owner');
INSERT INTO deals (id, company_id, reference, deal_type, stage_id, listing_id, unit_id, primary_contact_id, office_id,
                   owner_membership_id, currency_code, expected_value)
VALUES ('f9210000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'DEA-P9-R1', 'sale',
        (SELECT id FROM pipeline_stages WHERE company_id IS NULL AND deal_type = 'sale' AND code = 'viewing'),
        'a9000000-0000-0000-0000-000000000002', 'a8000000-0000-0000-0000-000000000002',
        'a5000000-0000-0000-0000-000000000003', 'a3000000-0000-0000-0000-000000000001',
        'a4000000-0000-0000-0000-000000000002', 'GHS', 450000);
INSERT INTO commissions (id, company_id, deal_id, membership_id, currency_code, basis_amount, split_percent, amount, calculation, created_by) VALUES
  ('f9200000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'f9210000-0000-0000-0000-000000000001',
   'a4000000-0000-0000-0000-000000000002', 'GHS', 22500, 100, 5625, '{}', 'a4000000-0000-0000-0000-000000000001');
SELECT test_expect_error($$UPDATE commissions SET created_by = 'a4000000-0000-0000-0000-000000000003', status = 'approved',
                                 approved_by = 'a4000000-0000-0000-0000-000000000001' WHERE id = 'f9200000-0000-0000-0000-000000000001'$$,
  '42501', 'finding 1: the member who recorded a commission cannot approve it by naming another recorder in the same statement');
SELECT test_expect_error($$UPDATE commissions SET created_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9200000-0000-0000-0000-000000000001'$$,
  '42501', 'finding 1: who recorded a pending commission never changes');
SELECT pg_temp.act('accountant');
UPDATE commissions SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9200000-0000-0000-0000-000000000001';
UPDATE commissions SET status = 'payable' WHERE id = 'f9200000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT status = 'payable' FROM commissions WHERE id = 'f9200000-0000-0000-0000-000000000001'),
  'finding 1: a second member still approves the commission');

-- ================================================= finding 2: payout posting integrity
SELECT pg_temp.act('owner');
INSERT INTO payouts (id, company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by) VALUES
  ('f9600000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'PAY-P9-R1', 'f5000000-0000-0000-0000-000000000001', 'landlord',
   'aa000000-0000-0000-0000-000000000001', 'f9b00000-0000-0000-0000-000000000001', 'GHS', 400, 'a4000000-0000-0000-0000-000000000001');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by, posting_id)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-RX', 'f5000000-0000-0000-0000-000000000001', 'landlord', 'aa000000-0000-0000-0000-000000000001',
          'f9b00000-0000-0000-0000-000000000001', 'GHS', 10, 'a4000000-0000-0000-0000-000000000001', 'f9c00000-0000-0000-0000-000000000001')$$,
  '23514', 'finding 2: a payout is never requested with a posting already named');
SELECT pg_temp.act('accountant');
UPDATE payouts SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9600000-0000-0000-0000-000000000001';
UPDATE payouts SET status = 'paid', paid_on = '2026-03-04', bank_reference = 'GCB-R1' WHERE id = 'f9600000-0000-0000-0000-000000000001';
SELECT test_assert(pg_temp.available() = 600, 'finding 2: a paid payout not yet posted is still reserved (1,000 − 400)');
SELECT pg_temp.act('owner');
SELECT pg_temp.post('f9c00000-0000-0000-0000-000000000002', '2026-03-04', 'bank_line', '[{"a": "suspense", "dr": 5}, {"a": "agency_income", "cr": 5}]');
SELECT test_expect_error($$UPDATE payouts SET posting_id = 'f9c00000-0000-0000-0000-000000000002' WHERE id = 'f9600000-0000-0000-0000-000000000001'$$,
  '23514', 'finding 2: an unrelated completed posting cannot release a payout''s reservation');
SAVEPOINT wrong_party;
-- A posting of this payout that takes the money out of the bank but debits
-- suspense instead of Yaw's ledger (any rule code) leaves the 400 on his
-- ledger: it must not release the reservation, nor be accepted as its posting.
SELECT pg_temp.post('f9c00000-0000-0000-0000-000000000006', '2026-03-04', 'payout',
  '[{"a": "suspense", "dr": 400},
    {"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "cr": 400}]', 'f9600000-0000-0000-0000-000000000001', 'test.payout.other');
SELECT test_assert(pg_temp.available() = 600,
  'finding 2: a payout posting that does not debit the payee''s ledger does not release the reservation (still 600, not 1,000)');
SELECT test_expect_error($$UPDATE payouts SET posting_id = 'f9c00000-0000-0000-0000-000000000006' WHERE id = 'f9600000-0000-0000-0000-000000000001'$$,
  '23514', 'finding 2: a posting with the right bank entry but the wrong party entry is not the payout''s posting');
ROLLBACK TO SAVEPOINT wrong_party;
SAVEPOINT wrong_amount;
SELECT pg_temp.post('f9c00000-0000-0000-0000-000000000003', '2026-03-04', 'payout',
  '[{"a": "landlord_ledger", "c": "f5000000-0000-0000-0000-000000000001", "dr": 300},
    {"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "cr": 300}]', 'f9600000-0000-0000-0000-000000000001', 'test.payout');
SELECT test_expect_error($$UPDATE payouts SET posting_id = 'f9c00000-0000-0000-0000-000000000003' WHERE id = 'f9600000-0000-0000-0000-000000000001'$$,
  '23514', 'finding 2: a posting of this payout for another amount (300, not 400) is not its posting');
ROLLBACK TO SAVEPOINT wrong_amount;
SELECT pg_temp.post('f9c00000-0000-0000-0000-000000000004', '2026-03-04', 'payout',
  '[{"a": "landlord_ledger", "c": "f5000000-0000-0000-0000-000000000001", "dr": 400},
    {"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "cr": 400}]', 'f9600000-0000-0000-0000-000000000001', 'test.payout');
SELECT test_expect_error($$SELECT pg_temp.post('f9c00000-0000-0000-0000-000000000005', '2026-03-04', 'payout',
  '[{"a": "landlord_ledger", "c": "f5000000-0000-0000-0000-000000000001", "dr": 400},
    {"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "cr": 400}]', 'f9600000-0000-0000-0000-000000000001', 'test.payout')$$,
  '23505', 'duplicate events: a payout is posted once');
UPDATE payouts SET posting_id = 'f9c00000-0000-0000-0000-000000000004' WHERE id = 'f9600000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT posting_id = 'f9c00000-0000-0000-0000-000000000004' FROM payouts WHERE id = 'f9600000-0000-0000-0000-000000000001')
  AND pg_temp.available() = 600,
  'finding 2: the payout names its own posting (source, currency, 400 out of its account); the money left the ledger once (600)');
SELECT test_expect_error($$UPDATE payouts SET posting_id = 'f9c00000-0000-0000-0000-000000000002' WHERE id = 'f9600000-0000-0000-0000-000000000001'$$,
  '23514', 'finding 2: a payout''s posting, once named, is fixed');

-- ================================================= finding 8: audit completeness
INSERT INTO payouts (id, company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by) VALUES
  ('f9600000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'PAY-P9-R2', 'f5000000-0000-0000-0000-000000000001', 'landlord',
   'aa000000-0000-0000-0000-000000000001', 'f9b00000-0000-0000-0000-000000000001', 'GHS', 50, 'a4000000-0000-0000-0000-000000000001');
SELECT pg_temp.act('accountant');
UPDATE payouts SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9600000-0000-0000-0000-000000000002';
UPDATE payouts SET status = 'sent' WHERE id = 'f9600000-0000-0000-0000-000000000002';
UPDATE payouts SET status = 'failed', failure_reason = 'Account closed by the receiving bank' WHERE id = 'f9600000-0000-0000-0000-000000000002';
SELECT test_assert((pg_temp.last_audit('payout.failed', 'f9600000-0000-0000-0000-000000000002')).changes ->> 'reason' = 'Account closed by the receiving bank',
  'finding 8: a failed payout''s audit record keeps its failure reason (a JSON null cancellation_reason no longer hides it)');
SELECT test_assert((SELECT changes ->> 'from' = 'sent' AND changes ->> 'to' = 'failed' AND changes ->> 'amount' = '50.0000'
                      FROM pg_temp.last_audit('payout.failed', 'f9600000-0000-0000-0000-000000000002')),
  'finding 8: the audit record keeps the state transition and amount');
SELECT test_assert(pg_temp.available() = 600, 'a failed payout no longer holds funds');

-- ================================================= finding 3: invoice approval and available funds (P90-D16)
SELECT pg_temp.act('owner');
INSERT INTO payouts (id, company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by) VALUES
  ('f9600000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'PAY-P9-R3', 'f5000000-0000-0000-0000-000000000001', 'landlord',
   'aa000000-0000-0000-0000-000000000001', 'f9b00000-0000-0000-0000-000000000001', 'GHS', 500, 'a4000000-0000-0000-0000-000000000001');
INSERT INTO supplier_invoices (id, company_id, supplier_contact_id, invoice_number, invoice_date, currency_code, amount, tax_amount,
                               chargeable_to, property_id, created_by) VALUES
  ('f9400000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000002', 'KE-2',
   '2026-03-05', 'GHS', 250, 50, 'landlord', 'f7000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001'),
  ('f9400000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000002', 'KE-3',
   '2026-03-05', 'GHS', 100, 0, 'landlord', 'f7000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001'),
  ('f9400000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000002', 'KE-4',
   '2026-03-05', 'USD', 10, 0, 'landlord', 'f7000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001');
SELECT pg_temp.act('accountant');
UPDATE payouts SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9600000-0000-0000-0000-000000000003';
SELECT test_expect_error($$UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9400000-0000-0000-0000-000000000002'$$,
  '23514', 'finding 3: an invoice of 300 is not approved when 500 of Yaw''s 600 is committed to an approved payout');
UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9400000-0000-0000-0000-000000000003';
SELECT test_assert((SELECT status = 'approved' FROM supplier_invoices WHERE id = 'f9400000-0000-0000-0000-000000000003') AND pg_temp.available() = 0,
  'finding 3: an invoice the uncommitted funds cover (100) is approved and reserved: nothing is left for payouts');
SELECT test_expect_error($$UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9400000-0000-0000-0000-000000000004'$$,
  '23514', 'multi-currency: a USD invoice is never approved against GHS funds');
SELECT pg_temp.act('owner');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-RX', 'f5000000-0000-0000-0000-000000000001', 'landlord', 'aa000000-0000-0000-0000-000000000001',
          'f9b00000-0000-0000-0000-000000000001', 'GHS', 0.01, 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'finding 3: money committed to the approved invoice and payout is not requested again');

-- Agency advance: second-person approval, its purpose, beneficiary, amount and recovery.
SELECT test_expect_error($$INSERT INTO supplier_invoices (company_id, supplier_contact_id, invoice_number, invoice_date, currency_code, amount, chargeable_to,
                                                          property_id, created_by, advance_amount, advance_reason, advance_recovery,
                                                          advance_landlord_contact_id, advance_approved_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000002', 'KE-X', '2026-03-05', 'GHS', 10, 'landlord',
          'f7000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001', 10, 'x', 'x',
          'f5000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000003')$$,
  '23514', 'P90-D16: an advance is never entered with the invoice');
SELECT test_expect_error($$UPDATE supplier_invoices SET advance_amount = 300, advance_reason = 'Urgent rewiring', advance_recovery = 'From May rent',
                                 advance_landlord_contact_id = 'f5000000-0000-0000-0000-000000000001', advance_approved_by = 'a4000000-0000-0000-0000-000000000001'
                           WHERE id = 'f9400000-0000-0000-0000-000000000002'$$,
  '23514', 'P90-D16: the member who entered the invoice cannot approve an advance for it');
SELECT pg_temp.act('agent');
SELECT test_expect_error($$UPDATE supplier_invoices SET advance_amount = 300, advance_reason = 'Urgent rewiring', advance_recovery = 'From May rent',
                                 advance_landlord_contact_id = 'f5000000-0000-0000-0000-000000000001', advance_approved_by = 'a4000000-0000-0000-0000-000000000002'
                           WHERE id = 'f9400000-0000-0000-0000-000000000002'$$,
  '42501', 'P90-D16: an advance is approved only by a member with payout.approve');
SELECT pg_temp.act('adwoa');
SELECT test_expect_error($$UPDATE supplier_invoices SET advance_amount = 300, advance_reason = 'Urgent rewiring',
                                 advance_landlord_contact_id = 'f5000000-0000-0000-0000-000000000001', advance_approved_by = 'f4000000-0000-0000-0000-000000000001'
                           WHERE id = 'f9400000-0000-0000-0000-000000000002'$$,
  '23514', 'P90-D16: an advance records how it is to be recovered');
SELECT test_expect_error($$UPDATE supplier_invoices SET advance_amount = 300, advance_reason = 'Urgent rewiring', advance_recovery = 'From May rent',
                                 advance_landlord_contact_id = 'a5000000-0000-0000-0000-000000000001', advance_approved_by = 'f4000000-0000-0000-0000-000000000001'
                           WHERE id = 'f9400000-0000-0000-0000-000000000002'$$,
  '23514', 'P90-D16: an advance benefits the landlord whose agreement covers the property');
SELECT test_expect_error($$UPDATE supplier_invoices SET advance_amount = 10, advance_reason = 'x', advance_recovery = 'x',
                                 advance_landlord_contact_id = 'f5000000-0000-0000-0000-000000000001', advance_approved_by = 'f4000000-0000-0000-0000-000000000001'
                           WHERE id = 'f9400000-0000-0000-0000-000000000004'$$,
  '23514', 'multi-currency: no advance against a GHS agreement for a USD invoice');
SAVEPOINT short_advance;
UPDATE supplier_invoices SET advance_amount = 200, advance_reason = 'Urgent rewiring', advance_recovery = 'From May rent',
       advance_landlord_contact_id = 'f5000000-0000-0000-0000-000000000001', advance_approved_by = 'f4000000-0000-0000-0000-000000000001'
 WHERE id = 'f9400000-0000-0000-0000-000000000002';
SELECT pg_temp.act('accountant');
SELECT test_expect_error($$UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9400000-0000-0000-0000-000000000002'$$,
  '23514', 'P90-D16: an advance of 200 does not cover a shortfall of 300');
ROLLBACK TO SAVEPOINT short_advance;
SELECT pg_temp.act('adwoa');
UPDATE supplier_invoices SET advance_amount = 300, advance_reason = 'Urgent rewiring after a fault', advance_recovery = 'From the May rent receipt',
       advance_landlord_contact_id = 'f5000000-0000-0000-0000-000000000001', advance_approved_by = 'f4000000-0000-0000-0000-000000000001'
 WHERE id = 'f9400000-0000-0000-0000-000000000002';
SELECT test_assert((SELECT action = 'supplier_invoice.advance_approved' AND actor_membership_id = 'f4000000-0000-0000-0000-000000000001'
                           AND changes ->> 'amount' = '300.0000' AND changes ->> 'reason' = 'Urgent rewiring after a fault'
                           AND changes ->> 'recovery' = 'From the May rent receipt' AND changes ->> 'beneficiary' = 'f5000000-0000-0000-0000-000000000001'
                      FROM pg_temp.last_audit('supplier_invoice.advance_approved', 'f9400000-0000-0000-0000-000000000002')),
  'P90-D16: the advance is audited with who approved it, its amount, purpose, beneficiary and recovery');
SELECT test_expect_error($$UPDATE supplier_invoices SET status = 'approved', approved_by = 'f4000000-0000-0000-0000-000000000001' WHERE id = 'f9400000-0000-0000-0000-000000000002'$$,
  '23514', 'P90-D16: the member who approved the advance does not also approve the invoice');
SELECT test_expect_error($$UPDATE supplier_invoices SET advance_amount = 250 WHERE id = 'f9400000-0000-0000-0000-000000000002'$$,
  '42501', 'P90-D16: an approved advance is fixed');
SELECT pg_temp.act('owner');
SELECT test_expect_error($$UPDATE supplier_invoices SET amount = 260 WHERE id = 'f9400000-0000-0000-0000-000000000002'$$,
  '42501', 'P90-D16: an invoice with an approved advance keeps its terms');
SELECT pg_temp.act('accountant');
UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9400000-0000-0000-0000-000000000002';
SELECT test_assert((SELECT status = 'approved' FROM supplier_invoices WHERE id = 'f9400000-0000-0000-0000-000000000002') AND pg_temp.available() = -300,
  'P90-D16: with the advance, a third member approves the invoice; the landlord''s funds show the 300 to recover');
SELECT test_expect_error($$UPDATE supplier_invoices SET advance_amount = 1, advance_reason = 'x', advance_recovery = 'x',
                                 advance_landlord_contact_id = 'f5000000-0000-0000-0000-000000000001', advance_approved_by = 'f4000000-0000-0000-0000-000000000001'
                           WHERE id = 'f9400000-0000-0000-0000-000000000003'$$,
  '23514', 'P90-D16: no advance is added to an approved invoice');
SELECT pg_temp.act('owner');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by, supplier_invoice_id)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-RX', 'f5000000-0000-0000-0000-000000000002', 'supplier', 'aa000000-0000-0000-0000-000000000001',
          'f9b00000-0000-0000-0000-000000000002', 'GHS', 300, 'a4000000-0000-0000-0000-000000000001', 'f9400000-0000-0000-0000-000000000002')$$,
  '23514', 'P90-D16/P9-D3: client money never pays the advanced part (other landlords'' money is not used)');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-RX', 'f5000000-0000-0000-0000-000000000001', 'landlord', 'aa000000-0000-0000-0000-000000000001',
          'f9b00000-0000-0000-0000-000000000001', 'GHS', 0.01, 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'P90-D16: nothing is paid to the landlord while an advance is unrecovered');
SELECT test_expect_error($$UPDATE audit_logs SET changes = '{}' WHERE action = 'supplier_invoice.advance_approved'$$,
  '42501', 'audit immutability: the advance''s audit record cannot be edited');

-- Cross-company: company B's owner neither sees nor approves company A's invoice.
SELECT set_config('app.company_id', 'b0000000-0000-0000-0000-000000000001', true),
       set_config('app.user_id', 'b1000000-0000-0000-0000-000000000001', true);
SELECT test_assert((SELECT count(*) = 0 FROM supplier_invoices WHERE id = 'f9400000-0000-0000-0000-000000000004'),
  'cross-company: another company does not see the invoice');
WITH u AS (UPDATE supplier_invoices SET status = 'void' WHERE id = 'f9400000-0000-0000-0000-000000000004' RETURNING 1)
SELECT test_assert((SELECT count(*) = 0 FROM u), 'cross-company: another company cannot change the invoice');
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true);
SELECT pg_temp.act('owner');
SELECT test_assert((SELECT status = 'received' FROM supplier_invoices WHERE id = 'f9400000-0000-0000-0000-000000000004'),
  'cross-company: the invoice is unchanged');

-- ================================================= re-review of 593f3b7: advance amount, landlord, payout landlord, reversal boundary
-- Kofi (Tema Court) and Esi (Osu House) each hold 1,000.
SELECT pg_temp.act('owner');
SELECT pg_temp.post('f9c00000-0000-0000-0000-000000000010', '2026-03-06', 'payment',
  '[{"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "dr": 1000},
    {"a": "landlord_ledger", "c": "f5000000-0000-0000-0000-000000000003", "cr": 1000}]');
SELECT pg_temp.post('f9c00000-0000-0000-0000-000000000011', '2026-03-06', 'payment',
  '[{"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "dr": 1000},
    {"a": "landlord_ledger", "c": "f5000000-0000-0000-0000-000000000004", "cr": 1000}]');
INSERT INTO supplier_invoices (id, company_id, supplier_contact_id, invoice_number, invoice_date, currency_code, amount, tax_amount,
                               chargeable_to, property_id, created_by) VALUES
  ('f9400000-0000-0000-0000-000000000020', 'a0000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000002', 'KE-20',
   '2026-03-06', 'GHS', 1500, 0, 'landlord', 'f7000000-0000-0000-0000-000000000002', 'a4000000-0000-0000-0000-000000000001'),
  ('f9400000-0000-0000-0000-000000000021', 'a0000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000002', 'KE-21',
   '2026-03-06', 'GHS', 10, 0, 'landlord', 'a7000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001'),
  ('f9400000-0000-0000-0000-000000000022', 'a0000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000002', 'KE-22',
   '2026-03-06', 'GHS', 300, 0, 'landlord', 'f7000000-0000-0000-0000-000000000002', 'a4000000-0000-0000-0000-000000000001'),
  ('f9400000-0000-0000-0000-000000000023', 'a0000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000002', 'KE-23',
   '2026-03-06', 'GHS', 600, 0, 'landlord', 'f7000000-0000-0000-0000-000000000002', 'a4000000-0000-0000-0000-000000000001');
SELECT pg_temp.act('adwoa');
SELECT test_expect_error($$UPDATE supplier_invoices SET advance_reason = 'Burst main', advance_recovery = 'From April rent',
                                 advance_landlord_contact_id = 'f5000000-0000-0000-0000-000000000003', advance_approved_by = 'f4000000-0000-0000-0000-000000000001'
                           WHERE id = 'f9400000-0000-0000-0000-000000000020'$$,
  '23514', 'P90-D16: an advance is never approved without an amount');
SELECT pg_temp.act('accountant');
SELECT test_expect_error($$UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9400000-0000-0000-0000-000000000020'$$,
  '23514', 'P90-D16: the 1,500 invoice is still refused against Kofi''s 1,000 without a quantified advance');
SELECT test_expect_error($$UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9400000-0000-0000-0000-000000000021'$$,
  '23514', 'P90-D16: an invoice charged to the landlord of a property with no active agreement is not approved');

-- A supplier payout for Kofi's invoice is paid only from Kofi's ledger.
UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9400000-0000-0000-0000-000000000022';
SELECT pg_temp.act('owner');
INSERT INTO payouts (id, company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by, supplier_invoice_id) VALUES
  ('f9600000-0000-0000-0000-000000000022', 'a0000000-0000-0000-0000-000000000001', 'PAY-P9-R22', 'f5000000-0000-0000-0000-000000000002', 'supplier',
   'aa000000-0000-0000-0000-000000000001', 'f9b00000-0000-0000-0000-000000000002', 'GHS', 300, 'a4000000-0000-0000-0000-000000000001',
   'f9400000-0000-0000-0000-000000000022');
SELECT pg_temp.act('accountant');
UPDATE payouts SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9600000-0000-0000-0000-000000000022';
UPDATE payouts SET status = 'paid', paid_on = '2026-03-07', bank_reference = 'GCB-R22' WHERE id = 'f9600000-0000-0000-0000-000000000022';
SELECT pg_temp.act('owner');
SELECT test_expect_error($$SELECT pg_temp.post('f9c00000-0000-0000-0000-000000000012', '2026-03-07', 'payout',
  '[{"a": "landlord_ledger", "c": "f5000000-0000-0000-0000-000000000004", "dr": 300},
    {"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "cr": 300}]', 'f9600000-0000-0000-0000-000000000022', 'test.payout')$$,
  '23514', 'client money: a supplier payout for Kofi''s invoice is never completed against Esi''s funded ledger');
SELECT pg_temp.post('f9c00000-0000-0000-0000-000000000013', '2026-03-07', 'payout',
  '[{"a": "landlord_ledger", "c": "f5000000-0000-0000-0000-000000000003", "dr": 300},
    {"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "cr": 300}]', 'f9600000-0000-0000-0000-000000000022', 'test.payout');
SAVEPOINT agreement_ended;
UPDATE management_agreements SET status = 'ended', end_date = '2026-03-07' WHERE id = 'f9d00000-0000-0000-0000-000000000002';
UPDATE payouts SET posting_id = 'f9c00000-0000-0000-0000-000000000013' WHERE id = 'f9600000-0000-0000-0000-000000000022';
SELECT test_assert((SELECT posting_id = 'f9c00000-0000-0000-0000-000000000013' FROM payouts WHERE id = 'f9600000-0000-0000-0000-000000000022'),
  'client money: a completed payout posting is still linked after the landlord''s agreement has ended');
ROLLBACK TO SAVEPOINT agreement_ended;
UPDATE payouts SET posting_id = 'f9c00000-0000-0000-0000-000000000013' WHERE id = 'f9600000-0000-0000-0000-000000000022';
SELECT test_assert((SELECT posting_id = 'f9c00000-0000-0000-0000-000000000013' FROM payouts WHERE id = 'f9600000-0000-0000-0000-000000000022')
                   AND app.party_balance('a0000000-0000-0000-0000-000000000001', 'landlord', 'f5000000-0000-0000-0000-000000000004', 'GHS') = 1000,
  'client money: the posting that debits Kofi is completed and linked; Esi''s 1,000 is untouched');

-- Reversal boundary: a reversal still open counts in the balance and also restores the payout's reservation.
SELECT pg_temp.act('owner');
INSERT INTO payouts (id, company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by) VALUES
  ('f9600000-0000-0000-0000-000000000023', 'a0000000-0000-0000-0000-000000000001', 'PAY-P9-R23', 'f5000000-0000-0000-0000-000000000003', 'landlord',
   'aa000000-0000-0000-0000-000000000001', 'f9b00000-0000-0000-0000-000000000003', 'GHS', 400, 'a4000000-0000-0000-0000-000000000001');
SELECT pg_temp.act('accountant');
UPDATE payouts SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9600000-0000-0000-0000-000000000023';
UPDATE payouts SET status = 'paid', paid_on = '2026-03-08', bank_reference = 'GCB-R23' WHERE id = 'f9600000-0000-0000-0000-000000000023';
SELECT pg_temp.act('owner');
SELECT pg_temp.post('f9c00000-0000-0000-0000-000000000014', '2026-03-08', 'payout',
  '[{"a": "landlord_ledger", "c": "f5000000-0000-0000-0000-000000000003", "dr": 400},
    {"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "cr": 400}]', 'f9600000-0000-0000-0000-000000000023', 'test.payout');
UPDATE payouts SET posting_id = 'f9c00000-0000-0000-0000-000000000014' WHERE id = 'f9600000-0000-0000-0000-000000000023';
SELECT test_assert(app.landlord_available_funds('a0000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000003', 'GHS') = 300,
  'reversal boundary: Kofi has 300 after the 300 invoice and the 400 payout are posted');
INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description, reversal_of_id, created_by)
VALUES ('f9c00000-0000-0000-0000-000000000015', 'a0000000-0000-0000-0000-000000000001', '2026-03-09', 'GHS', 'reversal',
        'f9c00000-0000-0000-0000-000000000014', 'test.reversal', 'Payout returned', 'f9c00000-0000-0000-0000-000000000014',
        'a4000000-0000-0000-0000-000000000001');
INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, contact_id, bank_account_id, entry_date, currency_code, debit, credit, description)
SELECT company_id, 'f9c00000-0000-0000-0000-000000000015', account_code, ledger_type, contact_id, bank_account_id, '2026-03-09', currency_code, credit, debit, 'Returned'
  FROM ledger_entries WHERE posting_id = 'f9c00000-0000-0000-0000-000000000014';
SELECT test_assert(app.landlord_available_funds('a0000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000003', 'GHS') = 300,
  'reversal boundary: with the reversal entered, the 400 is back on Kofi''s ledger and back under the payout''s reservation');
SELECT pg_temp.act('accountant');
SELECT test_expect_error($$UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9400000-0000-0000-0000-000000000023'$$,
  '23514', 'reversal boundary: a 600 invoice is refused before the reversal completes, as it is after');
SELECT pg_temp.act('owner');
UPDATE postings SET status = 'posted' WHERE id = 'f9c00000-0000-0000-0000-000000000015';
SELECT test_assert(app.landlord_available_funds('a0000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000003', 'GHS') = 300
                   AND (SELECT status = 'reversed' FROM postings WHERE id = 'f9c00000-0000-0000-0000-000000000014'),
  'reversal boundary: once the reversal completes the figure is the same 300');

-- An agency advance on a posting with no recorded preparer: the approver could be its author.
INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
VALUES ('f9c00000-0000-0000-0000-000000000016', 'a0000000-0000-0000-0000-000000000001', '2026-03-10', 'GHS', 'bank_line',
        'f9c00000-0000-0000-0000-000000000016', 'test.rule', 'No preparer recorded');
INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, contact_id, entry_date, currency_code, debit, credit, description)
SELECT 'a0000000-0000-0000-0000-000000000001', 'f9c00000-0000-0000-0000-000000000016', a.code, a.ledger_type,
       CASE WHEN a.code = 'landlord_ledger' THEN 'f5000000-0000-0000-0000-000000000003'::uuid END, '2026-03-10', 'GHS',
       CASE WHEN a.code = 'landlord_ledger' THEN 800 ELSE 0 END, CASE WHEN a.code = 'suspense' THEN 800 ELSE 0 END, 'Test line'
  FROM ledger_accounts a WHERE a.code IN ('landlord_ledger', 'suspense');
SELECT pg_temp.act('accountant');
SELECT test_expect_error($$UPDATE postings SET advance_approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'f9c00000-0000-0000-0000-000000000016'$$,
  '23514', 'P90-D16: no agency advance on a posting without a recorded preparer (the approver could be its author)');
SELECT test_expect_error($$UPDATE postings SET status = 'posted' WHERE id = 'f9c00000-0000-0000-0000-000000000016'$$,
  '23514', 'P90-D16: without an advance, the posting cannot take Kofi below zero');
SELECT pg_temp.act('owner');

-- ================================================= finding 4: reversal integrity
INSERT INTO finance_transactions (id, company_id, reference, txn_type, direction, txn_date, currency_code, amount, bank_account_id,
                                  description, status, posted_at) VALUES
  ('f9f00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'FT-P9-R1', 'agency_expense', 'out', '2026-03-05',
   'GHS', 600, 'f9a00000-0000-0000-0000-000000000001', 'Office repairs', 'posted', now());
INSERT INTO finance_transactions (id, company_id, reference, txn_type, direction, txn_date, currency_code, amount, bank_account_id,
                                  description, status, reversal_of_id) VALUES
  ('f9f00000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'FT-P9-R2', 'agency_expense', 'in', '2026-03-06',
   'GHS', 600, 'f9a00000-0000-0000-0000-000000000001', 'Reversal of office repairs', 'draft', 'f9f00000-0000-0000-0000-000000000001');
SELECT test_expect_error($$UPDATE finance_transactions SET amount = 1, status = 'posted', posted_at = now() WHERE id = 'f9f00000-0000-0000-0000-000000000002'$$,
  '23514', 'finding 4: a draft reversal cannot be posted for another amount (1, not 600)');
SELECT test_expect_error($$UPDATE finance_transactions SET amount = 1 WHERE id = 'f9f00000-0000-0000-0000-000000000002'$$,
  '23514', 'finding 4: a draft reversal keeps mirroring its original while edited');
SELECT test_expect_error($$UPDATE finance_transactions SET direction = 'out' WHERE id = 'f9f00000-0000-0000-0000-000000000002'$$,
  '23514', 'finding 4: a draft reversal keeps the opposite direction');
SELECT test_expect_error($$UPDATE finance_transactions SET currency_code = 'USD' WHERE id = 'f9f00000-0000-0000-0000-000000000002'$$,
  '23514', 'finding 4: a draft reversal keeps the original''s currency');
SELECT test_expect_error($$UPDATE finance_transactions SET status = 'reversed', reversed_at = now() WHERE id = 'f9f00000-0000-0000-0000-000000000001'$$,
  '23514', 'finding 4: the original is not marked reversed while its reversal is a draft');
UPDATE finance_transactions SET description = 'Reversal of office repairs (duplicate entry)' WHERE id = 'f9f00000-0000-0000-0000-000000000002';
UPDATE finance_transactions SET status = 'posted', posted_at = now() WHERE id = 'f9f00000-0000-0000-0000-000000000002';
UPDATE finance_transactions SET status = 'reversed', reversed_at = now() WHERE id = 'f9f00000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT status = 'reversed' AND amount = 600 FROM finance_transactions WHERE id = 'f9f00000-0000-0000-0000-000000000001'),
  'finding 4: a mirroring reversal is posted and the original marked reversed');

-- ================================================= findings 6 and 7: commission payment date
SELECT pg_temp.act('accountant');
INSERT INTO financial_periods (company_id, period_start, period_end, status, locked_by, locked_at)
VALUES ('a0000000-0000-0000-0000-000000000001', '2026-03-01', '2026-03-31', 'locked', 'a4000000-0000-0000-0000-000000000003', now());
-- The database session runs in another time zone than the agency (Accra, UTC+0).
SET LOCAL TIME ZONE 'Pacific/Auckland';
SELECT test_expect_error($$UPDATE commissions SET status = 'paid', paid_at = '2026-03-31 23:30+00', payroll_reference = 'PR-0331'
                           WHERE id = 'f9200000-0000-0000-0000-000000000001'$$,
  '42501', 'finding 7: paid at 23:30 on 31 March in Accra is in March (locked), although it is 1 April in the session''s zone');
-- The agency moves to a zone with daylight saving (London: BST from 29 March 2026).
RESET ROLE;
UPDATE companies SET default_timezone = 'Europe/London' WHERE id = 'a0000000-0000-0000-0000-000000000001';
SET LOCAL ROLE estatepro_app;
SELECT test_expect_error($$UPDATE commissions SET status = 'paid', paid_at = '2026-03-31 22:30+00', payroll_reference = 'PR-0331'
                           WHERE id = 'f9200000-0000-0000-0000-000000000001'$$,
  '42501', 'finding 7: 22:30 UTC on 31 March is 23:30 BST, still March in London (locked)');
UPDATE commissions SET status = 'paid', paid_at = '2026-03-31 23:30+00', payroll_reference = 'PR-0401' WHERE id = 'f9200000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT status = 'paid' FROM commissions WHERE id = 'f9200000-0000-0000-0000-000000000001'),
  'finding 7: 23:30 UTC on 31 March is 00:30 BST on 1 April in London (open), so it is paid');
SELECT test_expect_error($$UPDATE commissions SET paid_at = '2026-04-15 12:00+00' WHERE id = 'f9200000-0000-0000-0000-000000000001'$$,
  '42501', 'finding 6: a paid commission keeps its payment date');
SELECT test_expect_error($$UPDATE commissions SET paid_at = '2026-03-15 12:00+00' WHERE id = 'f9200000-0000-0000-0000-000000000001'$$,
  '42501', 'finding 6: a paid commission''s date is never moved into a locked period');
SELECT test_expect_error($$UPDATE commissions SET payroll_reference = 'PR-EDIT' WHERE id = 'f9200000-0000-0000-0000-000000000001'$$,
  '42501', 'finding 6: a paid commission keeps its payroll reference');
UPDATE commissions SET notes = 'Paid with the April payroll' WHERE id = 'f9200000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT paid_at = '2026-03-31 23:30+00' AND payroll_reference = 'PR-0401' FROM commissions WHERE id = 'f9200000-0000-0000-0000-000000000001'),
  'finding 6: a note can still be added; the payment evidence is unchanged');

-- ================================================= finding 5: supplier invoice period locks
SELECT pg_temp.act('owner');
INSERT INTO supplier_invoices (id, company_id, supplier_contact_id, invoice_number, invoice_date, due_date, currency_code, amount, tax_amount,
                               chargeable_to, created_by) VALUES
  ('f9400000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000002', 'KE-5',
   '2026-04-10', '2026-05-10', 'GHS', 100, 0, 'agency', 'a4000000-0000-0000-0000-000000000001');
SELECT pg_temp.act('accountant');
INSERT INTO financial_periods (company_id, period_start, period_end, status, locked_by, locked_at)
VALUES ('a0000000-0000-0000-0000-000000000001', '2026-04-01', '2026-04-30', 'locked', 'a4000000-0000-0000-0000-000000000003', now());
SELECT pg_temp.act('owner');
SELECT test_expect_error($$UPDATE supplier_invoices SET amount = 90 WHERE id = 'f9400000-0000-0000-0000-000000000005'$$,
  '42501', 'finding 5: a received invoice of a locked period keeps its amount');
SELECT test_expect_error($$UPDATE supplier_invoices SET tax_amount = 15 WHERE id = 'f9400000-0000-0000-0000-000000000005'$$,
  '42501', 'finding 5: a received invoice of a locked period keeps its tax');
SELECT test_expect_error($$UPDATE supplier_invoices SET chargeable_to = 'landlord', property_id = 'f7000000-0000-0000-0000-000000000001' WHERE id = 'f9400000-0000-0000-0000-000000000005'$$,
  '42501', 'finding 5: a received invoice of a locked period keeps whom it is charged to');
SELECT test_expect_error($$UPDATE supplier_invoices SET due_date = '2026-06-10' WHERE id = 'f9400000-0000-0000-0000-000000000005'$$,
  '42501', 'finding 5: a received invoice of a locked period keeps its payment terms');
UPDATE supplier_invoices SET status = 'disputed' WHERE id = 'f9400000-0000-0000-0000-000000000005';
SELECT test_assert((SELECT status = 'disputed' AND amount = 100 FROM supplier_invoices WHERE id = 'f9400000-0000-0000-0000-000000000005'),
  'finding 5: disputing it changes no financial term and is still recorded');

ROLLBACK;
