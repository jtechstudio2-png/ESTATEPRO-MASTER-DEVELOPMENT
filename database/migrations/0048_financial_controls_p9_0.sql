-- =============================================================================
-- P9-0: financial database controls (Phase 9 Readiness Report §12, critical
-- requirements 1 to 11 of §10.1; decisions P9-D1 to P9-D20, conditionally
-- approved 25 December 2026). Database controls only: no posting rule, no
-- endpoint, no payment execution. F1 to F9 stay blocked until G5 (independent
-- accountant review).
--
--  1. Balanced journals (P9-D1): `postings` header; every new ledger line
--     belongs to a posting and an operational account (`ledger_accounts`);
--     a posting is completed only when it has two or more lines in its own
--     currency and date, debits equal credits; a posting left open at commit
--     is refused (deferred constraint trigger).
--  2. Idempotency (P9-D2): one live posting per (company, source type,
--     source id, rule); concurrent duplicates wait on the unique index.
--  3. Immutability (P9-D2): ledger lines append-only (0010); a completed
--     posting never changes except posted → reversed; postings are never
--     deleted, whatever the role.
--  4. Reversals and corrections (P9-D14): a reversal is a mirror posting of
--     a completed posting (same lines, sides swapped), one per posting, dated
--     on or after it, by a member with finance.reverse; the original is then
--     marked reversed and its source may be posted again. Manual journals and
--     opening balances (P9-D19) need finance.post, a reason and a second
--     member's approval. Finance transactions: reversed only once a posted
--     mirror reversal exists.
--  5. Period locking (P9-D11): a locked period is never reopened, changed or
--     deleted; locking needs period.lock; period checks added to postings,
--     payments, deposits, supplier invoices, payouts, commissions and bank
--     matches; `app.period_close_checklist` lists open items.
--  6. Client money (P9-D3): bank lines only on a bank account of the
--     matching purpose and currency; a landlord or deposit ledger never goes
--     below zero (landlord: unless a second member approves an agency
--     advance); money paid out of a client or deposit bank never takes the
--     debited tenant or supplier ledger below zero; client and deposit bank
--     accounts never go below zero; moving money between client/deposit and
--     operating bank accounts needs a second member's approval; receipts on
--     a lease and deposits are never held in an operating account. Balances
--     are checked under a per-ledger lock.
--  7. Payouts (P9-D6): available funds = landlord ledger − float − approved
--     unpaid landlord-chargeable supplier invoices − payouts already
--     requested and not yet posted; checked at request, approval, sending and
--     payment under the same per-ledger lock; account purpose and currency
--     checks; verified payee account; transitions; terms frozen once
--     approved; paid needs a bank reference and an open period.
--  8. Supplier invoices (P9-D7) and commissions (P9-D8): creator ≠
--     approver; approver is the signed-in member with the permission;
--     transitions; terms frozen once approved; above the agreement's
--     expense limit or the accepted quote, approval needs the landlord's
--     recorded approval of at least the invoice total.
--  9. Statements (P9-D5): lines only from the landlord's own ledger in the
--     statement's currency and period; a ledger line on at most one live
--     statement; live statements do not overlap; at issue, totals equal the
--     lines, every ledger line of the period is included, and the opening
--     equals the previous issued closing (or the ledger balance before the
--     period); statements are issued in order.
-- 10. Bank reconciliation (P9-D10): statement batches with balance and date
--     continuity; statement lines immutable except match fields; match
--     records with amounts (split matches sum exactly; never over-matched);
--     unmatching keeps the record, needs a reason and an open period;
--     reconciliation record per account and period, figures computed by the
--     database, preparer ≠ reviewer.
-- 11. Permissions and isolation (P9-D16, §10.1): RLS on every new table,
--     least-privilege grants (no DELETE on money records), portal members
--     see only their own issued statements and never other finance records.
-- 12. Audit (P9-D20): every finance status change writes an audit_logs row
--     in the same transaction, from a register of finance event types;
--     audit_logs stays append-only (0012/0013).
--
-- Non-destructive: no table, column or row is dropped or rewritten. Three
-- checks are replaced (ledger_entries_ledger_type_check and
-- ledger_entries_check1 to admit bank and nominal lines; the single-target
-- match check of bank_statement_lines kept for unbatched lines) and the
-- finance_transactions period trigger is replaced by a guard that includes
-- it. Checks that apply to new rows only are NOT VALID, so any row written
-- before P9-0 is kept as evidence. Tests: database/tests/31_financial_controls_p9_0.sql,
-- 32_financial_concurrency_p9_0.sql.
--
-- Rollback and recovery: see docs/phase-9/P9-0-REPORT.md §4. The file runs
-- as one transaction, so a failure leaves the schema as it was. Once applied,
-- database/rollback/0048_financial_controls_p9_0.down.sql returns the schema
-- to its 0047 state (tested against a database built from 0001 to 0047); it
-- refuses to run while P9-0 tables or columns hold rows, which are financial
-- evidence and must be exported first.
-- =============================================================================

-- One transaction: the migration applies completely or not at all.
BEGIN;

-- ------------------------------------------------- 0. evidence before change
DO $$
DECLARE
  t text;
  n bigint;
BEGIN
  FOREACH t IN ARRAY ARRAY['ledger_entries', 'finance_transactions', 'statements', 'statement_lines', 'payouts',
                           'supplier_invoices', 'commissions', 'bank_statement_lines', 'payments', 'deposits', 'financial_periods'] LOOP
    EXECUTE format('SELECT count(*) FROM %I', t) INTO n;
    RAISE NOTICE 'P9-0 pre-migration rows in %: %', t, n;
  END LOOP;
END
$$;

-- ------------------------------------------------- helpers
-- Whether a staff membership of the company holds a permission (any scope).
CREATE FUNCTION app.membership_has_permission(p_company_id uuid, p_membership_id uuid, p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM company_memberships m
      JOIN role_permissions rp ON rp.role_id = m.role_id
     WHERE m.company_id = p_company_id AND m.id = p_membership_id
       AND m.status = 'active' AND m.membership_type = 'staff'
       AND rp.permission_key = p_key AND (rp.company_id IS NULL OR rp.company_id = p_company_id))
$$;

-- An approval is recorded by the signed-in member, who holds the permission.
-- The API cannot name someone else as approver.
CREATE FUNCTION app.assert_finance_actor(p_company_id uuid, p_membership_id uuid, p_key text, p_what text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app AS $$
BEGIN
  IF p_membership_id IS NULL OR p_membership_id IS DISTINCT FROM app.current_membership_id() THEN
    RAISE EXCEPTION '% must be recorded by the signed-in member', p_what USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT app.membership_has_permission(p_company_id, p_membership_id, p_key) THEN
    RAISE EXCEPTION '% needs the % permission', p_what, p_key USING ERRCODE = 'insufficient_privilege';
  END IF;
END
$$;

-- The member recorded as requesting, entering or preparing something is the
-- signed-in member: nobody records work in another member's name, so the
-- separation-of-duties checks compare two real people.
CREATE FUNCTION app.assert_recorded_by_self(p_membership_id uuid, p_what text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app AS $$
BEGIN
  IF p_membership_id IS NULL OR p_membership_id IS DISTINCT FROM app.current_membership_id() THEN
    RAISE EXCEPTION '% is recorded by the signed-in member, never in another member''s name', p_what
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END
$$;

-- Transaction-scoped lock on one ledger or bank account. Every path that
-- reduces a balance takes it before reading the balance.
-- The lock protects a balance only if the reads after it see what the
-- previous holder committed. That holds at READ COMMITTED (each statement
-- takes a new snapshot); at REPEATABLE READ or SERIALIZABLE the snapshot can
-- predate the lock, and two payouts were shown to overspend. Financial writes
-- therefore run at READ COMMITTED, or are refused.
CREATE FUNCTION app.finance_lock(p_key text) RETURNS void
LANGUAGE plpgsql VOLATILE AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'financial writes run at READ COMMITTED isolation (this transaction is %)',
      upper(current_setting('transaction_isolation')) USING ERRCODE = 'invalid_transaction_state';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('estatepro.finance:' || p_key, 0));
END
$$;

CREATE FUNCTION app.party_lock_key(p_company_id uuid, p_ledger_type text, p_contact_id uuid, p_currency char(3)) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT 'party:' || p_company_id || ':' || p_ledger_type || ':' || p_contact_id || ':' || p_currency
$$;

-- ------------------------------------------------- 5. financial periods
CREATE FUNCTION app.financial_periods_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'locked' THEN
      RAISE EXCEPTION 'a locked financial period cannot be deleted' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'locked' THEN
    RAISE EXCEPTION 'the financial period % to % is locked; it cannot be reopened or changed', OLD.period_start, OLD.period_end
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Through the application a lock is recorded by the signed-in member;
  -- administrative roles (platform operations) still need a member holding
  -- period.lock named as locked_by.
  IF NEW.status = 'locked' AND current_user = 'estatepro_app' THEN
    PERFORM app.assert_finance_actor(NEW.company_id, NEW.locked_by, 'period.lock', 'locking a financial period');
  ELSIF NEW.status = 'locked' AND NOT app.membership_has_permission(NEW.company_id, NEW.locked_by, 'period.lock') THEN
    RAISE EXCEPTION 'locking a financial period needs the period.lock permission' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER financial_periods_guard BEFORE INSERT OR UPDATE OR DELETE ON financial_periods
  FOR EACH ROW EXECUTE FUNCTION app.financial_periods_guard();

-- ------------------------------------------------- 1. chart of operational accounts
CREATE TABLE ledger_accounts (
  code          text  PRIMARY KEY,
  name          text  NOT NULL,
  ledger_type   text  NOT NULL CHECK (ledger_type IN ('landlord', 'tenant', 'supplier', 'agency', 'deposit', 'bank', 'nominal')),
  bank_purpose  text  CHECK (bank_purpose IN ('client_money', 'deposit_holding', 'operating')),
  CHECK ((ledger_type = 'bank') = (bank_purpose IS NOT NULL))
);
COMMENT ON TABLE ledger_accounts IS 'P9-D1: operational accounts of the readiness report §4. Platform reference data; changed only by migration.';
INSERT INTO ledger_accounts (code, name, ledger_type, bank_purpose) VALUES
  ('client_bank',        'Client bank',                'bank',     'client_money'),
  ('deposit_bank',       'Deposit bank',               'bank',     'deposit_holding'),
  ('operating_bank',     'Operating bank',             'bank',     'operating'),
  ('landlord_ledger',    'Landlord ledger',            'landlord', NULL),
  ('tenant_ledger',      'Tenant ledger',              'tenant',   NULL),
  ('deposit_ledger',     'Deposit ledger',             'deposit',  NULL),
  ('supplier_ledger',    'Supplier ledger',            'supplier', NULL),
  ('agency_income',      'Agency income',              'agency',   NULL),
  ('tax_payable',        'Tax payable',                'nominal',  NULL),
  ('commission_payable', 'Commission payable',         'nominal',  NULL),
  ('suspense',           'Unallocated and suspense',   'nominal',  NULL);
CREATE TRIGGER ledger_accounts_read_only BEFORE UPDATE OR DELETE ON ledger_accounts
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

-- ------------------------------------------------- 1-4. postings
CREATE TABLE postings (
  id                   uuid           PRIMARY KEY DEFAULT app.uuid_v7(),
  company_id           uuid           NOT NULL REFERENCES companies (id),
  posting_date         date           NOT NULL,
  currency_code        char(3)        NOT NULL REFERENCES currencies (code),
  source_type          text           NOT NULL CHECK (source_type IN (
                         'payment', 'payment_allocation', 'payment_unwind', 'rent_charge', 'rent_charge_adjustment',
                         'deposit', 'deposit_return', 'deposit_deduction', 'supplier_invoice', 'payout', 'commission',
                         'management_fee', 'finance_transaction', 'bank_line', 'manual_journal', 'opening_balance', 'reversal')),
  source_id            uuid           NOT NULL,
  rule_code            text           NOT NULL CHECK (rule_code ~ '^[a-z][a-z0-9_.]{1,62}$'),
  description          text           NOT NULL CHECK (btrim(description) <> ''),
  status               text           NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'posted', 'reversed')),
  reversal_of_id       uuid,
  created_by           uuid,
  approved_by          uuid,
  approved_at          timestamptz,
  advance_approved_by  uuid,
  posted_at            timestamptz,
  reversed_at          timestamptz,
  created_at           timestamptz    NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, reversal_of_id) REFERENCES postings (company_id, id),
  FOREIGN KEY (company_id, created_by) REFERENCES company_memberships (company_id, id),
  FOREIGN KEY (company_id, approved_by) REFERENCES company_memberships (company_id, id),
  FOREIGN KEY (company_id, advance_approved_by) REFERENCES company_memberships (company_id, id),
  CHECK ((source_type = 'reversal') = (reversal_of_id IS NOT NULL)),
  CHECK (source_type <> 'reversal' OR source_id = reversal_of_id),
  CHECK ((status = 'open') = (posted_at IS NULL)),
  CHECK ((status = 'reversed') = (reversed_at IS NOT NULL)),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  CHECK (approved_by IS NULL OR approved_by IS DISTINCT FROM created_by),
  -- An agency advance needs a recorded preparer and a different approver:
  -- with no preparer on record, the approver could be the person who wrote it.
  CHECK (advance_approved_by IS NULL OR (created_by IS NOT NULL AND advance_approved_by <> created_by))
);
COMMENT ON TABLE postings IS 'P9-D1/D2/D14: balanced journal header. Lines are ledger_entries.posting_id. Completed postings never change except posted → reversed.';
COMMENT ON COLUMN postings.rule_code IS 'Posting rule that produced it. Rules come with F1, after G5; until then only the database controls exist.';
CREATE UNIQUE INDEX postings_source_idx ON postings (company_id, source_type, source_id, rule_code) WHERE status <> 'reversed';
CREATE UNIQUE INDEX postings_one_reversal_idx ON postings (company_id, reversal_of_id) WHERE reversal_of_id IS NOT NULL;
CREATE INDEX postings_date_idx ON postings (company_id, posting_date);

