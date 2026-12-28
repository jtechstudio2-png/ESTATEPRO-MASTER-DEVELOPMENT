-- =============================================================================
-- 0049 — P9-0 review round 2: amended decisions and access audit
--
-- Builds on 0048 without changing its tables' existing data. Every rule here
-- is a new trigger, table, column or function, except four functions that are
-- replaced in place (app.assert_period_open, app.landlord_available_funds,
-- app.bank_reconciliations_guard, app.finance_audit); the rollback script
-- restores their earlier bodies.
--
--   R2-1  READ COMMITTED on every financial write path (P90-R13)
--   R2-2  period lock and postings serialised (period-lock race)
--   R2-3  P90-D8  the actual actor of a period lock is recorded
--   R2-4  P90-D9  office-scoped financial authority
--   R2-5  P90-D10 changed payee details: independent verification and a hold
--   R2-6  P90-D16 reservation and priority policy for landlord funds
--   R2-7  P90-D6  verified and approved opening bank balance
--   R2-8  P90-D7  reconciliation differences quantified and approved
--   R2-9  P90-D15 partly matched and unmatched bank lines reported apart; P90-D14 one matching model per line
--   R2-10 P90-R11 audit of access changes, escalation guards, audit integrity
--
-- No posting engine, no financial endpoint and no payment execution.
-- =============================================================================
BEGIN;

-- ------------------------------------------------- shared helpers
-- The role a statement runs as, seen from inside a SECURITY DEFINER function:
-- the role set with SET ROLE, otherwise the authenticated login.
CREATE FUNCTION app.invoking_role() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN current_setting('role') <> 'none' THEN current_setting('role') ELSE session_user::text END
$$;

-- Who acted, for audit records written by the database.
CREATE FUNCTION app.audit_actor_type() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app AS $$
  SELECT CASE
           WHEN app.invoking_role() = 'estatepro_platform' THEN 'platform_staff'
           WHEN app.invoking_role() = 'estatepro_app' AND app.current_user_id() IS NOT NULL THEN
             coalesce((SELECT CASE m.membership_type WHEN 'portal' THEN 'portal_user' ELSE 'user' END
                         FROM company_memberships m WHERE m.id = app.current_membership_id()), 'user')
           ELSE 'system' END
$$;

-- Database identity of the session: role, login and the service or request
-- the caller declared. Recorded in the metadata of every database audit row.
CREATE FUNCTION app.audit_session() RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'db_role', app.invoking_role(),
    'db_login', session_user::text,
    'service', nullif(btrim(current_setting('app.service', true)), ''),
    'request_id', nullif(btrim(current_setting('app.request_id', true)), '')))
$$;

-- ------------------------------------------------- R2-1 isolation on every financial write path
-- 0048 refused other isolation levels where a balance lock is taken. Every
-- write to a financial table now checks it, whichever path the write takes.
CREATE FUNCTION app.assert_read_committed() RETURNS void
LANGUAGE plpgsql VOLATILE AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'financial writes run at READ COMMITTED isolation (this transaction is %)',
      upper(current_setting('transaction_isolation')) USING ERRCODE = 'invalid_transaction_state';
  END IF;
END
$$;

CREATE FUNCTION app.finance_isolation_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM app.assert_read_committed();
  RETURN NULL;
END
$$;

-- ------------------------------------------------- R2-2 period lock against concurrent postings
-- The period check takes a shared company lock and then reads with a new
-- snapshot; locking a period takes the same lock exclusively. A write that
-- passed the check commits before the lock, or sees the lock and is refused.
CREATE OR REPLACE FUNCTION app.assert_period_open(p_company_id uuid, p_date date) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, app AS $$
BEGIN
  PERFORM app.assert_read_committed();
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('estatepro.finance:periods:' || p_company_id, 0));
  IF EXISTS (SELECT 1 FROM financial_periods
              WHERE company_id = p_company_id AND status = 'locked'
                AND p_date BETWEEN period_start AND period_end) THEN
    RAISE EXCEPTION 'financial period containing % is locked', p_date
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END
$$;

-- ------------------------------------------------- R2-3 P90-D8 actual actor of a period lock
-- Through the application the signed-in member locks (0048). The platform
-- role names the authenticated service in app.service; the owner role is
-- recorded by its login. The member in locked_by is recorded as the member on
-- whose behalf the lock was made, never as the actor.
CREATE FUNCTION app.financial_periods_actor() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'locked' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'locked') THEN
    PERFORM app.assert_read_committed();
    PERFORM pg_advisory_xact_lock(hashtextextended('estatepro.finance:periods:' || NEW.company_id, 0));
    IF current_user = 'estatepro_platform' AND nullif(btrim(current_setting('app.service', true)), '') IS NULL THEN
      RAISE EXCEPTION 'a period locked by a platform service names that service (app.service)'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER financial_periods_actor BEFORE INSERT OR UPDATE ON financial_periods
  FOR EACH ROW EXECUTE FUNCTION app.financial_periods_actor();

