-- =============================================================================
-- P9-0: financial controls hold under concurrent writers (migration 0048).
-- Two runtime sessions (dblink) race on committed rows, as two clerks would.
-- Committed rows are removed at the end; the extension is dropped.
-- =============================================================================
\set ON_ERROR_STOP 1
CREATE EXTENSION IF NOT EXISTS dblink;

SELECT dblink_connect('a', 'dbname=' || current_database());
SELECT dblink_connect('b', 'dbname=' || current_database());
SELECT dblink_exec(c, 'SET ROLE estatepro_app'),
       dblink_exec(c, $$SET app.company_id = 'a0000000-0000-0000-0000-000000000001'$$),
       dblink_exec(c, $$SET app.user_id = 'a1000000-0000-0000-0000-000000000001'$$)
  FROM unnest(ARRAY['a', 'b']) AS c;

-- Committed fixtures, written as the owner through the runtime role: Kofi
-- holds 1,000 (receipt into the client account) and has a verified account;
-- Kojo Plumbing has an approved 300 invoice charged to Kofi.
SET ROLE estatepro_app;
SET app.company_id = 'a0000000-0000-0000-0000-000000000001';
SET app.user_id = 'a1000000-0000-0000-0000-000000000001';
INSERT INTO contacts (id, company_id, contact_type, display_name, organisation_name)
VALUES ('d9500000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'organisation', 'Kojo Plumbing Ltd (race)', 'Kojo Plumbing Ltd');
-- Payee accounts entered by Esi and verified by Ama a month ago (P90-D10;
-- written by the owner role so the dates lie outside the payout hold).
RESET ROLE;
INSERT INTO contact_payment_accounts (id, company_id, contact_id, account_type, account_name, provider_name, country_code, currency_code,
                                      account_number_encrypted, last4, verified_at, verified_by, changed_at, changed_by) VALUES
  ('d9b00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000001', 'bank', 'Kofi Owusu', 'GCB', 'GH', 'GHS', '\x00', '1111', now() - interval '29 days', 'a4000000-0000-0000-0000-000000000001', now() - interval '30 days', 'a4000000-0000-0000-0000-000000000003'),
  ('d9b00000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'd9500000-0000-0000-0000-000000000001', 'bank', 'Kojo Plumbing', 'GCB', 'GH', 'GHS', '\x00', '4444', now() - interval '29 days', 'a4000000-0000-0000-0000-000000000001', now() - interval '30 days', 'a4000000-0000-0000-0000-000000000003');
SET ROLE estatepro_app;
INSERT INTO management_agreements (id, company_id, reference, landlord_contact_id, property_id, service_level, status, currency_code,
                                   fee_basis, fee_percent, start_date)
VALUES ('d9d00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'MGT-RACE-1', 'a5000000-0000-0000-0000-000000000001',
        'a7000000-0000-0000-0000-000000000001', 'fully_managed', 'active', 'GHS', 'percent_of_rent_collected', 10, '2026-01-01');
BEGIN;
INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
VALUES ('d9c00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', '2026-05-04', 'GHS', 'payment',
        'd9c10000-0000-0000-0000-000000000001', 'race.receipt', 'Rent May 2026');
INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, contact_id, bank_account_id, entry_date, currency_code, debit, credit, description) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000001', 'client_bank', 'bank', NULL, 'aa000000-0000-0000-0000-000000000001',
   '2026-05-04', 'GHS', 1000, 0, 'Rent May 2026'),
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000001', 'landlord_ledger', 'landlord', 'a5000000-0000-0000-0000-000000000001', NULL,
   '2026-05-04', 'GHS', 0, 1000, 'Rent May 2026');
UPDATE postings SET status = 'posted' WHERE id = 'd9c00000-0000-0000-0000-000000000001';
INSERT INTO supplier_invoices (id, company_id, supplier_contact_id, invoice_number, invoice_date, currency_code, amount, tax_amount,
                               chargeable_to, property_id, created_by)
VALUES ('d9400000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'd9500000-0000-0000-0000-000000000001', 'KP-RACE-1',
        '2026-05-04', 'GHS', 300, 0, 'landlord', 'a7000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001');
COMMIT;
SET app.user_id = 'a1000000-0000-0000-0000-000000000003';
UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'd9400000-0000-0000-0000-000000000001';
SET app.user_id = 'a1000000-0000-0000-0000-000000000001';
SELECT test_assert(app.landlord_available_funds('a0000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000001', 'GHS') = 700,
  'fixture: Kofi has 700 available (1,000 less the approved 300 invoice)');

-- ------------------------------------------------- two payouts racing for one landlord's money
-- Each alone fits (500 of 700); together they would overspend.
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$INSERT INTO payouts (id, company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES ('d9600000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'PAY-RACE-1', 'a5000000-0000-0000-0000-000000000001', 'landlord',
          'aa000000-0000-0000-0000-000000000001', 'd9b00000-0000-0000-0000-000000000001', 'GHS', 500, 'a4000000-0000-0000-0000-000000000001')$$);