ALTER TABLE ledger_entries
  ADD COLUMN posting_id uuid,
  ADD COLUMN account_code text REFERENCES ledger_accounts (code),
  ADD COLUMN bank_account_id uuid,
  ADD CONSTRAINT ledger_entries_posting_fk FOREIGN KEY (company_id, posting_id) REFERENCES postings (company_id, id),
  ADD CONSTRAINT ledger_entries_bank_account_fk FOREIGN KEY (company_id, bank_account_id) REFERENCES bank_accounts (company_id, id),
  ADD CONSTRAINT ledger_entries_posting_required CHECK (posting_id IS NOT NULL AND account_code IS NOT NULL) NOT VALID,
  DROP CONSTRAINT ledger_entries_ledger_type_check,
  ADD CONSTRAINT ledger_entries_ledger_type_check
    CHECK (ledger_type IN ('landlord', 'tenant', 'supplier', 'agency', 'deposit', 'bank', 'nominal')),
  DROP CONSTRAINT ledger_entries_check1,
  ADD CONSTRAINT ledger_entries_check1 CHECK ((ledger_type IN ('agency', 'bank', 'nominal')) = (contact_id IS NULL)),
  ADD CONSTRAINT ledger_entries_bank_line CHECK ((ledger_type = 'bank') = (bank_account_id IS NOT NULL));
CREATE INDEX ledger_entries_posting_idx ON ledger_entries (company_id, posting_id);
CREATE INDEX ledger_entries_bank_idx ON ledger_entries (company_id, bank_account_id, entry_date) WHERE bank_account_id IS NOT NULL;
COMMENT ON COLUMN ledger_entries.posting_id IS 'P9-D1: the balanced posting this line belongs to; required for every line written from P9-0.';

-- Balance of a party ledger: credit − debit (what the company holds for the party).
CREATE FUNCTION app.party_balance(p_company_id uuid, p_ledger_type text, p_contact_id uuid, p_currency char(3)) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT coalesce(sum(credit - debit), 0) FROM ledger_entries
   WHERE company_id = p_company_id AND ledger_type = p_ledger_type AND contact_id = p_contact_id AND currency_code = p_currency
$$;

-- Balance of a bank account in the ledger: debit − credit (money held).
CREATE FUNCTION app.bank_ledger_balance(p_company_id uuid, p_bank_account_id uuid, p_as_of date DEFAULT NULL) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT coalesce(sum(debit - credit), 0) FROM ledger_entries
   WHERE company_id = p_company_id AND bank_account_id = p_bank_account_id
     AND (p_as_of IS NULL OR entry_date <= p_as_of)
$$;

-- A line joins an open posting of its own company, currency and date, on an
-- account that matches its ledger and, for bank lines, the bank account's
-- purpose and currency.
CREATE FUNCTION app.ledger_entries_posting_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  p postings%ROWTYPE;
  acct ledger_accounts%ROWTYPE;
  bank bank_accounts%ROWTYPE;
BEGIN
  IF NEW.posting_id IS NULL THEN
    RETURN NEW;   -- refused by ledger_entries_posting_required
  END IF;
  SELECT * INTO p FROM postings WHERE company_id = NEW.company_id AND id = NEW.posting_id;
  IF p.status IS DISTINCT FROM 'open' THEN
    RAISE EXCEPTION 'posting % is %; lines are added only while it is being built', NEW.posting_id, coalesce(p.status, 'missing')
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.currency_code <> p.currency_code OR NEW.entry_date <> p.posting_date THEN
    RAISE EXCEPTION 'a posting line has the posting''s currency (%) and date (%)', p.currency_code, p.posting_date
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO acct FROM ledger_accounts WHERE code = NEW.account_code;
  IF acct.ledger_type IS DISTINCT FROM NEW.ledger_type THEN
    RAISE EXCEPTION 'account % belongs to the % ledger, not %', NEW.account_code, acct.ledger_type, NEW.ledger_type
      USING ERRCODE = 'check_violation';
  END IF;
  IF acct.ledger_type = 'bank' THEN
    SELECT * INTO bank FROM bank_accounts WHERE company_id = NEW.company_id AND id = NEW.bank_account_id;
    IF bank.account_purpose IS DISTINCT FROM acct.bank_purpose THEN
      RAISE EXCEPTION 'account % is used only with a % bank account', NEW.account_code, acct.bank_purpose
        USING ERRCODE = 'check_violation';
    END IF;
    IF bank.currency_code <> NEW.currency_code THEN
      RAISE EXCEPTION 'bank account % holds %, not %', bank.name, bank.currency_code, NEW.currency_code
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER ledger_entries_posting_guard BEFORE INSERT ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION app.ledger_entries_posting_guard();

-- Client-money checks of a posting being completed (P9-D3). Runs under a
-- lock on every party ledger and bank account the posting touches, taken in
-- a fixed order, so concurrent postings see each other's committed lines.
CREATE FUNCTION app.posting_money_checks(p postings) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  r record;
  money_out boolean;
  client_side boolean;
  office_side boolean;
BEGIN
  FOR r IN SELECT DISTINCT CASE WHEN ledger_type = 'bank' THEN 'bank:' || company_id || ':' || bank_account_id
                                ELSE app.party_lock_key(company_id, ledger_type, contact_id, currency_code) END AS k
             FROM ledger_entries
            WHERE company_id = p.company_id AND posting_id = p.id
              AND (ledger_type = 'bank' OR contact_id IS NOT NULL)
            ORDER BY 1 LOOP
    PERFORM app.finance_lock(r.k);
  END LOOP;

  SELECT bool_or(l.ledger_type = 'bank' AND l.credit > 0 AND a.bank_purpose IN ('client_money', 'deposit_holding')),
         bool_or(a.bank_purpose IN ('client_money', 'deposit_holding')),
         bool_or(a.bank_purpose = 'operating')
    INTO money_out, client_side, office_side
    FROM ledger_entries l JOIN ledger_accounts a ON a.code = l.account_code
   WHERE l.company_id = p.company_id AND l.posting_id = p.id;

  -- Party ledgers debited by this posting.
  FOR r IN SELECT ledger_type, contact_id, sum(debit) - sum(credit) AS net_debit
             FROM ledger_entries
            WHERE company_id = p.company_id AND posting_id = p.id AND contact_id IS NOT NULL
            GROUP BY ledger_type, contact_id
           HAVING sum(debit) > sum(credit) LOOP
    IF app.party_balance(p.company_id, r.ledger_type, r.contact_id, p.currency_code) < 0 THEN
      IF r.ledger_type = 'landlord' AND p.advance_approved_by IS NOT NULL THEN
        CONTINUE;   -- agency advance approved by a second member
      ELSIF r.ledger_type IN ('landlord', 'deposit') THEN
        RAISE EXCEPTION 'this posting would take the % ledger of contact % below zero in %; client money is never used for another client',
          r.ledger_type, r.contact_id, p.currency_code USING ERRCODE = 'check_violation';
      ELSIF money_out THEN
        RAISE EXCEPTION 'money paid out of a client account cannot take the % ledger of contact % below zero',
          r.ledger_type, r.contact_id USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END LOOP;

  -- A payout's posting debits only the landlords the payout is for: the
  -- payee of a landlord payout, or the landlords with an active agreement
  -- on the property of a supplier invoice charged to the landlord. A
  -- funded but unrelated landlord's ledger is never used to pay it.
  IF p.source_type = 'payout' AND EXISTS (
       SELECT 1 FROM ledger_entries le
         JOIN payouts po ON po.company_id = le.company_id AND po.id = p.source_id
        WHERE le.company_id = p.company_id AND le.posting_id = p.id AND le.ledger_type = 'landlord'
          AND (po.payee_type = 'landlord' OR po.supplier_invoice_id IS NOT NULL)
        GROUP BY le.contact_id, po.payee_type, po.payee_contact_id, po.supplier_invoice_id
       HAVING sum(le.debit) > sum(le.credit)
          AND CASE WHEN po.payee_type = 'landlord' THEN le.contact_id IS DISTINCT FROM po.payee_contact_id
                   ELSE NOT EXISTS (SELECT 1 FROM supplier_invoices si JOIN management_agreements ma
                                       ON ma.company_id = si.company_id AND ma.property_id = si.property_id AND ma.status = 'active'
                                    WHERE si.company_id = p.company_id AND si.id = po.supplier_invoice_id
                                      AND si.chargeable_to = 'landlord' AND ma.landlord_contact_id = le.contact_id)
              END) THEN
    RAISE EXCEPTION 'a payout''s posting debits only the landlord it pays for: the payee, or the landlord of the invoice''s property'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Client and deposit bank accounts are never overdrawn in the ledger.
  FOR r IN SELECT l.bank_account_id
             FROM ledger_entries l JOIN ledger_accounts a ON a.code = l.account_code
            WHERE l.company_id = p.company_id AND l.posting_id = p.id AND a.bank_purpose IN ('client_money', 'deposit_holding')
            GROUP BY l.bank_account_id
           HAVING sum(l.credit) > sum(l.debit) LOOP
    IF app.bank_ledger_balance(p.company_id, r.bank_account_id) < 0 THEN
      RAISE EXCEPTION 'this posting would overdraw client or deposit bank account %', r.bank_account_id
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;

  -- Moving money between client/deposit and operating bank accounts.
  IF client_side AND office_side AND p.approved_by IS NULL THEN
    RAISE EXCEPTION 'moving money between client and operating bank accounts needs a second member''s approval'
      USING ERRCODE = 'check_violation';
  END IF;
END
$$;

