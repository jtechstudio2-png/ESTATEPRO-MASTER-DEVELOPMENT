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
INSERT INTO contact_payment_accounts (id, company_id, contact_id, account_type, account_name, provider_name, country_code, currency_code,
                                      account_number_encrypted, last4, verified_at, verified_by) VALUES
  ('d9b00000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000001', 'bank', 'Kofi Owusu', 'GCB', 'GH', 'GHS', '\x00', '1111', now(), 'a4000000-0000-0000-0000-000000000001'),
  ('d9b00000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'd9500000-0000-0000-0000-000000000001', 'bank', 'Kojo Plumbing', 'GCB', 'GH', 'GHS', '\x00', '4444', now(), 'a4000000-0000-0000-0000-000000000001');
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
SELECT dblink_exec('b', $$INSERT INTO postings (id, company_id, posting_date, currency_code, source_type, source_id, rule_code, description)
  VALUES ('d9c00000-0000-0000-0000-000000000009', 'a0000000-0000-0000-0000-000000000001', '2026-05-31', 'GHS', 'management_fee',
          'd9c10000-0000-0000-0000-000000000009', 'race.serializable', 'Fee at SERIALIZABLE')$$);
SELECT dblink_exec('b', $$INSERT INTO ledger_entries (company_id, posting_id, account_code, ledger_type, contact_id, entry_date, currency_code, debit, credit, description) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000009', 'landlord_ledger', 'landlord', 'a5000000-0000-0000-0000-000000000001', '2026-05-31', 'GHS', 1, 0, 'Fee'),
  ('a0000000-0000-0000-0000-000000000001', 'd9c00000-0000-0000-0000-000000000009', 'agency_income', 'agency', NULL, '2026-05-31', 'GHS', 0, 1, 'Fee')$$);
SELECT dblink_send_query('b', $$UPDATE postings SET status = 'posted' WHERE id = 'd9c00000-0000-0000-0000-000000000009'$$);
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT test_assert(dblink_error_message('b') LIKE '%READ COMMITTED%', 'P9-D3: a posting completed at SERIALIZABLE is refused when the ledgers are checked');
SELECT count(*) FROM dblink_get_result('b', false) AS r(status text);
SELECT dblink_exec('b', 'ROLLBACK');
SELECT test_assert(NOT EXISTS (SELECT 1 FROM payouts WHERE id = 'd9600000-0000-0000-0000-000000000009')
               AND NOT EXISTS (SELECT 1 FROM postings WHERE id = 'd9c00000-0000-0000-0000-000000000009'),
  'isolation: nothing from the refused transactions is kept');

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
DELETE FROM payments WHERE id::text LIKE 'd9e%';
DELETE FROM payouts WHERE id::text LIKE 'd96%';
DELETE FROM supplier_invoices WHERE id::text LIKE 'd94%';
DELETE FROM ledger_entries WHERE posting_id::text LIKE 'd9c%';
DELETE FROM postings WHERE id::text LIKE 'd9c%';
DELETE FROM contact_payment_accounts WHERE id::text LIKE 'd9b%';
DELETE FROM management_agreements WHERE id::text LIKE 'd9d%';
DELETE FROM contacts WHERE id::text LIKE 'd95%';
SET session_replication_role = origin;
SELECT test_assert((SELECT count(*) = 0 FROM postings) AND (SELECT count(*) = 0 FROM payouts) AND (SELECT count(*) = 0 FROM bank_matches),
  'clean-up: no committed finance rows remain');
DROP EXTENSION dblink;
\echo '32_financial_concurrency_p9_0: all assertions passed'