SELECT dblink_send_query('b', $$INSERT INTO payouts (id, company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES ('d9600000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'PAY-RACE-2', 'a5000000-0000-0000-0000-000000000001', 'landlord',
          'aa000000-0000-0000-0000-000000000001', 'd9b00000-0000-0000-0000-000000000001', 'GHS', 500, 'a4000000-0000-0000-0000-000000000001')$$);
SELECT pg_sleep(0.3);
SELECT test_assert(dblink_is_busy('b') = 1, 'P9-D6: a second payout for the same landlord waits for the first (landlord lock)');
SELECT dblink_exec('a', 'COMMIT');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT test_assert(dblink_error_message('b') LIKE '%available%', 'P9-D6: the second payout is refused once the first commits (no overspend)');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT test_assert((SELECT count(*) = 1 AND sum(amount) = 500 FROM payouts WHERE id::text LIKE 'd96%'), 'P9-D6: one payout of 500 exists');

-- ------------------------------------------------- two payouts of one supplier invoice
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$INSERT INTO payouts (id, company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by, supplier_invoice_id)
  VALUES ('d9600000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'PAY-RACE-3', 'd9500000-0000-0000-0000-000000000001', 'supplier',
          'aa000000-0000-0000-0000-000000000001', 'd9b00000-0000-0000-0000-000000000002', 'GHS', 300, 'a4000000-0000-0000-0000-000000000001',
          'd9400000-0000-0000-0000-000000000001')$$);
SELECT dblink_send_query('b', $$INSERT INTO payouts (id, company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by, supplier_invoice_id)
  VALUES ('d9600000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'PAY-RACE-4', 'd9500000-0000-0000-0000-000000000001', 'supplier',
          'aa000000-0000-0000-0000-000000000001', 'd9b00000-0000-0000-0000-000000000002', 'GHS', 300, 'a4000000-0000-0000-0000-000000000001',
          'd9400000-0000-0000-0000-000000000001')$$);
SELECT pg_sleep(0.3);
SELECT test_assert(dblink_is_busy('b') = 1, 'P9-D6: a second payment of the same invoice waits for the first');
SELECT dblink_exec('a', 'COMMIT');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT test_assert(dblink_error_message('b') LIKE '%left to pay%', 'P9-D6: the invoice is not paid twice');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);

-- ------------------------------------------------- a fee racing a payout request
-- Kofi now has 1,000 on the ledger with 800 reserved. A fee of 300 waits for the
-- payout request, then still completes (the ledger stays at or above zero); the
-- payout it undercuts is then refused at approval because funds no longer cover it.
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$INSERT INTO payouts (id, company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES ('d9600000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', 'PAY-RACE-5', 'a5000000-0000-0000-0000-000000000001', 'landlord',
          'aa000000-0000-0000-0000-000000000001', 'd9b00000-0000-0000-0000-000000000001', 'GHS', 200, 'a4000000-0000-0000-0000-000000000001')$$);
SELECT dblink_exec('b', 'BEGIN');
SELECT dblink_exec('b', $$INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
  VALUES ('d9c00000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', '2026-05-31', 'GHS', 'management_fee',
          'd9c10000-0000-0000-0000-000000000002', 'race.fee', 'Fee May 2026')$$);
SELECT dblink_exec('b', $$INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, contact_id, entry_date, currency_code, debit, credit, description) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000002', 'landlord_ledger', 'landlord', 'a5000000-0000-0000-0000-000000000001', '2026-05-31', 'GHS', 300, 0, 'Fee'),
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000002', 'agency_income', 'agency', NULL, '2026-05-31', 'GHS', 0, 300, 'Fee')$$);
SELECT dblink_send_query('b', $$UPDATE postings SET status = 'posted' WHERE id = 'd9c00000-0000-0000-0000-000000000002'$$);
SELECT pg_sleep(0.3);
SELECT test_assert(dblink_is_busy('b') = 1, 'P9-D3: a posting on the landlord ledger waits for a payout request in progress (same lock)');
SELECT dblink_exec('a', 'COMMIT');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT dblink_exec('b', 'COMMIT');
SELECT test_assert(app.landlord_available_funds('a0000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000001', 'GHS') = -300,
  'the fee leaves Kofi''s requested payouts uncovered (ledger 700, reserved 1,000)');
SET app.user_id = 'a1000000-0000-0000-0000-000000000003';
SELECT test_expect_error($$UPDATE payouts SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'd9600000-0000-0000-0000-000000000005'$$,
  '23514', 'P9-D6: funds are re-checked at approval, so an uncovered payout is refused before money leaves');
SET app.user_id = 'a1000000-0000-0000-0000-000000000001';

-- ------------------------------------------------- the same source posted twice at once
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
  VALUES ('d9c00000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', '2026-05-05', 'GHS', 'bank_line',
          'd9c10000-0000-0000-0000-000000000003', 'race.dup', 'Bank interest')$$);
SELECT dblink_send_query('b', $$INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
  VALUES ('d9c00000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', '2026-05-05', 'GHS', 'bank_line',
          'd9c10000-0000-0000-0000-000000000003', 'race.dup', 'Bank interest')$$);
SELECT pg_sleep(0.3);
SELECT test_assert(dblink_is_busy('b') = 1, 'P9-D2: a duplicate of a posting in progress waits for it');
SELECT dblink_exec('a', $$INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, entry_date, currency_code, debit, credit, description) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000003', 'suspense', 'nominal', '2026-05-05', 'GHS', 12, 0, 'Interest'),
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000003', 'agency_income', 'agency', '2026-05-05', 'GHS', 0, 12, 'Interest')$$);
SELECT dblink_exec('a', $$UPDATE postings SET status = 'posted' WHERE id = 'd9c00000-0000-0000-0000-000000000003'$$);
SELECT dblink_exec('a', 'COMMIT');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT test_assert(dblink_error_message('b') LIKE '%duplicate key%', 'P9-D2: the duplicate is refused once the first commits (idempotent posting)');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT test_assert((SELECT count(*) = 1 FROM postings WHERE source_id = 'd9c10000-0000-0000-0000-000000000003'), 'P9-D2: the event is posted once');