CREATE FUNCTION app.postings_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  orig postings%ROWTYPE;
  n integer;
  total_debit numeric;
  total_credit numeric;
  old_j jsonb;
  new_j jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'postings are never deleted; post a reversal instead' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'open' OR NEW.posted_at IS NOT NULL OR NEW.reversed_at IS NOT NULL THEN
      RAISE EXCEPTION 'a posting starts open; it is completed once its lines balance' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.created_by IS NOT NULL THEN
      PERFORM app.assert_recorded_by_self(NEW.created_by, 'a posting''s preparer');
    END IF;
    PERFORM app.assert_period_open(NEW.company_id, NEW.posting_date);
    IF NEW.approved_by IS NOT NULL THEN
      PERFORM app.assert_finance_actor(NEW.company_id, NEW.approved_by, 'finance.post', 'approving a posting');
      NEW.approved_at := now();
    END IF;
    IF NEW.advance_approved_by IS NOT NULL THEN
      PERFORM app.assert_finance_actor(NEW.company_id, NEW.advance_approved_by, 'payout.approve', 'approving an agency advance');
    END IF;
    IF NEW.reversal_of_id IS NOT NULL THEN
      SELECT * INTO orig FROM postings WHERE company_id = NEW.company_id AND id = NEW.reversal_of_id;
      IF orig.status IS DISTINCT FROM 'posted' OR orig.reversal_of_id IS NOT NULL THEN
        RAISE EXCEPTION 'only a completed posting that is not itself a reversal can be reversed' USING ERRCODE = 'check_violation';
      END IF;
      IF orig.currency_code <> NEW.currency_code OR NEW.posting_date < orig.posting_date THEN
        RAISE EXCEPTION 'a reversal has the original''s currency and is dated on or after it' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF OLD.status = 'open' THEN
    old_j := to_jsonb(OLD) - ARRAY['status', 'posted_at', 'approved_by', 'approved_at', 'advance_approved_by'];
    new_j := to_jsonb(NEW) - ARRAY['status', 'posted_at', 'approved_by', 'approved_at', 'advance_approved_by'];
    IF old_j IS DISTINCT FROM new_j THEN
      RAISE EXCEPTION 'a posting''s source, date, currency and description are fixed' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.status = 'reversed' THEN
      RAISE EXCEPTION 'an open posting cannot be reversed' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.approved_by IS DISTINCT FROM OLD.approved_by AND NEW.approved_by IS NOT NULL THEN
      PERFORM app.assert_finance_actor(NEW.company_id, NEW.approved_by, 'finance.post', 'approving a posting');
      NEW.approved_at := now();
    END IF;
    IF NEW.advance_approved_by IS DISTINCT FROM OLD.advance_approved_by AND NEW.advance_approved_by IS NOT NULL THEN
      PERFORM app.assert_finance_actor(NEW.company_id, NEW.advance_approved_by, 'payout.approve', 'approving an agency advance');
    END IF;
    IF NEW.status = 'posted' THEN
      SELECT count(*), coalesce(sum(debit), 0), coalesce(sum(credit), 0) INTO n, total_debit, total_credit
        FROM ledger_entries WHERE company_id = NEW.company_id AND posting_id = NEW.id;
      IF n < 2 OR total_debit <> total_credit OR total_debit = 0 THEN
        RAISE EXCEPTION 'posting does not balance: % lines, debits %, credits %', n, total_debit, total_credit
          USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.source_type IN ('manual_journal', 'opening_balance') THEN
        IF NEW.created_by IS NULL OR NEW.approved_by IS NULL
           OR NOT app.membership_has_permission(NEW.company_id, NEW.created_by, 'finance.post') THEN
          RAISE EXCEPTION 'a % is prepared by one member with finance.post and approved by another', NEW.source_type
            USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      IF NEW.source_type = 'reversal' THEN
        PERFORM app.assert_finance_actor(NEW.company_id, NEW.created_by, 'finance.reverse', 'a reversal');
        IF EXISTS (
             (SELECT account_code, ledger_type, contact_id, bank_account_id, property_id, lease_id, credit, debit
                FROM ledger_entries WHERE company_id = NEW.company_id AND posting_id = NEW.reversal_of_id
              EXCEPT ALL
              SELECT account_code, ledger_type, contact_id, bank_account_id, property_id, lease_id, debit, credit
                FROM ledger_entries WHERE company_id = NEW.company_id AND posting_id = NEW.id)
             UNION ALL
             (SELECT account_code, ledger_type, contact_id, bank_account_id, property_id, lease_id, debit, credit
                FROM ledger_entries WHERE company_id = NEW.company_id AND posting_id = NEW.id
              EXCEPT ALL
              SELECT account_code, ledger_type, contact_id, bank_account_id, property_id, lease_id, credit, debit
                FROM ledger_entries WHERE company_id = NEW.company_id AND posting_id = NEW.reversal_of_id)) THEN
          RAISE EXCEPTION 'a reversal mirrors the original posting line for line' USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      PERFORM app.posting_money_checks(NEW);
      NEW.posted_at := now();
    END IF;
    RETURN NEW;
  END IF;

  -- Completed postings: only posted → reversed, once a completed reversal exists.
  IF OLD.status = 'posted' AND NEW.status = 'reversed'
     AND (to_jsonb(OLD) - ARRAY['status', 'reversed_at']) = (to_jsonb(NEW) - ARRAY['status', 'reversed_at'])
     AND EXISTS (SELECT 1 FROM postings r WHERE r.company_id = OLD.company_id AND r.reversal_of_id = OLD.id AND r.status = 'posted') THEN
    NEW.reversed_at := now();
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'posting % is % and cannot be changed; post a reversal instead', OLD.id, OLD.status
    USING ERRCODE = 'insufficient_privilege';
END
$$;
CREATE TRIGGER postings_guard BEFORE INSERT OR UPDATE OR DELETE ON postings
  FOR EACH ROW EXECUTE FUNCTION app.postings_guard();

-- Completing a reversal marks the original reversed in the same statement.
-- Definer: the runtime role cannot write status 'reversed' or reversed_at
-- itself; only completing a posted reversal does (P9-D14).
CREATE FUNCTION app.postings_mark_reversed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app AS $$
BEGIN
  UPDATE postings SET status = 'reversed', reversed_at = now()
   WHERE company_id = NEW.company_id AND id = NEW.reversal_of_id;
  RETURN NULL;
END
$$;
CREATE TRIGGER postings_mark_reversed AFTER UPDATE OF status ON postings
  FOR EACH ROW WHEN (OLD.status = 'open' AND NEW.status = 'posted' AND NEW.reversal_of_id IS NOT NULL)
  EXECUTE FUNCTION app.postings_mark_reversed();

-- At commit: no posting is left open, and every line's posting balances.
CREATE FUNCTION app.postings_complete_at_commit() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  p_status text;
  unbalanced boolean;
BEGIN
  SELECT status INTO p_status FROM postings WHERE company_id = NEW.company_id AND id = NEW.id;
  IF p_status = 'open' THEN
    RAISE EXCEPTION 'posting % was left open; a posting is completed (balanced) or rolled back', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(debit), 0) <> coalesce(sum(credit), 0) OR count(*) < 2 INTO unbalanced
    FROM ledger_entries WHERE company_id = NEW.company_id AND posting_id = NEW.id;
  IF unbalanced THEN
    RAISE EXCEPTION 'posting % does not balance at commit', NEW.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER postings_complete AFTER INSERT ON postings
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.postings_complete_at_commit();

-- ------------------------------------------------- 4. finance transactions: controlled reversal
CREATE FUNCTION app.finance_transactions_reversal_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  orig finance_transactions%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM app.assert_period_open(OLD.company_id, OLD.txn_date);
    RETURN OLD;
  END IF;
  -- A reversal is checked against its original when it is entered, whenever
  -- it changes while a draft, and when it is posted: an edit can never turn
  -- a valid draft reversal into a wrong posted one.
  IF NEW.reversal_of_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.reversal_of_id IS DISTINCT FROM OLD.reversal_of_id OR OLD.status = 'draft') THEN
    SELECT * INTO orig FROM finance_transactions WHERE company_id = NEW.company_id AND id = NEW.reversal_of_id;
    IF orig.status IS DISTINCT FROM 'posted' OR orig.reversal_of_id IS NOT NULL THEN
      RAISE EXCEPTION 'only a posted transaction that is not itself a reversal can be reversed' USING ERRCODE = 'check_violation';
    END IF;
    IF orig.txn_type <> NEW.txn_type OR orig.currency_code <> NEW.currency_code OR orig.amount <> NEW.amount
       OR orig.tax_amount <> NEW.tax_amount OR NEW.txn_date < orig.txn_date
       OR NEW.direction <> (CASE orig.direction WHEN 'in' THEN 'out' WHEN 'out' THEN 'in' ELSE 'internal' END) THEN
      RAISE EXCEPTION 'a reversal mirrors the original: same type, currency and amounts, opposite direction, dated on or after it'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    PERFORM app.assert_period_open(NEW.company_id, NEW.txn_date);
    RETURN NEW;
  END IF;
  IF NEW.status = 'reversed' AND OLD.status IS DISTINCT FROM 'reversed' THEN
    IF OLD.status <> 'posted' OR NOT EXISTS (
         SELECT 1 FROM finance_transactions r
          WHERE r.company_id = OLD.company_id AND r.reversal_of_id = OLD.id AND r.status = 'posted') THEN
      RAISE EXCEPTION 'a transaction is marked reversed only once its posted reversal exists' USING ERRCODE = 'check_violation';
    END IF;
    -- Marking a transaction of a locked period reversed changes no amount:
    -- the reversal itself is dated in an open period.
    IF (to_jsonb(OLD) - ARRAY['status', 'reversed_at', 'updated_at', 'version'])
       = (to_jsonb(NEW) - ARRAY['status', 'reversed_at', 'updated_at', 'version']) THEN
      RETURN NEW;
    END IF;
  END IF;
  PERFORM app.assert_period_open(OLD.company_id, OLD.txn_date);
  PERFORM app.assert_period_open(NEW.company_id, NEW.txn_date);
  RETURN NEW;
END
$$;
DROP TRIGGER finance_transactions_open_period ON finance_transactions;
CREATE TRIGGER finance_transactions_open_period BEFORE INSERT OR UPDATE OR DELETE ON finance_transactions
  FOR EACH ROW EXECUTE FUNCTION app.finance_transactions_reversal_guard();

-- ------------------------------------------------- 5, 6, 9. payments and deposits
-- Payments: period checked when a receipt is recorded, removed or its terms
-- change. A status change (bounce, refund, void) passes: its allocation
-- reversals are dated in an open period by app.unwind_payment (0035).
CREATE FUNCTION app.payments_money_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  bank bank_accounts%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM app.assert_period_open(OLD.company_id, OLD.received_on);
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND (OLD.received_on, OLD.amount, OLD.currency_code, OLD.bank_account_id, OLD.lease_id)
                          IS NOT DISTINCT FROM (NEW.received_on, NEW.amount, NEW.currency_code, NEW.bank_account_id, NEW.lease_id) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    PERFORM app.assert_period_open(OLD.company_id, OLD.received_on);
  END IF;
  PERFORM app.assert_period_open(NEW.company_id, NEW.received_on);
  IF NEW.bank_account_id IS NOT NULL THEN
    SELECT * INTO bank FROM bank_accounts WHERE company_id = NEW.company_id AND id = NEW.bank_account_id;
    IF bank.currency_code <> NEW.currency_code THEN
      RAISE EXCEPTION 'a % receipt cannot be recorded in the % account %', NEW.currency_code, bank.currency_code, bank.name
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.lease_id IS NOT NULL AND bank.account_purpose = 'operating' THEN
      RAISE EXCEPTION 'money received on a lease is client money and is not held in an operating account'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER payments_money_guard BEFORE INSERT OR UPDATE OR DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION app.payments_money_guard();

CREATE FUNCTION app.deposits_money_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  bank bank_accounts%ROWTYPE;
  tz text;
BEGIN
  IF NEW.holding_account_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR (NEW.holding_account_id, NEW.currency_code) IS DISTINCT FROM (OLD.holding_account_id, OLD.currency_code)) THEN
    SELECT * INTO bank FROM bank_accounts WHERE company_id = NEW.company_id AND id = NEW.holding_account_id;
    IF bank.currency_code <> NEW.currency_code THEN
      RAISE EXCEPTION 'a % deposit cannot be held in the % account %', NEW.currency_code, bank.currency_code, bank.name
        USING ERRCODE = 'check_violation';
    END IF;
    IF bank.account_purpose = 'operating' THEN
      RAISE EXCEPTION 'a deposit is client money and is not held in an operating account' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.received_on IS NOT NULL THEN
      PERFORM app.assert_period_open(NEW.company_id, NEW.received_on);
    END IF;
    RETURN NEW;
  END IF;
  IF (OLD.amount, OLD.received_on) IS DISTINCT FROM (NEW.amount, NEW.received_on) THEN
    IF OLD.received_on IS NOT NULL THEN
      PERFORM app.assert_period_open(OLD.company_id, OLD.received_on);
    END IF;
    IF NEW.received_on IS NOT NULL THEN
      PERFORM app.assert_period_open(NEW.company_id, NEW.received_on);
    END IF;
  END IF;
  IF (OLD.returned_amount, OLD.returned_at) IS DISTINCT FROM (NEW.returned_amount, NEW.returned_at) THEN
    SELECT p.timezone INTO tz FROM leases l
      JOIN units u ON u.company_id = l.company_id AND u.id = l.unit_id
      JOIN properties p ON p.company_id = u.company_id AND p.id = u.property_id
     WHERE l.company_id = NEW.company_id AND l.id = NEW.lease_id;
    IF OLD.returned_at IS NOT NULL THEN
      PERFORM app.assert_period_open(OLD.company_id, (OLD.returned_at AT TIME ZONE coalesce(tz, 'UTC'))::date);
    END IF;
    IF NEW.returned_at IS NOT NULL THEN
      PERFORM app.assert_period_open(NEW.company_id, (NEW.returned_at AT TIME ZONE coalesce(tz, 'UTC'))::date);
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER deposits_money_guard BEFORE INSERT OR UPDATE ON deposits
  FOR EACH ROW EXECUTE FUNCTION app.deposits_money_guard();

-- ------------------------------------------------- 8. supplier invoices (P9-D7)
ALTER TABLE supplier_invoices
  ADD CONSTRAINT supplier_invoices_created_by_fk FOREIGN KEY (company_id, created_by) REFERENCES company_memberships (company_id, id) NOT VALID,
  ADD CONSTRAINT supplier_invoices_creator_required CHECK (created_by IS NOT NULL) NOT VALID,
  ADD CONSTRAINT supplier_invoices_creator_not_approver CHECK (approved_by IS NULL OR approved_by <> created_by) NOT VALID,
  ADD CONSTRAINT supplier_invoices_approved_at CHECK (status NOT IN ('approved', 'scheduled', 'paid') OR approved_at IS NOT NULL) NOT VALID;

-- The landlord's approval an invoice needs, or NULL. Above the agreement's
-- expense limit or above the accepted quote, the work order must carry the
-- landlord's recorded approval of at least the invoice total in its currency.
CREATE FUNCTION app.supplier_invoice_landlord_approval_gap(inv supplier_invoices) RETURNS text
LANGUAGE plpgsql STABLE AS $$
DECLARE
  total numeric := inv.amount + inv.tax_amount;
  over_limit boolean;
  over_quote boolean;
  mr record;
