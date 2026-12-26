-- =============================================================================
-- Rollback of migration 0048 (P9-0 financial database controls).
--
-- NOT applied by database/scripts/verify.sh or any deployment step. Run only
-- on a decision to withdraw P9-0, by a database owner, after a backup:
--   psql -X -v ON_ERROR_STOP=1 -d <database> -f database/rollback/0048_financial_controls_p9_0.down.sql
--
-- It returns the schema to its 0047 state (tested in P9-0: a database built
-- from 0001 to 0048 and then rolled back has the same catalogue — tables,
-- columns, constraints, indexes, triggers, functions, policies, grants and
-- comments — as one built from 0001 to 0047).
--
-- It refuses to run while any P9-0 table or column holds data. Those rows are
-- financial evidence: export them first (docs/phase-9/P9-0-REPORT.md §4) and
-- record the decision. Audit records written by P9-0 stay in audit_logs. The
-- tables checked are locked first, so no evidence can be written between the
-- check and the drop. (ledger_accounts and finance_audit_event_types hold
-- only the reference rows this migration seeds; the runtime roles can only
-- read them.)
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;

-- Writers wait (or this waits for them) until the rollback commits or fails.
LOCK TABLE postings, bank_statement_batches, bank_matches, bank_reconciliations, ledger_entries, payouts, commissions,
  bank_statement_lines IN ACCESS EXCLUSIVE MODE;

DO $$
DECLARE
  held text := '';
BEGIN
  IF EXISTS (SELECT 1 FROM postings) THEN held := held || ' postings'; END IF;
  IF EXISTS (SELECT 1 FROM bank_statement_batches) THEN held := held || ' bank_statement_batches'; END IF;
  IF EXISTS (SELECT 1 FROM bank_matches) THEN held := held || ' bank_matches'; END IF;
  IF EXISTS (SELECT 1 FROM bank_reconciliations) THEN held := held || ' bank_reconciliations'; END IF;
  IF EXISTS (SELECT 1 FROM ledger_entries WHERE posting_id IS NOT NULL OR account_code IS NOT NULL OR bank_account_id IS NOT NULL) THEN
    held := held || ' ledger_entries(posting_id, account_code, bank_account_id)';
  END IF;
  IF EXISTS (SELECT 1 FROM payouts WHERE posting_id IS NOT NULL) THEN held := held || ' payouts.posting_id'; END IF;
  IF EXISTS (SELECT 1 FROM commissions WHERE created_by IS NOT NULL) THEN held := held || ' commissions.created_by'; END IF;
  IF EXISTS (SELECT 1 FROM bank_statement_lines WHERE batch_id IS NOT NULL) THEN held := held || ' bank_statement_lines.batch_id'; END IF;
  IF held <> '' THEN
    RAISE EXCEPTION 'P9-0 rollback refused: financial evidence is held in%. Export it and record the decision first.', held;
  END IF;
END
$$;

-- Triggers on tables that existed before P9-0.
DROP TRIGGER commissions_audit ON commissions;
DROP TRIGGER commissions_guard ON commissions;
DROP TRIGGER deposits_money_guard ON deposits;
DROP TRIGGER financial_periods_audit ON financial_periods;
DROP TRIGGER financial_periods_guard ON financial_periods;
DROP TRIGGER ledger_entries_posting_guard ON ledger_entries;
DROP TRIGGER payments_money_guard ON payments;
DROP TRIGGER payouts_audit ON payouts;
DROP TRIGGER payouts_guard ON payouts;
DROP TRIGGER statement_lines_integrity ON statement_lines;
DROP TRIGGER statements_audit ON statements;
DROP TRIGGER statements_issue_guard ON statements;
DROP TRIGGER supplier_invoices_audit ON supplier_invoices;
DROP TRIGGER supplier_invoices_guard ON supplier_invoices;
DROP TRIGGER bank_statement_lines_guard ON bank_statement_lines;
DROP TRIGGER finance_transactions_open_period ON finance_transactions;
CREATE TRIGGER finance_transactions_open_period BEFORE INSERT OR UPDATE OR DELETE ON finance_transactions
  FOR EACH ROW EXECUTE FUNCTION app.enforce_open_period('txn_date');

-- Policies on tables that existed before P9-0.
DROP POLICY portal_none ON bank_statement_lines;
DROP POLICY portal_none ON commission_plans;
DROP POLICY portal_none ON commissions;
DROP POLICY portal_none ON finance_transactions;
DROP POLICY portal_none ON membership_commission_plans;
DROP POLICY portal_none ON payouts;
DROP POLICY portal_none ON supplier_invoices;
DROP POLICY portal_contact ON ledger_entries;
DROP POLICY portal_no_insert ON ledger_entries;
DROP POLICY portal_no_update ON ledger_entries;
DROP POLICY portal_no_delete ON ledger_entries;
DROP POLICY portal_contact ON statement_lines;
DROP POLICY portal_no_insert ON statement_lines;
DROP POLICY portal_no_update ON statement_lines;
DROP POLICY portal_no_delete ON statement_lines;
DROP POLICY portal_contact ON statements;
DROP POLICY portal_no_insert ON statements;
DROP POLICY portal_no_update ON statements;
DROP POLICY portal_no_delete ON statements;

-- Grants as before P9-0.
REVOKE UPDATE (match_status, matched_payment_id, matched_transaction_id, match_confidence, matched_by, matched_at)
  ON bank_statement_lines FROM estatepro_app;