-- ------------------------------------------------- nothing is committed open or unbalanced
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
  VALUES ('d9c00000-0000-0000-0000-000000000005', 'a0000000-0000-0000-0000-000000000001', '2026-05-06', 'GHS', 'bank_line',
          'd9c10000-0000-0000-0000-000000000005', 'race.open', 'Left open')$$);
SELECT dblink_exec('a', $$INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, entry_date, currency_code, debit, credit, description) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000005', 'suspense', 'nominal', '2026-05-06', 'GHS', 5, 0, 'One-sided')$$);
SELECT dblink_exec('a', 'COMMIT', false);
SELECT test_assert(dblink_error_message('a') LIKE '%left open%', 'P9-D1: a transaction cannot commit an open, one-sided posting');
SELECT test_assert((SELECT count(*) = 0 FROM postings WHERE id = 'd9c00000-0000-0000-0000-000000000005')
  AND (SELECT count(*) = 0 FROM ledger_entries WHERE posting_id = 'd9c00000-0000-0000-0000-000000000005'),
  'P9-D1: nothing of it is kept');

-- ------------------------------------------------- two matches racing for one bank line
SELECT dblink_exec('a', $$SET app.user_id = 'a1000000-0000-0000-0000-000000000003'$$);
SELECT dblink_exec('b', $$SET app.user_id = 'a1000000-0000-0000-0000-000000000003'$$);
SET app.user_id = 'a1000000-0000-0000-0000-000000000003';
INSERT INTO payments (id, company_id, reference, payer_contact_id, lease_id, bank_account_id, method_code, currency_code, amount, received_on, status, value_date) VALUES
  ('d9e00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'RCP-RACE-M1', 'a5000000-0000-0000-0000-000000000002',
   'ab000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001', 'bank_transfer', 'GHS', 600, '2026-05-04', 'cleared', '2026-05-04'),
  ('d9e00000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'RCP-RACE-M2', 'a5000000-0000-0000-0000-000000000002',
   'ab000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001', 'bank_transfer', 'GHS', 600, '2026-05-04', 'cleared', '2026-05-04');
-- Approved opening balance of the client account (P90-D6): proposed by Esi,
-- approved by Ama.
INSERT INTO bank_opening_balances (id, company_id, bank_account_id, balance_date, balance, currency_code, evidence_reference, prepared_by)
VALUES ('d9a10000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001',
        '2026-04-30', 0, 'GHS', 'Bank letter CLI-0430', 'a4000000-0000-0000-0000-000000000003');
SET app.user_id = 'a1000000-0000-0000-0000-000000000001';
UPDATE bank_opening_balances SET status = 'approved', decided_by = 'a4000000-0000-0000-0000-000000000001'
 WHERE id = 'd9a10000-0000-0000-0000-000000000001';
SET app.user_id = 'a1000000-0000-0000-0000-000000000003';
BEGIN;
INSERT INTO bank_statement_batches (id, company_id, bank_account_id, currency_code, statement_start, statement_end, opening_balance, closing_balance, created_by)
VALUES ('d9900000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001', 'GHS',
        '2026-05-01', '2026-05-31', 0, 1000, 'a4000000-0000-0000-0000-000000000003');
INSERT INTO bank_statement_lines (id, company_id, bank_account_id, batch_id, line_date, currency_code, amount, description, fingerprint)
VALUES ('d9800000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001',
        'd9900000-0000-0000-0000-000000000001', '2026-05-04', 'GHS', 1000, 'Rent May', '\xd9');
UPDATE bank_statement_batches SET status = 'closed' WHERE id = 'd9900000-0000-0000-0000-000000000001';
COMMIT;
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$INSERT INTO bank_matches (company_id, bank_statement_line_id, payment_id, amount, matched_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'd9800000-0000-0000-0000-000000000001', 'd9e00000-0000-0000-0000-000000000001', 600, 'a4000000-0000-0000-0000-000000000003')$$);
SELECT dblink_send_query('b', $$INSERT INTO bank_matches (company_id, bank_statement_line_id, payment_id, amount, matched_by)
  VALUES ('a0000000-0000-0000-0000-000000000001', 'd9800000-0000-0000-0000-000000000001', 'd9e00000-0000-0000-0000-000000000002', 600, 'a4000000-0000-0000-0000-000000000003')$$);
SELECT pg_sleep(0.3);
SELECT test_assert(dblink_is_busy('b') = 1, 'P9-D10: a second match on the same bank line waits for the first');
SELECT dblink_exec('a', 'COMMIT');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT test_assert(dblink_error_message('b') LIKE '%exceed%', 'P9-D10: the bank line is never matched beyond its amount');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);