BEGIN
  IF inv.chargeable_to <> 'landlord' THEN
    RETURN NULL;
  END IF;
  SELECT bool_or(ma.currency_code <> inv.currency_code OR total > ma.expense_approval_limit) INTO over_limit
    FROM management_agreements ma
   WHERE ma.company_id = inv.company_id AND ma.property_id = inv.property_id AND ma.status = 'active'
     AND ma.expense_approval_limit IS NOT NULL AND (ma.unit_id IS NULL OR ma.unit_id = inv.unit_id);
  IF inv.maintenance_request_id IS NOT NULL THEN
    SELECT bool_or(q.currency_code <> inv.currency_code OR total > q.amount + q.tax_amount) INTO over_quote
      FROM maintenance_quotes q
     WHERE q.company_id = inv.company_id AND q.request_id = inv.maintenance_request_id AND q.status = 'accepted';
  END IF;
  IF NOT coalesce(over_limit, false) AND NOT coalesce(over_quote, false) THEN
    RETURN NULL;
  END IF;
  SELECT approval_status, approval_amount, approval_currency_code INTO mr
    FROM maintenance_requests WHERE company_id = inv.company_id AND id = inv.maintenance_request_id;
  IF mr.approval_status = 'approved' AND mr.approval_currency_code = inv.currency_code AND mr.approval_amount >= total THEN
    RETURN NULL;
  END IF;
  RETURN CASE WHEN coalesce(over_quote, false) THEN 'above the accepted quote' ELSE 'above the agreement''s expense limit' END;
END
$$;

CREATE FUNCTION app.supplier_invoices_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  frozen text[] := ARRAY['supplier_contact_id', 'invoice_number', 'invoice_date', 'due_date', 'currency_code', 'amount',
                         'tax_amount', 'chargeable_to', 'property_id', 'unit_id', 'maintenance_request_id', 'created_by',
                         'approved_by', 'approved_at', 'company_id', 'id', 'created_at'];
  gap text;
  landlord uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'received' THEN
      RAISE EXCEPTION 'a % supplier invoice is never deleted; void it instead', OLD.status USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM app.assert_period_open(OLD.company_id, OLD.invoice_date);
    RETURN OLD;
  END IF;
  IF NEW.approved_by IS NOT NULL AND NEW.approved_by = NEW.created_by THEN
    RAISE EXCEPTION 'the member who entered a supplier invoice cannot approve it' USING ERRCODE = 'check_violation';
  END IF;
  -- Who entered an invoice never changes, so the approver can never be made
  -- to look like a second person (not even in the approving statement).
  IF TG_OP = 'UPDATE' AND NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'the member who entered a supplier invoice is fixed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'received' OR NEW.approved_by IS NOT NULL THEN
      RAISE EXCEPTION 'a supplier invoice is entered as received and approved afterwards' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM app.assert_recorded_by_self(NEW.created_by, 'a supplier invoice''s entry');
    PERFORM app.assert_period_open(NEW.company_id, NEW.invoice_date);
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'received' AND NEW.status IN ('approved', 'disputed', 'void'))
    OR (OLD.status = 'disputed' AND NEW.status IN ('received', 'void'))
    OR (OLD.status = 'approved' AND NEW.status IN ('scheduled', 'paid', 'void'))
    OR (OLD.status = 'scheduled' AND NEW.status IN ('approved', 'paid', 'void'))) THEN
    RAISE EXCEPTION 'a % supplier invoice cannot become %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.status IN ('approved', 'scheduled', 'paid', 'void') THEN
    IF (to_jsonb(OLD) - (SELECT array_agg(k) FROM jsonb_object_keys(to_jsonb(OLD)) k WHERE k <> ALL (frozen)))
       IS DISTINCT FROM
       (to_jsonb(NEW) - (SELECT array_agg(k) FROM jsonb_object_keys(to_jsonb(NEW)) k WHERE k <> ALL (frozen))) THEN
      RAISE EXCEPTION 'an approved supplier invoice keeps its supplier, number, dates, amounts and charging; void and re-enter it'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;

  -- received or disputed: terms may still change, within open periods. Any
  -- change of the financial terms (not only the date) is checked against the
  -- period the invoice is in and the one it moves to.
  IF (NEW.invoice_date, NEW.due_date, NEW.amount, NEW.tax_amount, NEW.currency_code, NEW.chargeable_to, NEW.supplier_contact_id,
      NEW.property_id, NEW.unit_id, NEW.maintenance_request_id)
     IS DISTINCT FROM
     (OLD.invoice_date, OLD.due_date, OLD.amount, OLD.tax_amount, OLD.currency_code, OLD.chargeable_to, OLD.supplier_contact_id,
      OLD.property_id, OLD.unit_id, OLD.maintenance_request_id) THEN
    PERFORM app.assert_period_open(OLD.company_id, OLD.invoice_date);
    PERFORM app.assert_period_open(NEW.company_id, NEW.invoice_date);
  END IF;
  IF NEW.status = 'approved' THEN
    PERFORM app.assert_finance_actor(NEW.company_id, NEW.approved_by, 'supplier_invoice.approve', 'approving a supplier invoice');
    gap := app.supplier_invoice_landlord_approval_gap(NEW);
    IF gap IS NOT NULL THEN
      RAISE EXCEPTION 'this invoice is % and needs the landlord''s recorded approval of at least % %',
        gap, NEW.amount + NEW.tax_amount, NEW.currency_code USING ERRCODE = 'check_violation';
    END IF;
    NEW.approved_at := now();
    -- The approval reserves the landlord's funds (app.landlord_available_funds);
    -- whether the funds cover it is checked by app.supplier_invoices_reservation
    -- (P90-D16, 0049) under the same lock.
    FOR landlord IN SELECT DISTINCT ma.landlord_contact_id FROM management_agreements ma
                     WHERE ma.company_id = NEW.company_id AND ma.property_id = NEW.property_id AND ma.status = 'active'
                       AND NEW.chargeable_to = 'landlord' ORDER BY 1 LOOP
      PERFORM app.finance_lock(app.party_lock_key(NEW.company_id, 'landlord', landlord, NEW.currency_code));
    END LOOP;
  ELSIF NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.approved_at IS DISTINCT FROM OLD.approved_at THEN
    RAISE EXCEPTION 'approval is recorded only by approving the invoice' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER supplier_invoices_guard BEFORE INSERT OR UPDATE OR DELETE ON supplier_invoices
  FOR EACH ROW EXECUTE FUNCTION app.supplier_invoices_guard();

-- ------------------------------------------------- 8. commissions (P9-D8)
ALTER TABLE commissions
  ADD COLUMN created_by uuid,
  ADD CONSTRAINT commissions_created_by_fk FOREIGN KEY (company_id, created_by) REFERENCES company_memberships (company_id, id),
  ADD CONSTRAINT commissions_creator_required CHECK (created_by IS NOT NULL) NOT VALID,
  ADD CONSTRAINT commissions_creator_not_approver CHECK (approved_by IS NULL OR approved_by <> created_by) NOT VALID;

CREATE FUNCTION app.commissions_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  movable text[] := ARRAY['status', 'paid_at', 'payroll_reference', 'notes', 'updated_at', 'version'];
  tz text;
BEGIN
  IF NEW.approved_by IS NOT NULL AND NEW.approved_by = NEW.membership_id THEN
    RAISE EXCEPTION 'an agent cannot approve their own commission' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.approved_by IS NOT NULL AND NEW.approved_by = NEW.created_by THEN
    RAISE EXCEPTION 'the member who recorded a commission cannot approve it' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'the member who recorded a commission is fixed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('pending', 'held') OR NEW.approved_by IS NOT NULL THEN
      RAISE EXCEPTION 'a commission is recorded as pending or held and approved afterwards' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM app.assert_recorded_by_self(NEW.created_by, 'a commission''s entry');
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'pending' AND NEW.status IN ('approved', 'held', 'cancelled'))
    OR (OLD.status = 'held' AND NEW.status IN ('pending', 'cancelled'))
    OR (OLD.status = 'approved' AND NEW.status IN ('payable', 'cancelled'))
    OR (OLD.status = 'payable' AND NEW.status IN ('paid', 'cancelled'))) THEN
    RAISE EXCEPTION 'a % commission cannot become %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status IN ('approved', 'payable', 'paid', 'cancelled')
     AND (to_jsonb(OLD) - movable) IS DISTINCT FROM (to_jsonb(NEW) - movable) THEN
    RAISE EXCEPTION 'an approved commission keeps its amounts and approval; record an adjustment instead'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status = 'approved' AND OLD.status <> 'approved' THEN
    PERFORM app.assert_finance_actor(NEW.company_id, NEW.approved_by, 'commission.approve', 'approving a commission');
    NEW.approved_at := now();
  ELSIF OLD.status IN ('pending', 'held') AND (NEW.approved_by, NEW.approved_at) IS DISTINCT FROM (OLD.approved_by, OLD.approved_at) THEN
    RAISE EXCEPTION 'approval is recorded only by approving the commission' USING ERRCODE = 'check_violation';
  END IF;
  -- A paid commission is final: its payment date and payroll reference are
  -- evidence. A correction is an adjustment, never an edit.
  IF OLD.status = 'paid' AND (to_jsonb(OLD) - ARRAY['notes', 'updated_at', 'version'])
                             IS DISTINCT FROM (to_jsonb(NEW) - ARRAY['notes', 'updated_at', 'version']) THEN
    RAISE EXCEPTION 'a paid commission keeps its payment date and reference; record an adjustment instead'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status = 'paid' AND OLD.status <> 'paid' THEN
    -- The period is the agency's calendar date of the payment, not the
    -- database session's.
    SELECT default_timezone INTO tz FROM companies WHERE id = NEW.company_id;
    PERFORM app.assert_period_open(NEW.company_id, (NEW.paid_at AT TIME ZONE coalesce(tz, 'UTC'))::date);
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER commissions_guard BEFORE INSERT OR UPDATE ON commissions
  FOR EACH ROW EXECUTE FUNCTION app.commissions_guard();

-- ------------------------------------------------- 7. payouts (P9-D6)
ALTER TABLE payouts
  ADD COLUMN posting_id uuid,
  ADD CONSTRAINT payouts_posting_fk FOREIGN KEY (company_id, posting_id) REFERENCES postings (company_id, id),
  ADD CONSTRAINT payouts_paid_reference CHECK (status <> 'paid' OR (bank_reference IS NOT NULL AND btrim(bank_reference) <> '')) NOT VALID;
COMMENT ON COLUMN payouts.posting_id IS 'P9-D6: the posting that recorded the payment. Until it exists, a paid payout still counts against available funds.';

-- Funds a landlord can be paid in a currency (P9-D6), excluding one payout.
CREATE FUNCTION app.landlord_available_funds(p_company_id uuid, p_landlord_id uuid, p_currency char(3), p_exclude_payout uuid DEFAULT NULL)
RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT app.party_balance(p_company_id, 'landlord', p_landlord_id, p_currency)
       - coalesce((SELECT sum(float_amount) FROM management_agreements
                    WHERE company_id = p_company_id AND landlord_contact_id = p_landlord_id AND status = 'active'
                      AND currency_code = p_currency AND float_amount IS NOT NULL), 0)
       - coalesce((SELECT sum(si.amount + si.tax_amount) FROM supplier_invoices si
                    WHERE si.company_id = p_company_id AND si.chargeable_to = 'landlord' AND si.currency_code = p_currency
                      AND si.status IN ('approved', 'scheduled')
                      AND EXISTS (SELECT 1 FROM management_agreements ma
                                   WHERE ma.company_id = si.company_id AND ma.property_id = si.property_id
                                     AND ma.landlord_contact_id = p_landlord_id AND ma.status = 'active')), 0)
       - coalesce((SELECT sum(amount) FROM payouts
                    WHERE company_id = p_company_id AND payee_type = 'landlord' AND payee_contact_id = p_landlord_id
                      AND currency_code = p_currency AND id IS DISTINCT FROM p_exclude_payout
                      AND (status IN ('pending_approval', 'approved', 'sent') OR (status = 'paid' AND posting_id IS NULL))), 0)
$$;

-- Funds a tenant can be refunded: credit on the tenant and deposit ledgers,
-- less refunds already requested and not yet posted.
CREATE FUNCTION app.tenant_refundable_funds(p_company_id uuid, p_contact_id uuid, p_currency char(3), p_exclude_payout uuid DEFAULT NULL)
RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT greatest(app.party_balance(p_company_id, 'tenant', p_contact_id, p_currency), 0)
       + greatest(app.party_balance(p_company_id, 'deposit', p_contact_id, p_currency), 0)
       - coalesce((SELECT sum(amount) FROM payouts
                    WHERE company_id = p_company_id AND payee_type = 'tenant_refund' AND payee_contact_id = p_contact_id
                      AND currency_code = p_currency AND id IS DISTINCT FROM p_exclude_payout
                      AND (status IN ('pending_approval', 'approved', 'sent') OR (status = 'paid' AND posting_id IS NULL))), 0)
$$;

