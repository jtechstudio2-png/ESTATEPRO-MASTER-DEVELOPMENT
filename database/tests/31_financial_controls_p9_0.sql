-- =============================================================================
-- P9-0: financial database controls (migration 0048). Runs as estatepro_app
-- in company A; rolled back. Concurrency: 32_financial_concurrency_p9_0.sql.
-- Actors: Ama (company owner, a4..01), Kwame (agent, no finance permission,
-- a4..02), Esi Boateng (accountant, a4..03).
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;
SET LOCAL ROLE estatepro_app;
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);

-- Builds a posting from JSON lines [{a: account, c: contact, b: bank account,
-- dr|cr: amount, cur, d}] and completes it unless p_complete is false.
RESET ROLE;
CREATE FUNCTION pg_temp.post(p_id uuid, p_date date, p_cur char(3), p_source text, p_lines jsonb,
                             p_complete boolean DEFAULT true, p_source_id uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE
  l jsonb;
BEGIN
  INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
  VALUES (p_id, app.current_company_id(), p_date, p_cur, p_source, coalesce(p_source_id, p_id), 'test.rule', 'Test ' || p_source);
  FOR l IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, contact_id, bank_account_id, entry_date,
                                currency_code, debit, credit, description)
    SELECT app.current_company_id(), p_id, a.code, a.ledger_type, (l ->> 'c')::uuid, (l ->> 'b')::uuid,
           coalesce((l ->> 'd')::date, p_date), coalesce(l ->> 'cur', p_cur),
           coalesce((l ->> 'dr')::numeric, 0), coalesce((l ->> 'cr')::numeric, 0), 'Test line'
      FROM ledger_accounts a WHERE a.code = l ->> 'a';
  END LOOP;
  IF p_complete THEN
    UPDATE postings SET status = 'posted' WHERE id = p_id;
  END IF;
  RETURN p_id;
END
$$;
SET LOCAL ROLE estatepro_app;

-- Builds the reversal of a posting; p_tweak adds to every amount (a non-mirror).
RESET ROLE;
CREATE FUNCTION pg_temp.reverse(p_id uuid, p_orig uuid, p_date date, p_tweak numeric DEFAULT 0) RETURNS uuid
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description, reversal_of_id, created_by)
  SELECT p_id, company_id, p_date, currency_code, 'reversal', p_orig, 'test.reversal', 'Reversal', p_orig, app.current_membership_id()
    FROM postings WHERE id = p_orig;
  INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, contact_id, bank_account_id, property_id, lease_id,
                              entry_date, currency_code, debit, credit, description)
  SELECT company_id, p_id, account_code, ledger_type, contact_id, bank_account_id, property_id, lease_id, p_date, currency_code,
         CASE WHEN credit > 0 THEN credit + p_tweak ELSE 0 END, CASE WHEN debit > 0 THEN debit + p_tweak ELSE 0 END, 'Reversal'
    FROM ledger_entries WHERE posting_id = p_orig;
  UPDATE postings SET status = 'posted' WHERE id = p_id;
  RETURN p_id;
END
$$;
SET LOCAL ROLE estatepro_app;

RESET ROLE;
CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('app.user_id', CASE p_user WHEN 'owner' THEN 'a1000000-0000-0000-0000-000000000001'
                                               WHEN 'agent' THEN 'a1000000-0000-0000-0000-000000000002'
                                               WHEN 'accountant' THEN 'a1000000-0000-0000-0000-000000000003' END, true)::void
$$;
SET LOCAL ROLE estatepro_app;

-- ------------------------------------------------- fixtures
-- Kofi (fixtures) owns Osu Court; Esi Owusu owns East Legon House; Kojo
-- Plumbing is a supplier. Client GHS account (fixtures), operating GHS,
-- deposit GHS and client USD accounts.
INSERT INTO bank_accounts (id, company_id, name, account_purpose, country_code, currency_code) VALUES
  ('c9a00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Operating GHS', 'operating', 'GH', 'GHS'),
  ('c9a00000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'Deposits GHS', 'deposit_holding', 'GH', 'GHS'),
  ('c9a00000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'Client USD', 'client_money', 'GH', 'USD');
INSERT INTO contacts (id, company_id, contact_type, display_name, organisation_name) VALUES
  ('c9500000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'person', 'Esi Owusu (landlord East Legon)', NULL),
  ('c9500000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'organisation', 'Kojo Plumbing Ltd', 'Kojo Plumbing Ltd');
INSERT INTO properties (id, company_id, reference, name, property_type_id, office_id, address_id, jurisdiction_code, timezone) VALUES
  ('c9700000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'PRP-P9-1', 'East Legon House',
   (SELECT id FROM property_types WHERE code = 'apartment_building' AND company_id IS NULL),
   'a3000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'GH', 'Africa/Accra');
INSERT INTO management_agreements (id, company_id, reference, landlord_contact_id, property_id, service_level, status, currency_code,
                                   fee_basis, fee_percent, start_date, float_amount, expense_approval_limit) VALUES
  ('c9d00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'MGT-P9-1', 'a5000000-0000-0000-0000-000000000001',
   'a7000000-0000-0000-0000-000000000001', 'fully_managed', 'active', 'GHS', 'percent_of_rent_collected', 10, '2026-01-01', 500, 1000),
  ('c9d00000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'MGT-P9-2', 'c9500000-0000-0000-0000-000000000001',
   'c9700000-0000-0000-0000-000000000001', 'fully_managed', 'active', 'GHS', 'percent_of_rent_collected', 10, '2026-01-01', 0, NULL);
-- Payee accounts entered by Esi and verified by Ama a month ago (P90-D10:
-- written by the owner role so the dates lie outside the payout hold).
RESET ROLE;
INSERT INTO contact_payment_accounts (id, company_id, contact_id, account_type, account_name, provider_name, country_code, currency_code,
                                      account_number_encrypted, last4, verified_at, verified_by, changed_at, changed_by) VALUES
  ('c9b00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000001', 'bank', 'Kofi Owusu', 'GCB', 'GH', 'GHS', '\x00', '1111', now() - interval '29 days', 'a4000000-0000-0000-0000-000000000001', now() - interval '30 days', 'a4000000-0000-0000-0000-000000000003'),
  ('c9b00000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'c9500000-0000-0000-0000-000000000001', 'bank', 'Esi Owusu', 'GCB', 'GH', 'GHS', '\x00', '2222', now() - interval '29 days', 'a4000000-0000-0000-0000-000000000001', now() - interval '30 days', 'a4000000-0000-0000-0000-000000000003'),
  ('c9b00000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000001', 'bank', 'Kofi Owusu', 'GCB', 'GH', 'USD', '\x00', '3333', now() - interval '29 days', 'a4000000-0000-0000-0000-000000000001', now() - interval '30 days', 'a4000000-0000-0000-0000-000000000003'),
  ('c9b00000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'c9500000-0000-0000-0000-000000000002', 'bank', 'Kojo Plumbing', 'GCB', 'GH', 'GHS', '\x00', '4444', now() - interval '29 days', 'a4000000-0000-0000-0000-000000000001', now() - interval '30 days', 'a4000000-0000-0000-0000-000000000003'),
  ('c9b00000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000001', 'mobile_money', 'Kofi Owusu', 'MTN', 'GH', 'GHS', '\x00', '5555', NULL, NULL, now() - interval '30 days', 'a4000000-0000-0000-0000-000000000003'),
  ('c9b00000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000002', 'bank', 'Abena Darko', 'GCB', 'GH', 'GHS', '\x00', '6666', now() - interval '29 days', 'a4000000-0000-0000-0000-000000000001', now() - interval '30 days', 'a4000000-0000-0000-0000-000000000003');
SET LOCAL ROLE estatepro_app;
-- Approved opening balances (P90-D6): proposed by Ama, approved by Esi.
INSERT INTO bank_opening_balances (id, company_id, bank_account_id, balance_date, balance, currency_code, evidence_reference, prepared_by) VALUES
  ('c9a10000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'c9a00000-0000-0000-0000-000000000001', '2026-01-31', 0, 'GHS', 'Bank letter OPS-0131', 'a4000000-0000-0000-0000-000000000001'),
  ('c9a10000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001', '2026-02-28', 0, 'GHS', 'Bank letter CLI-0228', 'a4000000-0000-0000-0000-000000000001'),
  ('c9a10000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'c9a00000-0000-0000-0000-000000000003', '2026-02-28', 0, 'USD', 'Bank letter USD-0228', 'a4000000-0000-0000-0000-000000000001');
SELECT pg_temp.act('accountant');
UPDATE bank_opening_balances SET status = 'approved', decided_by = 'a4000000-0000-0000-0000-000000000003'
 WHERE id IN ('c9a10000-0000-0000-0000-000000000001', 'c9a10000-0000-0000-0000-000000000002', 'c9a10000-0000-0000-0000-000000000003');
SELECT pg_temp.act('owner');

-- February activity, recorded before February is locked.
SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000003', '2026-02-20', 'GHS', 'bank_line',
  '[{"a": "suspense", "dr": 40}, {"a": "agency_income", "cr": 40}]');
INSERT INTO finance_transactions (id, company_id, reference, txn_type, direction, txn_date, currency_code, amount, bank_account_id,
                                  description, status, posted_at)
VALUES ('c9f00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'FT-P9-F', 'agency_expense', 'out', '2026-02-12',
        'GHS', 70, 'c9a00000-0000-0000-0000-000000000001', 'Stationery', 'posted', now());
INSERT INTO payments (id, company_id, reference, payer_contact_id, bank_account_id, method_code, currency_code, amount, received_on, status, value_date)
VALUES ('c9e00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'RCP-P9-F', 'c9500000-0000-0000-0000-000000000002',
        'c9a00000-0000-0000-0000-000000000001', 'bank_transfer', 'GHS', 100, '2026-02-10', 'cleared', '2026-02-10');
INSERT INTO bank_statement_batches (id, company_id, bank_account_id, currency_code, statement_start, statement_end, opening_balance, closing_balance, created_by)
VALUES ('c9900000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'c9a00000-0000-0000-0000-000000000001', 'GHS',
        '2026-02-01', '2026-02-28', 0, 100, 'a4000000-0000-0000-0000-000000000001');
INSERT INTO bank_statement_lines (id, company_id, bank_account_id, batch_id, line_date, currency_code, amount, description, fingerprint)
VALUES ('c9800000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'c9a00000-0000-0000-0000-000000000001',
        'c9900000-0000-0000-0000-000000000001', '2026-02-10', 'GHS', 100, 'Kojo refund', '\x01');
UPDATE bank_statement_batches SET status = 'closed' WHERE id = 'c9900000-0000-0000-0000-000000000001';

-- March receipts: Kofi 2,000 and Esi 300 into the client GHS account.
SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000001', '2026-03-02', 'GHS', 'payment',
  '[{"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "dr": 2000},
    {"a": "landlord_ledger", "c": "a5000000-0000-0000-0000-000000000001", "cr": 2000}]');
SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000002', '2026-03-02', 'GHS', 'payment',
  '[{"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "dr": 300},
    {"a": "landlord_ledger", "c": "c9500000-0000-0000-0000-000000000001", "cr": 300}]');

-- ------------------------------------------------- 1. balanced and unbalanced postings
SELECT test_assert((SELECT status = 'posted' AND posted_at IS NOT NULL FROM postings WHERE id = 'c9c00000-0000-0000-0000-000000000001'),
  'P9-D1: a balanced posting is completed and stamped');
SELECT test_expect_error($$SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000010', '2026-03-03', 'GHS', 'bank_line',
  '[{"a": "suspense", "dr": 10}]')$$, '23514', 'P9-D1: a one-line posting does not complete');
SELECT test_expect_error($$SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000010', '2026-03-03', 'GHS', 'bank_line',
  '[{"a": "suspense", "dr": 10}, {"a": "agency_income", "cr": 9}]')$$, '23514', 'P9-D1: an unbalanced posting does not complete');
SELECT test_expect_error($$SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000010', '2026-03-03', 'GHS', 'bank_line',
  '[{"a": "suspense", "dr": 10}, {"a": "agency_income", "cr": 10, "cur": "USD"}]')$$, '23514', 'P9-D12: a posting line has the posting''s currency');
SELECT test_expect_error($$SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000010', '2026-03-03', 'GHS', 'bank_line',
  '[{"a": "suspense", "dr": 10}, {"a": "agency_income", "cr": 10, "d": "2026-03-04"}]')$$, '23514', 'P9-D1: a posting line has the posting''s date');
SELECT test_expect_error($$SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000010', '2026-03-03', 'GHS', 'bank_line',
  '[{"a": "client_bank", "b": "c9a00000-0000-0000-0000-000000000001", "dr": 10}, {"a": "agency_income", "cr": 10}]')$$,
  '23514', 'P9-D3: the client bank account is used only with a client-money bank account');
SELECT test_expect_error($$SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000010', '2026-03-03', 'GHS', 'bank_line',
  '[{"a": "client_bank", "b": "c9a00000-0000-0000-0000-000000000003", "dr": 10}, {"a": "agency_income", "cr": 10}]')$$,
  '23514', 'P9-D12: a bank line is in its bank account''s currency');
SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000011', '2026-03-03', 'GHS', 'bank_line', '[]', false);
SELECT test_expect_error($$INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, contact_id, entry_date, currency_code, debit, description)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'c9c00000-0000-0000-0000-000000000011', 'landlord_ledger', 'tenant',
          'a5000000-0000-0000-0000-000000000002', '2026-03-03', 'GHS', 10, 'x')$$, '23514', 'P9-D1: a line''s account matches its ledger');
SELECT test_expect_error($$INSERT INTO ledger_entries (company_id, ledger_type, contact_id, entry_date, currency_code, debit, description)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'landlord', 'a5000000-0000-0000-0000-000000000001', '2026-03-03', 'GHS', 10, 'x')$$,
  '23514', 'P9-D1: every new ledger line belongs to a posting');
SELECT test_expect_error($$INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, entry_date, currency_code, debit, description)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'c9c00000-0000-0000-0000-000000000001', 'suspense', 'nominal', '2026-03-02', 'GHS', 10, 'x')$$,
  '42501', 'P9-D2: no line is added to a completed posting');
SELECT test_expect_error($$INSERT INTO postings (company_id, posting_date, currency_code, source_type, source_id, rule_code, description, status, posted_at)
  VALUES ('a0000000-0000-0000-0000-000000000001', '2026-03-03', 'GHS', 'bank_line', gen_random_uuid(), 'test.rule', 'x', 'posted', now())$$,
  '23514', 'P9-D1: a posting starts open and is completed only by balancing');
SELECT test_assert((SELECT balance = 2000 FROM ledger_balances WHERE ledger_type = 'landlord' AND contact_id = 'a5000000-0000-0000-0000-000000000001'),
  'the landlord ledger shows the posted receipt');

-- ------------------------------------------------- 2. duplicate financial events
SELECT test_expect_error($$SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000012', '2026-03-03', 'GHS', 'payment',
  '[{"a": "suspense", "dr": 5}, {"a": "agency_income", "cr": 5}]', true, 'c9c00000-0000-0000-0000-000000000001')$$,
  '23505', 'P9-D2: the same source and rule are posted once');
SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000013', '2026-03-03', 'GHS', 'bank_line',
  '[{"a": "suspense", "dr": 25}, {"a": "agency_income", "cr": 25}]', true, 'c9c10000-0000-0000-0000-000000000013');
SELECT pg_temp.act('accountant');
SELECT pg_temp.reverse('c9c00000-0000-0000-0000-000000000014', 'c9c00000-0000-0000-0000-000000000013', '2026-03-04');
SELECT pg_temp.act('owner');
SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000015', '2026-03-04', 'GHS', 'bank_line',
  '[{"a": "suspense", "dr": 20}, {"a": "agency_income", "cr": 20}]', true, 'c9c10000-0000-0000-0000-000000000013');
SELECT test_assert((SELECT count(*) = 3 FROM postings WHERE source_id = 'c9c10000-0000-0000-0000-000000000013' OR reversal_of_id = 'c9c00000-0000-0000-0000-000000000013'),
  'P9-D2: once its posting is reversed, the source can be posted again (correction), and both stay on record');

-- ------------------------------------------------- 4. client-money isolation
SELECT test_expect_error($$SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000020', '2026-03-05', 'GHS', 'management_fee',
  '[{"a": "landlord_ledger", "c": "a5000000-0000-0000-0000-000000000001", "dr": 2100}, {"a": "agency_income", "cr": 2100}]')$$,
  '23514', 'P9-D3: a fee never takes a landlord ledger below zero');
SAVEPOINT advance;
-- The fee is prepared by the owner (recorded), so a second member can approve the advance.
INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description, created_by)
VALUES ('c9c00000-0000-0000-0000-000000000021', 'a0000000-0000-0000-0000-000000000001', '2026-03-05', 'GHS', 'management_fee',
        'c9c00000-0000-0000-0000-000000000021', 'test.rule', 'Test management_fee', 'a4000000-0000-0000-0000-000000000001');
INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, contact_id, entry_date, currency_code, debit, credit, description)
SELECT 'a0000000-0000-0000-0000-000000000001', 'c9c00000-0000-0000-0000-000000000021', a.code, a.ledger_type,
       CASE WHEN a.code = 'landlord_ledger' THEN 'a5000000-0000-0000-0000-000000000001'::uuid END, '2026-03-05', 'GHS',
       CASE WHEN a.code = 'landlord_ledger' THEN 2100 ELSE 0 END, CASE WHEN a.code = 'agency_income' THEN 2100 ELSE 0 END, 'Test line'
  FROM ledger_accounts a WHERE a.code IN ('landlord_ledger', 'agency_income');
SELECT test_expect_error($$UPDATE postings SET advance_approved_by = 'a4000000-0000-0000-0000-000000000002' WHERE id = 'c9c00000-0000-0000-0000-000000000021'$$,
  '42501', 'P9-D3: an agency advance is approved only by the signed-in member with payout.approve');
SELECT pg_temp.act('accountant');
UPDATE postings SET advance_approved_by = 'a4000000-0000-0000-0000-000000000003', status = 'posted' WHERE id = 'c9c00000-0000-0000-0000-000000000021';
SELECT test_assert((SELECT balance = -100 FROM ledger_balances WHERE ledger_type = 'landlord' AND contact_id = 'a5000000-0000-0000-0000-000000000001'),
  'P9-D3: with a second member''s approval, the agency advances the landlord');
ROLLBACK TO SAVEPOINT advance;
SELECT pg_temp.act('owner');
SELECT test_expect_error($$SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000022', '2026-03-05', 'GHS', 'payout',
  '[{"a": "landlord_ledger", "c": "c9500000-0000-0000-0000-000000000001", "dr": 400},
    {"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "cr": 400}]')$$,
  '23514', 'P9-D3: one landlord''s payment is never made from another landlord''s money (Esi holds 300; the account holds 2,300)');
SELECT test_expect_error($$SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000022', '2026-03-05', 'GHS', 'payout',
  '[{"a": "tenant_ledger", "c": "a5000000-0000-0000-0000-000000000002", "dr": 50},
    {"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "cr": 50}]')$$,
  '23514', 'P9-D3: a tenant is refunded only money held for them');
SELECT test_expect_error($$SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000022', '2026-03-05', 'GHS', 'bank_line',
  '[{"a": "suspense", "dr": 3000}, {"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "cr": 3000}]')$$,
  '23514', 'P9-D3: a client bank account is never overdrawn');
SELECT test_expect_error($$SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000022', '2026-03-05', 'GHS', 'deposit_return',
  '[{"a": "deposit_ledger", "c": "a5000000-0000-0000-0000-000000000002", "dr": 10}, {"a": "suspense", "cr": 10}]')$$,
  '23514', 'P9-D3: a deposit ledger never goes below zero');
SELECT test_expect_error($$SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000022', '2026-03-05', 'GHS', 'bank_line',
  '[{"a": "operating_bank", "b": "c9a00000-0000-0000-0000-000000000001", "dr": 100},
    {"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "cr": 100}]')$$,
  '23514', 'P9-D3: agency funds stay separate: moving client money to the operating account needs a second member''s approval');
SAVEPOINT transfer;
SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000023', '2026-03-05', 'GHS', 'bank_line',
  '[{"a": "operating_bank", "b": "c9a00000-0000-0000-0000-000000000001", "dr": 100},
    {"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "cr": 100}]', false);
SELECT pg_temp.act('accountant');
UPDATE postings SET approved_by = 'a4000000-0000-0000-0000-000000000003', status = 'posted' WHERE id = 'c9c00000-0000-0000-0000-000000000023';
SELECT test_assert((SELECT approved_at IS NOT NULL FROM postings WHERE id = 'c9c00000-0000-0000-0000-000000000023'),
  'P9-D3: an approved transfer between client and operating accounts completes');
ROLLBACK TO SAVEPOINT transfer;
SELECT pg_temp.act('owner');
SELECT test_expect_error($$INSERT INTO payments (company_id, reference, payer_contact_id, lease_id, bank_account_id, method_code, currency_code, amount, received_on, status, value_date)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'RCP-P9-X', 'a5000000-0000-0000-0000-000000000002', 'ab000000-0000-0000-0000-000000000001',
          'c9a00000-0000-0000-0000-000000000001', 'bank_transfer', 'GHS', 10, '2026-03-05', 'cleared', '2026-03-05')$$,
  '23514', 'P9-D3: rent received on a lease is never paid into an operating account');
SELECT test_expect_error($$INSERT INTO deposits (company_id, lease_id, currency_code, amount, holder_type, status, holding_account_id)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', 'GHS', 1000, 'agent', 'held', 'c9a00000-0000-0000-0000-000000000001')$$,
  '23514', 'P9-D3: a deposit is never held in an operating account');

-- ------------------------------------------------- 5. multi-currency restrictions
SELECT test_expect_error($$INSERT INTO payments (company_id, reference, payer_contact_id, lease_id, bank_account_id, method_code, currency_code, amount, received_on, status, value_date)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'RCP-P9-Y', 'a5000000-0000-0000-0000-000000000002', 'ab000000-0000-0000-0000-000000000001',
          'c9a00000-0000-0000-0000-000000000003', 'bank_transfer', 'GHS', 10, '2026-03-05', 'cleared', '2026-03-05')$$,
  '23514', 'P9-D12: a GHS receipt is not recorded in a USD account');