-- ------------------------------------------------- isolation level
-- A snapshot taken before the lock would not see a payout committed while
-- waiting for it (two 500 payouts from 700 both succeeded at REPEATABLE READ
-- and SERIALIZABLE before this rule). Financial writes run at READ COMMITTED.
SELECT dblink_exec('b', $$SET app.user_id = 'a1000000-0000-0000-0000-000000000001'$$);
SELECT dblink_exec('b', 'BEGIN ISOLATION LEVEL REPEATABLE READ');
SELECT * FROM dblink('b', 'SELECT count(*) FROM payouts') AS t(n bigint);
SELECT dblink_send_query('b', $$INSERT INTO payouts (id, company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES ('d9600000-0000-0000-0000-000000000009', 'a0000000-0000-0000-0000-000000000001', 'PAY-RACE-RR', 'a5000000-0000-0000-0000-000000000001', 'landlord',
          'aa000000-0000-0000-0000-000000000001', 'd9b00000-0000-0000-0000-000000000001', 'GHS', 1, 'a4000000-0000-0000-0000-000000000001')$$);
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT test_assert(dblink_error_message('b') LIKE '%READ COMMITTED%', 'P9-D6: a payout at REPEATABLE READ is refused (stale snapshot)');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT dblink_exec('b', 'ROLLBACK');
SELECT dblink_exec('b', 'BEGIN ISOLATION LEVEL SERIALIZABLE');
SELECT dblink_send_query('b', $$INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
  VALUES ('d9c00000-0000-0000-0000-000000000009', 'a0000000-0000-0000-0000-000000000001', '2026-05-31', 'GHS', 'management_fee',
          'd9c10000-0000-0000-0000-000000000009', 'race.serializable', 'Fee at SERIALIZABLE')$$);
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT test_assert(dblink_error_message('b') LIKE '%READ COMMITTED%', 'P9-D3: a posting at SERIALIZABLE is refused at its first write (0049: every financial table)');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT dblink_exec('b', 'ROLLBACK');

-- 0049 (P90-R13): every financial write path refuses other isolation levels,
-- including writes that take no balance lock. Each statement below would
-- otherwise succeed (or fail later for an unrelated reason).
RESET ROLE;
CREATE TEMP TABLE iso_case (label text, stmt text);
GRANT SELECT, INSERT, UPDATE, DELETE ON pg_temp.iso_case TO estatepro_app;
SET ROLE estatepro_app;
INSERT INTO iso_case VALUES
  ('a ledger line', $$INSERT INTO ledger_entries (company_id, account_code, ledger_type, entry_date, currency_code, debit, credit, description) VALUES ('a0000000-0000-0000-0000-000000000001', 'suspense', 'nominal', '2026-05-31', 'GHS', 1, 0, 'x')$$),
  ('a supplier invoice', $$UPDATE supplier_invoices SET due_date = due_date WHERE id = 'd9400000-0000-0000-0000-000000000001'$$),
  ('a payee account', $$UPDATE contact_payment_accounts SET is_default = true WHERE id = 'd9b00000-0000-0000-0000-000000000001'$$),
  ('a period lock', $$INSERT INTO financial_periods (company_id, period_start, period_end, status, locked_by, locked_at) VALUES ('a0000000-0000-0000-0000-000000000001', '2026-04-01', '2026-04-30', 'locked', 'a4000000-0000-0000-0000-000000000001', now())$$),
  ('an opening balance', $$INSERT INTO bank_opening_balances (company_id, bank_account_id, balance_date, balance, currency_code, evidence_reference, prepared_by) VALUES ('a0000000-0000-0000-0000-000000000001', 'aa000000-0000-0000-0000-000000000001', '2026-04-30', 0, 'GHS', 'x', 'a4000000-0000-0000-0000-000000000001')$$),
  ('a receipt', $$UPDATE payments SET notes = 'x' WHERE id = 'd9e00000-0000-0000-0000-000000000001'$$),
  ('a bank match', $$UPDATE bank_matches SET unmatch_reason = 'x' WHERE false$$);
DO $$
DECLARE
  c record;
  lvl text;
  err text;
BEGIN
  FOREACH lvl IN ARRAY ARRAY['REPEATABLE READ', 'SERIALIZABLE'] LOOP
    FOR c IN SELECT * FROM iso_case LOOP
      PERFORM dblink_exec('b', 'BEGIN ISOLATION LEVEL ' || lvl);
      PERFORM dblink_send_query('b', c.stmt);
      PERFORM count(*) FROM dblink_get_result('b', false) AS r(status text);
      err := dblink_error_message('b');
      PERFORM count(*) FROM dblink_get_result('b', false) AS r(status text);
      PERFORM dblink_exec('b', 'ROLLBACK');
      PERFORM test_assert(err LIKE '%READ COMMITTED%', 'P90-R13: ' || c.label || ' is refused at ' || lvl || CASE WHEN err NOT LIKE '%READ COMMITTED%' THEN ' (' || coalesce(err, 'no error') || ')' ELSE '' END);
    END LOOP;
  END LOOP;
END
$$;
SELECT test_assert(NOT EXISTS (SELECT 1 FROM payouts WHERE id = 'd9600000-0000-0000-0000-000000000009')
               AND NOT EXISTS (SELECT 1 FROM postings WHERE id = 'd9c00000-0000-0000-0000-000000000009'),
  'isolation: nothing from the refused transactions is kept');

-- ------------------------------------------------- 0049: obligations, reversals, transfers, period lock
-- Yaw (landlord) receives 1,000 into the client account and has a verified
-- account. Payout P1 (600) is approved; P2 (300) is requested.
RESET ROLE;
INSERT INTO contacts (id, company_id, contact_type, display_name) VALUES
  ('d9500000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'person', 'Yaw Boakye (race landlord)');
INSERT INTO contact_payment_accounts (id, company_id, contact_id, account_type, account_name, provider_name, country_code, currency_code,
                                      account_number_encrypted, last4, verified_at, verified_by, changed_at, changed_by) VALUES
  ('d9b00000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'd9500000-0000-0000-0000-000000000002', 'bank', 'Yaw Boakye', 'GCB', 'GH', 'GHS',
   '\x00', '7777', now() - interval '29 days', 'a4000000-0000-0000-0000-000000000001', now() - interval '30 days', 'a4000000-0000-0000-0000-000000000003');
SET ROLE estatepro_app;
SET app.user_id = 'a1000000-0000-0000-0000-000000000001';
INSERT INTO bank_accounts (id, company_id, name, account_purpose, country_code, currency_code) VALUES
  ('d9a20000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Client GHS 2 (race)', 'client_money', 'GH', 'GHS'),
  ('d9a20000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'Operating GHS (race)', 'operating', 'GH', 'GHS');
RESET ROLE;
CREATE FUNCTION pg_temp.receipt(p_id uuid, p_bank uuid, p_amount numeric) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
  VALUES (p_id, app.current_company_id(), '2026-05-10', 'GHS', 'payment', p_id, 'race.receipt', 'Rent Yaw');
  INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, contact_id, bank_account_id, entry_date, currency_code, debit, credit, description) VALUES
    (app.current_company_id(), p_id, 'client_bank', 'bank', NULL, p_bank, '2026-05-10', 'GHS', p_amount, 0, 'Rent Yaw'),
    (app.current_company_id(), p_id, 'landlord_ledger', 'landlord', 'd9500000-0000-0000-0000-000000000002', NULL, '2026-05-10', 'GHS', 0, p_amount, 'Rent Yaw');
  UPDATE postings SET status = 'posted' WHERE id = p_id;
END
$f$;
SET ROLE estatepro_app;
RESET ROLE;
CREATE FUNCTION pg_temp.request(p_id uuid, p_amount numeric) RETURNS void LANGUAGE sql AS $f$
  INSERT INTO payouts (id, company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES (p_id, app.current_company_id(), 'PAY-' || left(p_id::text, 4) || right(p_id::text, 2), 'd9500000-0000-0000-0000-000000000002', 'landlord',
          'aa000000-0000-0000-0000-000000000001', 'd9b00000-0000-0000-0000-000000000003', 'GHS', p_amount, 'a4000000-0000-0000-0000-000000000001')
$f$;
SET ROLE estatepro_app;
BEGIN; SELECT pg_temp.receipt('d9c00000-0000-0000-0000-000000000020', 'aa000000-0000-0000-0000-000000000001', 1000); COMMIT;
SELECT pg_temp.request('d9600000-0000-0000-0000-000000000020', 600);
SELECT pg_temp.request('d9600000-0000-0000-0000-000000000021', 300);
SET app.user_id = 'a1000000-0000-0000-0000-000000000003';
UPDATE payouts SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'd9600000-0000-0000-0000-000000000020';
SET app.user_id = 'a1000000-0000-0000-0000-000000000001';

-- A fee racing an approval (P90-D16): the fee waits for the approval, then is
-- refused because it would leave Yaw below his committed payouts (900).
SELECT dblink_exec('a', $$SET app.user_id = 'a1000000-0000-0000-0000-000000000003'$$);
SELECT dblink_exec('b', $$SET app.user_id = 'a1000000-0000-0000-0000-000000000001'$$);
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$UPDATE payouts SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'd9600000-0000-0000-0000-000000000021'$$);
SELECT dblink_exec('b', 'BEGIN');
SELECT dblink_exec('b', $$INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
  VALUES ('d9c00000-0000-0000-0000-000000000023', 'a0000000-0000-0000-0000-000000000001', '2026-05-31', 'GHS', 'management_fee', 'd9c10000-0000-0000-0000-000000000023', 'race.fee2', 'Fee Yaw')$$);
SELECT dblink_exec('b', $$INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, contact_id, entry_date, currency_code, debit, credit, description) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000023', 'landlord_ledger', 'landlord', 'd9500000-0000-0000-0000-000000000002', '2026-05-31', 'GHS', 200, 0, 'Fee'),
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000023', 'agency_income', 'agency', NULL, '2026-05-31', 'GHS', 0, 200, 'Fee')$$);
SELECT dblink_send_query('b', $$UPDATE postings SET status = 'posted' WHERE id = 'd9c00000-0000-0000-0000-000000000023'$$);
SELECT pg_sleep(0.3);
SELECT test_assert(dblink_is_busy('b') = 1, 'P90-D16: a fee on a landlord ledger waits for a payout approval in progress');
SELECT dblink_exec('a', 'COMMIT');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT test_assert(dblink_error_message('b') LIKE '%committed to approved payouts%',
  'P90-D16: the fee is refused once the approval commits; the approved payouts are not silently invalidated');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT dblink_exec('b', 'ROLLBACK');

-- A returned payment racing an approval (P90-D5, P90-D16): a second receipt of
-- 400 funds P3 (400); its reversal waits for P3's approval and is then refused
-- unless a second member approves an agency advance (the recovery path).
BEGIN; SELECT pg_temp.receipt('d9c00000-0000-0000-0000-000000000021', 'aa000000-0000-0000-0000-000000000001', 400); COMMIT;
SELECT pg_temp.request('d9600000-0000-0000-0000-000000000022', 400);
RESET ROLE;
CREATE TEMP TABLE reversal_sql AS SELECT
  $$INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description, reversal_of_id, created_by)
    VALUES ('d9c00000-0000-0000-0000-000000000024', 'a0000000-0000-0000-0000-000000000001', '2026-05-20', 'GHS', 'reversal', 'd9c00000-0000-0000-0000-000000000021',
            'race.returned', 'Returned payment', 'd9c00000-0000-0000-0000-000000000021', 'a4000000-0000-0000-0000-000000000001')$$ AS head,
  $$INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, contact_id, bank_account_id, entry_date, currency_code, debit, credit, description)
    SELECT company_id, 'd9c00000-0000-0000-0000-000000000024', account_code, ledger_type, contact_id, bank_account_id, '2026-05-20', currency_code, credit, debit, 'Returned'
      FROM ledger_entries WHERE posting_id = 'd9c00000-0000-0000-0000-000000000021'$$ AS lines;