CREATE FUNCTION app.payouts_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  terms text[] := ARRAY['company_id', 'id', 'reference', 'payee_contact_id', 'payee_type', 'from_account_id', 'to_account_id',
                        'currency_code', 'amount', 'statement_id', 'supplier_invoice_id', 'requested_by', 'requested_at', 'created_at'];
  bank bank_accounts%ROWTYPE;
  payee contact_payment_accounts%ROWTYPE;
  inv supplier_invoices%ROWTYPE;
  stmt statements%ROWTYPE;
  landlord uuid;
  available numeric;
  check_funds boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status NOT IN ('pending_approval', 'cancelled') THEN
      RAISE EXCEPTION 'a % payout is never deleted', OLD.status USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;
  -- Separation of duties first.
  IF NEW.approved_by IS NOT NULL AND NEW.approved_by = NEW.requested_by THEN
    RAISE EXCEPTION 'the member who requested a payout cannot approve it' USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.posting_id IS NOT NULL THEN
      RAISE EXCEPTION 'a payout''s posting is recorded once, after it is paid' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> 'pending_approval' OR NEW.approved_by IS NOT NULL OR NEW.paid_on IS NOT NULL THEN
      RAISE EXCEPTION 'a payout is requested as pending approval' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM app.assert_finance_actor(NEW.company_id, NEW.requested_by, 'payout.request', 'requesting a payout');
  ELSE
    IF (to_jsonb(OLD) - (SELECT array_agg(k) FROM jsonb_object_keys(to_jsonb(OLD)) k WHERE k <> ALL (terms)))
       IS DISTINCT FROM
       (to_jsonb(NEW) - (SELECT array_agg(k) FROM jsonb_object_keys(to_jsonb(NEW)) k WHERE k <> ALL (terms))) THEN
      RAISE EXCEPTION 'a payout''s payee, accounts, currency and amount are fixed once requested; cancel and request again'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
         (OLD.status = 'pending_approval' AND NEW.status IN ('approved', 'cancelled'))
      OR (OLD.status = 'approved' AND NEW.status IN ('sent', 'paid', 'cancelled'))
      OR (OLD.status = 'sent' AND NEW.status IN ('paid', 'failed'))) THEN
      RAISE EXCEPTION 'a % payout cannot become %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.status IN ('paid', 'failed', 'cancelled')
       AND (to_jsonb(OLD) - ARRAY['posting_id', 'updated_at', 'version']) IS DISTINCT FROM (to_jsonb(NEW) - ARRAY['posting_id', 'updated_at', 'version']) THEN
      RAISE EXCEPTION 'a % payout is final', OLD.status USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.posting_id IS DISTINCT FROM OLD.posting_id AND (OLD.posting_id IS NOT NULL OR NEW.status <> 'paid') THEN
      RAISE EXCEPTION 'a payout''s posting is recorded once, after it is paid' USING ERRCODE = 'check_violation';
    END IF;
    -- The posting named must be the completed posting of this payout: its
    -- source, company, currency, the amount it takes out of the paying bank
    -- account, and the same amount taken off the ledger the payout is paid
    -- from (the landlord's ledger for a landlord payout or for a supplier
    -- invoice charged to landlords; the tenant's and deposit ledgers for a
    -- refund). Naming any other posting would release the payout's
    -- reservation while the money is still on the ledger. Agency-charged
    -- supplier and other payouts hold no client reservation; their ledger
    -- side is set by the posting rules (F1, G5).
    IF NEW.posting_id IS NOT NULL AND OLD.posting_id IS NULL AND NOT EXISTS (
         SELECT 1 FROM postings p
          WHERE p.company_id = NEW.company_id AND p.id = NEW.posting_id AND p.status = 'posted'
            AND p.source_type = 'payout' AND p.source_id = NEW.id AND p.currency_code = NEW.currency_code
            AND (SELECT coalesce(sum(le.credit - le.debit), 0) FROM ledger_entries le
                  WHERE le.company_id = p.company_id AND le.posting_id = p.id
                    AND le.bank_account_id = NEW.from_account_id) = NEW.amount
            AND CASE
                  WHEN NEW.payee_type = 'landlord' THEN
                    (SELECT coalesce(sum(le.debit - le.credit), 0) FROM ledger_entries le
                      WHERE le.company_id = p.company_id AND le.posting_id = p.id
                        AND le.ledger_type = 'landlord' AND le.contact_id = NEW.payee_contact_id) = NEW.amount
                  WHEN NEW.payee_type = 'tenant_refund' THEN
                    (SELECT coalesce(sum(le.debit - le.credit), 0) FROM ledger_entries le
                      WHERE le.company_id = p.company_id AND le.posting_id = p.id
                        AND le.ledger_type IN ('tenant', 'deposit') AND le.contact_id = NEW.payee_contact_id) = NEW.amount
                  WHEN NEW.payee_type = 'supplier' AND EXISTS (SELECT 1 FROM supplier_invoices si
                                                                WHERE si.company_id = NEW.company_id AND si.id = NEW.supplier_invoice_id
                                                                  AND si.chargeable_to = 'landlord') THEN
                    (SELECT coalesce(sum(le.debit - le.credit), 0) FROM ledger_entries le
                      WHERE le.company_id = p.company_id AND le.posting_id = p.id AND le.ledger_type = 'landlord'
                        AND le.contact_id IN (SELECT ma.landlord_contact_id
                                                FROM supplier_invoices si2 JOIN management_agreements ma
                                                  ON ma.company_id = si2.company_id AND ma.property_id = si2.property_id AND ma.status = 'active'
                                               WHERE si2.company_id = NEW.company_id AND si2.id = NEW.supplier_invoice_id)) = NEW.amount
                  ELSE true
                END) THEN
      RAISE EXCEPTION 'a payout names only its own completed posting, in its currency, paying its amount from its account and from the payee''s ledger'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'approved' AND OLD.status = 'pending_approval' THEN
      PERFORM app.assert_finance_actor(NEW.company_id, NEW.approved_by, 'payout.approve', 'approving a payout');
      NEW.approved_at := now();
    ELSIF (NEW.approved_by, NEW.approved_at) IS DISTINCT FROM (OLD.approved_by, OLD.approved_at) THEN
      RAISE EXCEPTION 'approval is recorded only by approving the payout' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'paid' AND OLD.status <> 'paid' THEN
      IF NEW.bank_reference IS NULL OR btrim(NEW.bank_reference) = '' THEN
        RAISE EXCEPTION 'a paid payout needs the bank reference' USING ERRCODE = 'check_violation';
      END IF;
      PERFORM app.assert_period_open(NEW.company_id, NEW.paid_on);
    END IF;
  END IF;

  check_funds := TG_OP = 'INSERT' OR (NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('approved', 'sent', 'paid'));
  IF NOT check_funds THEN
    RETURN NEW;
  END IF;

  -- Accounts and currency (P9-D12).
  SELECT * INTO bank FROM bank_accounts WHERE company_id = NEW.company_id AND id = NEW.from_account_id;
  SELECT * INTO payee FROM contact_payment_accounts WHERE company_id = NEW.company_id AND id = NEW.to_account_id;
  IF bank.currency_code <> NEW.currency_code OR payee.currency_code <> NEW.currency_code THEN
    RAISE EXCEPTION 'a % payout is paid from and to % accounts', NEW.currency_code, NEW.currency_code USING ERRCODE = 'check_violation';
  END IF;
  IF NOT bank.is_active THEN
    RAISE EXCEPTION 'bank account % is closed', bank.name USING ERRCODE = 'check_violation';
  END IF;
  IF payee.contact_id <> NEW.payee_contact_id OR payee.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'a payout goes to a current account of the payee' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IN ('approved', 'sent', 'paid') AND payee.verified_at IS NULL THEN
    RAISE EXCEPTION 'the payee''s account must be verified before the payout is approved' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.statement_id IS NOT NULL THEN
    SELECT * INTO stmt FROM statements WHERE company_id = NEW.company_id AND id = NEW.statement_id;
    IF NEW.payee_type <> 'landlord' OR stmt.status <> 'issued' OR stmt.landlord_contact_id <> NEW.payee_contact_id
       OR stmt.currency_code <> NEW.currency_code THEN
      RAISE EXCEPTION 'a payout names only an issued statement of the same landlord and currency' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF (NEW.payee_type = 'supplier') <> (NEW.supplier_invoice_id IS NOT NULL) THEN
    RAISE EXCEPTION 'a supplier payout, and only a supplier payout, pays a supplier invoice' USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.payee_type = 'landlord' THEN
    IF bank.account_purpose <> 'client_money' THEN
      RAISE EXCEPTION 'a landlord is paid from a client account' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM app.finance_lock(app.party_lock_key(NEW.company_id, 'landlord', NEW.payee_contact_id, NEW.currency_code));
    available := app.landlord_available_funds(NEW.company_id, NEW.payee_contact_id, NEW.currency_code, NEW.id);
    IF NEW.amount > available THEN
      RAISE EXCEPTION 'payout of % % exceeds the landlord''s available funds of % %', NEW.amount, NEW.currency_code, available, NEW.currency_code
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.payee_type = 'tenant_refund' THEN
    IF bank.account_purpose NOT IN ('client_money', 'deposit_holding') THEN
      RAISE EXCEPTION 'a tenant refund is paid from a client or deposit account' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM app.finance_lock(app.party_lock_key(NEW.company_id, 'deposit', NEW.payee_contact_id, NEW.currency_code));
    PERFORM app.finance_lock(app.party_lock_key(NEW.company_id, 'tenant', NEW.payee_contact_id, NEW.currency_code));
    available := app.tenant_refundable_funds(NEW.company_id, NEW.payee_contact_id, NEW.currency_code, NEW.id);
    IF NEW.amount > available THEN
      RAISE EXCEPTION 'refund of % % exceeds the % % held for the tenant', NEW.amount, NEW.currency_code, available, NEW.currency_code
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.payee_type = 'supplier' THEN
    SELECT * INTO inv FROM supplier_invoices WHERE company_id = NEW.company_id AND id = NEW.supplier_invoice_id FOR UPDATE;
    IF inv.supplier_contact_id <> NEW.payee_contact_id OR inv.currency_code <> NEW.currency_code
       OR inv.status NOT IN ('approved', 'scheduled') THEN
      RAISE EXCEPTION 'a supplier is paid only an approved invoice of theirs, in its currency' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.amount > inv.amount + inv.tax_amount - coalesce((
         SELECT sum(amount) FROM payouts
          WHERE company_id = NEW.company_id AND supplier_invoice_id = inv.id AND id <> NEW.id
            AND status NOT IN ('failed', 'cancelled')), 0) THEN
      RAISE EXCEPTION 'payout exceeds what is left to pay on invoice %', inv.invoice_number USING ERRCODE = 'check_violation';
    END IF;
    IF inv.chargeable_to = 'landlord' THEN
      IF bank.account_purpose <> 'client_money' THEN
        RAISE EXCEPTION 'an invoice charged to a landlord is paid from a client account' USING ERRCODE = 'check_violation';
      END IF;
      landlord := NULL;
      FOR landlord IN SELECT DISTINCT ma.landlord_contact_id FROM management_agreements ma
                       WHERE ma.company_id = NEW.company_id AND ma.property_id = inv.property_id AND ma.status = 'active' ORDER BY 1 LOOP
        PERFORM app.finance_lock(app.party_lock_key(NEW.company_id, 'landlord', landlord, NEW.currency_code));
        -- The invoice itself is already reserved in the landlord's available funds.
        available := app.landlord_available_funds(NEW.company_id, landlord, NEW.currency_code);
        IF available < 0 THEN
          RAISE EXCEPTION 'the landlord''s funds do not cover this invoice (short by % %)', -available, NEW.currency_code
            USING ERRCODE = 'check_violation';
        END IF;
      END LOOP;
      IF landlord IS NULL THEN
        RAISE EXCEPTION 'no active management agreement names the landlord this invoice is charged to' USING ERRCODE = 'check_violation';
      END IF;
    ELSIF bank.account_purpose <> 'operating' THEN
      RAISE EXCEPTION 'an invoice charged to the agency is paid from an operating account' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF bank.account_purpose <> 'operating' THEN
    RAISE EXCEPTION 'other payouts are paid from an operating account, never from client money' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER payouts_guard BEFORE INSERT OR UPDATE OR DELETE ON payouts
  FOR EACH ROW EXECUTE FUNCTION app.payouts_guard();

-- ------------------------------------------------- 9. statements (P9-D5)
ALTER TABLE statements
  ADD CONSTRAINT statements_no_overlap EXCLUDE USING gist (
    company_id WITH =, landlord_contact_id WITH =, currency_code WITH =, daterange(period_start, period_end, '[]') WITH &&)
  WHERE (status <> 'void');

CREATE FUNCTION app.statement_lines_integrity() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  s statements%ROWTYPE;
  e ledger_entries%ROWTYPE;