SELECT test_expect_error($$INSERT INTO deposits (company_id, lease_id, currency_code, amount, holder_type, status, holding_account_id)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', 'GHS', 1000, 'agent', 'held', 'c9a00000-0000-0000-0000-000000000003')$$,
  '23514', 'P9-D12: a GHS deposit is not held in a USD account');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-X', 'a5000000-0000-0000-0000-000000000001', 'landlord', 'aa000000-0000-0000-0000-000000000001',
          'c9b00000-0000-0000-0000-000000000003', 'GHS', 10, 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'P9-D12: a GHS payout is not sent to a USD account');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-X', 'a5000000-0000-0000-0000-000000000001', 'landlord', 'aa000000-0000-0000-0000-000000000001',
          'c9b00000-0000-0000-0000-000000000003', 'USD', 10, 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'P9-D12: a USD payout is not paid from a GHS account');
SELECT test_assert(app.landlord_available_funds('a0000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000001', 'USD') = 0,
  'P9-D12: GHS money is never counted as USD funds (amounts are never summed across currencies)');

-- ------------------------------------------------- 7. payouts and verified available funds
SELECT test_assert(app.landlord_available_funds('a0000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000001', 'GHS') = 1500,
  'P9-D6: available = ledger 2,000 − float 500');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-X', 'a5000000-0000-0000-0000-000000000001', 'landlord', 'aa000000-0000-0000-0000-000000000001',
          'c9b00000-0000-0000-0000-000000000001', 'GHS', 1500.0001, 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'P9-D6: a payout request cannot exceed available funds');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-X', 'c9500000-0000-0000-0000-000000000001', 'landlord', 'aa000000-0000-0000-0000-000000000001',
          'c9b00000-0000-0000-0000-000000000002', 'GHS', 301, 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'P9-D3/D6: Esi cannot be paid from Kofi''s money');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-X', 'a5000000-0000-0000-0000-000000000001', 'landlord', 'c9a00000-0000-0000-0000-000000000001',
          'c9b00000-0000-0000-0000-000000000001', 'GHS', 10, 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'P9-D6: a landlord is paid from a client account');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-X', 'a5000000-0000-0000-0000-000000000001', 'other', 'aa000000-0000-0000-0000-000000000001',
          'c9b00000-0000-0000-0000-000000000001', 'GHS', 10, 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'P9-D3: other payouts never come out of client money');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-X', 'a5000000-0000-0000-0000-000000000001', 'landlord', 'aa000000-0000-0000-0000-000000000001',
          'c9b00000-0000-0000-0000-000000000002', 'GHS', 10, 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'P9-D6: a payout goes to an account of the payee');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-X', 'a5000000-0000-0000-0000-000000000001', 'landlord', 'aa000000-0000-0000-0000-000000000001',
          'c9b00000-0000-0000-0000-000000000001', 'GHS', 10, 'a4000000-0000-0000-0000-000000000002')$$,
  '42501', 'P9-D6: a payout is never requested in another member''s name');
SELECT pg_temp.act('agent');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-X', 'a5000000-0000-0000-0000-000000000001', 'landlord', 'aa000000-0000-0000-0000-000000000001',
          'c9b00000-0000-0000-0000-000000000001', 'GHS', 10, 'a4000000-0000-0000-0000-000000000002')$$,
  '42501', 'P9-D6: requesting a payout needs payout.request');
SELECT pg_temp.act('owner');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, status, requested_by, approved_by, approved_at)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-X', 'a5000000-0000-0000-0000-000000000001', 'landlord', 'aa000000-0000-0000-0000-000000000001',
          'c9b00000-0000-0000-0000-000000000001', 'GHS', 10, 'approved', 'a4000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000003', now())$$,
  '23514', 'P9-D6: a payout is requested as pending approval');
INSERT INTO payouts (id, company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by) VALUES
  ('c9600000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'PAY-P9-1', 'a5000000-0000-0000-0000-000000000001', 'landlord',
   'aa000000-0000-0000-0000-000000000001', 'c9b00000-0000-0000-0000-000000000001', 'GHS', 1400, 'a4000000-0000-0000-0000-000000000001'),
  ('c9600000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'PAY-P9-2', 'a5000000-0000-0000-0000-000000000001', 'landlord',
   'aa000000-0000-0000-0000-000000000001', 'c9b00000-0000-0000-0000-000000000005', 'GHS', 100, 'a4000000-0000-0000-0000-000000000001');
SELECT test_assert(app.landlord_available_funds('a0000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000001', 'GHS') = 0,
  'P9-D6: requested payouts are deducted from available funds');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-X', 'a5000000-0000-0000-0000-000000000001', 'landlord', 'aa000000-0000-0000-0000-000000000001',
          'c9b00000-0000-0000-0000-000000000001', 'GHS', 0.01, 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'P9-D6: no further payout once requests use the available funds');
SELECT test_expect_error($$UPDATE payouts SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000001' WHERE id = 'c9600000-0000-0000-0000-000000000001'$$,
  '23514', 'P9-D6: the requester cannot approve their own payout');
SELECT pg_temp.act('agent');
SELECT test_expect_error($$UPDATE payouts SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000002' WHERE id = 'c9600000-0000-0000-0000-000000000001'$$,
  '42501', 'P9-D6: approving a payout needs payout.approve');
SELECT test_expect_error($$UPDATE payouts SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'c9600000-0000-0000-0000-000000000001'$$,
  '42501', 'an approval is recorded by the signed-in member, never in another member''s name');
SELECT pg_temp.act('accountant');
SELECT test_expect_error($$UPDATE payouts SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'c9600000-0000-0000-0000-000000000002'$$,
  '23514', 'P9-D6: the payee''s account must be verified before approval');
UPDATE payouts SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'c9600000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT approved_at IS NOT NULL FROM payouts WHERE id = 'c9600000-0000-0000-0000-000000000001'), 'P9-D6: a second member approves the payout');
SELECT test_expect_error($$UPDATE payouts SET amount = 1300 WHERE id = 'c9600000-0000-0000-0000-000000000001'$$,
  '42501', 'P9-D6: an approved payout keeps its amount');
SELECT test_expect_error($$UPDATE payouts SET status = 'paid', paid_on = '2026-03-10' WHERE id = 'c9600000-0000-0000-0000-000000000001'$$,
  '23514', 'P9-D6: a paid payout needs the bank reference');
UPDATE payouts SET status = 'paid', paid_on = '2026-03-10', bank_reference = 'GCB-0001' WHERE id = 'c9600000-0000-0000-0000-000000000001';
SELECT test_expect_error($$UPDATE payouts SET status = 'cancelled' WHERE id = 'c9600000-0000-0000-0000-000000000001'$$,
  '23514', 'P9-D6: a paid payout is final');
SELECT test_assert(app.landlord_available_funds('a0000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000001', 'GHS') = 0,
  'P9-D6: a paid payout not yet posted still counts against available funds');
SELECT test_expect_error($$DELETE FROM payouts WHERE id = 'c9600000-0000-0000-0000-000000000002'$$, '42501', 'the runtime role cannot delete a payout');
UPDATE payouts SET status = 'cancelled' WHERE id = 'c9600000-0000-0000-0000-000000000002';
SELECT pg_temp.act('owner');

-- ------------------------------------------------- 6. supplier invoice approval separation
INSERT INTO supplier_invoices (id, company_id, supplier_contact_id, invoice_number, invoice_date, currency_code, amount, tax_amount,
                               chargeable_to, property_id, created_by) VALUES
  ('c9400000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'c9500000-0000-0000-0000-000000000002', 'KP-100',
   '2026-03-06', 'GHS', 1100, 100, 'landlord', 'a7000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001'),
  ('c9400000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'c9500000-0000-0000-0000-000000000002', 'KP-101',
   '2026-03-06', 'GHS', 250, 0, 'landlord', 'c9700000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001'),
  ('c9400000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'c9500000-0000-0000-0000-000000000002', 'KP-102',
   '2026-03-06', 'GHS', 100, 0, 'agency', NULL, 'a4000000-0000-0000-0000-000000000001');
SELECT test_expect_error($$INSERT INTO supplier_invoices (company_id, supplier_contact_id, invoice_number, invoice_date, currency_code, amount, chargeable_to, status, approved_by, created_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'c9500000-0000-0000-0000-000000000002', 'KP-X', '2026-03-06', 'GHS', 10, 'agency', 'approved',
          'a4000000-0000-0000-0000-000000000003', 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'P9-D7: an invoice is entered as received and approved afterwards');
SELECT test_expect_error($$INSERT INTO supplier_invoices (company_id, supplier_contact_id, invoice_number, invoice_date, currency_code, amount, chargeable_to)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'c9500000-0000-0000-0000-000000000002', 'KP-X', '2026-03-06', 'GHS', 10, 'agency')$$,
  '42501', 'P9-D7: an invoice records who entered it');
SELECT test_expect_error($$INSERT INTO supplier_invoices (company_id, supplier_contact_id, invoice_number, invoice_date, currency_code, amount, chargeable_to, created_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'c9500000-0000-0000-0000-000000000002', 'KP-X', '2026-03-06', 'GHS', 10, 'agency', 'a4000000-0000-0000-0000-000000000002')$$,
  '42501', 'P9-D7: an invoice is never entered in another member''s name (so the approver could not pose as a second person)');
SELECT test_expect_error($$UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000001' WHERE id = 'c9400000-0000-0000-0000-000000000002'$$,
  '23514', 'P9-D7: the member who entered an invoice cannot approve it');
SELECT pg_temp.act('agent');
SELECT test_expect_error($$UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000002' WHERE id = 'c9400000-0000-0000-0000-000000000002'$$,
  '42501', 'P9-D7: approving an invoice needs supplier_invoice.approve');
SELECT pg_temp.act('accountant');
SELECT test_expect_error($$UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'c9400000-0000-0000-0000-000000000001'$$,
  '23514', 'P9-D7: above the agreement''s expense limit (1,200 > 1,000), approval needs the landlord''s recorded approval');
UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003'
 WHERE id IN ('c9400000-0000-0000-0000-000000000002', 'c9400000-0000-0000-0000-000000000003');
SELECT test_assert((SELECT bool_and(approved_at IS NOT NULL) FROM supplier_invoices WHERE id IN ('c9400000-0000-0000-0000-000000000002', 'c9400000-0000-0000-0000-000000000003')),
  'P9-D7: a second member approves invoices within the limit');
SELECT test_expect_error($$UPDATE supplier_invoices SET amount = 240 WHERE id = 'c9400000-0000-0000-0000-000000000002'$$,
  '42501', 'P9-D7: an approved invoice keeps its amount; a change needs a new invoice and approval');
SELECT test_assert(app.landlord_available_funds('a0000000-0000-0000-0000-000000000001', 'c9500000-0000-0000-0000-000000000001', 'GHS') = 50,
  'P9-D6: an approved landlord-chargeable invoice is reserved from the landlord''s funds (300 − 250)');
