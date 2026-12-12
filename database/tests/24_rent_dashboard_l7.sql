-- =============================================================================
-- L7: the day a charge was closed, the amount owing, the covering open-charges index
-- (migration 0041). Rolled back.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;
SET LOCAL ROLE estatepro_app;
SELECT set_config('app.company_id', 'a0000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.user_id', 'a1000000-0000-0000-0000-000000000001', true);

-- Fixture lease LSE-2026-000001 (active, GHS, Labone Villa in Africa/Accra) has two posted rent charges of 6,000.
SELECT test_assert((SELECT bool_and(closed_on IS NULL) FROM rent_charges), 'charges start without a closed day');

-- ------------------------------------------------- set by the database on the status change
UPDATE rent_charges SET status = 'waived', waived_reason = 'Agreed with the landlord' WHERE id = 'ac000000-0000-0000-0000-000000000002';
SELECT test_assert((SELECT closed_on = (now() AT TIME ZONE 'Africa/Accra')::date FROM rent_charges WHERE id = 'ac000000-0000-0000-0000-000000000002'),
  'waiving a posted charge records the day in the property time zone');
SELECT test_expect_error($$UPDATE rent_charges SET closed_on = '2026-01-01' WHERE id = 'ac000000-0000-0000-0000-000000000002'$$,
  '42501', 'the closed day is fixed once set');
SELECT test_expect_error($$UPDATE rent_charges SET closed_on = NULL WHERE id = 'ac000000-0000-0000-0000-000000000002'$$,
  '42501', 'the closed day cannot be cleared');
SELECT test_expect_error($$UPDATE rent_charges SET status = 'cancelled', closed_on = '2026-01-01' WHERE id = 'ac000000-0000-0000-0000-000000000001'$$,
  '42501', 'a caller cannot choose the closed day');
SELECT test_assert((SELECT closed_on IS NULL AND status = 'posted' FROM rent_charges WHERE id = 'ac000000-0000-0000-0000-000000000001'),
  'the refused change left the charge posted');

-- A scheduled charge cancelled before it was posted was never owed: no closed day.
INSERT INTO rent_charges (id, company_id, lease_id, charge_type, description, due_date, currency_code, amount, status) VALUES
  ('f1000000-0000-0000-0000-000000000024', 'a0000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', 'fee', 'Key fee', '2026-12-01', 'GHS', 50, 'scheduled');
UPDATE rent_charges SET status = 'cancelled' WHERE id = 'f1000000-0000-0000-0000-000000000024';
SELECT test_assert((SELECT closed_on IS NULL FROM rent_charges WHERE id = 'f1000000-0000-0000-0000-000000000024'),
  'a scheduled charge cancelled has no closed day');
SELECT test_expect_error($$INSERT INTO rent_charges (company_id, lease_id, charge_type, description, due_date, currency_code, amount, status, closed_on)
    VALUES ('a0000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', 'fee', 'Fee', '2026-05-01', 'GHS', 10, 'posted', '2026-05-01')$$,
  '23514', 'a posted charge has no closed day');

-- ------------------------------------------------- the amount owing follows allocations and adjustments
SELECT test_assert((SELECT owing_amount = 6000 FROM rent_charges WHERE id = 'ac000000-0000-0000-0000-000000000001'), 'an unpaid charge owes its amount');
SELECT test_expect_error($$UPDATE rent_charges SET owing_amount = 0 WHERE id = 'ac000000-0000-0000-0000-000000000001'$$,
  '428C9', 'the amount owing is generated, never written');
RESET ROLE;
ALTER TABLE rent_charges DISABLE TRIGGER USER;
UPDATE rent_charges SET allocated_amount = 2500, adjusted_amount = -500 WHERE id = 'ac000000-0000-0000-0000-000000000001';
ALTER TABLE rent_charges ENABLE TRIGGER USER;
SELECT test_assert((SELECT owing_amount = 3000 FROM rent_charges WHERE id = 'ac000000-0000-0000-0000-000000000001'),
  'the amount owing is the amount and adjustments less allocations');

-- ------------------------------------------------- the open-charges index covers the arrears columns
SELECT test_assert(
  (SELECT pg_get_indexdef('rent_charges_open_idx'::regclass) LIKE '%INCLUDE (id, currency_code, owing_amount) WHERE ((status = ''posted''::text) AND (owing_amount <> (0)::numeric))'),
  'rent_charges_open_idx covers the arrears columns, for open charges');
SELECT test_assert(to_regclass('rent_charges_closed_idx') IS NOT NULL, 'charges closed after a date are indexed by that date');

ROLLBACK;