BEGIN
  SELECT * INTO s FROM statements WHERE company_id = NEW.company_id AND id = NEW.statement_id;
  SELECT * INTO e FROM ledger_entries WHERE company_id = NEW.company_id AND id = NEW.ledger_entry_id;
  IF e.ledger_type <> 'landlord' OR e.contact_id <> s.landlord_contact_id OR e.currency_code <> s.currency_code
     OR e.entry_date NOT BETWEEN s.period_start AND s.period_end THEN
    RAISE EXCEPTION 'a statement shows only its landlord''s own % ledger lines dated in its period', s.currency_code
      USING ERRCODE = 'check_violation';
  END IF;
  PERFORM app.finance_lock('statement-line:' || NEW.company_id || ':' || NEW.ledger_entry_id);
  IF EXISTS (SELECT 1 FROM statement_lines sl JOIN statements o ON o.company_id = sl.company_id AND o.id = sl.statement_id
              WHERE sl.company_id = NEW.company_id AND sl.ledger_entry_id = NEW.ledger_entry_id
                AND sl.statement_id <> NEW.statement_id AND o.status <> 'void') THEN
    RAISE EXCEPTION 'ledger line % is already on another live statement', NEW.ledger_entry_id USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER statement_lines_integrity BEFORE INSERT OR UPDATE ON statement_lines
  FOR EACH ROW EXECUTE FUNCTION app.statement_lines_integrity();

CREATE FUNCTION app.statements_issue_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  t record;
  prev statements%ROWTYPE;
  expected_opening numeric;
BEGIN
  PERFORM app.finance_lock('statement:' || NEW.company_id || ':' || NEW.landlord_contact_id || ':' || NEW.currency_code);
  IF NEW.issued_by IS NOT NULL AND NOT app.membership_has_permission(NEW.company_id, NEW.issued_by, 'statement.issue') THEN
    RAISE EXCEPTION 'issuing a statement needs the statement.issue permission' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT coalesce(sum(e.credit - e.debit) FILTER (WHERE sl.line_group IN ('income', 'adjustment')), 0) AS income,
         coalesce(sum(e.debit - e.credit) FILTER (WHERE sl.line_group = 'fee'), 0) AS fees,
         coalesce(sum(e.debit - e.credit) FILTER (WHERE sl.line_group = 'expense'), 0) AS expenses,
         coalesce(sum(e.debit - e.credit) FILTER (WHERE sl.line_group = 'payout'), 0) AS payouts
    INTO t
    FROM statement_lines sl JOIN ledger_entries e ON e.company_id = sl.company_id AND e.id = sl.ledger_entry_id
   WHERE sl.company_id = NEW.company_id AND sl.statement_id = NEW.id;
  IF (t.income, t.fees, t.expenses, t.payouts) IS DISTINCT FROM (NEW.total_income, NEW.total_fees, NEW.total_expenses, NEW.total_payouts) THEN
    RAISE EXCEPTION 'statement totals do not match its lines (income %, fees %, expenses %, payouts %)', t.income, t.fees, t.expenses, t.payouts
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM ledger_entries e
              WHERE e.company_id = NEW.company_id AND e.ledger_type = 'landlord' AND e.contact_id = NEW.landlord_contact_id
                AND e.currency_code = NEW.currency_code AND e.entry_date BETWEEN NEW.period_start AND NEW.period_end
                AND NOT EXISTS (SELECT 1 FROM statement_lines sl
                                 WHERE sl.company_id = e.company_id AND sl.statement_id = NEW.id AND sl.ledger_entry_id = e.id)) THEN
    RAISE EXCEPTION 'every ledger line of the landlord dated in the period is on the statement' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM statements o
              WHERE o.company_id = NEW.company_id AND o.landlord_contact_id = NEW.landlord_contact_id
                AND o.currency_code = NEW.currency_code AND o.status = 'issued' AND o.period_start > NEW.period_end) THEN
    RAISE EXCEPTION 'a later statement is already issued; void it first so statements stay continuous' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO prev FROM statements o
   WHERE o.company_id = NEW.company_id AND o.landlord_contact_id = NEW.landlord_contact_id
     AND o.currency_code = NEW.currency_code AND o.status = 'issued' AND o.period_end < NEW.period_start
   ORDER BY o.period_end DESC LIMIT 1;
  IF FOUND THEN
    IF prev.period_end <> NEW.period_start - 1 THEN
      RAISE EXCEPTION 'statement period starts the day after the previous statement (%)', prev.period_end USING ERRCODE = 'check_violation';
    END IF;
    expected_opening := prev.closing_balance;
  ELSE
    SELECT coalesce(sum(credit - debit), 0) INTO expected_opening FROM ledger_entries
     WHERE company_id = NEW.company_id AND ledger_type = 'landlord' AND contact_id = NEW.landlord_contact_id
       AND currency_code = NEW.currency_code AND entry_date < NEW.period_start;
  END IF;
  IF NEW.opening_balance <> expected_opening THEN
    RAISE EXCEPTION 'opening balance % does not continue from %', NEW.opening_balance, expected_opening USING ERRCODE = 'check_violation';
  END IF;
  NEW.issued_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER statements_issue_guard BEFORE UPDATE OF status ON statements
  FOR EACH ROW WHEN (OLD.status = 'draft' AND NEW.status = 'issued')
  EXECUTE FUNCTION app.statements_issue_guard();

-- ------------------------------------------------- 10. bank statements and reconciliation (P9-D10)
CREATE TABLE bank_statement_batches (
  id               uuid           PRIMARY KEY DEFAULT app.uuid_v7(),
  company_id       uuid           NOT NULL,
  bank_account_id  uuid           NOT NULL,
  import_job_id    uuid,
  currency_code    char(3)        NOT NULL REFERENCES currencies (code),
  statement_start  date           NOT NULL,
  statement_end    date           NOT NULL,
  opening_balance  numeric(19,4)  NOT NULL,
  closing_balance  numeric(19,4)  NOT NULL,
  status           text           NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_by       uuid           NOT NULL,
  created_at       timestamptz    NOT NULL DEFAULT now(),
  closed_at        timestamptz,
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, bank_account_id) REFERENCES bank_accounts (company_id, id),
  FOREIGN KEY (company_id, import_job_id) REFERENCES import_jobs (company_id, id),
  FOREIGN KEY (company_id, created_by) REFERENCES company_memberships (company_id, id),
  CHECK (statement_end >= statement_start),
  CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
  EXCLUDE USING gist (company_id WITH =, bank_account_id WITH =, daterange(statement_start, statement_end, '[]') WITH &&)
);
COMMENT ON TABLE bank_statement_batches IS 'P9-D10: one imported bank statement; balances continue from the previous one; lines sum to closing − opening.';

ALTER TABLE bank_statement_lines
  ADD COLUMN batch_id uuid,
  ADD CONSTRAINT bank_statement_lines_batch_fk FOREIGN KEY (company_id, batch_id) REFERENCES bank_statement_batches (company_id, id),
  ADD CONSTRAINT bank_statement_lines_batch_required CHECK (batch_id IS NOT NULL) NOT VALID;
-- P9-D10: a batched line is matched through bank_matches (split, payout and
-- transaction targets; the line guard requires live matches summing exactly to
-- the amount). The single-target rule of 0001 still applies to legacy lines.
ALTER TABLE bank_statement_lines DROP CONSTRAINT bank_statement_lines_check;
ALTER TABLE bank_statement_lines ADD CONSTRAINT bank_statement_lines_matched_target
  CHECK (match_status <> 'matched' OR matched_payment_id IS NOT NULL OR matched_transaction_id IS NOT NULL OR batch_id IS NOT NULL);
CREATE INDEX bank_statement_lines_batch_idx ON bank_statement_lines (company_id, batch_id);
CREATE INDEX bank_statement_lines_account_date_idx ON bank_statement_lines (company_id, bank_account_id, line_date);

CREATE FUNCTION app.bank_statement_batches_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  bank bank_accounts%ROWTYPE;
  prev bank_statement_batches%ROWTYPE;
  lines_total numeric;
  outside integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'bank statements are evidence and are never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'open' THEN
      RAISE EXCEPTION 'a bank statement is imported open and closed once its lines are in' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM app.assert_recorded_by_self(NEW.created_by, 'a bank statement import');
    SELECT * INTO bank FROM bank_accounts WHERE company_id = NEW.company_id AND id = NEW.bank_account_id;
    IF bank.currency_code <> NEW.currency_code THEN
      RAISE EXCEPTION 'bank account % holds %', bank.name, bank.currency_code USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.import_job_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM import_jobs WHERE company_id = NEW.company_id AND id = NEW.import_job_id AND import_type = 'bank_statement') THEN
      RAISE EXCEPTION 'a bank statement comes from a bank statement import' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM app.finance_lock('bank-statement:' || NEW.company_id || ':' || NEW.bank_account_id);
    IF EXISTS (SELECT 1 FROM bank_statement_batches WHERE company_id = NEW.company_id AND bank_account_id = NEW.bank_account_id
                AND statement_start > NEW.statement_end) THEN
      RAISE EXCEPTION 'a later bank statement is already imported; statements are imported in order' USING ERRCODE = 'check_violation';
    END IF;
    SELECT * INTO prev FROM bank_statement_batches
     WHERE company_id = NEW.company_id AND bank_account_id = NEW.bank_account_id AND statement_end < NEW.statement_start
     ORDER BY statement_end DESC LIMIT 1;
    IF FOUND AND (prev.statement_end <> NEW.statement_start - 1 OR prev.closing_balance <> NEW.opening_balance) THEN
      RAISE EXCEPTION 'bank statement must continue from the previous one (ended % at %)', prev.statement_end, prev.closing_balance
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'closed' OR (to_jsonb(OLD) - ARRAY['status', 'closed_at']) IS DISTINCT FROM (to_jsonb(NEW) - ARRAY['status', 'closed_at']) THEN
    RAISE EXCEPTION 'an imported bank statement is not changed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status = 'closed' THEN
    SELECT coalesce(sum(amount), 0), count(*) FILTER (WHERE line_date NOT BETWEEN NEW.statement_start AND NEW.statement_end)
      INTO lines_total, outside
      FROM bank_statement_lines WHERE company_id = NEW.company_id AND batch_id = NEW.id;
    IF outside > 0 OR lines_total <> NEW.closing_balance - NEW.opening_balance THEN
      RAISE EXCEPTION 'bank statement lines total % but the balances move by %', lines_total, NEW.closing_balance - NEW.opening_balance
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.closed_at := now();
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER bank_statement_batches_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_statement_batches
  FOR EACH ROW EXECUTE FUNCTION app.bank_statement_batches_guard();

CREATE FUNCTION app.bank_statement_batches_closed_at_commit() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM bank_statement_batches WHERE company_id = NEW.company_id AND id = NEW.id AND status = 'open') THEN
    RAISE EXCEPTION 'bank statement % was left open; it is closed (its lines balance) or rolled back', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER bank_statement_batches_closed AFTER INSERT ON bank_statement_batches
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.bank_statement_batches_closed_at_commit();

CREATE TABLE bank_matches (
  id                      uuid           PRIMARY KEY DEFAULT app.uuid_v7(),
  company_id              uuid           NOT NULL,
  bank_statement_line_id  uuid           NOT NULL,
  payment_id              uuid,
  payout_id               uuid,
  finance_transaction_id  uuid,
  amount                  numeric(19,4)  NOT NULL CHECK (amount <> 0),
  matched_by              uuid           NOT NULL,
  matched_at              timestamptz    NOT NULL DEFAULT now(),
  unmatched_by            uuid,
  unmatched_at            timestamptz,
  unmatch_reason          text,
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, bank_statement_line_id) REFERENCES bank_statement_lines (company_id, id),
  FOREIGN KEY (company_id, payment_id) REFERENCES payments (company_id, id),
  FOREIGN KEY (company_id, payout_id) REFERENCES payouts (company_id, id),
  FOREIGN KEY (company_id, finance_transaction_id) REFERENCES finance_transactions (company_id, id),
  FOREIGN KEY (company_id, matched_by) REFERENCES company_memberships (company_id, id),
  FOREIGN KEY (company_id, unmatched_by) REFERENCES company_memberships (company_id, id),
  CHECK (num_nonnulls(payment_id, payout_id, finance_transaction_id) = 1),
  CHECK ((unmatched_at IS NULL) = (unmatched_by IS NULL)),
  CHECK (unmatched_at IS NULL OR btrim(coalesce(unmatch_reason, '')) <> '')
);
COMMENT ON TABLE bank_matches IS 'P9-D10: what a bank statement line pays or receives. Never deleted; unmatching records who, when and why.';
CREATE INDEX bank_matches_line_idx ON bank_matches (company_id, bank_statement_line_id);
CREATE INDEX bank_matches_payment_idx ON bank_matches (company_id, payment_id) WHERE payment_id IS NOT NULL;
CREATE INDEX bank_matches_payout_idx ON bank_matches (company_id, payout_id) WHERE payout_id IS NOT NULL;
CREATE INDEX bank_matches_transaction_idx ON bank_matches (company_id, finance_transaction_id) WHERE finance_transaction_id IS NOT NULL;