-- ------------------------------------------------- R2-4 P90-D9 office-scoped financial authority
-- Whether a staff membership holds a permission for every office a record
-- belongs to. Scope 'all' is company-wide oversight; scope 'office' covers
-- only the member's assigned offices; a record of no office (company-wide)
-- needs 'all'. Any other scope gives no financial authority (fail closed).
CREATE FUNCTION app.membership_has_permission(p_company_id uuid, p_membership_id uuid, p_key text, p_office_ids uuid[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM company_memberships m
      JOIN role_permissions rp ON rp.role_id = m.role_id
     WHERE m.company_id = p_company_id AND m.id = p_membership_id
       AND m.status = 'active' AND m.membership_type = 'staff'
       AND rp.permission_key = p_key AND (rp.company_id IS NULL OR rp.company_id = p_company_id)
       AND (rp.scope = 'all'
            OR (rp.scope = 'office'
                AND cardinality(array_remove(p_office_ids, NULL)) > 0
                AND NOT EXISTS (SELECT 1 FROM unnest(array_remove(p_office_ids, NULL)) o(id)
                                 WHERE NOT EXISTS (SELECT 1 FROM membership_offices mo
                                                    WHERE mo.company_id = p_company_id AND mo.membership_id = m.id
                                                      AND mo.office_id = o.id)))))
$$;

CREATE FUNCTION app.assert_finance_scope(p_company_id uuid, p_membership_id uuid, p_key text, p_office_ids uuid[], p_what text)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app AS $$
BEGIN
  IF NOT app.membership_has_permission(p_company_id, p_membership_id, p_key, p_office_ids) THEN
    IF cardinality(array_remove(p_office_ids, NULL)) = 0 THEN
      RAISE EXCEPTION '% needs the % permission company-wide', p_what, p_key USING ERRCODE = 'insufficient_privilege';
    END IF;
    RAISE EXCEPTION '% needs the % permission for every office involved', p_what, p_key USING ERRCODE = 'insufficient_privilege';
  END IF;
END
$$;

CREATE FUNCTION app.property_office(p_company_id uuid, p_property_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT office_id FROM properties WHERE company_id = p_company_id AND id = p_property_id
$$;
CREATE FUNCTION app.bank_account_office(p_company_id uuid, p_bank_account_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT office_id FROM bank_accounts WHERE company_id = p_company_id AND id = p_bank_account_id
$$;

-- One function, one trigger per table. Approvals of postings, reversals,
-- agency advances, period locks and statements are company-wide.
CREATE FUNCTION app.finance_scope_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  n jsonb := to_jsonb(NEW);
  o jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END;
  offices uuid[];
BEGIN
  IF TG_TABLE_NAME = 'payouts' THEN
    offices := ARRAY[app.bank_account_office(NEW.company_id, (n ->> 'from_account_id')::uuid),
                     (SELECT app.property_office(si.company_id, si.property_id) FROM supplier_invoices si
                       WHERE si.company_id = NEW.company_id AND si.id = (n ->> 'supplier_invoice_id')::uuid)];
    IF TG_OP = 'INSERT' THEN
      PERFORM app.assert_finance_scope(NEW.company_id, (n ->> 'requested_by')::uuid, 'payout.request', offices, 'requesting a payout');
    ELSIF n ->> 'status' = 'approved' AND o ->> 'status' = 'pending_approval' THEN
      PERFORM app.assert_finance_scope(NEW.company_id, (n ->> 'approved_by')::uuid, 'payout.approve', offices, 'approving a payout');
    END IF;
  ELSIF TG_TABLE_NAME = 'supplier_invoices' THEN
    IF TG_OP = 'UPDATE' AND n ->> 'status' = 'approved' AND o ->> 'status' IS DISTINCT FROM 'approved' THEN
      offices := ARRAY[app.property_office(NEW.company_id, (n ->> 'property_id')::uuid)];
      PERFORM app.assert_finance_scope(NEW.company_id, (n ->> 'approved_by')::uuid, 'supplier_invoice.approve', offices,
                                       'approving a supplier invoice');
    END IF;
  ELSIF TG_TABLE_NAME = 'commissions' THEN
    IF TG_OP = 'UPDATE' AND n ->> 'status' = 'approved' AND o ->> 'status' IS DISTINCT FROM 'approved' THEN
      offices := ARRAY[(SELECT d.office_id FROM deals d WHERE d.company_id = NEW.company_id AND d.id = (n ->> 'deal_id')::uuid),
                       (SELECT p.office_id FROM leases l JOIN units u ON u.company_id = l.company_id AND u.id = l.unit_id
                                                         JOIN properties p ON p.company_id = u.company_id AND p.id = u.property_id
                         WHERE l.company_id = NEW.company_id AND l.id = (n ->> 'lease_id')::uuid)];
      PERFORM app.assert_finance_scope(NEW.company_id, (n ->> 'approved_by')::uuid, 'commission.approve', offices, 'approving a commission');
    END IF;
  ELSIF TG_TABLE_NAME = 'bank_matches' THEN
    offices := ARRAY[(SELECT app.bank_account_office(l.company_id, l.bank_account_id) FROM bank_statement_lines l
                       WHERE l.company_id = NEW.company_id AND l.id = (n ->> 'bank_statement_line_id')::uuid)];
    IF TG_OP = 'INSERT' THEN
      PERFORM app.assert_finance_scope(NEW.company_id, (n ->> 'matched_by')::uuid, 'finance.post', offices, 'matching a bank line');
    ELSIF n ->> 'unmatched_at' IS NOT NULL AND o ->> 'unmatched_at' IS NULL THEN
      PERFORM app.assert_finance_scope(NEW.company_id, (n ->> 'unmatched_by')::uuid, 'finance.post', offices, 'unmatching a bank line');
    END IF;
  ELSIF TG_TABLE_NAME = 'bank_reconciliations' THEN
    offices := ARRAY[app.bank_account_office(NEW.company_id, (n ->> 'bank_account_id')::uuid)];
    IF TG_OP = 'INSERT' THEN
      PERFORM app.assert_finance_scope(NEW.company_id, (n ->> 'prepared_by')::uuid, 'finance.post', offices, 'preparing a reconciliation');
    ELSIF n ->> 'status' = 'completed' AND o ->> 'status' IS DISTINCT FROM 'completed' THEN
      PERFORM app.assert_finance_scope(NEW.company_id, (n ->> 'reviewed_by')::uuid, 'finance.post', offices, 'completing a reconciliation');
    END IF;
  ELSIF TG_TABLE_NAME = 'postings' THEN
    IF n ->> 'approved_by' IS NOT NULL AND (TG_OP = 'INSERT' OR n ->> 'approved_by' IS DISTINCT FROM o ->> 'approved_by') THEN
      PERFORM app.assert_finance_scope(NEW.company_id, (n ->> 'approved_by')::uuid, 'finance.post', '{}', 'approving a posting');
    END IF;
    IF n ->> 'advance_approved_by' IS NOT NULL
       AND (TG_OP = 'INSERT' OR n ->> 'advance_approved_by' IS DISTINCT FROM o ->> 'advance_approved_by') THEN
      PERFORM app.assert_finance_scope(NEW.company_id, (n ->> 'advance_approved_by')::uuid, 'payout.approve', '{}',
                                       'approving an agency advance');
    END IF;
    IF TG_OP = 'UPDATE' AND n ->> 'status' = 'posted' AND o ->> 'status' = 'open' AND n ->> 'created_by' IS NOT NULL THEN
      IF n ->> 'source_type' IN ('manual_journal', 'opening_balance') THEN
        PERFORM app.assert_finance_scope(NEW.company_id, (n ->> 'created_by')::uuid, 'finance.post', '{}', 'preparing a ' || (n ->> 'source_type'));
      ELSIF n ->> 'source_type' = 'reversal' THEN
        PERFORM app.assert_finance_scope(NEW.company_id, (n ->> 'created_by')::uuid, 'finance.reverse', '{}', 'a reversal');
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'financial_periods' THEN
    IF n ->> 'status' = 'locked' AND (TG_OP = 'INSERT' OR o ->> 'status' IS DISTINCT FROM 'locked') THEN
      PERFORM app.assert_finance_scope(NEW.company_id, (n ->> 'locked_by')::uuid, 'period.lock', '{}', 'locking a financial period');
    END IF;
  ELSIF TG_TABLE_NAME = 'statements' THEN
    IF n ->> 'issued_by' IS NOT NULL AND (TG_OP = 'INSERT' OR n ->> 'issued_by' IS DISTINCT FROM o ->> 'issued_by') THEN
      PERFORM app.assert_finance_scope(NEW.company_id, (n ->> 'issued_by')::uuid, 'statement.issue', '{}', 'issuing a statement');
    END IF;
  END IF;
  RETURN NEW;
END
$$;
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['payouts', 'supplier_invoices', 'commissions', 'bank_matches', 'bank_reconciliations', 'postings',
                           'financial_periods', 'statements'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION app.finance_scope_guard()',
                   t || '_office_scope', t);
  END LOOP;
END
$$;

-- ------------------------------------------------- R2-5 P90-D10 changed payee details
-- A change to a payee's account details records who changed it and when, and
-- clears its verification. Verification is a separate step by another member
-- holding bank_details.manage. Payouts to the account are held until the
-- configurable hold after the change has passed. The owner role (migrations)
-- is not checked; key rotation re-encrypts unchanged values without a change.
ALTER TABLE contact_payment_accounts
  ADD COLUMN changed_by uuid,
  ADD CONSTRAINT contact_payment_accounts_changed_by_fk FOREIGN KEY (company_id, changed_by) REFERENCES company_memberships (company_id, id),
  ADD CONSTRAINT contact_payment_accounts_independent_verification
    CHECK (verified_by IS NULL OR changed_by IS NULL OR verified_by <> changed_by) NOT VALID,
  ADD CONSTRAINT contact_payment_accounts_verified_after_change
    CHECK (verified_at IS NULL OR verified_at >= changed_at) NOT VALID;
COMMENT ON COLUMN contact_payment_accounts.changed_by IS 'P90-D10: the member who last entered or changed the account details.';

CREATE FUNCTION app.contact_payment_accounts_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  details text[] := ARRAY['contact_id', 'account_type', 'account_name', 'provider_name', 'country_code', 'currency_code',
                          'account_number_encrypted', 'routing_encrypted', 'last4'];
  plain text[] := ARRAY['contact_id', 'account_type', 'account_name', 'provider_name', 'country_code', 'currency_code', 'last4'];
  actor uuid;
BEGIN
  IF current_user NOT IN ('estatepro_app', 'estatepro_platform') THEN
    RETURN NEW;
  END IF;
  actor := app.current_membership_id();
  IF TG_OP = 'INSERT' THEN
    PERFORM app.assert_finance_actor(NEW.company_id, actor, 'bank_details.manage', 'recording a payee''s account');
    IF NEW.verified_at IS NOT NULL OR NEW.verified_by IS NOT NULL THEN
      RAISE EXCEPTION 'a payee''s account is verified afterwards, by another member' USING ERRCODE = 'check_violation';
    END IF;
    NEW.changed_at := now();
    NEW.changed_by := actor;
    RETURN NEW;
  END IF;

  IF (SELECT jsonb_object_agg(k, v) FROM jsonb_each(to_jsonb(OLD)) e(k, v) WHERE k = ANY (details))
     IS DISTINCT FROM (SELECT jsonb_object_agg(k, v) FROM jsonb_each(to_jsonb(NEW)) e(k, v) WHERE k = ANY (details)) THEN
    -- Key rotation: the platform role re-encrypts; the plain details and the
    -- change and verification record stay as they are.
    IF current_user = 'estatepro_platform' AND current_setting('app.key_rotation', true) = 'on'
       AND (SELECT jsonb_object_agg(k, v) FROM jsonb_each(to_jsonb(OLD)) e(k, v) WHERE k = ANY (plain))
           = (SELECT jsonb_object_agg(k, v) FROM jsonb_each(to_jsonb(NEW)) e(k, v) WHERE k = ANY (plain))
       AND (OLD.changed_at, OLD.changed_by, OLD.verified_at, OLD.verified_by)
           IS NOT DISTINCT FROM (NEW.changed_at, NEW.changed_by, NEW.verified_at, NEW.verified_by) THEN
      RETURN NEW;
    END IF;
    PERFORM app.assert_finance_actor(NEW.company_id, actor, 'bank_details.manage', 'changing a payee''s account');
    IF NEW.verified_at IS NOT NULL AND NEW.verified_at IS DISTINCT FROM OLD.verified_at THEN
      RAISE EXCEPTION 'changed account details are verified afterwards, by another member' USING ERRCODE = 'check_violation';
    END IF;
    NEW.changed_at := now();
    NEW.changed_by := actor;
    NEW.verified_at := NULL;
    NEW.verified_by := NULL;
    RETURN NEW;
  END IF;

  IF (NEW.changed_at, NEW.changed_by) IS DISTINCT FROM (OLD.changed_at, OLD.changed_by) THEN
    RAISE EXCEPTION 'the change record of a payee''s account is kept by the database' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.verified_at, NEW.verified_by) IS NOT DISTINCT FROM (OLD.verified_at, OLD.verified_by) THEN
    RETURN NEW;
  END IF;
  -- Setting either column records a verification; clearing both withdraws it.
  -- A partial write is never discarded silently.
  IF NEW.verified_by IS NULL THEN
    IF NEW.verified_at IS NOT NULL THEN
      RAISE EXCEPTION 'a verification names the member who verified' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;   -- verification withdrawn
  END IF;
  IF OLD.verified_by IS NOT NULL OR OLD.verified_at IS NOT NULL THEN
    RAISE EXCEPTION 'a verification is recorded once; withdraw it before verifying again' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM app.assert_finance_actor(NEW.company_id, NEW.verified_by, 'bank_details.manage', 'verifying a payee''s account');
  IF NEW.verified_by = OLD.changed_by THEN
    RAISE EXCEPTION 'the member who entered or changed the account details cannot verify them' USING ERRCODE = 'check_violation';
  END IF;
  NEW.verified_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER contact_payment_accounts_guard BEFORE INSERT OR UPDATE ON contact_payment_accounts
  FOR EACH ROW EXECUTE FUNCTION app.contact_payment_accounts_guard();

-- Hold after a change, in hours: company setting finance.payee_change_hold_hours,
-- default 24, never below 1 or above 720.
CREATE FUNCTION app.payee_hold_hours(p_company_id uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT greatest(1, least(720, coalesce(
    (SELECT CASE WHEN jsonb_typeof(value) = 'number' THEN floor((value #>> '{}')::numeric)::integer END
       FROM company_settings WHERE company_id = p_company_id AND office_id IS NULL AND key = 'finance.payee_change_hold_hours'),
    24)))
$$;

CREATE FUNCTION app.payouts_payee_hold() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  payee contact_payment_accounts%ROWTYPE;
  hold integer;
BEGIN
  IF NOT (NEW.status IN ('approved', 'sent', 'paid') AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status)) THEN
    RETURN NEW;
  END IF;
  SELECT * INTO payee FROM contact_payment_accounts WHERE company_id = NEW.company_id AND id = NEW.to_account_id;
  IF payee.verified_at IS NULL OR payee.verified_at < payee.changed_at
     OR (payee.changed_by IS NOT NULL AND payee.verified_by IS NOT DISTINCT FROM payee.changed_by) THEN
    RAISE EXCEPTION 'the payee''s account details must be verified by a member other than the one who entered them'
      USING ERRCODE = 'check_violation';
  END IF;
  hold := app.payee_hold_hours(NEW.company_id);
  IF now() < payee.changed_at + make_interval(hours => hold) THEN
    RAISE EXCEPTION 'the payee''s account details changed at %; payouts to it are held until %',
      payee.changed_at, payee.changed_at + make_interval(hours => hold) USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER payouts_payee_hold BEFORE INSERT OR UPDATE ON payouts
  FOR EACH ROW EXECUTE FUNCTION app.payouts_payee_hold();

-- The hold and other finance.* settings are changed only by a member holding
-- payout.approve company-wide (audited in R2-10).
CREATE FUNCTION app.company_settings_finance_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'estatepro_app'
     AND ((TG_OP <> 'INSERT' AND OLD.key LIKE 'finance.%') OR (TG_OP <> 'DELETE' AND NEW.key LIKE 'finance.%')) THEN
    PERFORM app.assert_finance_scope(coalesce(NEW.company_id, OLD.company_id), app.current_membership_id(), 'payout.approve', '{}',
                                     'changing a finance setting');
    PERFORM app.access_reason_required();
  END IF;
  RETURN coalesce(NEW, OLD);
END
$$;
CREATE TRIGGER company_settings_finance_guard BEFORE INSERT OR UPDATE OR DELETE ON company_settings
  FOR EACH ROW EXECUTE FUNCTION app.company_settings_finance_guard();

-- ------------------------------------------------- R2-6 P90-D16 reservation and priority policy
-- Priority of claims on a landlord's funds, highest first:
--   1. committed obligations: approved, sent and paid-not-yet-posted landlord
--      payouts, and approved or scheduled supplier invoices charged to the
--      landlord, net of what has already been posted against them;
--   2. fees and other postings that debit the landlord ledger: they may not
--      leave the ledger below the committed obligations unless the posting
--      carries an agency advance approved by a second member (P90-D5);
--   3. payout requests pending approval, in the order they were requested:
--      a request reserves funds against later requests, never against
--      committed obligations or fees. Each approval is checked again and
--      refused, with the shortfall, if funds no longer cover it.
-- An approved payout is never invalidated silently: cancelling one needs the
-- member's reason and is audited.
CREATE FUNCTION app.landlord_committed_funds(p_company_id uuid, p_landlord_id uuid, p_currency char(3),
                                             p_exclude_payout uuid DEFAULT NULL, p_posting_id uuid DEFAULT NULL)
RETURNS numeric LANGUAGE sql STABLE AS $$
  -- A payout stays committed until its own postings have taken its amount off
  -- the landlord's ledger: only debits to that landlord's ledger in postings
  -- whose source is the payout release it, never more than its amount, and
  -- whatever their number or rule code. A posting with a reversal under way
  -- (open in this transaction) no longer counts, just as the balance already
  -- includes the reversal's lines: both use the same boundary.
  SELECT coalesce((SELECT sum(greatest(po.amount - coalesce((
                       SELECT sum(le.debit - le.credit)
                         FROM ledger_entries le JOIN postings p ON p.company_id = le.company_id AND p.id = le.posting_id
                        WHERE le.company_id = po.company_id AND le.ledger_type = 'landlord' AND le.contact_id = po.payee_contact_id
                          AND le.currency_code = po.currency_code AND p.source_type = 'payout' AND p.source_id = po.id
                          AND ((p.status = 'posted' AND NOT EXISTS (SELECT 1 FROM postings r WHERE r.company_id = p.company_id AND r.reversal_of_id = p.id))
                               OR p.id = p_posting_id)), 0), 0))
                     FROM payouts po
                    WHERE po.company_id = p_company_id AND po.payee_type = 'landlord' AND po.payee_contact_id = p_landlord_id
                      AND po.currency_code = p_currency AND po.id IS DISTINCT FROM p_exclude_payout
                      AND po.status IN ('approved', 'sent', 'paid')), 0)
       + coalesce((SELECT sum(greatest(si.amount + si.tax_amount - coalesce((
                       SELECT sum(le.debit - le.credit)
                         FROM ledger_entries le JOIN postings p ON p.company_id = le.company_id AND p.id = le.posting_id
                        WHERE le.company_id = si.company_id AND le.ledger_type = 'landlord' AND le.contact_id = p_landlord_id
                          AND ((p.status = 'posted' AND NOT EXISTS (SELECT 1 FROM postings r WHERE r.company_id = p.company_id AND r.reversal_of_id = p.id))
                               OR p.id = p_posting_id)
                          AND ((p.source_type = 'supplier_invoice' AND p.source_id = si.id)
                               OR (p.source_type = 'payout' AND p.source_id IN (SELECT x.id FROM payouts x
                                                                                 WHERE x.company_id = si.company_id
                                                                                   AND x.supplier_invoice_id = si.id)))), 0), 0))
                    FROM supplier_invoices si
                   WHERE si.company_id = p_company_id AND si.chargeable_to = 'landlord' AND si.currency_code = p_currency
                     AND si.status IN ('approved', 'scheduled')
                     AND EXISTS (SELECT 1 FROM management_agreements ma
                                  WHERE ma.company_id = si.company_id AND ma.property_id = si.property_id
                                    AND ma.landlord_contact_id = p_landlord_id AND ma.status = 'active')), 0)
$$;

-- Funds a landlord can be paid: balance, less agreement floats, committed
-- obligations and the pending requests that rank before the payout checked:
-- for a new request (or with no payout named) every pending request; for a
-- pending request being approved, those requested earlier; for an approved
-- payout being sent or paid, none.
CREATE OR REPLACE FUNCTION app.landlord_available_funds(p_company_id uuid, p_landlord_id uuid, p_currency char(3), p_exclude_payout uuid DEFAULT NULL)
RETURNS numeric LANGUAGE sql STABLE AS $$
  WITH me AS (SELECT status, requested_at, id FROM payouts WHERE company_id = p_company_id AND id = p_exclude_payout)
  SELECT app.party_balance(p_company_id, 'landlord', p_landlord_id, p_currency)
       - coalesce((SELECT sum(float_amount) FROM management_agreements
                    WHERE company_id = p_company_id AND landlord_contact_id = p_landlord_id AND status = 'active'
                      AND currency_code = p_currency AND float_amount IS NOT NULL), 0)
       - app.landlord_committed_funds(p_company_id, p_landlord_id, p_currency, p_exclude_payout)
       - coalesce((SELECT sum(po.amount) FROM payouts po
                    WHERE po.company_id = p_company_id AND po.payee_type = 'landlord' AND po.payee_contact_id = p_landlord_id
                      AND po.currency_code = p_currency AND po.status = 'pending_approval'
                      AND po.id IS DISTINCT FROM p_exclude_payout
                      AND (NOT EXISTS (SELECT 1 FROM me)
                           OR EXISTS (SELECT 1 FROM me WHERE me.status = 'pending_approval'
                                                         AND (po.requested_at, po.id) < (me.requested_at, me.id)))), 0)
$$;

CREATE FUNCTION app.postings_obligations_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  r record;
  balance numeric;
  committed numeric;
BEGIN
  IF NOT (OLD.status = 'open' AND NEW.status = 'posted') OR NEW.advance_approved_by IS NOT NULL THEN
    RETURN NEW;
  END IF;
  FOR r IN SELECT contact_id FROM ledger_entries
            WHERE company_id = NEW.company_id AND posting_id = NEW.id AND ledger_type = 'landlord' AND contact_id IS NOT NULL
            GROUP BY contact_id HAVING sum(debit) > sum(credit) ORDER BY contact_id LOOP
    PERFORM app.finance_lock(app.party_lock_key(NEW.company_id, 'landlord', r.contact_id, NEW.currency_code));
    balance := app.party_balance(NEW.company_id, 'landlord', r.contact_id, NEW.currency_code);
    committed := app.landlord_committed_funds(NEW.company_id, r.contact_id, NEW.currency_code,
                                              CASE WHEN NEW.source_type = 'payout' THEN NEW.source_id END, NEW.id);
    IF balance < committed THEN
      RAISE EXCEPTION 'this posting would leave landlord % with % % against % % committed to approved payouts and invoices; cancel those with a reason first, or record an approved agency advance',
        r.contact_id, balance, NEW.currency_code, committed, NEW.currency_code USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;
CREATE TRIGGER postings_obligations BEFORE UPDATE ON postings
  FOR EACH ROW EXECUTE FUNCTION app.postings_obligations_guard();

ALTER TABLE payouts
  ADD COLUMN cancelled_by uuid,
  ADD COLUMN cancellation_reason text,
  ADD CONSTRAINT payouts_cancelled_by_fk FOREIGN KEY (company_id, cancelled_by) REFERENCES company_memberships (company_id, id);

CREATE FUNCTION app.payouts_reservation_policy() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.cancelled_by IS NOT NULL OR NEW.cancellation_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a cancellation is recorded only when cancelling' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
    IF OLD.status = 'approved' THEN
      IF btrim(coalesce(NEW.cancellation_reason, '')) = '' THEN
        RAISE EXCEPTION 'cancelling an approved payout releases committed funds and needs a reason' USING ERRCODE = 'check_violation';
      END IF;
      PERFORM app.assert_finance_actor(NEW.company_id, NEW.cancelled_by, 'payout.approve', 'cancelling an approved payout');
      PERFORM app.assert_finance_scope(NEW.company_id, NEW.cancelled_by, 'payout.approve',
                                       ARRAY[app.bank_account_office(NEW.company_id, NEW.from_account_id)], 'cancelling an approved payout');
    ELSIF NEW.cancelled_by IS NOT NULL THEN
      PERFORM app.assert_recorded_by_self(NEW.cancelled_by, 'a payout''s cancellation');
    END IF;
  ELSIF (NEW.cancelled_by, NEW.cancellation_reason) IS DISTINCT FROM (OLD.cancelled_by, OLD.cancellation_reason) THEN
    RAISE EXCEPTION 'a cancellation is recorded only when cancelling' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER payouts_reservation_policy BEFORE INSERT OR UPDATE ON payouts
  FOR EACH ROW EXECUTE FUNCTION app.payouts_reservation_policy();

-- Supplier invoices (P90-D16, PR #59 review). Approving a landlord-chargeable
-- invoice commits the landlord's money, so it is refused when the landlord's
-- balance, less what is already committed to approved payouts and approved
-- invoices, does not cover it: an invoice never takes money that an earlier
-- commitment holds. Pending payout requests do not rank above it (a request
-- reserves only against later requests).
-- The one exception is an agency advance, recorded on the received invoice
-- before its approval by a member with payout.approve who neither entered
-- nor approves the invoice, naming the landlord it benefits, the amount, its
-- purpose and how it is to be recovered. The advance is a record of the
-- agency's commitment only: client money never pays the advanced part (a
-- supplier payout from a client account is still refused while the
-- landlord's funds do not cover the invoice), and how the agency's money
-- reaches the supplier and is recovered is accounting treatment for Gate G5
-- and the posting rules of F1. Once recorded, an advance is fixed.
ALTER TABLE supplier_invoices
  ADD COLUMN advance_amount numeric(19,4),
  ADD COLUMN advance_reason text,
  ADD COLUMN advance_recovery text,
  ADD COLUMN advance_landlord_contact_id uuid,
  ADD COLUMN advance_approved_by uuid,
  ADD COLUMN advance_approved_at timestamptz,
  ADD CONSTRAINT supplier_invoices_advance_approved_by_fk FOREIGN KEY (company_id, advance_approved_by) REFERENCES company_memberships (company_id, id),
  ADD CONSTRAINT supplier_invoices_advance_landlord_fk FOREIGN KEY (company_id, advance_landlord_contact_id) REFERENCES contacts (company_id, id),
  ADD CONSTRAINT supplier_invoices_advance_complete CHECK (
    (advance_amount IS NULL AND advance_reason IS NULL AND advance_recovery IS NULL AND advance_landlord_contact_id IS NULL
     AND advance_approved_by IS NULL AND advance_approved_at IS NULL)
    OR (advance_amount IS NOT NULL AND advance_amount > 0 AND advance_amount <= amount + tax_amount AND chargeable_to = 'landlord'
        AND btrim(coalesce(advance_reason, '')) <> '' AND btrim(coalesce(advance_recovery, '')) <> ''
        AND advance_landlord_contact_id IS NOT NULL AND advance_approved_by IS NOT NULL AND advance_approved_at IS NOT NULL)),
  ADD CONSTRAINT supplier_invoices_advance_second_person CHECK (
    advance_approved_by IS NULL OR (advance_approved_by IS DISTINCT FROM created_by AND advance_approved_by IS DISTINCT FROM approved_by));
COMMENT ON COLUMN supplier_invoices.advance_amount IS 'P90-D16: agency advance approved for this invoice (landlord funds short). Accounting treatment provisional until Gate G5.';
-- The landlord who owes the advance is named on a financial record: a contact
-- merge is refused while it is set, as for the invoice's supplier (0022).
INSERT INTO contact_reference_columns (table_name, column_name, handling, reason) VALUES
  ('supplier_invoices', 'advance_landlord_contact_id', 'block', 'Landlord who owes an agency advance (financial record, P90-D16)');

CREATE FUNCTION app.supplier_invoices_reservation() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  landlord uuid;
  balance numeric;
  committed numeric;
  shortfall numeric;
  advance_changed boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF num_nonnulls(NEW.advance_amount, NEW.advance_reason, NEW.advance_recovery, NEW.advance_landlord_contact_id,
                    NEW.advance_approved_by, NEW.advance_approved_at) > 0 THEN
      RAISE EXCEPTION 'an agency advance is approved on an entered invoice, before the invoice is approved' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  advance_changed := (NEW.advance_amount, NEW.advance_reason, NEW.advance_recovery, NEW.advance_landlord_contact_id,
                      NEW.advance_approved_by, NEW.advance_approved_at)
                     IS DISTINCT FROM
                     (OLD.advance_amount, OLD.advance_reason, OLD.advance_recovery, OLD.advance_landlord_contact_id,
                      OLD.advance_approved_by, OLD.advance_approved_at);
  IF advance_changed THEN
    IF OLD.advance_approved_by IS NOT NULL THEN
      RAISE EXCEPTION 'an approved agency advance is fixed; void and re-enter the invoice' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF OLD.status NOT IN ('received', 'disputed') OR NEW.status IS DISTINCT FROM OLD.status THEN
      RAISE EXCEPTION 'an agency advance is approved on a received invoice, apart from and before the invoice''s approval'
        USING ERRCODE = 'check_violation';
    END IF;
    PERFORM app.assert_finance_actor(NEW.company_id, NEW.advance_approved_by, 'payout.approve', 'approving an agency advance');
    PERFORM app.assert_finance_scope(NEW.company_id, NEW.advance_approved_by, 'payout.approve',
                                     ARRAY[app.property_office(NEW.company_id, NEW.property_id)], 'approving an agency advance');
    IF NOT EXISTS (SELECT 1 FROM management_agreements ma
                    WHERE ma.company_id = NEW.company_id AND ma.property_id = NEW.property_id AND ma.status = 'active'
                      AND ma.landlord_contact_id = NEW.advance_landlord_contact_id AND ma.currency_code = NEW.currency_code) THEN
      RAISE EXCEPTION 'an agency advance benefits a landlord whose active agreement covers the invoiced property, in its currency'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.advance_approved_at := now();
    RETURN NEW;
  END IF;
  IF OLD.advance_approved_by IS NOT NULL
     AND (NEW.amount, NEW.tax_amount, NEW.currency_code, NEW.chargeable_to, NEW.property_id, NEW.unit_id, NEW.supplier_contact_id)
         IS DISTINCT FROM
         (OLD.amount, OLD.tax_amount, OLD.currency_code, OLD.chargeable_to, OLD.property_id, OLD.unit_id, OLD.supplier_contact_id) THEN
    RAISE EXCEPTION 'an invoice with an approved agency advance keeps its terms; void and re-enter it' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NOT (OLD.status = 'received' AND NEW.status = 'approved' AND NEW.chargeable_to = 'landlord') THEN
    RETURN NEW;
  END IF;
  -- The landlord locks are already held (app.supplier_invoices_guard), so
  -- each figure below is read after any competing payout or invoice of the
  -- same landlord has committed or rolled back.
  -- An invoice charged to landlords needs one to charge: without an active
  -- agreement on the property nobody's funds are checked or reserved.
  IF NOT EXISTS (SELECT 1 FROM management_agreements ma
                  WHERE ma.company_id = NEW.company_id AND ma.property_id = NEW.property_id AND ma.status = 'active') THEN
    RAISE EXCEPTION 'an invoice charged to the landlord needs an active management agreement on its property' USING ERRCODE = 'check_violation';
  END IF;
  FOR landlord IN SELECT DISTINCT ma.landlord_contact_id FROM management_agreements ma
                   WHERE ma.company_id = NEW.company_id AND ma.property_id = NEW.property_id AND ma.status = 'active' ORDER BY 1 LOOP
    PERFORM app.finance_lock(app.party_lock_key(NEW.company_id, 'landlord', landlord, NEW.currency_code));
    balance := app.party_balance(NEW.company_id, 'landlord', landlord, NEW.currency_code);
    committed := app.landlord_committed_funds(NEW.company_id, landlord, NEW.currency_code);
    shortfall := NEW.amount + NEW.tax_amount - (balance - committed);
    IF shortfall > 0 AND (NEW.advance_landlord_contact_id IS DISTINCT FROM landlord OR coalesce(NEW.advance_amount, 0) < shortfall) THEN
      RAISE EXCEPTION 'approving this invoice would take % % already committed: landlord % holds % % against % % committed to approved payouts and invoices; record an agency advance approved by another member, or wait for funds',
        shortfall, NEW.currency_code, landlord, balance, NEW.currency_code, committed, NEW.currency_code USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;
-- Fires after supplier_invoices_guard (trigger names run in order), which
-- has already checked the transition, the approver and taken the locks.
CREATE TRIGGER supplier_invoices_reservation BEFORE INSERT OR UPDATE ON supplier_invoices
  FOR EACH ROW EXECUTE FUNCTION app.supplier_invoices_reservation();

-- ------------------------------------------------- R2-7 P90-D6 verified opening bank balance
CREATE TABLE bank_opening_balances (
  id                  uuid           PRIMARY KEY DEFAULT app.uuid_v7(),
  company_id          uuid           NOT NULL,
  bank_account_id     uuid           NOT NULL,
  balance_date        date           NOT NULL,
  balance             numeric(19,4)  NOT NULL,
  currency_code       char(3)        NOT NULL REFERENCES currencies (code),
  evidence_reference  text           NOT NULL CHECK (btrim(evidence_reference) <> ''),
  document_id         uuid,
  status              text           NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected')),
  prepared_by         uuid           NOT NULL,
  decided_by          uuid,
  decided_at          timestamptz,
  decision_reason     text,
  created_at          timestamptz    NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, bank_account_id) REFERENCES bank_accounts (company_id, id),
  FOREIGN KEY (company_id, document_id) REFERENCES documents (company_id, id),
  FOREIGN KEY (company_id, prepared_by) REFERENCES company_memberships (company_id, id),
  FOREIGN KEY (company_id, decided_by) REFERENCES company_memberships (company_id, id),
  CHECK ((status = 'proposed') = (decided_by IS NULL AND decided_at IS NULL)),
  CHECK (decided_by IS NULL OR decided_by <> prepared_by),
  CHECK (status <> 'rejected' OR btrim(coalesce(decision_reason, '')) <> '')
);
CREATE UNIQUE INDEX bank_opening_balances_approved_idx ON bank_opening_balances (company_id, bank_account_id) WHERE status = 'approved';
COMMENT ON TABLE bank_opening_balances IS 'P90-D6: opening balance of a bank account, with evidence, prepared by one member and approved by another. The first imported statement must open at it.';

CREATE FUNCTION app.bank_opening_balances_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  bank bank_accounts%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'an opening balance record is never deleted' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO bank FROM bank_accounts WHERE company_id = NEW.company_id AND id = NEW.bank_account_id;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'proposed' OR NEW.decided_by IS NOT NULL THEN
      RAISE EXCEPTION 'an opening balance is proposed and approved afterwards by another member' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM app.assert_recorded_by_self(NEW.prepared_by, 'an opening balance''s preparer');
    PERFORM app.assert_finance_scope(NEW.company_id, NEW.prepared_by, 'finance.post', ARRAY[bank.office_id], 'proposing an opening balance');
    IF bank.currency_code <> NEW.currency_code THEN
      RAISE EXCEPTION 'bank account % holds %', bank.name, bank.currency_code USING ERRCODE = 'check_violation';
    END IF;
    PERFORM app.finance_lock('bank-statement:' || NEW.company_id || ':' || NEW.bank_account_id);
    IF EXISTS (SELECT 1 FROM bank_opening_balances WHERE company_id = NEW.company_id AND bank_account_id = NEW.bank_account_id
                AND status = 'approved') THEN
      RAISE EXCEPTION 'bank account % already has an approved opening balance; it is not replaced', bank.name
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status <> 'proposed' THEN
    RAISE EXCEPTION 'an opening balance that is % is not changed', OLD.status USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (to_jsonb(OLD) - ARRAY['status', 'decided_by', 'decided_at', 'decision_reason'])
     IS DISTINCT FROM (to_jsonb(NEW) - ARRAY['status', 'decided_by', 'decided_at', 'decision_reason']) THEN
    RAISE EXCEPTION 'a proposed opening balance keeps its account, date, amount and evidence' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status = 'proposed' THEN
    RAISE EXCEPTION 'an opening balance is approved or rejected' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM app.assert_finance_actor(NEW.company_id, NEW.decided_by, 'finance.post', 'deciding an opening balance');
  PERFORM app.assert_finance_scope(NEW.company_id, NEW.decided_by, 'finance.post', ARRAY[bank.office_id], 'deciding an opening balance');
  IF NEW.decided_by = NEW.prepared_by THEN
    RAISE EXCEPTION 'the member who proposed an opening balance cannot decide it' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM app.finance_lock('bank-statement:' || NEW.company_id || ':' || NEW.bank_account_id);
  NEW.decided_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER bank_opening_balances_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_opening_balances
  FOR EACH ROW EXECUTE FUNCTION app.bank_opening_balances_guard();

-- The first statement of an account starts the day after the approved
-- opening balance and opens at it; an imported statement is never trusted as
-- the starting point by itself.
CREATE FUNCTION app.bank_statement_batches_opening() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  ob bank_opening_balances%ROWTYPE;
BEGIN
  IF EXISTS (SELECT 1 FROM bank_statement_batches WHERE company_id = NEW.company_id AND bank_account_id = NEW.bank_account_id) THEN
    RETURN NEW;
  END IF;
  SELECT * INTO ob FROM bank_opening_balances
   WHERE company_id = NEW.company_id AND bank_account_id = NEW.bank_account_id AND status = 'approved';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the first statement of a bank account opens at its verified and approved opening balance; none is approved for this account'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.statement_start <> ob.balance_date + 1 OR NEW.opening_balance <> ob.balance THEN
    RAISE EXCEPTION 'the first statement starts on % at the approved opening balance of % %', ob.balance_date + 1, ob.balance, ob.currency_code
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER bank_statement_batches_opening BEFORE INSERT ON bank_statement_batches
  FOR EACH ROW EXECUTE FUNCTION app.bank_statement_batches_opening();

-- ------------------------------------------------- R2-8 P90-D7 reconciliation differences
-- The difference (statement less ledger) and the unmatched lines are computed
-- by the database. A reconciliation is 'balanced' only with no difference and
-- no unmatched line. Otherwise it completes as 'difference_approved', with an
-- explanation and the exact difference approved by a member other than the
-- preparer; it never reads as a zero-difference reconciliation.
ALTER TABLE bank_reconciliations
  ADD COLUMN difference_amount numeric(19,4) NOT NULL DEFAULT 0,
  ADD COLUMN unmatched_line_count integer NOT NULL DEFAULT 0,
  ADD COLUMN outcome text CHECK (outcome IN ('balanced', 'difference_approved')),
  ADD COLUMN difference_explanation text,
  ADD COLUMN difference_approved_amount numeric(19,4),
  ADD COLUMN difference_approved_by uuid,
  ADD COLUMN difference_approved_at timestamptz,
  ADD CONSTRAINT bank_reconciliations_difference_approver_fk FOREIGN KEY (company_id, difference_approved_by) REFERENCES company_memberships (company_id, id),
  ADD CONSTRAINT bank_reconciliations_outcome_required CHECK ((status = 'completed') = (outcome IS NOT NULL)) NOT VALID,
  ADD CONSTRAINT bank_reconciliations_balanced_means_zero
    CHECK (outcome IS DISTINCT FROM 'balanced' OR (difference_amount = 0 AND unmatched_line_count = 0)),
  ADD CONSTRAINT bank_reconciliations_difference_approved CHECK (outcome IS DISTINCT FROM 'difference_approved' OR (
    btrim(coalesce(difference_explanation, '')) <> '' AND difference_approved_amount = difference_amount
    AND difference_approved_by IS NOT NULL AND difference_approved_by <> prepared_by AND difference_approved_at IS NOT NULL));

CREATE OR REPLACE FUNCTION app.bank_reconciliations_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  bank bank_accounts%ROWTYPE;
  closing numeric;
  movable text[] := ARRAY['status', 'reviewed_by', 'completed_at', 'notes', 'statement_balance', 'ledger_balance', 'unmatched_statement_total',
                          'difference_amount', 'unmatched_line_count', 'outcome', 'difference_explanation', 'difference_approved_amount',
                          'difference_approved_by', 'difference_approved_at'];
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
  ELSIF (to_jsonb(OLD) - movable) IS DISTINCT FROM (to_jsonb(NEW) - movable) THEN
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
  SELECT coalesce(sum(amount), 0), count(*) INTO NEW.unmatched_statement_total, NEW.unmatched_line_count FROM bank_statement_lines
   WHERE company_id = NEW.company_id AND bank_account_id = NEW.bank_account_id AND line_date <= NEW.period_end
     AND match_status NOT IN ('matched', 'ignored');
  NEW.difference_amount := NEW.statement_balance - NEW.ledger_balance;
  NEW.outcome := NULL;
  IF NEW.status <> 'completed' THEN
    IF NEW.difference_approved_by IS NOT NULL OR NEW.difference_approved_amount IS NOT NULL THEN
      RAISE EXCEPTION 'a difference is approved when the reconciliation is completed' USING ERRCODE = 'check_violation';
    END IF;
    NEW.difference_approved_at := NULL;
    RETURN NEW;
  END IF;

  PERFORM app.assert_finance_actor(NEW.company_id, NEW.reviewed_by, 'finance.post', 'completing a reconciliation');
  IF NEW.reviewed_by = NEW.prepared_by THEN
    RAISE EXCEPTION 'the preparer cannot review their own reconciliation' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.difference_amount = 0 AND NEW.unmatched_line_count = 0 THEN
    IF NEW.difference_approved_by IS NOT NULL OR NEW.difference_approved_amount IS NOT NULL THEN
      RAISE EXCEPTION 'a balanced reconciliation has no difference to approve' USING ERRCODE = 'check_violation';
    END IF;
    NEW.outcome := 'balanced';
  ELSE
    IF btrim(coalesce(NEW.difference_explanation, '')) = '' THEN
      RAISE EXCEPTION 'statement balance % differs from the ledger balance % by % with % unmatched lines; investigate and explain the difference',
        NEW.statement_balance, NEW.ledger_balance, NEW.difference_amount, NEW.unmatched_line_count USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.difference_approved_amount IS DISTINCT FROM NEW.difference_amount THEN
      RAISE EXCEPTION 'the approved difference must be exactly the computed difference of %', NEW.difference_amount
        USING ERRCODE = 'check_violation';
    END IF;
    PERFORM app.assert_finance_actor(NEW.company_id, NEW.difference_approved_by, 'finance.post', 'approving a reconciliation difference');
    PERFORM app.assert_finance_scope(NEW.company_id, NEW.difference_approved_by, 'finance.post', ARRAY[bank.office_id],
                                     'approving a reconciliation difference');
    IF NEW.difference_approved_by = NEW.prepared_by THEN
      RAISE EXCEPTION 'the preparer cannot approve the difference of their own reconciliation' USING ERRCODE = 'check_violation';
    END IF;
    NEW.difference_approved_at := now();
    NEW.outcome := 'difference_approved';
  END IF;
  NEW.completed_at := now();
  RETURN NEW;
END
$$;

-- ------------------------------------------------- P90-D14 compatibility rule
-- A line imported in a statement batch is matched only through match records
-- (bank_matches); the legacy single-target columns stay empty on it, so the
-- two models never describe the same line. Legacy unbatched lines (none
-- exist) keep the single-target rule of 0010.
ALTER TABLE bank_statement_lines
  ADD CONSTRAINT bank_statement_lines_one_matching_model
    CHECK (batch_id IS NULL OR (matched_payment_id IS NULL AND matched_transaction_id IS NULL)) NOT VALID;

-- ------------------------------------------------- R2-9 P90-D15 match state of bank lines
CREATE VIEW bank_statement_line_matching WITH (security_invoker = true) AS
SELECT l.company_id, l.id AS bank_statement_line_id, l.bank_account_id, l.batch_id, l.line_date, l.currency_code, l.amount,
       coalesce(m.matched, 0) AS matched_amount,
       l.amount - coalesce(m.matched, 0) AS unmatched_amount,
       CASE WHEN l.match_status = 'ignored' THEN 'ignored'
            WHEN coalesce(m.matched, 0) = 0 THEN 'unmatched'
            WHEN coalesce(m.matched, 0) = l.amount THEN 'matched'
            ELSE 'partly_matched' END AS match_state
  FROM bank_statement_lines l
  LEFT JOIN LATERAL (SELECT sum(bm.amount) AS matched FROM bank_matches bm
                      WHERE bm.company_id = l.company_id AND bm.bank_statement_line_id = l.id AND bm.unmatched_at IS NULL) m ON true;
COMMENT ON VIEW bank_statement_line_matching IS 'P90-D15: matched and unmatched amount of each bank line; partly matched lines are reported apart from unmatched ones.';

-- ------------------------------------------------- finance audit: actual actor (P90-D8), reasons, new events
INSERT INTO finance_audit_event_types (code, description) VALUES
  ('opening_balance.proposed', 'An opening bank balance was proposed with its evidence'),
  ('opening_balance.approved', 'An opening bank balance was approved by a second member'),
  ('opening_balance.rejected', 'An opening bank balance was rejected with a reason'),
  ('supplier_invoice.advance_approved', 'An agency advance was approved for a supplier invoice the landlord''s funds do not cover');

CREATE OR REPLACE FUNCTION app.finance_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app AS $$
DECLARE
  new_j jsonb := to_jsonb(NEW);
  old_j jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END;
  prefix text := CASE TG_TABLE_NAME
                   WHEN 'postings' THEN 'posting' WHEN 'payouts' THEN 'payout' WHEN 'supplier_invoices' THEN 'supplier_invoice'
                   WHEN 'commissions' THEN 'commission' WHEN 'statements' THEN 'statement' WHEN 'financial_periods' THEN 'period'
                   WHEN 'bank_statement_batches' THEN 'bank_statement' WHEN 'bank_matches' THEN 'bank_match'
                   WHEN 'bank_reconciliations' THEN 'reconciliation' WHEN 'bank_opening_balances' THEN 'opening_balance' END;
  event text;
BEGIN
  IF TG_TABLE_NAME = 'bank_matches' THEN
    event := CASE WHEN TG_OP = 'INSERT' THEN 'matched'
                  WHEN old_j ->> 'unmatched_at' IS NULL AND new_j ->> 'unmatched_at' IS NOT NULL THEN 'unmatched' END;
  ELSIF TG_OP = 'INSERT' OR (old_j ->> 'status') IS DISTINCT FROM (new_j ->> 'status') THEN
    event := new_j ->> 'status';
  ELSIF TG_TABLE_NAME = 'supplier_invoices' AND old_j ->> 'advance_approved_by' IS NULL AND new_j ->> 'advance_approved_by' IS NOT NULL THEN
    event := 'advance_approved';
  END IF;
  IF event IS NULL OR (prefix || '.' || event) IN ('posting.open', 'bank_statement.open') THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM finance_audit_event_types WHERE code = prefix || '.' || event) THEN
    RAISE EXCEPTION 'finance audit event %.% is not registered', prefix, event USING ERRCODE = 'check_violation';
  END IF;
  -- The actor is who ran the statement: the signed-in member through the
  -- application, otherwise the platform service or the database login. The
  -- member a record names (locked_by, approved_by...) stays in the record.
  INSERT INTO audit_logs (company_id, actor_type, actor_user_id, actor_membership_id, action, entity_type, entity_id, changes, metadata)
  VALUES (NEW.company_id, app.audit_actor_type(),
          app.current_user_id(), CASE WHEN app.invoking_role() = 'estatepro_app' THEN app.current_membership_id() END,
          prefix || '.' || event, TG_TABLE_NAME, (new_j ->> 'id')::uuid,
          jsonb_strip_nulls(jsonb_build_object(
            'from', old_j ->> 'status', 'to', new_j ->> 'status',
            'amount', CASE WHEN event = 'advance_approved' THEN new_j -> 'advance_amount'
                           ELSE coalesce(new_j -> 'amount', new_j -> 'balance', CASE WHEN prefix = 'reconciliation' THEN new_j -> 'difference_amount' END) END,
            'currency_code', new_j -> 'currency_code',
            'outcome', new_j -> 'outcome',
            -- Text extraction: a JSON null in an earlier field never hides a
            -- reason given in a later one (a failed payout's failure_reason).
            'reason', coalesce(nullif(btrim(new_j ->> 'cancellation_reason'), ''), nullif(btrim(new_j ->> 'failure_reason'), ''),
                               nullif(btrim(new_j ->> 'decision_reason'), ''), nullif(btrim(new_j ->> 'difference_explanation'), ''),
                               nullif(btrim(new_j ->> 'unmatch_reason'), ''), nullif(btrim(new_j ->> 'void_reason'), ''),
                               CASE WHEN event = 'advance_approved' THEN new_j ->> 'advance_reason' END),
            'recovery', CASE WHEN event = 'advance_approved' THEN new_j ->> 'advance_recovery' END,
            'beneficiary', CASE WHEN event = 'advance_approved' THEN new_j -> 'advance_landlord_contact_id' END,
            'on_behalf_of', new_j -> 'locked_by')),
          jsonb_build_object('source', 'database', 'control', 'P9-0') || app.audit_session());
  RETURN NULL;
END
$$;
CREATE TRIGGER bank_opening_balances_audit AFTER INSERT OR UPDATE ON bank_opening_balances FOR EACH ROW EXECUTE FUNCTION app.finance_audit();

-- ------------------------------------------------- R2-10 P90-R11 access changes
-- Permissions of a role and offices of a membership, as sorted lists.
CREATE FUNCTION app.role_permission_list(p_role_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(permission_key || ':' || scope ORDER BY permission_key), '[]') FROM role_permissions WHERE role_id = p_role_id
$$;
CREATE FUNCTION app.membership_office_list(p_company_id uuid, p_membership_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(office_id ORDER BY office_id), '[]') FROM membership_offices
   WHERE company_id = p_company_id AND membership_id = p_membership_id
$$;

-- Escalation guards for the runtime role. The platform and owner roles are
-- not restricted here but every change they make is audited below. The
-- triggers are named to run after the existing portal and company triggers.
CREATE FUNCTION app.access_reason_required() RETURNS void
LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF nullif(btrim(current_setting('app.access_reason', true)), '') IS NULL THEN
    RAISE EXCEPTION 'an access change records its reason (app.access_reason)' USING ERRCODE = 'check_violation';
  END IF;
END
$$;

-- Whether the actor holds every permission of a role at the same or a wider
-- scope, so nobody hands out authority they do not hold.
CREATE FUNCTION app.can_assign_role(p_company_id uuid, p_actor uuid, p_role_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM role_permissions tp
     WHERE tp.role_id = p_role_id
       AND NOT EXISTS (SELECT 1 FROM company_memberships m JOIN role_permissions ap ON ap.role_id = m.role_id
                        WHERE m.company_id = p_company_id AND m.id = p_actor AND m.status = 'active' AND m.membership_type = 'staff'
                          AND ap.permission_key = tp.permission_key AND (ap.scope = 'all' OR ap.scope = tp.scope)))
$$;

CREATE FUNCTION app.access_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  actor uuid;
  actor_role uuid;
  company uuid := coalesce(NEW.company_id, OLD.company_id);
  privileged text[] := ARRAY['company_id', 'user_id', 'role_id', 'membership_type', 'contact_id', 'status', 'mfa_required'];
  target_offices uuid[];
BEGIN
  IF current_user <> 'estatepro_app' THEN
    RETURN coalesce(NEW, OLD);
  END IF;
  actor := app.current_membership_id();
  SELECT role_id INTO actor_role FROM company_memberships WHERE id = actor;

  IF TG_TABLE_NAME = 'company_memberships' THEN
    IF TG_OP = 'UPDATE'
       AND (SELECT jsonb_object_agg(k, v) FROM jsonb_each(to_jsonb(OLD)) e(k, v) WHERE k = ANY (privileged))
           = (SELECT jsonb_object_agg(k, v) FROM jsonb_each(to_jsonb(NEW)) e(k, v) WHERE k = ANY (privileged)) THEN
      RETURN NEW;   -- job title and bookkeeping only
    END IF;
    IF TG_OP = 'UPDATE' AND (NEW.user_id, NEW.company_id) IS DISTINCT FROM (OLD.user_id, OLD.company_id) THEN
      RAISE EXCEPTION 'a membership keeps its person and company' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF coalesce(NEW.membership_type, OLD.membership_type) = 'portal' AND (TG_OP = 'INSERT' OR OLD.membership_type = 'portal') THEN
      -- Accepting an open invitation: the invitee activates their own access.
      IF TG_OP <> 'DELETE' AND NEW.user_id = app.current_user_id() AND NEW.status = 'active'
         AND EXISTS (SELECT 1 FROM invitations i
                      WHERE i.company_id = NEW.company_id AND i.contact_id = NEW.contact_id AND i.portal IS NOT NULL
                        AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()) THEN
        RETURN NEW;
      END IF;
      -- A named background service with nobody signed in only ends portal
      -- access (P7-D13); it changes nothing else and never grants access.
      IF TG_OP = 'UPDATE' AND app.current_user_id() IS NULL
         AND nullif(btrim(current_setting('app.service', true)), '') IS NOT NULL
         AND NEW.status = 'ended' AND OLD.status <> 'ended'
         AND (NEW.company_id, NEW.user_id, NEW.role_id, NEW.membership_type, NEW.contact_id, NEW.mfa_required)
             IS NOT DISTINCT FROM (OLD.company_id, OLD.user_id, OLD.role_id, OLD.membership_type, OLD.contact_id, OLD.mfa_required) THEN
        RETURN NEW;
      END IF;
      -- Staff holding portal.invite grant and end portal access. A portal
      -- membership carries only the tenant or landlord role (0040), never
      -- staff authority, and is never deleted.
      IF TG_OP <> 'DELETE' AND app.membership_has_permission(company, actor, 'portal.invite') THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'portal access changes only by accepting an invitation or by a member holding portal.invite'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'a staff membership is ended, never deleted' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.id = actor THEN
      RAISE EXCEPTION 'nobody changes their own role, status or access' USING ERRCODE = 'insufficient_privilege';
    END IF;
    SELECT array_agg(office_id) INTO target_offices FROM membership_offices WHERE company_id = company AND membership_id = NEW.id;
    PERFORM app.assert_finance_scope(company, actor, 'user.manage', coalesce(target_offices, '{}'), 'changing a member''s access');
    PERFORM app.access_reason_required();
    -- Nobody changes a member who holds authority they do not hold
    -- (an office administrator cannot suspend or demote the owner).
    IF TG_OP = 'UPDATE' AND NOT app.can_assign_role(company, actor, OLD.role_id) THEN
      RAISE EXCEPTION 'a member''s access is changed only by a member who holds all of their permissions at the same or a wider scope'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.status = 'active' AND (TG_OP = 'INSERT' OR NEW.role_id IS DISTINCT FROM OLD.role_id OR OLD.status <> 'active')
       AND NOT app.can_assign_role(company, actor, NEW.role_id) THEN
      RAISE EXCEPTION 'a role is given only by a member who holds all of its permissions at the same or a wider scope'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'membership_offices' THEN
    IF coalesce(NEW.membership_id, OLD.membership_id) = actor THEN
      RAISE EXCEPTION 'nobody changes their own office assignments' USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM app.assert_finance_scope(company, actor, 'user.manage',
                                     ARRAY[NEW.office_id, CASE WHEN TG_OP <> 'INSERT' THEN OLD.office_id END], 'changing a member''s offices');
    PERFORM app.access_reason_required();
    RETURN coalesce(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'role_permissions' THEN
    IF coalesce(NEW.role_id, OLD.role_id) = actor_role OR (TG_OP = 'UPDATE' AND OLD.role_id = actor_role) THEN
      RAISE EXCEPTION 'nobody changes the permissions of their own role' USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM app.assert_finance_scope(company, actor, 'role.manage', '{}', 'changing role permissions');
    PERFORM app.access_reason_required();
    IF TG_OP <> 'DELETE' AND NOT EXISTS (
         SELECT 1 FROM role_permissions ap WHERE ap.role_id = actor_role AND ap.permission_key = NEW.permission_key
            AND (ap.scope = 'all' OR ap.scope = NEW.scope)) THEN
      RAISE EXCEPTION 'a permission is granted only by a member who holds it at the same or a wider scope'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN coalesce(NEW, OLD);
  END IF;

  -- roles
  IF coalesce(NEW.id, OLD.id) = actor_role THEN
    RAISE EXCEPTION 'nobody changes their own role' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM app.assert_finance_scope(company, actor, 'role.manage', '{}', 'changing roles');
  PERFORM app.access_reason_required();
  RETURN coalesce(NEW, OLD);
END
$$;
CREATE TRIGGER company_memberships_privilege_guard BEFORE INSERT OR UPDATE OR DELETE ON company_memberships
  FOR EACH ROW EXECUTE FUNCTION app.access_guard();
CREATE TRIGGER membership_offices_privilege_guard BEFORE INSERT OR UPDATE OR DELETE ON membership_offices
  FOR EACH ROW EXECUTE FUNCTION app.access_guard();
CREATE TRIGGER role_permissions_privilege_guard BEFORE INSERT OR UPDATE OR DELETE ON role_permissions
  FOR EACH ROW EXECUTE FUNCTION app.access_guard();
CREATE TRIGGER roles_privilege_guard BEFORE INSERT OR UPDATE OR DELETE ON roles
  FOR EACH ROW EXECUTE FUNCTION app.access_guard();

-- One audit row per change, whoever makes it: actor, affected person and
-- membership, permissions and offices before and after, company and office
-- context, reason, source operation and database identity.
CREATE FUNCTION app.access_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app AS $$
DECLARE
  n jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  o jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  r jsonb := coalesce(n, o);
  company uuid;
  action text;
  entity uuid;
  changes jsonb;
  context jsonb;
  privileged text[] := ARRAY['company_id', 'user_id', 'role_id', 'membership_type', 'contact_id', 'status', 'mfa_required'];
  verb text := CASE TG_OP WHEN 'INSERT' THEN 'created' WHEN 'UPDATE' THEN 'changed' ELSE 'deleted' END;
  v_role_id uuid;
  offices jsonb;
BEGIN
  company := (r ->> 'company_id')::uuid;
  IF TG_TABLE_NAME = 'company_memberships' THEN
    IF TG_OP = 'UPDATE' AND (SELECT jsonb_object_agg(k, v) FROM jsonb_each(o) e(k, v) WHERE k = ANY (privileged))
                          = (SELECT jsonb_object_agg(k, v) FROM jsonb_each(n) e(k, v) WHERE k = ANY (privileged)) THEN
      RETURN NULL;
    END IF;
    action := 'access.membership_' || verb;
    entity := (r ->> 'id')::uuid;
    offices := app.membership_office_list(company, entity);
    changes := jsonb_build_object(
      'before', CASE WHEN o IS NOT NULL THEN jsonb_build_object('role_id', o -> 'role_id', 'status', o -> 'status',
                     'membership_type', o -> 'membership_type', 'contact_id', o -> 'contact_id', 'mfa_required', o -> 'mfa_required') END,
      'after', CASE WHEN n IS NOT NULL THEN jsonb_build_object('role_id', n -> 'role_id', 'status', n -> 'status',
                    'membership_type', n -> 'membership_type', 'contact_id', n -> 'contact_id', 'mfa_required', n -> 'mfa_required') END,
      'permissions_before', CASE WHEN o IS NOT NULL THEN app.role_permission_list((o ->> 'role_id')::uuid) END,
      'permissions_after', CASE WHEN n IS NOT NULL THEN app.role_permission_list((n ->> 'role_id')::uuid) END,
      'offices', offices);
    context := jsonb_build_object('affected_user_id', r -> 'user_id', 'affected_membership_ids', jsonb_build_array(r -> 'id'),
                                  'office_ids', offices);
  ELSIF TG_TABLE_NAME = 'membership_offices' THEN
    action := 'access.office_' || CASE TG_OP WHEN 'INSERT' THEN 'assigned' WHEN 'UPDATE' THEN 'changed' ELSE 'removed' END;
    entity := (r ->> 'membership_id')::uuid;
    offices := app.membership_office_list(company, entity);
    changes := jsonb_build_object('before', o, 'after', n,
      'offices_before', CASE TG_OP WHEN 'INSERT' THEN offices - (n ->> 'office_id')
                                   WHEN 'DELETE' THEN offices || jsonb_build_array(o -> 'office_id')
                                   ELSE offices END,
      'offices_after', offices,
      'permissions', app.role_permission_list((SELECT m.role_id FROM company_memberships m WHERE m.id = entity)));
    context := jsonb_build_object('affected_user_id', (SELECT m.user_id FROM company_memberships m WHERE m.id = entity),
                                  'affected_membership_ids', jsonb_build_array(entity),
                                  'office_ids', jsonb_build_array(coalesce(n -> 'office_id', o -> 'office_id')));
  ELSIF TG_TABLE_NAME = 'role_permissions' THEN
    action := 'access.permission_' || CASE TG_OP WHEN 'INSERT' THEN 'granted' WHEN 'UPDATE' THEN 'changed' ELSE 'revoked' END;
    v_role_id := (r ->> 'role_id')::uuid;
    entity := v_role_id;
    changes := jsonb_build_object(
      'permission_before', CASE WHEN o IS NOT NULL THEN (o ->> 'permission_key') || ':' || (o ->> 'scope') END,
      'permission_after', CASE WHEN n IS NOT NULL THEN (n ->> 'permission_key') || ':' || (n ->> 'scope') END,
      'role_permissions_after', app.role_permission_list(v_role_id));
    context := jsonb_build_object(
      'role_id', v_role_id,
      'affected_membership_ids', (SELECT coalesce(jsonb_agg(m.id ORDER BY m.id), '[]') FROM company_memberships m
                                   WHERE m.role_id = v_role_id AND (company IS NULL OR m.company_id = company)));
  ELSIF TG_TABLE_NAME = 'roles' THEN
    action := 'access.role_' || verb;
    entity := (r ->> 'id')::uuid;
    changes := jsonb_build_object('before', o, 'after', n);
    context := jsonb_build_object('role_id', entity,
      'affected_membership_ids', (SELECT coalesce(jsonb_agg(m.id ORDER BY m.id), '[]') FROM company_memberships m WHERE m.role_id = entity));
  ELSIF TG_TABLE_NAME = 'platform_staff' THEN
    action := 'access.platform_staff_' || verb;
    entity := (r ->> 'user_id')::uuid;
    changes := jsonb_build_object('before', o, 'after', n);
    context := jsonb_build_object('affected_user_id', entity);
  ELSE   -- company_settings, finance.* keys only
    IF NOT ((n IS NOT NULL AND n ->> 'key' LIKE 'finance.%') OR (o IS NOT NULL AND o ->> 'key' LIKE 'finance.%')) THEN
      RETURN NULL;
    END IF;
    action := 'finance_setting.' || verb;
    entity := NULL;
    changes := jsonb_build_object('key', r -> 'key', 'before', o -> 'value', 'after', n -> 'value');
    context := jsonb_build_object('office_ids', jsonb_build_array(r -> 'office_id'));
  END IF;

  INSERT INTO audit_logs (company_id, actor_type, actor_user_id, actor_membership_id, action, entity_type, entity_id, changes, metadata)
  VALUES (company, app.audit_actor_type(), app.current_user_id(),
          CASE WHEN app.invoking_role() = 'estatepro_app' THEN app.current_membership_id() END,
          action, TG_TABLE_NAME, entity, jsonb_strip_nulls(changes),
          jsonb_build_object('source', 'database', 'control', 'P90-R11',
                             'source_operation', coalesce(nullif(btrim(current_setting('app.source_operation', true)), ''),
                                                          TG_TABLE_NAME || '.' || lower(TG_OP)))
          || jsonb_strip_nulls(jsonb_build_object('reason', nullif(btrim(current_setting('app.access_reason', true)), '')))
          || jsonb_strip_nulls(context) || app.audit_session());
  RETURN NULL;
END
$$;
CREATE TRIGGER company_memberships_access_audit AFTER INSERT OR UPDATE OR DELETE ON company_memberships
  FOR EACH ROW EXECUTE FUNCTION app.access_audit();
CREATE TRIGGER membership_offices_access_audit AFTER INSERT OR UPDATE OR DELETE ON membership_offices
  FOR EACH ROW EXECUTE FUNCTION app.access_audit();
CREATE TRIGGER role_permissions_access_audit AFTER INSERT OR UPDATE OR DELETE ON role_permissions
  FOR EACH ROW EXECUTE FUNCTION app.access_audit();
CREATE TRIGGER roles_access_audit AFTER INSERT OR UPDATE OR DELETE ON roles
  FOR EACH ROW EXECUTE FUNCTION app.access_audit();
CREATE TRIGGER platform_staff_access_audit AFTER INSERT OR UPDATE OR DELETE ON platform_staff
  FOR EACH ROW EXECUTE FUNCTION app.access_audit();
CREATE TRIGGER company_settings_finance_audit AFTER INSERT OR UPDATE OR DELETE ON company_settings
  FOR EACH ROW EXECUTE FUNCTION app.access_audit();

-- Audit integrity: audit_logs is already append-only (0026). Application
-- roles also cannot write rows that pose as the database's own records.
CREATE FUNCTION app.audit_logs_origin_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_user IN ('estatepro_app', 'estatepro_platform', 'estatepro_auth')
     AND (NEW.action LIKE 'access.%' OR NEW.action LIKE 'finance_setting.%' OR NEW.metadata ->> 'source' = 'database') THEN
    RAISE EXCEPTION 'audit records of the database are written only by the database' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER audit_logs_origin_guard BEFORE INSERT ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION app.audit_logs_origin_guard();

-- ------------------------------------------------- R2-1 isolation triggers, row-level security, grants
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['postings', 'ledger_entries', 'payouts', 'supplier_invoices', 'commissions', 'statements', 'statement_lines',
                           'bank_statement_batches', 'bank_statement_lines', 'bank_matches', 'bank_reconciliations', 'bank_opening_balances',
                           'financial_periods', 'payments', 'payment_allocations', 'deposits', 'finance_transactions',
                           'contact_payment_accounts'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION app.finance_isolation_guard()',
                   t || '_isolation', t);
  END LOOP;
END
$$;

ALTER TABLE bank_opening_balances ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_isolation ON bank_opening_balances FOR ALL TO estatepro_app
  USING (company_id = app.current_company_id()) WITH CHECK (company_id = app.current_company_id());
CREATE POLICY portal_none ON bank_opening_balances AS RESTRICTIVE FOR ALL TO estatepro_app
  USING (NOT (SELECT app.portal_viewer())) WITH CHECK (NOT (SELECT app.portal_viewer()));
GRANT SELECT, INSERT ON bank_opening_balances TO estatepro_app;
GRANT UPDATE (status, decided_by, decision_reason) ON bank_opening_balances TO estatepro_app;
GRANT SELECT ON bank_opening_balances TO estatepro_platform;
GRANT UPDATE (difference_explanation, difference_approved_amount, difference_approved_by) ON bank_reconciliations TO estatepro_app;
GRANT SELECT ON bank_statement_line_matching TO estatepro_app, estatepro_platform;

REVOKE EXECUTE ON FUNCTION app.membership_has_permission(uuid, uuid, text, uuid[]),
  app.assert_finance_scope(uuid, uuid, text, uuid[], text), app.access_audit(), app.audit_actor_type(),
  app.can_assign_role(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.membership_has_permission(uuid, uuid, text, uuid[]),
  app.assert_finance_scope(uuid, uuid, text, uuid[], text), app.audit_actor_type(), app.can_assign_role(uuid, uuid, uuid)
  TO estatepro_app, estatepro_platform;
GRANT EXECUTE ON FUNCTION app.landlord_committed_funds(uuid, uuid, char, uuid, uuid), app.payee_hold_hours(uuid)
  TO estatepro_app, estatepro_platform;

COMMIT;