GRANT SELECT, INSERT, UPDATE, DELETE ON pg_temp.reversal_sql TO estatepro_app;
SET ROLE estatepro_app;
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$UPDATE payouts SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'd9600000-0000-0000-0000-000000000022'$$);
SELECT dblink_exec('b', 'BEGIN');
SELECT dblink_exec('b', head), dblink_exec('b', lines) FROM reversal_sql;
SELECT dblink_send_query('b', $$UPDATE postings SET status = 'posted' WHERE id = 'd9c00000-0000-0000-0000-000000000024'$$);
SELECT pg_sleep(0.3);
SELECT test_assert(dblink_is_busy('b') = 1, 'P90-D5: a returned payment waits for a payout approval in progress');
SELECT dblink_exec('a', 'COMMIT');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT test_assert(dblink_error_message('b') LIKE '%committed to approved payouts%',
  'P90-D5: the reversal would leave Yaw (1,000) below his approved payouts (1,300) and is refused without an approved advance');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT dblink_exec('b', 'ROLLBACK');
SELECT dblink_exec('b', 'BEGIN');
SELECT dblink_exec('b', head), dblink_exec('b', lines) FROM reversal_sql;
SELECT dblink_exec('b', $$SET app.user_id = 'a1000000-0000-0000-0000-000000000003'$$);
SELECT dblink_exec('b', $$UPDATE postings SET advance_approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'd9c00000-0000-0000-0000-000000000024'$$);
SELECT dblink_exec('b', $$SET app.user_id = 'a1000000-0000-0000-0000-000000000001'$$);
SELECT dblink_exec('b', $$UPDATE postings SET status = 'posted' WHERE id = 'd9c00000-0000-0000-0000-000000000024'$$);
SELECT dblink_exec('b', 'COMMIT');
SELECT test_assert((SELECT status = 'posted' AND advance_approved_by IS NOT NULL FROM postings WHERE id = 'd9c00000-0000-0000-0000-000000000024')
  AND app.landlord_available_funds('a0000000-0000-0000-0000-000000000001', 'd9500000-0000-0000-0000-000000000002', 'GHS') = -300,
  'P90-D5: with an agency advance approved by a second member the returned payment is recorded and the 300 shortfall stays visible');