CREATE TABLE bank_reconciliations (
  id                         uuid           PRIMARY KEY DEFAULT app.uuid_v7(),
  company_id                 uuid           NOT NULL,
  bank_account_id            uuid           NOT NULL,
  period_start               date           NOT NULL,
  period_end                 date           NOT NULL,
  currency_code              char(3)        NOT NULL REFERENCES currencies (code),
  statement_balance          numeric(19,4)  NOT NULL DEFAULT 0,
  ledger_balance             numeric(19,4)  NOT NULL DEFAULT 0,
  unmatched_statement_total  numeric(19,4)  NOT NULL DEFAULT 0,
  status                     text           NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'completed')),
  prepared_by                uuid           NOT NULL,
  reviewed_by                uuid,
  completed_at               timestamptz,
  notes                      text,
  created_at                 timestamptz    NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, bank_account_id) REFERENCES bank_accounts (company_id, id),
  FOREIGN KEY (company_id, prepared_by) REFERENCES company_memberships (company_id, id),
  FOREIGN KEY (company_id, reviewed_by) REFERENCES company_memberships (company_id, id),
  CHECK (period_end >= period_start),
  CHECK ((status = 'completed') = (reviewed_by IS NOT NULL AND completed_at IS NOT NULL)),
  CHECK (reviewed_by IS NULL OR reviewed_by <> prepared_by)
);
COMMENT ON TABLE bank_reconciliations IS 'P9-D3/D10: reconciliation of one bank account for one period. Figures are computed by the database.';
COMMENT ON COLUMN bank_reconciliations.notes IS 'Explanation of any difference. Free text: name no person beyond what the reconciliation needs.';
CREATE UNIQUE INDEX bank_reconciliations_completed_idx ON bank_reconciliations (company_id, bank_account_id, period_start, period_end)
  WHERE status = 'completed';

-- Bank statement lines: evidence. Only the match fields change; never deleted.
CREATE FUNCTION app.bank_statement_lines_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  movable text[] := ARRAY['match_status', 'matched_payment_id', 'matched_transaction_id', 'match_confidence', 'matched_by', 'matched_at'];
  b bank_statement_batches%ROWTYPE;
  matched_total numeric;
  live integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'bank statement lines are evidence and are never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.batch_id IS NULL THEN
      RETURN NEW;   -- refused by bank_statement_lines_batch_required
    END IF;
    SELECT * INTO b FROM bank_statement_batches WHERE company_id = NEW.company_id AND id = NEW.batch_id;
    IF b.status IS DISTINCT FROM 'open' OR b.bank_account_id <> NEW.bank_account_id OR b.currency_code <> NEW.currency_code
       OR NEW.line_date NOT BETWEEN b.statement_start AND b.statement_end THEN
      RAISE EXCEPTION 'a bank line joins an open statement of its account and currency, dated within it' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.match_status <> 'unmatched' THEN
      RAISE EXCEPTION 'a bank line is imported unmatched' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(OLD) - movable) IS DISTINCT FROM (to_jsonb(NEW) - movable) THEN
    RAISE EXCEPTION 'an imported bank line is not changed; only its matching is' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT coalesce(sum(amount), 0), count(*) INTO matched_total, live FROM bank_matches
   WHERE company_id = NEW.company_id AND bank_statement_line_id = NEW.id AND unmatched_at IS NULL;
  IF NEW.match_status = 'matched' AND (live = 0 OR matched_total <> NEW.amount) THEN
    RAISE EXCEPTION 'a bank line is matched when its match records add up to % exactly (now %)', NEW.amount, matched_total
      USING ERRCODE = 'check_violation';
  END IF;
  -- 'unmatched' may hold partial matches (not yet adding up); 'ignored' holds none.
  IF NEW.match_status = 'ignored' AND live > 0 THEN
    RAISE EXCEPTION 'unmatch the line''s match records before ignoring it' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER bank_statement_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_statement_lines
  FOR EACH ROW EXECUTE FUNCTION app.bank_statement_lines_guard();

CREATE FUNCTION app.bank_matches_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  line bank_statement_lines%ROWTYPE;
  pay payments%ROWTYPE;
  po payouts%ROWTYPE;
  ft finance_transactions%ROWTYPE;
  used numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'bank match records are never deleted; unmatch with a reason' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO line FROM bank_statement_lines WHERE company_id = NEW.company_id AND id = NEW.bank_statement_line_id;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.unmatched_at IS NOT NULL
       OR (to_jsonb(OLD) - ARRAY['unmatched_by', 'unmatched_at', 'unmatch_reason'])
          IS DISTINCT FROM (to_jsonb(NEW) - ARRAY['unmatched_by', 'unmatched_at', 'unmatch_reason']) THEN
      RAISE EXCEPTION 'a bank match record changes only to record its unmatching, once' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.unmatched_at IS NOT NULL THEN
      PERFORM app.assert_finance_actor(NEW.company_id, NEW.unmatched_by, 'finance.post', 'unmatching a bank line');
      PERFORM app.assert_period_open(NEW.company_id, line.line_date);
      IF EXISTS (SELECT 1 FROM bank_reconciliations r
                  WHERE r.company_id = NEW.company_id AND r.bank_account_id = line.bank_account_id AND r.status = 'completed'
                    AND line.line_date BETWEEN r.period_start AND r.period_end) THEN
        RAISE EXCEPTION 'the line is in a completed reconciliation' USING ERRCODE = 'insufficient_privilege';
      END IF;
      NEW.unmatched_at := now();
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.unmatched_at IS NOT NULL THEN
    RAISE EXCEPTION 'a bank match is recorded live' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM app.assert_finance_actor(NEW.company_id, NEW.matched_by, 'finance.post', 'matching a bank line');
  PERFORM app.assert_period_open(NEW.company_id, line.line_date);
  PERFORM app.finance_lock('bank-line:' || NEW.company_id || ':' || NEW.bank_statement_line_id);
  IF sign(NEW.amount) <> sign(line.amount) THEN
    RAISE EXCEPTION 'a match has the sign of its bank line' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(amount), 0) INTO used FROM bank_matches
   WHERE company_id = NEW.company_id AND bank_statement_line_id = line.id AND unmatched_at IS NULL;
  IF abs(used + NEW.amount) > abs(line.amount) THEN
    RAISE EXCEPTION 'matches would exceed the bank line (% of %)', used + NEW.amount, line.amount USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.payment_id IS NOT NULL THEN
    PERFORM app.finance_lock('bank-match-payment:' || NEW.company_id || ':' || NEW.payment_id);
    SELECT * INTO pay FROM payments WHERE company_id = NEW.company_id AND id = NEW.payment_id;
    IF line.amount < 0 OR pay.bank_account_id IS DISTINCT FROM line.bank_account_id OR pay.currency_code <> line.currency_code
       OR pay.status NOT IN ('pending', 'cleared') THEN
      RAISE EXCEPTION 'a receipt matches money in on its own bank account and currency' USING ERRCODE = 'check_violation';
    END IF;
    SELECT coalesce(sum(amount), 0) INTO used FROM bank_matches
     WHERE company_id = NEW.company_id AND payment_id = NEW.payment_id AND unmatched_at IS NULL;
    IF used + NEW.amount > pay.amount THEN
      RAISE EXCEPTION 'matches would exceed receipt %', pay.reference USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.payout_id IS NOT NULL THEN
    PERFORM app.finance_lock('bank-match-payout:' || NEW.company_id || ':' || NEW.payout_id);
    SELECT * INTO po FROM payouts WHERE company_id = NEW.company_id AND id = NEW.payout_id;
    IF line.amount > 0 OR po.from_account_id <> line.bank_account_id OR po.currency_code <> line.currency_code
       OR po.status NOT IN ('sent', 'paid') THEN
      RAISE EXCEPTION 'a payout matches money out of its own bank account and currency' USING ERRCODE = 'check_violation';
    END IF;
    SELECT coalesce(sum(-amount), 0) INTO used FROM bank_matches
     WHERE company_id = NEW.company_id AND payout_id = NEW.payout_id AND unmatched_at IS NULL;
    IF used - NEW.amount > po.amount THEN
      RAISE EXCEPTION 'matches would exceed payout %', po.reference USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    PERFORM app.finance_lock('bank-match-transaction:' || NEW.company_id || ':' || NEW.finance_transaction_id);
    SELECT * INTO ft FROM finance_transactions WHERE company_id = NEW.company_id AND id = NEW.finance_transaction_id;
    IF ft.status <> 'posted' OR ft.bank_account_id IS DISTINCT FROM line.bank_account_id OR ft.currency_code <> line.currency_code
       OR (ft.direction = 'in' AND line.amount < 0) OR (ft.direction = 'out' AND line.amount > 0) OR ft.direction = 'internal' THEN
      RAISE EXCEPTION 'a transaction matches a bank line of its own account, currency and direction' USING ERRCODE = 'check_violation';
    END IF;
    SELECT coalesce(sum(abs(amount)), 0) INTO used FROM bank_matches
     WHERE company_id = NEW.company_id AND finance_transaction_id = NEW.finance_transaction_id AND unmatched_at IS NULL;
    IF used + abs(NEW.amount) > ft.amount THEN
      RAISE EXCEPTION 'matches would exceed transaction %', ft.reference USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  NEW.matched_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER bank_matches_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_matches
  FOR EACH ROW EXECUTE FUNCTION app.bank_matches_guard();

-- Unmatching a record of a matched line returns the line to unmatched.
CREATE FUNCTION app.bank_matches_unmatched() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE bank_statement_lines SET match_status = 'unmatched'
   WHERE company_id = NEW.company_id AND id = NEW.bank_statement_line_id AND match_status = 'matched';
  RETURN NULL;
END
$$;
CREATE TRIGGER bank_matches_unmatched AFTER UPDATE OF unmatched_at ON bank_matches
  FOR EACH ROW WHEN (OLD.unmatched_at IS NULL AND NEW.unmatched_at IS NOT NULL)
  EXECUTE FUNCTION app.bank_matches_unmatched();

CREATE FUNCTION app.bank_reconciliations_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  bank bank_accounts%ROWTYPE;
  closing numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'completed' THEN
      RAISE EXCEPTION 'a completed reconciliation is never deleted' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'completed' THEN
    RAISE EXCEPTION 'a completed reconciliation is not changed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' OR NEW.reviewed_by IS NOT NULL THEN
      RAISE EXCEPTION 'a reconciliation is prepared as a draft and reviewed afterwards' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM app.assert_finance_actor(NEW.company_id, NEW.prepared_by, 'finance.post', 'preparing a reconciliation');
  ELSIF (to_jsonb(OLD) - ARRAY['status', 'reviewed_by', 'completed_at', 'notes', 'statement_balance', 'ledger_balance', 'unmatched_statement_total'])
        IS DISTINCT FROM
        (to_jsonb(NEW) - ARRAY['status', 'reviewed_by', 'completed_at', 'notes', 'statement_balance', 'ledger_balance', 'unmatched_statement_total']) THEN
    RAISE EXCEPTION 'a reconciliation keeps its account, period and preparer' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO bank FROM bank_accounts WHERE company_id = NEW.company_id AND id = NEW.bank_account_id;
  IF bank.currency_code <> NEW.currency_code THEN
    RAISE EXCEPTION 'bank account % holds %', bank.name, bank.currency_code USING ERRCODE = 'check_violation';
  END IF;
  -- Figures are the database's, whatever the caller sent.
  SELECT closing_balance INTO closing FROM bank_statement_batches
   WHERE company_id = NEW.company_id AND bank_account_id = NEW.bank_account_id AND status = 'closed' AND statement_end = NEW.period_end;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no closed bank statement of this account ends on %', NEW.period_end USING ERRCODE = 'no_data_found';
  END IF;
  NEW.statement_balance := closing;
  NEW.ledger_balance := app.bank_ledger_balance(NEW.company_id, NEW.bank_account_id, NEW.period_end);
  SELECT coalesce(sum(amount), 0) INTO NEW.unmatched_statement_total FROM bank_statement_lines
   WHERE company_id = NEW.company_id AND bank_account_id = NEW.bank_account_id AND line_date <= NEW.period_end
     AND match_status NOT IN ('matched', 'ignored');
  IF NEW.status = 'completed' THEN
    PERFORM app.assert_finance_actor(NEW.company_id, NEW.reviewed_by, 'finance.post', 'completing a reconciliation');
    IF NEW.reviewed_by = NEW.prepared_by THEN
      RAISE EXCEPTION 'the preparer cannot review their own reconciliation' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.statement_balance <> NEW.ledger_balance AND btrim(coalesce(NEW.notes, '')) = '' THEN
      RAISE EXCEPTION 'statement balance % differs from the ledger balance %; explain the difference', NEW.statement_balance, NEW.ledger_balance
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.completed_at := now();
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER bank_reconciliations_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_reconciliations
  FOR EACH ROW EXECUTE FUNCTION app.bank_reconciliations_guard();

