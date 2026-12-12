-- =============================================================================
-- EstatePro · Migration 0041 · Rent dashboard and Phase 7 close-out (L7)
-- =============================================================================
-- Phase 7 milestone L7 (readiness report §11; Phase 3 design 06 §6; wireframe
-- RD-1):
--
--  1. The day a posted charge was waived or cancelled (L3-R1). Arrears as of a
--     past date count a charge that was still posted on that date, so a
--     month-end figure reproduces after a later waiver or cancellation (RD-1
--     "As of"). The day is set by the database, in the property's time zone,
--     when the status changes, and is fixed afterwards. Charges waived or
--     cancelled before this migration take the day of their audit entry
--     (else of their last update).
--  2. The amount still owing on each charge, stored (owing_amount), and the
--     open-charges index on it, covering the columns the arrears figures read
--     (L4-R6, L3-R2): arrears, ageing and the rent dashboard are answered
--     from the index, without a visit to each charge row. The column gives
--     the planner statistics on how many charges are open: on the old
--     expression (allocated <> amount + tax + adjusted) it assumed nearly
--     all, and chose to scan every posted charge of the company instead
--     (measured at readiness size with two companies, L7 report).
--  3. Charges closed after a date are found by that date (arrears as of a
--     past date).
-- =============================================================================

-- ------------------------------------------------------------- 1. closed_on
ALTER TABLE rent_charges ADD COLUMN closed_on date;
ALTER TABLE rent_charges ADD CONSTRAINT rent_charges_closed_on CHECK (closed_on IS NULL OR status IN ('waived', 'cancelled'));
COMMENT ON COLUMN rent_charges.closed_on IS
  'The day (property time zone) a posted charge was waived or cancelled; null for a charge cancelled before it was posted. Set by the database, fixed once set (L7, L3-R1)';

-- Existing closed charges (the guard is off for this one backfill: it allows no other change to a closed charge).
ALTER TABLE rent_charges DISABLE TRIGGER USER;
UPDATE rent_charges c
   SET closed_on = (coalesce(
         (SELECT max(g.occurred_at) FROM audit_logs g
           WHERE g.company_id = c.company_id AND g.entity_type = 'rent_charge' AND g.entity_id = c.id
             AND g.action IN ('rent_charge.waived', 'rent_charge.cancelled')),
         c.updated_at) AT TIME ZONE p.timezone)::date
  FROM leases l
  JOIN units u ON u.id = l.unit_id
  JOIN properties p ON p.id = u.property_id
 WHERE l.company_id = c.company_id AND l.id = c.lease_id
   AND c.status IN ('waived', 'cancelled') AND c.posted_at IS NOT NULL;
ALTER TABLE rent_charges ENABLE TRIGGER USER;

-- The guard of migration 0038, with the closed day set on the status change and fixed afterwards.
CREATE OR REPLACE FUNCTION app.rent_charges_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  net numeric;
  ignored text[] := ARRAY['status', 'waived_reason', 'updated_at', 'version', 'total_amount', 'allocated_amount', 'adjusted_amount', 'owing_amount', 'closed_on'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'scheduled' THEN
      RAISE EXCEPTION 'charge % is % and cannot be deleted; waive or cancel it instead', OLD.id, OLD.status
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.closed_on IS DISTINCT FROM OLD.closed_on THEN
    RAISE EXCEPTION 'the closed day of charge % is set by the database', OLD.id USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'scheduled' THEN
    IF NEW.status NOT IN ('scheduled', 'posted', 'cancelled') THEN
      RAISE EXCEPTION 'a scheduled charge can only be posted or cancelled' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- total_amount is generated from amount and tax_amount (compared here); BEFORE triggers see it as NULL.
  IF (to_jsonb(OLD) - ignored) IS DISTINCT FROM (to_jsonb(NEW) - ignored) THEN
    RAISE EXCEPTION 'charge % is % and its terms cannot change; record an adjustment instead', OLD.id, OLD.status
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status <> 'posted' OR NEW.status NOT IN ('waived', 'cancelled') THEN
      RAISE EXCEPTION 'a % charge cannot become %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
    END IF;
    SELECT coalesce(sum(amount), 0) INTO net FROM payment_allocations
     WHERE company_id = OLD.company_id AND rent_charge_id = OLD.id;
    IF net <> 0 THEN
      RAISE EXCEPTION 'charge % has % allocated; reverse the allocations before it is waived or cancelled', OLD.id, net
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT (now() AT TIME ZONE p.timezone)::date INTO NEW.closed_on
      FROM leases l JOIN units u ON u.id = l.unit_id JOIN properties p ON p.id = u.property_id
     WHERE l.company_id = OLD.company_id AND l.id = OLD.lease_id;
  ELSIF NEW.waived_reason IS DISTINCT FROM OLD.waived_reason
        AND NOT (app.erasure_in_progress() AND NEW.waived_reason = '[Erased]') THEN
    RAISE EXCEPTION 'the reason of charge % is fixed once it is waived or cancelled', OLD.id
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;

-- ------------------------------------------------------------- 2. owing amount and the covering open-charges index
ALTER TABLE rent_charges ADD COLUMN owing_amount numeric(19,4)
  GENERATED ALWAYS AS (amount + tax_amount + adjusted_amount - allocated_amount) STORED;
COMMENT ON COLUMN rent_charges.owing_amount IS
  'Generated: what the charge still owes now (amount + tax + adjustments - allocations); a charge is open while posted and this is not zero';
DROP INDEX rent_charges_open_idx;
CREATE INDEX rent_charges_open_idx ON rent_charges (company_id, lease_id, due_date)
  INCLUDE (id, currency_code, owing_amount)
  WHERE status = 'posted' AND owing_amount <> 0;

-- ------------------------------------------------------------- 3. charges closed after a date
CREATE INDEX rent_charges_closed_idx ON rent_charges (company_id, closed_on) WHERE closed_on IS NOT NULL;