-- A client-to-operating transfer racing a payout posting on one client
-- account (P90-D4): both lock the bank account; the second sees the first
-- and is refused rather than overdrawing client money.
BEGIN; SELECT pg_temp.receipt('d9c00000-0000-0000-0000-000000000022', 'd9a20000-0000-0000-0000-000000000001', 500); COMMIT;
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
  VALUES ('d9c00000-0000-0000-0000-000000000025', 'a0000000-0000-0000-0000-000000000001', '2026-05-25', 'GHS', 'bank_line', 'd9c10000-0000-0000-0000-000000000025', 'race.transfer', 'Fees to operating')$$);
SELECT dblink_exec('a', $$INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, bank_account_id, entry_date, currency_code, debit, credit, description) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000025', 'operating_bank', 'bank', 'd9a20000-0000-0000-0000-000000000002', '2026-05-25', 'GHS', 300, 0, 'Transfer'),
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000025', 'client_bank', 'bank', 'd9a20000-0000-0000-0000-000000000001', '2026-05-25', 'GHS', 0, 300, 'Transfer')$$);
SELECT dblink_exec('a', $$UPDATE postings SET approved_by = 'a4000000-0000-0000-0000-000000000003', status = 'posted' WHERE id = 'd9c00000-0000-0000-0000-000000000025'$$);
SELECT dblink_exec('b', 'BEGIN');
SELECT dblink_exec('b', $$INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
  VALUES ('d9c00000-0000-0000-0000-000000000026', 'a0000000-0000-0000-0000-000000000001', '2026-05-25', 'GHS', 'payout', 'd9600000-0000-0000-0000-000000000020', 'race.payout', 'Payout Yaw')$$);
SELECT dblink_exec('b', $$INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, contact_id, bank_account_id, entry_date, currency_code, debit, credit, description) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000026', 'landlord_ledger', 'landlord', 'd9500000-0000-0000-0000-000000000002', NULL, '2026-05-25', 'GHS', 400, 0, 'Payout'),
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000026', 'client_bank', 'bank', NULL, 'd9a20000-0000-0000-0000-000000000001', '2026-05-25', 'GHS', 0, 400, 'Payout')$$);
SELECT dblink_send_query('b', $$UPDATE postings SET status = 'posted' WHERE id = 'd9c00000-0000-0000-0000-000000000026'$$);
SELECT pg_sleep(0.3);
SELECT test_assert(dblink_is_busy('b') = 1, 'P90-D4: a payout from a client account waits for a transfer out of it in progress');
SELECT dblink_exec('a', 'COMMIT');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT test_assert(dblink_error_message('b') LIKE '%overdraw%', 'P90-D4: the payout is refused once the transfer commits (no overdraft of client money)');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT dblink_exec('b', 'ROLLBACK');
SELECT test_assert(app.bank_ledger_balance('a0000000-0000-0000-0000-000000000001', 'd9a20000-0000-0000-0000-000000000001') = 200,
  'P90-D4: the client account holds 200 after the approved transfer');

-- A period lock racing a posting (R2-2): the lock waits for a posting in the
-- period that is in progress; a posting waits for a lock in progress and is
-- then refused.
SELECT dblink_exec('a', $$SET app.user_id = 'a1000000-0000-0000-0000-000000000001'$$);
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
  VALUES ('d9c00000-0000-0000-0000-000000000027', 'a0000000-0000-0000-0000-000000000001', '2026-06-15', 'GHS', 'bank_line', 'd9c10000-0000-0000-0000-000000000027', 'race.june', 'June interest')$$);
