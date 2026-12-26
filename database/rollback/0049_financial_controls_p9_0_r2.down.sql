-- =============================================================================
-- Rollback of migration 0049 (P9-0 round 2: amended decisions P90-D6, D7, D8,
-- D9, D10, D15, D16, READ COMMITTED on financial writes, and the
-- permission-change audit P90-R11).
--
-- NOT applied by database/scripts/verify.sh or any deployment step. Run only
-- on a decision to withdraw P9-0 round 2, by a database owner, after a backup:
--   psql -X -v ON_ERROR_STOP=1 -d <database> -f database/rollback/0049_financial_controls_p9_0_r2.down.sql
--
-- It returns the schema to its 0048 state (tested: a database built from 0001
-- to 0049 and then rolled back has the same schema dump and the same finance
-- audit event types as one built from 0001 to 0048). To withdraw all of P9-0,
-- run this script, then 0048_financial_controls_p9_0.down.sql.
--
-- It refuses to run while round-2 evidence is held: opening balances,
-- recorded payee changes, cancellations of payouts, approved reconciliation
-- outcomes or agency advances on supplier invoices. The tables checked are
-- locked first, so no such record can be written between the check and the
-- drop. Export those first and record the decision. Audit
-- records written by 0049 stay in audit_logs (append-only).
--
-- WARNING: after this rollback, access changes are no longer guarded or
-- audited by the database, and financial writes are again accepted at any
-- isolation level. Withdraw the round-2 controls only together with the
-- application changes that rely on them.
-- =============================================================================
\set ON_ERROR_STOP 1
BEGIN;

-- Writers wait (or this waits for them) until the rollback commits or fails.
LOCK TABLE bank_opening_balances, contact_payment_accounts, payouts, bank_reconciliations, supplier_invoices IN ACCESS EXCLUSIVE MODE;

DO $$
DECLARE
  held text := '';
BEGIN
  IF EXISTS (SELECT 1 FROM bank_opening_balances) THEN held := held || ' bank_opening_balances'; END IF;
  IF EXISTS (SELECT 1 FROM supplier_invoices WHERE advance_approved_by IS NOT NULL OR advance_amount IS NOT NULL) THEN
    held := held || ' supplier_invoices(agency advance)';
  END IF;
  IF EXISTS (SELECT 1 FROM contact_payment_accounts WHERE changed_by IS NOT NULL) THEN held := held || ' contact_payment_accounts.changed_by'; END IF;
  IF EXISTS (SELECT 1 FROM payouts WHERE cancelled_by IS NOT NULL OR cancellation_reason IS NOT NULL) THEN
    held := held || ' payouts(cancelled_by, cancellation_reason)';
  END IF;
  IF EXISTS (SELECT 1 FROM bank_reconciliations WHERE outcome IS NOT NULL OR difference_explanation IS NOT NULL OR difference_approved_by IS NOT NULL) THEN
    held := held || ' bank_reconciliations(outcome, difference approval)';
  END IF;
  IF held <> '' THEN
    RAISE EXCEPTION 'P9-0 round 2 rollback refused: evidence is held in%. Export it and record the decision first.', held;
  END IF;
END
$$;

-- Triggers added by 0049 on tables that existed before it.
DROP TRIGGER audit_logs_origin_guard ON audit_logs;
DROP TRIGGER bank_matches_isolation ON bank_matches;
DROP TRIGGER bank_matches_office_scope ON bank_matches;
DROP TRIGGER bank_reconciliations_isolation ON bank_reconciliations;
DROP TRIGGER bank_reconciliations_office_scope ON bank_reconciliations;
DROP TRIGGER bank_statement_batches_isolation ON bank_statement_batches;
DROP TRIGGER bank_statement_batches_opening ON bank_statement_batches;
DROP TRIGGER bank_statement_lines_isolation ON bank_statement_lines;
DROP TRIGGER commissions_isolation ON commissions;
DROP TRIGGER commissions_office_scope ON commissions;
DROP TRIGGER company_memberships_access_audit ON company_memberships;
DROP TRIGGER company_memberships_privilege_guard ON company_memberships;
DROP TRIGGER company_settings_finance_audit ON company_settings;
DROP TRIGGER company_settings_finance_guard ON company_settings;
DROP TRIGGER contact_payment_accounts_guard ON contact_payment_accounts;
DROP TRIGGER contact_payment_accounts_isolation ON contact_payment_accounts;
DROP TRIGGER deposits_isolation ON deposits;
DROP TRIGGER finance_transactions_isolation ON finance_transactions;
DROP TRIGGER financial_periods_actor ON financial_periods;
DROP TRIGGER financial_periods_isolation ON financial_periods;
DROP TRIGGER financial_periods_office_scope ON financial_periods;
DROP TRIGGER ledger_entries_isolation ON ledger_entries;
DROP TRIGGER membership_offices_access_audit ON membership_offices;
DROP TRIGGER membership_offices_privilege_guard ON membership_offices;
DROP TRIGGER payment_allocations_isolation ON payment_allocations;
DROP TRIGGER payments_isolation ON payments;
DROP TRIGGER payouts_isolation ON payouts;
DROP TRIGGER payouts_office_scope ON payouts;
DROP TRIGGER payouts_payee_hold ON payouts;
DROP TRIGGER payouts_reservation_policy ON payouts;
DROP TRIGGER platform_staff_access_audit ON platform_staff;
DROP TRIGGER postings_isolation ON postings;
DROP TRIGGER postings_obligations ON postings;
DROP TRIGGER postings_office_scope ON postings;
DROP TRIGGER role_permissions_access_audit ON role_permissions;
DROP TRIGGER role_permissions_privilege_guard ON role_permissions;
DROP TRIGGER roles_access_audit ON roles;
DROP TRIGGER roles_privilege_guard ON roles;
DROP TRIGGER statement_lines_isolation ON statement_lines;
DROP TRIGGER statements_isolation ON statements;
DROP TRIGGER statements_office_scope ON statements;
DROP TRIGGER supplier_invoices_isolation ON supplier_invoices;
DROP TRIGGER supplier_invoices_office_scope ON supplier_invoices;
DELETE FROM contact_reference_columns WHERE table_name = 'supplier_invoices' AND column_name = 'advance_landlord_contact_id';
DROP TRIGGER supplier_invoices_reservation ON supplier_invoices;