GRANT UPDATE, DELETE ON bank_statement_lines TO estatepro_app;
GRANT DELETE ON payouts, supplier_invoices, commissions, financial_periods TO estatepro_app;

-- Constraints and indexes on tables that existed before P9-0.
ALTER TABLE statements DROP CONSTRAINT statements_no_overlap;
ALTER TABLE supplier_invoices
  DROP CONSTRAINT supplier_invoices_approved_at,
  DROP CONSTRAINT supplier_invoices_created_by_fk,
  DROP CONSTRAINT supplier_invoices_creator_not_approver,
  DROP CONSTRAINT supplier_invoices_creator_required;
ALTER TABLE payouts
  DROP CONSTRAINT payouts_paid_reference,
  DROP CONSTRAINT payouts_posting_fk;
ALTER TABLE commissions
  DROP CONSTRAINT commissions_created_by_fk,
  DROP CONSTRAINT commissions_creator_not_approver,
  DROP CONSTRAINT commissions_creator_required;
ALTER TABLE bank_statement_lines
  DROP CONSTRAINT bank_statement_lines_batch_fk,
  DROP CONSTRAINT bank_statement_lines_batch_required,
  DROP CONSTRAINT bank_statement_lines_matched_target,
  ADD CONSTRAINT bank_statement_lines_check
    CHECK (match_status <> 'matched' OR matched_payment_id IS NOT NULL OR matched_transaction_id IS NOT NULL);
ALTER TABLE ledger_entries
  DROP CONSTRAINT ledger_entries_account_code_fkey,
  DROP CONSTRAINT ledger_entries_bank_account_fk,
  DROP CONSTRAINT ledger_entries_bank_line,
  DROP CONSTRAINT ledger_entries_posting_fk,
  DROP CONSTRAINT ledger_entries_posting_required,
  DROP CONSTRAINT ledger_entries_check1,
  DROP CONSTRAINT ledger_entries_ledger_type_check,
  ADD CONSTRAINT ledger_entries_ledger_type_check CHECK (ledger_type IN ('landlord', 'tenant', 'supplier', 'agency', 'deposit')),
  ADD CONSTRAINT ledger_entries_check1 CHECK ((ledger_type = 'agency') = (contact_id IS NULL));
DROP INDEX bank_statement_lines_account_date_idx;
DROP INDEX bank_statement_lines_batch_idx;
DROP INDEX ledger_entries_bank_idx;
DROP INDEX ledger_entries_posting_idx;

-- Columns added by P9-0 (empty: checked above).
ALTER TABLE ledger_entries DROP COLUMN posting_id, DROP COLUMN account_code, DROP COLUMN bank_account_id;
ALTER TABLE payouts DROP COLUMN posting_id;
ALTER TABLE commissions DROP COLUMN created_by;
ALTER TABLE bank_statement_lines DROP COLUMN batch_id;

-- Tables added by P9-0 (empty: checked above), with their triggers and policies.
DROP FUNCTION app.posting_money_checks(postings);   -- takes the postings row type
DROP TABLE bank_reconciliations;
DROP TABLE bank_matches;
DROP TABLE bank_statement_batches;
DROP TABLE postings;
DROP TABLE finance_audit_event_types;
DROP TABLE ledger_accounts;

-- Functions added by P9-0.
DROP FUNCTION app.period_close_checklist(date, date);
DROP FUNCTION app.finance_audit();
DROP FUNCTION app.bank_reconciliations_guard();
DROP FUNCTION app.bank_matches_unmatched();
DROP FUNCTION app.bank_matches_guard();
DROP FUNCTION app.bank_statement_lines_guard();
DROP FUNCTION app.bank_statement_batches_closed_at_commit();
DROP FUNCTION app.bank_statement_batches_guard();
DROP FUNCTION app.statements_issue_guard();
DROP FUNCTION app.statement_lines_integrity();
DROP FUNCTION app.payouts_guard();
DROP FUNCTION app.tenant_refundable_funds(uuid, uuid, char, uuid);
DROP FUNCTION app.landlord_available_funds(uuid, uuid, char, uuid);
DROP FUNCTION app.commissions_guard();
DROP FUNCTION app.supplier_invoices_guard();
DROP FUNCTION app.supplier_invoice_landlord_approval_gap(supplier_invoices);
DROP FUNCTION app.deposits_money_guard();
DROP FUNCTION app.payments_money_guard();
DROP FUNCTION app.finance_transactions_reversal_guard();
DROP FUNCTION app.postings_complete_at_commit();
DROP FUNCTION app.postings_mark_reversed();
DROP FUNCTION app.postings_guard();
DROP FUNCTION app.ledger_entries_posting_guard();
DROP FUNCTION app.bank_ledger_balance(uuid, uuid, date);
DROP FUNCTION app.party_balance(uuid, text, uuid, char);
DROP FUNCTION app.financial_periods_guard();
DROP FUNCTION app.party_lock_key(uuid, text, uuid, char);
DROP FUNCTION app.finance_lock(text);
DROP FUNCTION app.assert_recorded_by_self(uuid, text);
DROP FUNCTION app.assert_finance_actor(uuid, uuid, text, text);
DROP FUNCTION app.membership_has_permission(uuid, uuid, text);

COMMIT;