SELECT dblink_exec('a', $$INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, entry_date, currency_code, debit, credit, description) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000027', 'suspense', 'nominal', '2026-06-15', 'GHS', 3, 0, 'Interest'),
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000027', 'agency_income', 'agency', '2026-06-15', 'GHS', 0, 3, 'Interest')$$);
SELECT dblink_exec('a', $$UPDATE postings SET status = 'posted' WHERE id = 'd9c00000-0000-0000-0000-000000000027'$$);
SELECT dblink_send_query('b', $$INSERT INTO financial_periods (id, company_id, period_start, period_end, status, locked_by, locked_at)
  VALUES ('d9f00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', '2026-06-01', '2026-06-30', 'locked', 'a4000000-0000-0000-0000-000000000001', now())$$);
SELECT pg_sleep(0.3);
SELECT test_assert(dblink_is_busy('b') = 1, 'R2-2: locking a period waits for a posting in that period in progress');
SELECT dblink_exec('a', 'COMMIT');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT test_assert((SELECT status = 'posted' FROM postings WHERE id = 'd9c00000-0000-0000-0000-000000000027')
  AND (SELECT status = 'locked' FROM financial_periods WHERE id = 'd9f00000-0000-0000-0000-000000000001'),
  'R2-2: the posting committed before the lock; the period is then locked');
SELECT dblink_exec('b', 'BEGIN');
SELECT dblink_exec('b', $$INSERT INTO financial_periods (id, company_id, period_start, period_end, status, locked_by, locked_at)
  VALUES ('d9f00000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', '2026-07-01', '2026-07-31', 'locked', 'a4000000-0000-0000-0000-000000000001', now())$$);
SELECT dblink_send_query('a', $$INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
  VALUES ('d9c00000-0000-0000-0000-000000000028', 'a0000000-0000-0000-0000-000000000001', '2026-07-10', 'GHS', 'bank_line', 'd9c10000-0000-0000-0000-000000000028', 'race.july', 'July interest')$$);
SELECT pg_sleep(0.3);
SELECT test_assert(dblink_is_busy('a') = 1, 'R2-2: a posting waits for a lock of its period in progress');
SELECT dblink_exec('b', 'COMMIT');
SELECT count(*) FROM dblink_get_result('a', false) AS r(status text);
SELECT test_assert(dblink_error_message('a') LIKE '%is locked%', 'R2-2: the posting is refused once the lock commits (no posting slips into a locked period)');
SELECT count(*) FROM dblink_get_result('a', false) AS r(status text);
SELECT test_assert(NOT EXISTS (SELECT 1 FROM postings WHERE id = 'd9c00000-0000-0000-0000-000000000028'), 'R2-2: nothing of it is kept');

-- ------------------------------------------------- P90-D16: payout approval racing an invoice approval
-- Ama Mensah (landlord of Labadi Flats) holds 600. A 500 payout and a 300
-- invoice each fit alone; together they would commit more than she holds.
SET app.user_id = 'a1000000-0000-0000-0000-000000000001';
INSERT INTO contacts (id, company_id, contact_type, display_name)
VALUES ('d9500000-0000-0000-0000-000000000010', 'a0000000-0000-0000-0000-000000000001', 'person', 'Ama Mensah (landlord, race)');
INSERT INTO properties (id, company_id, reference, name, property_type_id, office_id, address_id, jurisdiction_code, timezone)
VALUES ('d9700000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'PRP-RACE-D16', 'Labadi Flats',
        (SELECT id FROM property_types WHERE code = 'apartment_building' AND company_id IS NULL),
        'a3000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'GH', 'Africa/Accra');
INSERT INTO management_agreements (id, company_id, reference, landlord_contact_id, property_id, service_level, status, currency_code,
                                   fee_basis, fee_percent, start_date)
VALUES ('d9d00000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'MGT-RACE-D16', 'd9500000-0000-0000-0000-000000000010',
        'd9700000-0000-0000-0000-000000000001', 'fully_managed', 'active', 'GHS', 'percent_of_rent_collected', 10, '2026-01-01');
RESET ROLE;
INSERT INTO contact_payment_accounts (id, company_id, contact_id, account_type, account_name, provider_name, country_code, currency_code,
                                      account_number_encrypted, last4, verified_at, verified_by, changed_at, changed_by) VALUES
  ('d9b00000-0000-0000-0000-000000000010', 'a0000000-0000-0000-0000-000000000001', 'd9500000-0000-0000-0000-000000000010', 'bank', 'Ama Mensah', 'GCB', 'GH', 'GHS', '\x00', '1010', now() - interval '29 days', 'a4000000-0000-0000-0000-000000000001', now() - interval '30 days', 'a4000000-0000-0000-0000-000000000003');
SET ROLE estatepro_app;
BEGIN;
INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
VALUES ('d9c00000-0000-0000-0000-000000000040', 'a0000000-0000-0000-0000-000000000001', '2026-05-04', 'GHS', 'payment',
        'd9c10000-0000-0000-0000-000000000040', 'race.receipt', 'Rent May 2026 (Labadi)');
INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, contact_id, bank_account_id, entry_date, currency_code, debit, credit, description) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000040', 'client_bank', 'bank', NULL, 'aa000000-0000-0000-0000-000000000001',
   '2026-05-04', 'GHS', 600, 0, 'Rent May 2026'),
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000040', 'landlord_ledger', 'landlord', 'd9500000-0000-0000-0000-000000000010', NULL,
   '2026-05-04', 'GHS', 0, 600, 'Rent May 2026');