-- ------------------------------------------------- 5. period close checklist (P9-D11)
CREATE FUNCTION app.period_close_checklist(p_start date, p_end date)
RETURNS TABLE (check_code text, open_items bigint) LANGUAGE sql STABLE AS $$
  SELECT 'unmatched_bank_lines', count(*) FROM bank_statement_lines
   WHERE line_date BETWEEN p_start AND p_end AND match_status NOT IN ('matched', 'ignored')
  UNION ALL
  SELECT 'bank_accounts_not_reconciled', count(*) FROM bank_accounts b
   WHERE b.is_active AND NOT EXISTS (SELECT 1 FROM bank_reconciliations r
                                      WHERE r.company_id = b.company_id AND r.bank_account_id = b.id
                                        AND r.status = 'completed' AND r.period_end = p_end)
  UNION ALL
  SELECT 'payouts_in_progress', count(*) FROM payouts WHERE status IN ('pending_approval', 'approved', 'sent')
  UNION ALL
  SELECT 'paid_payouts_not_posted', count(*) FROM payouts WHERE status = 'paid' AND posting_id IS NULL AND paid_on <= p_end
  UNION ALL
  SELECT 'supplier_invoices_not_approved', count(*) FROM supplier_invoices
   WHERE status IN ('received', 'disputed') AND invoice_date <= p_end
  UNION ALL
  SELECT 'pending_receipts', count(*) FROM payments WHERE status = 'pending' AND received_on <= p_end
  UNION ALL
  SELECT 'draft_statements', count(*) FROM statements WHERE status = 'draft' AND period_end <= p_end
  UNION ALL
  SELECT 'commissions_not_approved', count(*) FROM commissions WHERE status IN ('pending', 'held')
$$;
COMMENT ON FUNCTION app.period_close_checklist(date, date) IS 'P9-D11: open items before a period is locked (row-level security applies). Reporting only; it does not block a lock.';

-- ------------------------------------------------- 12. finance audit trail (P9-D20)
CREATE TABLE finance_audit_event_types (
  code         text  PRIMARY KEY,
  description  text  NOT NULL
);
COMMENT ON TABLE finance_audit_event_types IS 'P9-D20: register of finance audit actions written by the database.';
INSERT INTO finance_audit_event_types (code, description) VALUES
  ('posting.posted', 'A balanced posting was completed'),
  ('posting.reversed', 'A posting was reversed by its mirror posting'),
  ('payout.pending_approval', 'A payout was requested'),
  ('payout.approved', 'A payout was approved by a second member'),
  ('payout.sent', 'A payout was sent to the bank'),
  ('payout.paid', 'A payout was paid'),
  ('payout.failed', 'A payout failed'),
  ('payout.cancelled', 'A payout was cancelled'),
  ('supplier_invoice.received', 'A supplier invoice was entered'),
  ('supplier_invoice.approved', 'A supplier invoice was approved'),
  ('supplier_invoice.scheduled', 'A supplier invoice was scheduled for payment'),
  ('supplier_invoice.paid', 'A supplier invoice was paid'),
  ('supplier_invoice.disputed', 'A supplier invoice was disputed'),
  ('supplier_invoice.void', 'A supplier invoice was voided'),
  ('commission.pending', 'A commission was recorded or returned to pending'),
  ('commission.held', 'A commission was held'),
  ('commission.approved', 'A commission was approved'),
  ('commission.payable', 'A commission became payable'),
  ('commission.paid', 'A commission was paid'),
  ('commission.cancelled', 'A commission was cancelled'),
  ('statement.draft', 'A landlord statement was drafted'),
  ('statement.issued', 'A landlord statement was issued'),
  ('statement.void', 'A landlord statement was voided'),
  ('period.open', 'A financial period was opened'),
  ('period.locked', 'A financial period was locked'),
  ('bank_statement.closed', 'A bank statement was imported and balanced'),
  ('bank_match.matched', 'A bank line was matched'),
  ('bank_match.unmatched', 'A bank match was undone, with a reason'),
  ('reconciliation.draft', 'A bank reconciliation was prepared'),
  ('reconciliation.completed', 'A bank reconciliation was reviewed and completed');
CREATE TRIGGER finance_audit_event_types_read_only BEFORE UPDATE OR DELETE ON finance_audit_event_types
  FOR EACH ROW EXECUTE FUNCTION app.reject_mutation();

CREATE FUNCTION app.finance_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app AS $$
DECLARE
  new_j jsonb := to_jsonb(NEW);
  old_j jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END;
  prefix text := CASE TG_TABLE_NAME
                   WHEN 'postings' THEN 'posting' WHEN 'payouts' THEN 'payout' WHEN 'supplier_invoices' THEN 'supplier_invoice'
                   WHEN 'commissions' THEN 'commission' WHEN 'statements' THEN 'statement' WHEN 'financial_periods' THEN 'period'
                   WHEN 'bank_statement_batches' THEN 'bank_statement' WHEN 'bank_matches' THEN 'bank_match'
                   WHEN 'bank_reconciliations' THEN 'reconciliation' END;
  event text;
BEGIN
  IF TG_TABLE_NAME = 'bank_matches' THEN
    event := CASE WHEN TG_OP = 'INSERT' THEN 'matched'
                  WHEN old_j ->> 'unmatched_at' IS NULL AND new_j ->> 'unmatched_at' IS NOT NULL THEN 'unmatched' END;
  ELSIF TG_OP = 'INSERT' OR (old_j ->> 'status') IS DISTINCT FROM (new_j ->> 'status') THEN
    event := new_j ->> 'status';
  END IF;
  IF event IS NULL OR (prefix || '.' || event) IN ('posting.open', 'bank_statement.open') THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM finance_audit_event_types WHERE code = prefix || '.' || event) THEN
    RAISE EXCEPTION 'finance audit event %.% is not registered', prefix, event USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO audit_logs (company_id, actor_type, actor_user_id, actor_membership_id, action, entity_type, entity_id, changes, metadata)
  VALUES (NEW.company_id,
          CASE WHEN app.current_user_id() IS NULL THEN 'system' ELSE 'user' END,
          app.current_user_id(), app.current_membership_id(),
          prefix || '.' || event, TG_TABLE_NAME, (new_j ->> 'id')::uuid,
          jsonb_strip_nulls(jsonb_build_object('from', old_j ->> 'status', 'to', new_j ->> 'status',
                                               'amount', new_j -> 'amount', 'currency_code', new_j -> 'currency_code')),
          jsonb_build_object('source', 'database', 'control', 'P9-0'));
  RETURN NULL;
END
$$;
CREATE TRIGGER postings_audit AFTER INSERT OR UPDATE ON postings FOR EACH ROW EXECUTE FUNCTION app.finance_audit();
CREATE TRIGGER payouts_audit AFTER INSERT OR UPDATE ON payouts FOR EACH ROW EXECUTE FUNCTION app.finance_audit();
CREATE TRIGGER supplier_invoices_audit AFTER INSERT OR UPDATE ON supplier_invoices FOR EACH ROW EXECUTE FUNCTION app.finance_audit();
CREATE TRIGGER commissions_audit AFTER INSERT OR UPDATE ON commissions FOR EACH ROW EXECUTE FUNCTION app.finance_audit();
CREATE TRIGGER statements_audit AFTER INSERT OR UPDATE ON statements FOR EACH ROW EXECUTE FUNCTION app.finance_audit();
CREATE TRIGGER financial_periods_audit AFTER INSERT OR UPDATE ON financial_periods FOR EACH ROW EXECUTE FUNCTION app.finance_audit();
CREATE TRIGGER bank_statement_batches_audit AFTER INSERT OR UPDATE ON bank_statement_batches FOR EACH ROW EXECUTE FUNCTION app.finance_audit();
CREATE TRIGGER bank_matches_audit AFTER INSERT OR UPDATE ON bank_matches FOR EACH ROW EXECUTE FUNCTION app.finance_audit();
CREATE TRIGGER bank_reconciliations_audit AFTER INSERT OR UPDATE ON bank_reconciliations FOR EACH ROW EXECUTE FUNCTION app.finance_audit();

-- ------------------------------------------------- 11. row-level security, portal isolation, grants
ALTER TABLE postings ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_statement_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE bank_reconciliations ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_isolation ON postings FOR ALL TO estatepro_app
  USING (company_id = app.current_company_id()) WITH CHECK (company_id = app.current_company_id());
CREATE POLICY company_isolation ON bank_statement_batches FOR ALL TO estatepro_app
  USING (company_id = app.current_company_id()) WITH CHECK (company_id = app.current_company_id());
CREATE POLICY company_isolation ON bank_matches FOR ALL TO estatepro_app
  USING (company_id = app.current_company_id()) WITH CHECK (company_id = app.current_company_id());
CREATE POLICY company_isolation ON bank_reconciliations FOR ALL TO estatepro_app
  USING (company_id = app.current_company_id()) WITH CHECK (company_id = app.current_company_id());

-- Portal members (P9-D16): a landlord sees only their own issued statements,
-- those statements' lines and the ledger lines on them; no portal member sees
-- or writes any other finance record. A portal session without its contact
-- sees nothing (fail closed).
CREATE POLICY portal_contact ON statements AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer())
         OR (status = 'issued' AND landlord_contact_id = (SELECT app.current_contact_id())));
CREATE POLICY portal_contact ON statement_lines AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer())
         OR EXISTS (SELECT 1 FROM statements s
                     WHERE s.company_id = statement_lines.company_id AND s.id = statement_lines.statement_id
                       AND s.status = 'issued' AND s.landlord_contact_id = (SELECT app.current_contact_id())));
CREATE POLICY portal_contact ON ledger_entries AS RESTRICTIVE FOR SELECT TO estatepro_app
  USING (NOT (SELECT app.portal_viewer())
         OR EXISTS (SELECT 1 FROM statement_lines sl JOIN statements s ON s.company_id = sl.company_id AND s.id = sl.statement_id
                     WHERE sl.company_id = ledger_entries.company_id AND sl.ledger_entry_id = ledger_entries.id
                       AND s.status = 'issued' AND s.landlord_contact_id = (SELECT app.current_contact_id())));
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['statements', 'statement_lines', 'ledger_entries'] LOOP
    EXECUTE format('CREATE POLICY portal_no_insert ON %I AS RESTRICTIVE FOR INSERT TO estatepro_app WITH CHECK (NOT (SELECT app.portal_viewer()))', t);
    EXECUTE format('CREATE POLICY portal_no_update ON %I AS RESTRICTIVE FOR UPDATE TO estatepro_app USING (NOT (SELECT app.portal_viewer()))', t);
    EXECUTE format('CREATE POLICY portal_no_delete ON %I AS RESTRICTIVE FOR DELETE TO estatepro_app USING (NOT (SELECT app.portal_viewer()))', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['postings', 'payouts', 'supplier_invoices', 'finance_transactions', 'commissions', 'commission_plans',
                           'membership_commission_plans', 'bank_statement_lines', 'bank_statement_batches', 'bank_matches',
                           'bank_reconciliations'] LOOP
    EXECUTE format('CREATE POLICY portal_none ON %I AS RESTRICTIVE FOR ALL TO estatepro_app '
                   'USING (NOT (SELECT app.portal_viewer())) WITH CHECK (NOT (SELECT app.portal_viewer()))', t);
  END LOOP;
END
$$;

-- Least privilege: money records are corrected by new rows, never deleted
-- by the runtime role.
REVOKE DELETE ON payouts, supplier_invoices, commissions, bank_statement_lines, financial_periods FROM estatepro_app;
REVOKE UPDATE ON bank_statement_lines FROM estatepro_app;
GRANT UPDATE (match_status, matched_payment_id, matched_transaction_id, match_confidence, matched_by, matched_at)
  ON bank_statement_lines TO estatepro_app;

GRANT SELECT ON ledger_accounts, finance_audit_event_types TO estatepro_app, estatepro_platform;
GRANT SELECT, INSERT ON postings, bank_statement_batches, bank_matches, bank_reconciliations TO estatepro_app;
GRANT UPDATE (status, approved_by, advance_approved_by) ON postings TO estatepro_app;
GRANT UPDATE (status) ON bank_statement_batches TO estatepro_app;
GRANT UPDATE (unmatched_by, unmatched_at, unmatch_reason) ON bank_matches TO estatepro_app;
GRANT UPDATE (status, reviewed_by, notes) ON bank_reconciliations TO estatepro_app;
GRANT SELECT ON postings, bank_statement_batches, bank_matches, bank_reconciliations TO estatepro_platform;

REVOKE EXECUTE ON FUNCTION app.membership_has_permission(uuid, uuid, text), app.assert_finance_actor(uuid, uuid, text, text),
  app.finance_audit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.membership_has_permission(uuid, uuid, text), app.assert_finance_actor(uuid, uuid, text, text)
  TO estatepro_app, estatepro_platform;
GRANT EXECUTE ON FUNCTION app.landlord_available_funds(uuid, uuid, char, uuid), app.tenant_refundable_funds(uuid, uuid, char, uuid),
  app.party_balance(uuid, text, uuid, char), app.bank_ledger_balance(uuid, uuid, date), app.period_close_checklist(date, date)
  TO estatepro_app, estatepro_platform;

COMMIT;