SELECT pg_temp.act('owner');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-X', 'c9500000-0000-0000-0000-000000000001', 'landlord', 'aa000000-0000-0000-0000-000000000001',
          'c9b00000-0000-0000-0000-000000000002', 'GHS', 51, 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'P9-D6: money reserved for a supplier is not paid to the landlord');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by, supplier_invoice_id)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-X', 'c9500000-0000-0000-0000-000000000002', 'supplier', 'aa000000-0000-0000-0000-000000000001',
          'c9b00000-0000-0000-0000-000000000004', 'GHS', 251, 'a4000000-0000-0000-0000-000000000001', 'c9400000-0000-0000-0000-000000000002')$$,
  '23514', 'P9-D6: a supplier is paid no more than the invoice');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by, supplier_invoice_id)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-X', 'c9500000-0000-0000-0000-000000000002', 'supplier', 'aa000000-0000-0000-0000-000000000001',
          'c9b00000-0000-0000-0000-000000000004', 'GHS', 100, 'a4000000-0000-0000-0000-000000000001', 'c9400000-0000-0000-0000-000000000003')$$,
  '23514', 'P9-D3: an invoice charged to the agency is never paid from client money');
INSERT INTO payouts (id, company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by, supplier_invoice_id) VALUES
  ('c9600000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'PAY-P9-3', 'c9500000-0000-0000-0000-000000000002', 'supplier',
   'aa000000-0000-0000-0000-000000000001', 'c9b00000-0000-0000-0000-000000000004', 'GHS', 250, 'a4000000-0000-0000-0000-000000000001', 'c9400000-0000-0000-0000-000000000002'),
  ('c9600000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'PAY-P9-4', 'c9500000-0000-0000-0000-000000000002', 'supplier',
   'c9a00000-0000-0000-0000-000000000001', 'c9b00000-0000-0000-0000-000000000004', 'GHS', 100, 'a4000000-0000-0000-0000-000000000001', 'c9400000-0000-0000-0000-000000000003');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by, supplier_invoice_id)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-X', 'c9500000-0000-0000-0000-000000000002', 'supplier', 'aa000000-0000-0000-0000-000000000001',
          'c9b00000-0000-0000-0000-000000000004', 'GHS', 1, 'a4000000-0000-0000-0000-000000000001', 'c9400000-0000-0000-0000-000000000002')$$,
  '23514', 'P9-D6: an invoice is not paid twice');
SELECT pg_temp.act('accountant');
UPDATE payouts SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'c9600000-0000-0000-0000-000000000003';
UPDATE payouts SET status = 'sent' WHERE id = 'c9600000-0000-0000-0000-000000000003';
UPDATE supplier_invoices SET status = 'void' WHERE id = 'c9400000-0000-0000-0000-000000000003';
SELECT test_expect_error($$UPDATE supplier_invoices SET status = 'received' WHERE id = 'c9400000-0000-0000-0000-000000000003'$$,
  '23514', 'P9-D7: a void invoice is final');
SELECT test_expect_error($$DELETE FROM supplier_invoices WHERE id = 'c9400000-0000-0000-0000-000000000001'$$,
  '42501', 'the runtime role cannot delete a supplier invoice');

-- Landlord approval above the limit and above the accepted quote (P9-D7).
SELECT pg_temp.act('owner');
INSERT INTO maintenance_requests (id, company_id, reference, property_id, unit_id, source, reported_by_membership_id, category_code, title, description) VALUES
  ('c9300000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'WO-P9-1', 'a7000000-0000-0000-0000-000000000001',
   'a8000000-0000-0000-0000-000000000001', 'staff', 'a4000000-0000-0000-0000-000000000001', 'plumbing', 'Pipe', 'Burst pipe'),
  ('c9300000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'WO-P9-2', 'a7000000-0000-0000-0000-000000000001',
   'a8000000-0000-0000-0000-000000000001', 'staff', 'a4000000-0000-0000-0000-000000000001', 'plumbing', 'Tap', 'Tap drips');
INSERT INTO maintenance_quotes (company_id, request_id, supplier_contact_id, currency_code, amount, tax_amount, status) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'c9300000-0000-0000-0000-000000000002', 'c9500000-0000-0000-0000-000000000002', 'GHS', 300, 0, 'accepted');
INSERT INTO supplier_invoices (id, company_id, supplier_contact_id, invoice_number, invoice_date, currency_code, amount, tax_amount,
                               chargeable_to, property_id, maintenance_request_id, created_by) VALUES
  ('c9400000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'c9500000-0000-0000-0000-000000000002', 'KP-103',
   '2026-03-06', 'GHS', 350, 0, 'landlord', 'a7000000-0000-0000-0000-000000000001', 'c9300000-0000-0000-0000-000000000002', 'a4000000-0000-0000-0000-000000000001');
UPDATE supplier_invoices SET maintenance_request_id = 'c9300000-0000-0000-0000-000000000001' WHERE id = 'c9400000-0000-0000-0000-000000000001';
SELECT pg_temp.act('accountant');
SELECT test_expect_error($$UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'c9400000-0000-0000-0000-000000000004'$$,
  '23514', 'P9-D7: above the accepted quote (350 > 300), approval needs the landlord''s recorded approval');
UPDATE maintenance_requests SET approval_status = 'pending', currency_code = 'GHS', estimated_cost = 1200, approval_amount = 1200, approval_currency_code = 'GHS'
 WHERE id = 'c9300000-0000-0000-0000-000000000001';
UPDATE maintenance_requests SET approval_status = 'approved', approved_at = now(), approved_by_contact_id = 'a5000000-0000-0000-0000-000000000001'
 WHERE id = 'c9300000-0000-0000-0000-000000000001';
SELECT test_expect_error($$UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'c9400000-0000-0000-0000-000000000001'$$,
  '23514', 'P90-D16: an invoice is not approved with money committed elsewhere (Ama holds 2,000; 1,400 is committed to a paid, unposted payout; 1,200 > 600)');
SAVEPOINT invoice_funds;
SELECT pg_temp.act('owner');
SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000090', '2026-03-06', 'GHS', 'payment',
  '[{"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "dr": 600}, {"a": "landlord_ledger", "c": "a5000000-0000-0000-0000-000000000001", "cr": 600}]');
SELECT pg_temp.act('accountant');
UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'c9400000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT status = 'approved' FROM supplier_invoices WHERE id = 'c9400000-0000-0000-0000-000000000001'),
  'P9-D7: with the landlord''s recorded approval of 1,200 (and funds that cover it), the invoice is approved');
ROLLBACK TO SAVEPOINT invoice_funds;

-- Commissions (P9-D8).
SELECT pg_temp.act('owner');
INSERT INTO deals (id, company_id, reference, deal_type, stage_id, listing_id, unit_id, primary_contact_id, office_id,
                   owner_membership_id, currency_code, expected_value)
VALUES ('c9210000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'DEA-P9-1', 'sale',
        (SELECT id FROM pipeline_stages WHERE company_id IS NULL AND deal_type = 'sale' AND code = 'viewing'),
        'a9000000-0000-0000-0000-000000000002', 'a8000000-0000-0000-0000-000000000002',
        'a5000000-0000-0000-0000-000000000003', 'a3000000-0000-0000-0000-000000000001',
        'a4000000-0000-0000-0000-000000000002', 'GHS', 450000);
INSERT INTO commissions (id, company_id, deal_id, membership_id, currency_code, basis_amount, split_percent, amount, calculation, created_by) VALUES
  ('c9200000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'c9210000-0000-0000-0000-000000000001',
   'a4000000-0000-0000-0000-000000000002', 'GHS', 22500, 100, 5625, '{}', 'a4000000-0000-0000-0000-000000000001');
SELECT test_expect_error($$INSERT INTO commissions (company_id, deal_id, membership_id, currency_code, basis_amount, split_percent, amount, calculation)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'c9210000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000002', 'GHS', 1, 100, 1, '{}')$$,
  '42501', 'P9-D8: a commission records who entered it');
SELECT test_expect_error($$UPDATE commissions SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000001' WHERE id = 'c9200000-0000-0000-0000-000000000001'$$,
  '23514', 'P9-D8: the member who recorded a commission cannot approve it');
SELECT pg_temp.act('agent');
SELECT test_expect_error($$UPDATE commissions SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000002' WHERE id = 'c9200000-0000-0000-0000-000000000001'$$,
  '23514', 'P9-D8: an agent cannot approve their own commission');
SELECT pg_temp.act('accountant');
UPDATE commissions SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'c9200000-0000-0000-0000-000000000001';
SELECT test_expect_error($$UPDATE commissions SET amount = 5000 WHERE id = 'c9200000-0000-0000-0000-000000000001'$$,
  '42501', 'P9-D8: an approved commission keeps its amount');
UPDATE commissions SET status = 'payable' WHERE id = 'c9200000-0000-0000-0000-000000000001';

-- ------------------------------------------------- 8. locked-period violations
SELECT pg_temp.act('agent');
SELECT test_expect_error($$INSERT INTO financial_periods (company_id, period_start, period_end, status, locked_by, locked_at)
  VALUES ('a0000000-0000-0000-0000-000000000001', '2026-02-01', '2026-02-28', 'locked', 'a4000000-0000-0000-0000-000000000002', now())$$,
  '42501', 'P9-D11: locking a period needs period.lock');
SELECT pg_temp.act('accountant');
INSERT INTO financial_periods (id, company_id, period_start, period_end, status, locked_by, locked_at)
VALUES ('c9100000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', '2026-02-01', '2026-02-28', 'locked',
        'a4000000-0000-0000-0000-000000000003', now());
SELECT test_expect_error($$UPDATE financial_periods SET status = 'open', locked_by = NULL, locked_at = NULL WHERE id = 'c9100000-0000-0000-0000-000000000001'$$,
  '42501', 'P9-D11: a locked period is never reopened');
SELECT test_expect_error($$UPDATE financial_periods SET period_end = '2026-02-27' WHERE id = 'c9100000-0000-0000-0000-000000000001'$$,
  '42501', 'P9-D11: a locked period is not changed');
SELECT test_expect_error($$DELETE FROM financial_periods WHERE id = 'c9100000-0000-0000-0000-000000000001'$$,
  '42501', 'P9-D11: the runtime role cannot delete a period');
RESET ROLE;
SET LOCAL ROLE estatepro_platform;
SELECT test_expect_error($$DELETE FROM financial_periods WHERE id = 'c9100000-0000-0000-0000-000000000001'$$,
  '42501', 'P9-D11: not even the platform role deletes a locked period');
SELECT test_expect_error($$UPDATE financial_periods SET status = 'open', locked_by = NULL, locked_at = NULL WHERE id = 'c9100000-0000-0000-0000-000000000001'$$,
  '42501', 'P9-D11: not even the platform role reopens a locked period');
RESET ROLE;
SET LOCAL ROLE estatepro_app;
SELECT test_expect_error($$SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000030', '2026-02-27', 'GHS', 'bank_line',
  '[{"a": "suspense", "dr": 5}, {"a": "agency_income", "cr": 5}]')$$, '42501', 'P9-D11: no posting is dated in a locked period');
SELECT test_expect_error($$INSERT INTO payments (company_id, reference, payer_contact_id, bank_account_id, method_code, currency_code, amount, received_on, status, value_date)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'RCP-P9-Z', 'c9500000-0000-0000-0000-000000000002', 'aa000000-0000-0000-0000-000000000001',
          'bank_transfer', 'GHS', 10, '2026-02-15', 'cleared', '2026-02-15')$$, '42501', 'P9-D11: no receipt is recorded in a locked period');
SELECT test_expect_error($$UPDATE payments SET amount = 90 WHERE id = 'c9e00000-0000-0000-0000-000000000001'$$,
  '42501', 'P9-D11: a receipt of a locked period keeps its terms');