UPDATE postings SET status = 'posted' WHERE id = 'd9c00000-0000-0000-0000-000000000040';
COMMIT;
INSERT INTO payouts (id, company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by) VALUES
  ('d9600000-0000-0000-0000-000000000040', 'a0000000-0000-0000-0000-000000000001', 'PAY-RACE-D16', 'd9500000-0000-0000-0000-000000000010', 'landlord',
   'aa000000-0000-0000-0000-000000000001', 'd9b00000-0000-0000-0000-000000000010', 'GHS', 500, 'a4000000-0000-0000-0000-000000000001');
INSERT INTO supplier_invoices (id, company_id, supplier_contact_id, invoice_number, invoice_date, currency_code, amount, tax_amount,
                               chargeable_to, property_id, created_by) VALUES
  ('d9400000-0000-0000-0000-000000000040', 'a0000000-0000-0000-0000-000000000001', 'd9500000-0000-0000-0000-000000000001', 'KP-RACE-D16',
   '2026-05-05', 'GHS', 300, 0, 'landlord', 'd9700000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001'),
  ('d9400000-0000-0000-0000-000000000041', 'a0000000-0000-0000-0000-000000000001', 'd9500000-0000-0000-0000-000000000001', 'KP-RACE-D16B',
   '2026-05-05', 'GHS', 100, 0, 'landlord', 'd9700000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001');
SELECT dblink_exec(c, $$SET app.user_id = 'a1000000-0000-0000-0000-000000000003'$$) FROM unnest(ARRAY['a', 'b']) AS c;
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$UPDATE payouts SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'd9600000-0000-0000-0000-000000000040'$$);
SELECT dblink_send_query('b', $$UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'd9400000-0000-0000-0000-000000000040'$$);
SELECT pg_sleep(0.3);
SELECT test_assert(dblink_is_busy('b') = 1, 'P90-D16: an invoice approval waits for a payout approval of the same landlord (landlord lock)');
SELECT dblink_exec('a', 'COMMIT');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT test_assert(dblink_error_message('b') LIKE '%already committed%', 'P90-D16: the invoice is refused once the payout commits (600 − 500 < 300)');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
-- The other order: an invoice approval in progress holds back a payout request.
SELECT dblink_exec('b', $$SET app.user_id = 'a1000000-0000-0000-0000-000000000001'$$);
SELECT dblink_exec('a', 'BEGIN');
SELECT dblink_exec('a', $$UPDATE supplier_invoices SET status = 'approved', approved_by = 'a4000000-0000-0000-0000-000000000003' WHERE id = 'd9400000-0000-0000-0000-000000000041'$$);
SELECT dblink_send_query('b', $$INSERT INTO payouts (id, company_id, reference, payee_contact_id, payee_type, from_account_id, to_account_id, currency_code, amount, requested_by)
  VALUES ('d9600000-0000-0000-0000-000000000041', 'a0000000-0000-0000-0000-000000000001', 'PAY-RACE-D16B', 'd9500000-0000-0000-0000-000000000010', 'landlord',
          'aa000000-0000-0000-0000-000000000001', 'd9b00000-0000-0000-0000-000000000010', 'GHS', 100, 'a4000000-0000-0000-0000-000000000001')$$);
SELECT pg_sleep(0.3);
SELECT test_assert(dblink_is_busy('b') = 1, 'P90-D16: a payout request waits for an invoice approval of the same landlord');
SELECT dblink_exec('a', 'COMMIT');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT test_assert(dblink_error_message('b') LIKE '%available%', 'P90-D16: the payout is refused once the invoice commits (600 − 500 − 100 = 0)');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT test_assert(app.landlord_available_funds('a0000000-0000-0000-0000-000000000001', 'd9500000-0000-0000-0000-000000000010', 'GHS') = 0
  AND (SELECT status FROM supplier_invoices WHERE id = 'd9400000-0000-0000-0000-000000000040') = 'received',
  'P90-D16: nothing is over-committed: 500 to the payout, 100 to the invoice, the 300 invoice still awaiting funds');

-- ------------------------------------------------- clean up the committed rows
SELECT dblink_disconnect('a');
SELECT dblink_disconnect('b');
RESET ROLE;
RESET app.user_id;
RESET app.company_id;
SET session_replication_role = replica;  -- the append-only guards would refuse the clean-up
DELETE FROM audit_logs WHERE entity_id::text LIKE 'd9%';
DELETE FROM bank_matches WHERE bank_statement_line_id::text LIKE 'd98%';
DELETE FROM bank_statement_lines WHERE id::text LIKE 'd98%';
DELETE FROM bank_statement_batches WHERE id::text LIKE 'd99%';
DELETE FROM bank_opening_balances WHERE id::text LIKE 'd9a1%';
DELETE FROM payments WHERE id::text LIKE 'd9e%';
DELETE FROM payouts WHERE id::text LIKE 'd96%';
DELETE FROM supplier_invoices WHERE id::text LIKE 'd94%';
DELETE FROM ledger_entries WHERE posting_id::text LIKE 'd9c%';
DELETE FROM postings WHERE id::text LIKE 'd9c%';
DELETE FROM contact_payment_accounts WHERE id::text LIKE 'd9b%';
DELETE FROM bank_accounts WHERE id::text LIKE 'd9a2%';
DELETE FROM financial_periods WHERE id::text LIKE 'd9f%';
DELETE FROM management_agreements WHERE id::text LIKE 'd9d%';
DELETE FROM properties WHERE id::text LIKE 'd97%';
DELETE FROM contacts WHERE id::text LIKE 'd95%';
SET session_replication_role = origin;
SELECT test_assert((SELECT count(*) = 0 FROM postings) AND (SELECT count(*) = 0 FROM payouts) AND (SELECT count(*) = 0 FROM bank_matches),
  'clean-up: no committed finance rows remain');
DROP EXTENSION dblink;
\echo '32_financial_concurrency_p9_0: all assertions passed'