-- Objects created by 0049.
DROP VIEW bank_statement_line_matching;
DROP TABLE bank_opening_balances;

-- Function bodies as in 0048 (assert_period_open as in 0008).
CREATE OR REPLACE FUNCTION app.assert_period_open(p_company_id uuid, p_date date)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app'
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM financial_periods
              WHERE company_id = p_company_id AND status = 'locked'
                AND p_date BETWEEN period_start AND period_end) THEN
    RAISE EXCEPTION 'financial period containing % is locked', p_date
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END
$function$
;

CREATE OR REPLACE FUNCTION app.bank_reconciliations_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION app.finance_audit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'app'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION app.landlord_available_funds(p_company_id uuid, p_landlord_id uuid, p_currency character, p_exclude_payout uuid DEFAULT NULL::uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE
AS $function$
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
$function$
;

-- Functions created by 0049.
DROP FUNCTION app.access_audit();
DROP FUNCTION app.access_guard();
DROP FUNCTION app.access_reason_required();
DROP FUNCTION app.assert_finance_scope(uuid,uuid,text,uuid[],text);
DROP FUNCTION app.assert_read_committed();
DROP FUNCTION app.audit_actor_type();
DROP FUNCTION app.audit_logs_origin_guard();
DROP FUNCTION app.audit_session();
DROP FUNCTION app.bank_account_office(uuid,uuid);
DROP FUNCTION app.bank_opening_balances_guard();
DROP FUNCTION app.bank_statement_batches_opening();
DROP FUNCTION app.can_assign_role(uuid,uuid,uuid);
DROP FUNCTION app.company_settings_finance_guard();
DROP FUNCTION app.contact_payment_accounts_guard();
DROP FUNCTION app.finance_isolation_guard();
DROP FUNCTION app.finance_scope_guard();
DROP FUNCTION app.financial_periods_actor();
DROP FUNCTION app.invoking_role();
DROP FUNCTION app.landlord_committed_funds(uuid,uuid,character,uuid,uuid);
DROP FUNCTION app.membership_has_permission(uuid,uuid,text,uuid[]);
DROP FUNCTION app.membership_office_list(uuid,uuid);
DROP FUNCTION app.payee_hold_hours(uuid);
DROP FUNCTION app.payouts_payee_hold();
DROP FUNCTION app.payouts_reservation_policy();
DROP FUNCTION app.postings_obligations_guard();
DROP FUNCTION app.property_office(uuid,uuid);
DROP FUNCTION app.role_permission_list(uuid);
DROP FUNCTION app.supplier_invoices_reservation();

-- Columns and constraints added by 0049.
ALTER TABLE contact_payment_accounts
  DROP CONSTRAINT contact_payment_accounts_verified_after_change,
  DROP CONSTRAINT contact_payment_accounts_independent_verification,
  DROP CONSTRAINT contact_payment_accounts_changed_by_fk,
  DROP COLUMN changed_by;
ALTER TABLE bank_statement_lines DROP CONSTRAINT bank_statement_lines_one_matching_model;
ALTER TABLE payouts
  DROP CONSTRAINT payouts_cancelled_by_fk,
  DROP COLUMN cancellation_reason,
  DROP COLUMN cancelled_by;
ALTER TABLE supplier_invoices
  DROP CONSTRAINT supplier_invoices_advance_second_person,
  DROP CONSTRAINT supplier_invoices_advance_complete,
  DROP CONSTRAINT supplier_invoices_advance_landlord_fk,
  DROP CONSTRAINT supplier_invoices_advance_approved_by_fk,
  DROP COLUMN advance_approved_at,
  DROP COLUMN advance_approved_by,
  DROP COLUMN advance_landlord_contact_id,
  DROP COLUMN advance_recovery,
  DROP COLUMN advance_reason,
  DROP COLUMN advance_amount;
ALTER TABLE bank_reconciliations
  DROP CONSTRAINT bank_reconciliations_difference_approved,
  DROP CONSTRAINT bank_reconciliations_balanced_means_zero,
  DROP CONSTRAINT bank_reconciliations_outcome_required,
  DROP CONSTRAINT bank_reconciliations_difference_approver_fk,
  DROP COLUMN difference_approved_at,
  DROP COLUMN difference_approved_by,
  DROP COLUMN difference_approved_amount,
  DROP COLUMN difference_explanation,
  DROP COLUMN outcome,
  DROP COLUMN unmatched_line_count,
  DROP COLUMN difference_amount;

-- Finance audit event types registered by 0049. The registry is append-only;
-- the owner lifts that rule for this one deletion, inside this transaction.
ALTER TABLE finance_audit_event_types DISABLE TRIGGER finance_audit_event_types_read_only;
DELETE FROM finance_audit_event_types
 WHERE code IN ('opening_balance.proposed', 'opening_balance.approved', 'opening_balance.rejected', 'supplier_invoice.advance_approved');
ALTER TABLE finance_audit_event_types ENABLE TRIGGER finance_audit_event_types_read_only;

COMMIT;