SELECT test_expect_error($$INSERT INTO deposits (company_id, lease_id, currency_code, amount, holder_type, status, received_on)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', 'GHS', 1000, 'agent', 'held', '2026-02-15')$$,
  '42501', 'P9-D11: no deposit is received in a locked period');
SELECT test_expect_error($$INSERT INTO supplier_invoices (company_id, supplier_contact_id, invoice_number, invoice_date, currency_code, amount, chargeable_to, created_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'c9500000-0000-0000-0000-000000000002', 'KP-Z', '2026-02-15', 'GHS', 10, 'agency', 'a4000000-0000-0000-0000-000000000001')$$,
  '42501', 'P9-D11: no supplier invoice is dated in a locked period');
SELECT test_expect_error($$UPDATE payouts SET status = 'paid', paid_on = '2026-02-15', bank_reference = 'GCB-0002' WHERE id = 'c9600000-0000-0000-0000-000000000003'$$,
  '42501', 'P9-D11: no payout is paid in a locked period');
SELECT test_expect_error($$UPDATE commissions SET status = 'paid', paid_at = '2026-02-15 12:00+00' WHERE id = 'c9200000-0000-0000-0000-000000000001'$$,
  '42501', 'P9-D11: no commission is paid in a locked period');
SELECT test_expect_error($$INSERT INTO bank_matches (company_id, bank_statement_line_id, payment_id, amount, matched_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'c9800000-0000-0000-0000-000000000001', 'c9e00000-0000-0000-0000-000000000001', 100,
          'a4000000-0000-0000-0000-000000000003')$$, '42501', 'P9-D10/D11: no bank line of a locked period is matched');
SELECT test_expect_error($$UPDATE finance_transactions SET amount = 75 WHERE id = 'c9f00000-0000-0000-0000-000000000001'$$,
  '42501', 'P9-D11: a transaction of a locked period is not edited');
SELECT test_assert((SELECT open_items = 2 FROM app.period_close_checklist('2026-03-01', '2026-03-31') WHERE check_code = 'payouts_in_progress')
  AND (SELECT open_items = 2 FROM app.period_close_checklist('2026-03-01', '2026-03-31') WHERE check_code = 'supplier_invoices_not_approved'),
  'P9-D11: the close checklist lists open items (one payout sent, one awaiting approval; two invoices awaiting approval, KP-100 held back by P90-D16)');

-- ------------------------------------------------- 9. reversal integrity
SELECT test_expect_error($$SELECT pg_temp.reverse('c9c00000-0000-0000-0000-000000000040', 'c9c00000-0000-0000-0000-000000000003', '2026-03-05', 1)$$,
  '23514', 'P9-D14: a reversal mirrors the original line for line');
SELECT test_expect_error($$SELECT pg_temp.reverse('c9c00000-0000-0000-0000-000000000040', 'c9c00000-0000-0000-0000-000000000001', '2026-03-01')$$,
  '23514', 'P9-D14: a reversal is dated on or after the original');
SELECT pg_temp.act('agent');
SELECT test_expect_error($$SELECT pg_temp.reverse('c9c00000-0000-0000-0000-000000000040', 'c9c00000-0000-0000-0000-000000000003', '2026-03-05')$$,
  '42501', 'P9-D14: a reversal needs finance.reverse');
SELECT pg_temp.act('accountant');
SELECT pg_temp.reverse('c9c00000-0000-0000-0000-000000000040', 'c9c00000-0000-0000-0000-000000000003', '2026-03-05');
SELECT test_assert((SELECT status = 'reversed' AND reversed_at IS NOT NULL FROM postings WHERE id = 'c9c00000-0000-0000-0000-000000000003')
  AND (SELECT count(*) = 2 AND sum(debit) = 40 FROM ledger_entries WHERE posting_id = 'c9c00000-0000-0000-0000-000000000003'),
  'P9-D11/D14: a posting of a locked period is reversed in an open period; its lines stay as they were');
SELECT test_assert((SELECT coalesce(sum(credit - debit), 0) = 0 FROM ledger_entries
                     WHERE posting_id IN ('c9c00000-0000-0000-0000-000000000003', 'c9c00000-0000-0000-0000-000000000040') AND account_code = 'agency_income'),
  'P9-D14: original and reversal net to nil');
SELECT test_expect_error($$SELECT pg_temp.reverse('c9c00000-0000-0000-0000-000000000041', 'c9c00000-0000-0000-0000-000000000003', '2026-03-05')$$,
  '23514', 'P9-D14: a posting is reversed once');
SELECT test_expect_error($$SELECT pg_temp.reverse('c9c00000-0000-0000-0000-000000000041', 'c9c00000-0000-0000-0000-000000000040', '2026-03-05')$$,
  '23514', 'P9-D14: a reversal is not itself reversed (post the correction instead)');
SELECT test_expect_error($$UPDATE postings SET status = 'posted', reversed_at = NULL WHERE id = 'c9c00000-0000-0000-0000-000000000003'$$,
  '42501', 'P9-D2: a reversed posting stays reversed');
SELECT test_expect_error($$UPDATE postings SET status = 'reversed' WHERE id = 'c9c00000-0000-0000-0000-000000000002'$$,
  '42501', 'P9-D14: a posting is marked reversed only by completing its reversal');
SELECT test_expect_error($$DELETE FROM postings WHERE id = 'c9c00000-0000-0000-0000-000000000001'$$,
  '42501', 'P9-D2: the runtime role cannot delete a posting');
RESET ROLE;
SELECT test_expect_error($$UPDATE postings SET description = 'edited' WHERE id = 'c9c00000-0000-0000-0000-000000000001'$$,
  '42501', 'P9-D2: not even the database owner edits a completed posting');
SELECT test_expect_error($$DELETE FROM postings WHERE id = 'c9c00000-0000-0000-0000-000000000001'$$,
  '42501', 'P9-D2: not even the database owner deletes a posting');
SELECT test_expect_error($$UPDATE ledger_entries SET credit = 1 WHERE posting_id = 'c9c00000-0000-0000-0000-000000000001' AND credit > 0$$,
  '42501', 'P9-D2: not even the database owner edits a posted line');
SET LOCAL ROLE estatepro_app;
-- Manual journals and opening balances (P9-D14, P9-D19).
SELECT pg_temp.act('owner');
INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description, created_by) VALUES
  ('c9c00000-0000-0000-0000-000000000050', 'a0000000-0000-0000-0000-000000000001', '2026-03-06', 'GHS', 'manual_journal',
   'c9c00000-0000-0000-0000-000000000050', 'manual', 'Correct misposted fee', 'a4000000-0000-0000-0000-000000000001');
SELECT test_expect_error($$INSERT INTO postings (company_id, posting_date, currency_code, source_type, source_id, rule_code, description, created_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', '2026-03-06', 'GHS', 'manual_journal', gen_random_uuid(), 'manual', 'x', 'a4000000-0000-0000-0000-000000000003')$$,
  '42501', 'P9-D14: a journal is never prepared in another member''s name');
SELECT pg_temp.act('agent');
INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description, created_by) VALUES
  ('c9c00000-0000-0000-0000-000000000051', 'a0000000-0000-0000-0000-000000000001', '2026-03-06', 'GHS', 'opening_balance',
   'c9c00000-0000-0000-0000-000000000051', 'opening', 'Opening suspense balance', 'a4000000-0000-0000-0000-000000000002');
SELECT pg_temp.act('owner');
INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, entry_date, currency_code, debit, credit, description) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'c9c00000-0000-0000-0000-000000000050', 'suspense', 'nominal', '2026-03-06', 'GHS', 15, 0, 'Manual'),
  ('a0000000-0000-0000-0000-000000000001', 'c9c00000-0000-0000-0000-000000000050', 'agency_income', 'agency', '2026-03-06', 'GHS', 0, 15, 'Manual'),
  ('a0000000-0000-0000-0000-000000000001', 'c9c00000-0000-0000-0000-000000000051', 'suspense', 'nominal', '2026-03-06', 'GHS', 15, 0, 'Opening'),
  ('a0000000-0000-0000-0000-000000000001', 'c9c00000-0000-0000-0000-000000000051', 'agency_income', 'agency', '2026-03-06', 'GHS', 0, 15, 'Opening');
SELECT test_expect_error($$UPDATE postings SET status = 'posted' WHERE id = 'c9c00000-0000-0000-0000-000000000050'$$,
  '23514', 'P9-D14: a manual journal needs a second member''s approval');
SELECT pg_temp.act('owner');
SELECT test_expect_error($$UPDATE postings SET status = 'posted', approved_by = 'a4000000-0000-0000-0000-000000000001' WHERE id = 'c9c00000-0000-0000-0000-000000000050'$$,
  '23514', 'P9-D14: the preparer cannot approve their own journal');
SELECT pg_temp.act('accountant');
SELECT test_expect_error($$UPDATE postings SET status = 'posted', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'c9c00000-0000-0000-0000-000000000051'$$,
  '23514', 'P9-D19: an opening balance is prepared by a member with finance.post');
UPDATE postings SET status = 'posted', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'c9c00000-0000-0000-0000-000000000050';
SELECT test_assert((SELECT status = 'posted' AND approved_at IS NOT NULL FROM postings WHERE id = 'c9c00000-0000-0000-0000-000000000050'),
  'P9-D14: a manual journal approved by a second member is posted');
-- Finance transactions keep the same rule.
SELECT test_expect_error($$UPDATE finance_transactions SET status = 'reversed', reversed_at = now() WHERE id = 'c9f00000-0000-0000-0000-000000000001'$$,
  '23514', 'P9-D14: a transaction is marked reversed only once its reversal exists');
SELECT test_expect_error($$INSERT INTO finance_transactions (company_id, reference, txn_type, direction, txn_date, currency_code, amount, description, reversal_of_id)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'FT-P9-R', 'agency_expense', 'out', '2026-03-06', 'GHS', 70, 'x', 'c9f00000-0000-0000-0000-000000000001')$$,
  '23514', 'P9-D14: a transaction reversal runs the opposite way');
INSERT INTO finance_transactions (company_id, reference, txn_type, direction, txn_date, currency_code, amount, bank_account_id, description, status, posted_at, reversal_of_id)
VALUES ('a0000000-0000-0000-0000-000000000001', 'FT-P9-R', 'agency_expense', 'in', '2026-03-06', 'GHS', 70, 'c9a00000-0000-0000-0000-000000000001',
        'Reversal of stationery', 'posted', now(), 'c9f00000-0000-0000-0000-000000000001');
UPDATE finance_transactions SET status = 'reversed', reversed_at = now() WHERE id = 'c9f00000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT status = 'reversed' AND amount = 70 FROM finance_transactions WHERE id = 'c9f00000-0000-0000-0000-000000000001'),
  'P9-D11/D14: a transaction of a locked period is marked reversed once its open-period reversal is posted; its amount is unchanged');

-- ------------------------------------------------- 7. statement integrity
SELECT pg_temp.act('owner');
SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000060', '2026-03-31', 'GHS', 'management_fee',
  '[{"a": "landlord_ledger", "c": "c9500000-0000-0000-0000-000000000001", "dr": 30}, {"a": "agency_income", "cr": 30}]');
SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000061', '2026-04-02', 'GHS', 'payment',
  '[{"a": "client_bank", "b": "aa000000-0000-0000-0000-000000000001", "dr": 10},
    {"a": "landlord_ledger", "c": "c9500000-0000-0000-0000-000000000001", "cr": 10}]');
SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000062', '2026-03-15', 'USD', 'payment',
  '[{"a": "client_bank", "b": "c9a00000-0000-0000-0000-000000000003", "dr": 5},
    {"a": "landlord_ledger", "c": "c9500000-0000-0000-0000-000000000001", "cr": 5}]');
INSERT INTO statements (id, company_id, reference, landlord_contact_id, period_start, period_end, currency_code,
                        opening_balance, total_income, total_fees, total_expenses, total_payouts, closing_balance) VALUES
  ('c9000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'STM-P9-1', 'c9500000-0000-0000-0000-000000000001',
   '2026-03-01', '2026-03-31', 'GHS', 0, 300, 0, 0, 0, 300),
  ('c9000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'STM-P9-2', 'c9500000-0000-0000-0000-000000000001',
   '2026-04-01', '2026-04-30', 'GHS', 270, 10, 0, 0, 0, 280);
SELECT test_expect_error($$INSERT INTO statement_lines (company_id, statement_id, ledger_entry_id, line_group)
  SELECT company_id, 'c9000000-0000-0000-0000-000000000001', id, 'income' FROM ledger_entries
   WHERE posting_id = 'c9c00000-0000-0000-0000-000000000001' AND account_code = 'landlord_ledger'$$,
  '23514', 'P9-D5: a statement shows only its own landlord''s lines');
SELECT test_expect_error($$INSERT INTO statement_lines (company_id, statement_id, ledger_entry_id, line_group)
  SELECT company_id, 'c9000000-0000-0000-0000-000000000001', id, 'income' FROM ledger_entries
   WHERE posting_id = 'c9c00000-0000-0000-0000-000000000061' AND account_code = 'landlord_ledger'$$,
  '23514', 'P9-D5: a statement shows only lines dated in its period');
SELECT test_expect_error($$INSERT INTO statement_lines (company_id, statement_id, ledger_entry_id, line_group)
  SELECT company_id, 'c9000000-0000-0000-0000-000000000001', id, 'income' FROM ledger_entries
   WHERE posting_id = 'c9c00000-0000-0000-0000-000000000062' AND account_code = 'landlord_ledger'$$,
  '23514', 'P9-D5/D12: a GHS statement shows no USD line');
INSERT INTO statement_lines (company_id, statement_id, ledger_entry_id, line_group, sort_order)
SELECT company_id, 'c9000000-0000-0000-0000-000000000001', id, 'income', 1 FROM ledger_entries
 WHERE posting_id = 'c9c00000-0000-0000-0000-000000000002' AND account_code = 'landlord_ledger';
SELECT test_expect_error($$UPDATE statements SET status = 'issued' WHERE id = 'c9000000-0000-0000-0000-000000000001'$$,
  '23514', 'P9-D5: a statement is issued only with every ledger line of its period (the fee is missing)');
INSERT INTO statement_lines (company_id, statement_id, ledger_entry_id, line_group, sort_order)
SELECT company_id, 'c9000000-0000-0000-0000-000000000001', id, 'fee', 2 FROM ledger_entries
 WHERE posting_id = 'c9c00000-0000-0000-0000-000000000060' AND account_code = 'landlord_ledger';
SELECT test_expect_error($$UPDATE statements SET status = 'issued' WHERE id = 'c9000000-0000-0000-0000-000000000001'$$,
  '23514', 'P9-D5: issue-time totals equal the lines (fees 30 shown as 0)');
UPDATE statements SET total_fees = 30, closing_balance = 275, opening_balance = 5 WHERE id = 'c9000000-0000-0000-0000-000000000001';
SELECT test_expect_error($$UPDATE statements SET status = 'issued' WHERE id = 'c9000000-0000-0000-0000-000000000001'$$,
  '23514', 'P9-D5: the first statement opens at the ledger balance before its period (0, not 5)');
UPDATE statements SET opening_balance = 0, closing_balance = 270 WHERE id = 'c9000000-0000-0000-0000-000000000001';
SELECT pg_temp.act('agent');
SELECT test_expect_error($$UPDATE statements SET status = 'issued', issued_by = 'a4000000-0000-0000-0000-000000000002' WHERE id = 'c9000000-0000-0000-0000-000000000001'$$,
  '42501', 'issuing a statement needs statement.issue');
SELECT pg_temp.act('owner');
UPDATE statements SET status = 'issued', issued_by = 'a4000000-0000-0000-0000-000000000001' WHERE id = 'c9000000-0000-0000-0000-000000000001';
SELECT test_assert((SELECT status = 'issued' AND issued_at IS NOT NULL FROM statements WHERE id = 'c9000000-0000-0000-0000-000000000001'),
  'P9-D5: a complete, balanced statement is issued');
INSERT INTO statement_lines (company_id, statement_id, ledger_entry_id, line_group, sort_order)
SELECT company_id, 'c9000000-0000-0000-0000-000000000002', id, 'income', 1 FROM ledger_entries
 WHERE posting_id = 'c9c00000-0000-0000-0000-000000000061' AND account_code = 'landlord_ledger';
UPDATE statements SET opening_balance = 271, closing_balance = 281 WHERE id = 'c9000000-0000-0000-0000-000000000002';
SELECT test_expect_error($$UPDATE statements SET status = 'issued' WHERE id = 'c9000000-0000-0000-0000-000000000002'$$,
  '23514', 'P9-D5: a statement opens at the previous statement''s closing balance (270)');
UPDATE statements SET opening_balance = 270, closing_balance = 280 WHERE id = 'c9000000-0000-0000-0000-000000000002';
UPDATE statements SET status = 'issued' WHERE id = 'c9000000-0000-0000-0000-000000000002';
SELECT test_assert((SELECT status = 'issued' FROM statements WHERE id = 'c9000000-0000-0000-0000-000000000002'), 'P9-D5: the next statement continues from the last');
INSERT INTO statements (id, company_id, reference, landlord_contact_id, period_start, period_end, currency_code,
                        opening_balance, total_income, total_fees, total_expenses, total_payouts, closing_balance) VALUES
  ('c9000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'STM-P9-3', 'c9500000-0000-0000-0000-000000000001',
   '2026-06-01', '2026-06-30', 'GHS', 280, 0, 0, 0, 0, 280),
  ('c9000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'STM-P9-4', 'c9500000-0000-0000-0000-000000000001',
   '2026-01-01', '2026-01-31', 'GHS', 0, 0, 0, 0, 0, 0);
SELECT test_expect_error($$UPDATE statements SET status = 'issued' WHERE id = 'c9000000-0000-0000-0000-000000000003'$$,
  '23514', 'P9-D5: statements are continuous (no gap for May)');
SELECT test_expect_error($$UPDATE statements SET status = 'issued' WHERE id = 'c9000000-0000-0000-0000-000000000004'$$,
  '23514', 'P9-D5: an earlier statement is not issued after a later one');
SELECT test_expect_error($$INSERT INTO statements (company_id, reference, landlord_contact_id, period_start, period_end, currency_code,
                        opening_balance, total_income, total_fees, total_expenses, total_payouts, closing_balance)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'STM-P9-X', 'c9500000-0000-0000-0000-000000000001', '2026-03-15', '2026-04-14', 'GHS', 0, 0, 0, 0, 0, 0)$$,
  '23P01', 'P9-D5: live statements of a landlord and currency do not overlap, so a ledger line is on one live statement');
SELECT test_expect_error($$INSERT INTO payouts (company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by, statement_id)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'PAY-P9-X', 'a5000000-0000-0000-0000-000000000001', 'landlord', 'aa000000-0000-0000-0000-000000000001',
          'c9b00000-0000-0000-0000-000000000001', 'GHS', 0.01, 'a4000000-0000-0000-0000-000000000001', 'c9000000-0000-0000-0000-000000000001')$$,
  '23514', 'P9-D6: a payout names only a statement of its own landlord');

-- ------------------------------------------------- bank reconciliation safeguards (P9-D10)
INSERT INTO payments (id, company_id, reference, payer_contact_id, lease_id, bank_account_id, method_code, currency_code, amount, received_on, status, value_date)
VALUES ('c9e00000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'RCP-P9-2', 'a5000000-0000-0000-0000-000000000002',
        'ab000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001', 'bank_transfer', 'GHS', 2000, '2026-03-02', 'cleared', '2026-03-02');
INSERT INTO bank_statement_batches (id, company_id, bank_account_id, currency_code, statement_start, statement_end, opening_balance, closing_balance, created_by) VALUES
  ('c9900000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001', 'GHS',
   '2026-03-01', '2026-03-15', 0, 2300, 'a4000000-0000-0000-0000-000000000001');
INSERT INTO bank_statement_lines (id, company_id, bank_account_id, batch_id, line_date, currency_code, amount, description, fingerprint) VALUES
  ('c9800000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001',
   'c9900000-0000-0000-0000-000000000002', '2026-03-02', 'GHS', 2000, 'Rent Osu Court', '\x02'),
  ('c9800000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001',
   'c9900000-0000-0000-0000-000000000002', '2026-03-02', 'GHS', 300, 'Rent East Legon', '\x03');
SELECT test_expect_error($$INSERT INTO bank_statement_lines (company_id, bank_account_id, batch_id, line_date, currency_code, amount, fingerprint)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001', 'c9900000-0000-0000-0000-000000000002', '2026-03-20', 'GHS', 1, '\x04')$$,
  '23514', 'P9-D10: a bank line is dated within its statement');
SELECT test_expect_error($$INSERT INTO bank_statement_lines (company_id, bank_account_id, line_date, currency_code, amount, fingerprint)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001', '2026-03-03', 'GHS', 1, '\x04')$$,
  '23514', 'P9-D10: a bank line belongs to an imported statement');
UPDATE bank_statement_batches SET status = 'closed' WHERE id = 'c9900000-0000-0000-0000-000000000002';
SELECT test_expect_error($$INSERT INTO bank_statement_lines (company_id, bank_account_id, batch_id, line_date, currency_code, amount, fingerprint)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001', 'c9900000-0000-0000-0000-000000000002', '2026-03-03', 'GHS', 1, '\x04')$$,
  '23514', 'P9-D10: no line is added to a closed statement');
INSERT INTO bank_statement_batches (id, company_id, bank_account_id, currency_code, statement_start, statement_end, opening_balance, closing_balance, created_by) VALUES
  ('c9900000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'c9a00000-0000-0000-0000-000000000003', 'USD',
   '2026-03-01', '2026-03-31', 0, 10, 'a4000000-0000-0000-0000-000000000001');
INSERT INTO bank_statement_lines (company_id, bank_account_id, batch_id, line_date, currency_code, amount, fingerprint)
VALUES ('a0000000-0000-0000-0000-000000000001', 'c9a00000-0000-0000-0000-000000000003', 'c9900000-0000-0000-0000-000000000003', '2026-03-15', 'USD', 5, '\x05');
SELECT test_expect_error($$UPDATE bank_statement_batches SET status = 'closed' WHERE id = 'c9900000-0000-0000-0000-000000000003'$$,
  '23514', 'P9-D10: a statement closes only when its lines move the balance from opening to closing');
SELECT test_expect_error($$INSERT INTO bank_statement_batches (company_id, bank_account_id, currency_code, statement_start, statement_end, opening_balance, closing_balance, created_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001', 'GHS', '2026-03-16', '2026-03-31', 2299, 2049, 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'P9-D10: a statement opens at the previous closing balance');
SELECT test_expect_error($$INSERT INTO bank_statement_batches (company_id, bank_account_id, currency_code, statement_start, statement_end, opening_balance, closing_balance, created_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001', 'GHS', '2026-03-17', '2026-03-31', 2300, 2050, 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'P9-D10: statements leave no gap');
INSERT INTO bank_statement_batches (id, company_id, bank_account_id, currency_code, statement_start, statement_end, opening_balance, closing_balance, created_by) VALUES
  ('c9900000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001', 'GHS',
   '2026-03-16', '2026-03-31', 2300, 2050, 'a4000000-0000-0000-0000-000000000001');
INSERT INTO bank_statement_lines (id, company_id, bank_account_id, batch_id, line_date, currency_code, amount, description, fingerprint) VALUES
  ('c9800000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001',
   'c9900000-0000-0000-0000-000000000004', '2026-03-20', 'GHS', -250, 'Kojo Plumbing', '\x06');
UPDATE bank_statement_batches SET status = 'closed' WHERE id = 'c9900000-0000-0000-0000-000000000004';
SELECT test_expect_error($$INSERT INTO bank_statement_batches (company_id, bank_account_id, currency_code, statement_start, statement_end, opening_balance, closing_balance, created_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001', 'GHS', '2026-02-01', '2026-02-28', 0, 0, 'a4000000-0000-0000-0000-000000000001')$$,
  '23514', 'P9-D10: statements are imported in order');
SELECT test_expect_error($$UPDATE bank_statement_lines SET amount = 2001 WHERE id = 'c9800000-0000-0000-0000-000000000002'$$,
  '42501', 'P9-D10: an imported bank line is not changed');
SELECT test_expect_error($$DELETE FROM bank_statement_lines WHERE id = 'c9800000-0000-0000-0000-000000000002'$$,
  '42501', 'P9-D10: an imported bank line is not deleted');
SELECT test_expect_error($$UPDATE bank_statement_batches SET closing_balance = 1 WHERE id = 'c9900000-0000-0000-0000-000000000002'$$,
  '42501', 'P9-D10: a closed statement is not changed');
SELECT pg_temp.act('agent');
SELECT test_expect_error($$INSERT INTO bank_matches (company_id, bank_statement_line_id, payment_id, amount, matched_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'c9800000-0000-0000-0000-000000000002', 'c9e00000-0000-0000-0000-000000000002', 2000, 'a4000000-0000-0000-0000-000000000002')$$,
  '42501', 'P9-D10: matching needs finance.post');
SELECT pg_temp.act('accountant');
SELECT test_expect_error($$INSERT INTO bank_matches (company_id, bank_statement_line_id, payment_id, amount, matched_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'c9800000-0000-0000-0000-000000000002', 'c9e00000-0000-0000-0000-000000000002', 2001, 'a4000000-0000-0000-0000-000000000003')$$,
  '23514', 'P9-D10: matches never exceed the bank line');
SELECT test_expect_error($$INSERT INTO bank_matches (company_id, bank_statement_line_id, payment_id, amount, matched_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'c9800000-0000-0000-0000-000000000002', 'c9e00000-0000-0000-0000-000000000002', -5, 'a4000000-0000-0000-0000-000000000003')$$,
  '23514', 'P9-D10: a match has the sign of its line');
SELECT test_expect_error($$INSERT INTO bank_matches (company_id, bank_statement_line_id, payout_id, amount, matched_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'c9800000-0000-0000-0000-000000000002', 'c9600000-0000-0000-0000-000000000003', 250, 'a4000000-0000-0000-0000-000000000003')$$,
  '23514', 'P9-D10: a payout matches money out, never money in');
INSERT INTO bank_matches (id, company_id, bank_statement_line_id, payment_id, amount, matched_by) VALUES
  ('c9700000-0000-0000-0000-0000000000a1', 'a0000000-0000-0000-0000-000000000001', 'c9800000-0000-0000-0000-000000000002', 'c9e00000-0000-0000-0000-000000000002', 1500, 'a4000000-0000-0000-0000-000000000003');
SELECT test_expect_error($$UPDATE bank_statement_lines SET match_status = 'matched' WHERE id = 'c9800000-0000-0000-0000-000000000002'$$,
  '23514', 'P9-D10: a line is matched only when its matches add up exactly');
INSERT INTO bank_matches (company_id, bank_statement_line_id, payment_id, amount, matched_by) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'c9800000-0000-0000-0000-000000000002', 'c9e00000-0000-0000-0000-000000000002', 500, 'a4000000-0000-0000-0000-000000000003');
SELECT test_expect_error($$INSERT INTO bank_matches (company_id, bank_statement_line_id, payment_id, amount, matched_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'c9800000-0000-0000-0000-000000000003', 'c9e00000-0000-0000-0000-000000000002', 1, 'a4000000-0000-0000-0000-000000000003')$$,
  '23514', 'P9-D10: a receipt is never matched beyond its amount');
UPDATE bank_statement_lines SET match_status = 'matched' WHERE id = 'c9800000-0000-0000-0000-000000000002';
SELECT test_assert((SELECT match_status = 'matched' FROM bank_statement_lines WHERE id = 'c9800000-0000-0000-0000-000000000002'),
  'P9-D10: split matches that sum exactly match the line');
INSERT INTO bank_matches (company_id, bank_statement_line_id, payout_id, amount, matched_by) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'c9800000-0000-0000-0000-000000000004', 'c9600000-0000-0000-0000-000000000003', -250, 'a4000000-0000-0000-0000-000000000003');
UPDATE bank_statement_lines SET match_status = 'matched' WHERE id = 'c9800000-0000-0000-0000-000000000004';
SELECT test_expect_error($$UPDATE bank_matches SET amount = 1400 WHERE id = 'c9700000-0000-0000-0000-0000000000a1'$$,
  '42501', 'P9-D10: a match record is not edited');
SELECT test_expect_error($$DELETE FROM bank_matches WHERE id = 'c9700000-0000-0000-0000-0000000000a1'$$,
  '42501', 'P9-D10: a match record is never deleted');
SELECT test_expect_error($$UPDATE bank_matches SET unmatched_by = 'a4000000-0000-0000-0000-000000000003', unmatched_at = now() WHERE id = 'c9700000-0000-0000-0000-0000000000a1'$$,
  '23514', 'P9-D10: unmatching needs a reason');
UPDATE bank_matches SET unmatched_by = 'a4000000-0000-0000-0000-000000000003', unmatched_at = now(), unmatch_reason = 'Split was wrong'
 WHERE id = 'c9700000-0000-0000-0000-0000000000a1';
SELECT test_assert((SELECT match_status = 'unmatched' FROM bank_statement_lines WHERE id = 'c9800000-0000-0000-0000-000000000002')
  AND (SELECT count(*) = 2 FROM bank_matches WHERE bank_statement_line_id = 'c9800000-0000-0000-0000-000000000002'),
  'P9-D10: unmatching returns the line to unmatched and keeps the record');
INSERT INTO bank_matches (company_id, bank_statement_line_id, payment_id, amount, matched_by) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'c9800000-0000-0000-0000-000000000002', 'c9e00000-0000-0000-0000-000000000002', 1500, 'a4000000-0000-0000-0000-000000000003');
UPDATE bank_statement_lines SET match_status = 'matched' WHERE id = 'c9800000-0000-0000-0000-000000000002';
-- Reconciliation for March: figures are the database's.
SELECT pg_temp.act('owner');
SELECT test_expect_error($$INSERT INTO bank_reconciliations (company_id, bank_account_id, period_start, period_end, currency_code, prepared_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001', '2026-03-01', '2026-03-30', 'GHS', 'a4000000-0000-0000-0000-000000000001')$$,
  'P0002', 'P9-D10: a reconciliation ends where an imported bank statement ends');
INSERT INTO bank_reconciliations (id, company_id, bank_account_id, period_start, period_end, currency_code, statement_balance, ledger_balance, prepared_by)
VALUES ('c9700000-0000-0000-0000-0000000000b1', 'a0000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001',
        '2026-03-01', '2026-03-31', 'GHS', 1, 1, 'a4000000-0000-0000-0000-000000000001');
SELECT test_assert((SELECT statement_balance = 2050 AND ledger_balance = app.bank_ledger_balance(company_id, bank_account_id, period_end)
                           AND unmatched_statement_total = 300
                      FROM bank_reconciliations WHERE id = 'c9700000-0000-0000-0000-0000000000b1'),
  'P9-D10: statement, ledger and unmatched figures are computed by the database, not typed in');
SELECT test_expect_error($$UPDATE bank_reconciliations SET status = 'completed', reviewed_by = 'a4000000-0000-0000-0000-000000000001' WHERE id = 'c9700000-0000-0000-0000-0000000000b1'$$,
  '23514', 'P9-D3: the preparer cannot review their own reconciliation');
SELECT pg_temp.act('accountant');
SELECT test_expect_error($$UPDATE bank_reconciliations SET status = 'completed', reviewed_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'c9700000-0000-0000-0000-0000000000b1'$$,
  '23514', 'P9-D10: a difference between statement and ledger is explained before completion');
UPDATE bank_reconciliations SET status = 'completed', reviewed_by = 'a4000000-0000-0000-0000-000000000003',
       notes = 'Payout PAY-P9-3 sent, not yet posted; East Legon receipt not yet matched',
       difference_explanation = 'Payout PAY-P9-3 sent, not yet posted; East Legon receipt not yet matched',
       difference_approved_by = 'a4000000-0000-0000-0000-000000000003', difference_approved_amount = difference_amount
 WHERE id = 'c9700000-0000-0000-0000-0000000000b1';
SELECT test_expect_error($$UPDATE bank_reconciliations SET notes = 'changed' WHERE id = 'c9700000-0000-0000-0000-0000000000b1'$$,
  '42501', 'P9-D10: a completed reconciliation is not changed');
SELECT test_expect_error($$UPDATE bank_matches SET unmatched_by = 'a4000000-0000-0000-0000-000000000003', unmatched_at = now(), unmatch_reason = 'x'
  WHERE bank_statement_line_id = 'c9800000-0000-0000-0000-000000000004'$$,
  '42501', 'P9-D10: a line in a completed reconciliation is not unmatched');

-- ------------------------------------------------- 10. financial permissions (least privilege)
SELECT test_assert(NOT has_table_privilege('estatepro_app', 'ledger_entries', 'UPDATE') AND NOT has_table_privilege('estatepro_app', 'ledger_entries', 'DELETE')
  AND NOT has_table_privilege('estatepro_app', 'postings', 'DELETE') AND NOT has_column_privilege('estatepro_app', 'postings', 'posting_date', 'UPDATE')
  AND NOT has_column_privilege('estatepro_app', 'postings', 'posted_at', 'UPDATE') AND has_column_privilege('estatepro_app', 'postings', 'status', 'UPDATE'),
  'P9-0: the runtime role writes ledger lines and postings only as the controls allow');
SELECT test_assert(NOT has_table_privilege('estatepro_app', 'payouts', 'DELETE') AND NOT has_table_privilege('estatepro_app', 'supplier_invoices', 'DELETE')
  AND NOT has_table_privilege('estatepro_app', 'commissions', 'DELETE') AND NOT has_table_privilege('estatepro_app', 'bank_statement_lines', 'DELETE')
  AND NOT has_table_privilege('estatepro_app', 'financial_periods', 'DELETE') AND NOT has_table_privilege('estatepro_app', 'bank_matches', 'DELETE')
  AND NOT has_table_privilege('estatepro_app', 'bank_reconciliations', 'DELETE') AND NOT has_column_privilege('estatepro_app', 'bank_statement_lines', 'amount', 'UPDATE')
  AND NOT has_column_privilege('estatepro_app', 'bank_matches', 'amount', 'UPDATE') AND NOT has_column_privilege('estatepro_app', 'bank_reconciliations', 'ledger_balance', 'UPDATE'),
  'P9-0: money records are corrected by new rows, never deleted or rewritten by the runtime role');
SELECT test_assert(NOT has_table_privilege('estatepro_platform', 'postings', 'INSERT') AND NOT has_table_privilege('estatepro_platform', 'bank_matches', 'UPDATE')
  AND NOT has_table_privilege('estatepro_app', 'ledger_accounts', 'UPDATE') AND NOT has_table_privilege('estatepro_app', 'finance_audit_event_types', 'INSERT'),
  'P9-0: the platform role reads the new finance tables only; reference tables are read-only');
SELECT test_assert((SELECT bool_and(c.relrowsecurity) FROM pg_class c
                     WHERE c.relname IN ('postings', 'bank_statement_batches', 'bank_matches', 'bank_reconciliations') AND c.relnamespace = 'public'::regnamespace),
  'P9-0: row-level security is on for every new table');

-- ------------------------------------------------- 11. cross-company access
RESET ROLE;
INSERT INTO bank_accounts (id, company_id, name, account_purpose, country_code, currency_code)
VALUES ('c9a00000-0000-0000-0000-0000000000b1', 'b0000000-0000-0000-0000-000000000001', 'Client GBP', 'client_money', 'GB', 'GBP');
SET LOCAL ROLE estatepro_app;
SELECT test_expect_error($$SELECT pg_temp.post('c9c00000-0000-0000-0000-000000000070', '2026-03-07', 'GHS', 'bank_line',
  '[{"a": "client_bank", "b": "c9a00000-0000-0000-0000-0000000000b1", "dr": 1}, {"a": "suspense", "cr": 1}]')$$,
  '23514', 'a posting line cannot name another company''s bank account (invisible under row-level security; the company-scoped foreign key backs this)');
SELECT set_config('app.company_id', 'b0000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.user_id', 'b1000000-0000-0000-0000-000000000001', true);
SELECT test_assert((SELECT count(*) FROM postings) = 0 AND (SELECT count(*) FROM ledger_entries) = 0 AND (SELECT count(*) FROM payouts) = 0
  AND (SELECT count(*) FROM statements) = 0 AND (SELECT count(*) FROM bank_statement_batches) = 0 AND (SELECT count(*) FROM bank_matches) = 0
  AND (SELECT count(*) FROM bank_reconciliations) = 0 AND (SELECT count(*) FROM supplier_invoices) = 0 AND (SELECT count(*) FROM commissions) = 0
  AND (SELECT count(*) FROM financial_periods) = 0 AND (SELECT count(*) FROM audit_logs WHERE entity_type = 'postings') = 0,
  'company B sees none of company A''s finance records or their audit trail');
SELECT test_assert(app.landlord_available_funds('a0000000-0000-0000-0000-000000000001', 'c9500000-0000-0000-0000-000000000001', 'GHS') = 0,
  'company B cannot read company A''s available funds');
SELECT test_expect_error($$INSERT INTO postings (company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
  VALUES ('a0000000-0000-0000-0000-000000000001', '2026-03-07', 'GHS', 'bank_line', gen_random_uuid(), 'test.rule', 'x')$$,
  '42501', 'company B cannot write a posting for company A');
SELECT test_expect_error($$INSERT INTO bank_matches (company_id, bank_statement_line_id, payment_id, amount, matched_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'c9800000-0000-0000-0000-000000000003', 'c9e00000-0000-0000-0000-000000000002', 1, 'b4000000-0000-0000-0000-000000000001')$$,
  '42501', 'company B cannot match company A''s bank lines');
UPDATE payouts SET status = 'cancelled' WHERE id = 'c9600000-0000-0000-0000-000000000003';
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true);
SELECT test_assert((SELECT status = 'sent' FROM payouts WHERE id = 'c9600000-0000-0000-0000-000000000003'), 'company B cannot change company A''s payouts');

-- Portal members (P9-D16).
RESET ROLE;
INSERT INTO users (id, email, display_name) VALUES
  ('c9100000-0000-0000-0000-0000000000e1', 'esi.p9@example.test', 'Esi Owusu'),
  ('c9100000-0000-0000-0000-0000000000e2', 'kofi.p9@example.test', 'Kofi Owusu'),
  ('c9100000-0000-0000-0000-0000000000e3', 'abena.p9@example.test', 'Abena Darko');
INSERT INTO company_memberships (company_id, user_id, role_id, membership_type, contact_id, status, mfa_required) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'c9100000-0000-0000-0000-0000000000e1', (SELECT id FROM roles WHERE key = 'landlord' AND company_id IS NULL),
   'portal', 'c9500000-0000-0000-0000-000000000001', 'active', true),
  ('a0000000-0000-0000-0000-000000000001', 'c9100000-0000-0000-0000-0000000000e2', (SELECT id FROM roles WHERE key = 'landlord' AND company_id IS NULL),
   'portal', 'a5000000-0000-0000-0000-000000000001', 'active', true),
  ('a0000000-0000-0000-0000-000000000001', 'c9100000-0000-0000-0000-0000000000e3', (SELECT id FROM roles WHERE key = 'tenant' AND company_id IS NULL),
   'portal', 'a5000000-0000-0000-0000-000000000002', 'active', false);
SET LOCAL ROLE estatepro_app;
SELECT set_config('app.user_id', 'c9100000-0000-0000-0000-0000000000e1', true);
SELECT set_config('app.contact_id', 'c9500000-0000-0000-0000-000000000001', true);
SELECT test_assert((SELECT array_agg(reference ORDER BY reference) FROM statements) = ARRAY['STM-P9-1', 'STM-P9-2'],
  'P9-D16: a landlord sees only their own issued statements (not drafts, not other landlords'')');
SELECT test_assert((SELECT count(*) = 3 FROM statement_lines) AND (SELECT count(*) = 3 FROM ledger_entries)
  AND (SELECT bool_and(contact_id = 'c9500000-0000-0000-0000-000000000001') FROM ledger_entries),
  'P9-D16: a landlord sees the lines of their issued statements and those ledger lines only');
SELECT test_assert((SELECT count(*) FROM postings) = 0 AND (SELECT count(*) FROM payouts) = 0 AND (SELECT count(*) FROM supplier_invoices) = 0
  AND (SELECT count(*) FROM finance_transactions) = 0 AND (SELECT count(*) FROM commissions) = 0 AND (SELECT count(*) FROM bank_statement_lines) = 0
  AND (SELECT count(*) FROM bank_matches) = 0 AND (SELECT count(*) FROM bank_reconciliations) = 0,
  'P9-D16: a portal member sees no posting, payout, invoice, transaction, commission or bank record');
SELECT test_expect_error($$INSERT INTO statements (company_id, reference, landlord_contact_id, period_start, period_end, currency_code,
                        opening_balance, total_income, total_fees, total_expenses, total_payouts, closing_balance)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'STM-P9-P', 'c9500000-0000-0000-0000-000000000001', '2026-07-01', '2026-07-31', 'GHS', 0, 0, 0, 0, 0, 0)$$,
  '42501', 'P9-D16: a portal member writes no statement');
SELECT set_config('app.user_id', 'c9100000-0000-0000-0000-0000000000e2', true);
SELECT set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000001', true);
SELECT test_assert((SELECT count(*) FROM statements) = 0 AND (SELECT count(*) FROM ledger_entries) = 0,
  'P9-D16: another landlord of the same company sees none of them');
SELECT set_config('app.user_id', 'c9100000-0000-0000-0000-0000000000e3', true);
SELECT set_config('app.contact_id', 'a5000000-0000-0000-0000-000000000002', true);
SELECT test_assert((SELECT count(*) FROM statements) = 0 AND (SELECT count(*) FROM payouts) = 0, 'P9-D16: a tenant sees no landlord statement or payout');
SELECT set_config('app.user_id', 'c9100000-0000-0000-0000-0000000000e1', true);
SELECT set_config('app.contact_id', '', true);
SELECT test_assert((SELECT count(*) FROM statements) = 0, 'P9-D16: a portal session without its contact sees nothing (fail closed)');
SELECT pg_temp.act('owner');

-- ------------------------------------------------- 12. audit-trail immutability
SELECT test_assert(EXISTS (SELECT 1 FROM audit_logs WHERE action = 'posting.posted' AND entity_id = 'c9c00000-0000-0000-0000-000000000001'
                                                      AND metadata ->> 'source' = 'database'),
  'P9-D20: completing a posting writes its audit record in the same transaction');
SELECT test_assert(EXISTS (SELECT 1 FROM audit_logs WHERE action = 'payout.approved' AND entity_id = 'c9600000-0000-0000-0000-000000000001'
                                                      AND actor_membership_id = 'a4000000-0000-0000-0000-000000000003'),
  'P9-D20: an approval is audited with the approving member');
SELECT test_assert((SELECT count(DISTINCT action) = 7 FROM audit_logs
                     WHERE action IN ('posting.reversed', 'period.locked', 'statement.issued', 'bank_match.unmatched', 'bank_statement.closed',
                                      'reconciliation.completed', 'supplier_invoice.approved')),
  'P9-D20: reversals, locks, issues, unmatching, imports, reconciliations and approvals are audited');
SELECT test_assert(NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a.metadata ->> 'control' = 'P9-0'
                                  AND NOT EXISTS (SELECT 1 FROM finance_audit_event_types t WHERE t.code = a.action)),
  'P9-D20: every finance audit action comes from the register');
SELECT test_expect_error($$UPDATE audit_logs SET action = 'x' WHERE action = 'payout.approved'$$, '42501', 'P9-D20: the runtime role cannot edit audit records');
SELECT test_expect_error($$DELETE FROM audit_logs WHERE action = 'payout.approved'$$, '42501', 'P9-D20: the runtime role cannot delete audit records');
RESET ROLE;
SET LOCAL ROLE estatepro_platform;
SELECT test_expect_error($$UPDATE audit_logs SET action = 'x' WHERE action = 'payout.approved'$$, '42501', 'P9-D20: the platform role cannot edit audit records');
SELECT test_expect_error($$DELETE FROM audit_logs WHERE action = 'payout.approved'$$, '42501', 'P9-D20: the platform role cannot delete audit records');
RESET ROLE;
SELECT test_expect_error($$UPDATE finance_audit_event_types SET description = 'x' WHERE code = 'payout.approved'$$,
  '42501', 'P9-D20: the audit event register is read-only');
SELECT test_expect_error($$UPDATE ledger_accounts SET bank_purpose = 'operating' WHERE code = 'client_bank'$$,
  '42501', 'P9-D1: the chart of operational accounts is read-only');

ROLLBACK;
