-- =============================================================================
-- EstatePro · Migration 0046 · Planned maintenance and SLA breaches (M4)
-- =============================================================================
-- Phase 8 milestone M4 (readiness report §5.6, §10; MNT-08, MNT-03; P8-D5,
-- P8-D12; wireframes PM-1, PM-2, MR-1; gap W8-S5):
--
--  1. Schedules. A planned-maintenance schedule repeats weekly, monthly or
--     yearly every n (the documented RFC 5545 subset of P8-D12, stored as
--     FREQ=…;INTERVAL=n), from its first due date (starts_on), in the
--     property's time zone. It names a priority (the policy in force when a
--     work order is raised), a lead time of at most a year, and optionally a
--     supplier. Its property and unit are fixed (the unit of that property);
--     it is deactivated, never deleted.
--  2. Planned work orders (W8-S5). A work order raised by a schedule records
--     the due date it is for; one per schedule and due date, so the daily job
--     is idempotent; the schedule, due date and place are fixed.
--  3. SLA breaches (P8-D5). The moment a response or resolution due time
--     passed without it is recorded once and never changed: by the SLA job
--     for work still waiting, and as the late response or completion is
--     recorded otherwise. A later change of priority keeps a breach already
--     recorded.
-- The database tests are database/tests/29_planned_maintenance_m4.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Schedules
-- -----------------------------------------------------------------------------
ALTER TABLE planned_maintenance
  ADD COLUMN description text CHECK (char_length(description) BETWEEN 1 AND 2000),
  ADD COLUMN priority_code text NOT NULL DEFAULT 'planned' CHECK (priority_code ~ '^[a-z][a-z0-9_]*$'),
  ADD COLUMN starts_on date,
  ADD COLUMN created_by uuid,
  ADD FOREIGN KEY (company_id, created_by) REFERENCES company_memberships (company_id, id);
UPDATE planned_maintenance SET starts_on = next_due_on WHERE starts_on IS NULL;
ALTER TABLE planned_maintenance
  ALTER COLUMN starts_on SET NOT NULL,
  ADD CONSTRAINT planned_maintenance_rule
    CHECK (recurrence_rule ~ '^FREQ=(WEEKLY|MONTHLY|YEARLY);INTERVAL=[1-9][0-9]?$'),
  ADD CONSTRAINT planned_maintenance_title CHECK (char_length(title) BETWEEN 1 AND 200),
  ADD CONSTRAINT planned_maintenance_lead_time CHECK (lead_time_days <= 365),
  ADD CONSTRAINT planned_maintenance_next_after_start CHECK (next_due_on >= starts_on);
CREATE INDEX planned_maintenance_created_by_fk_idx ON planned_maintenance (company_id, created_by) WHERE created_by IS NOT NULL;
CREATE INDEX planned_maintenance_property_idx ON planned_maintenance (company_id, property_id);
COMMENT ON COLUMN planned_maintenance.recurrence_rule IS
  'P8-D12: the RFC 5545 subset FREQ=WEEKLY|MONTHLY|YEARLY;INTERVAL=n, counted from starts_on in the property''s time zone (a monthly date past the month''s end falls on its last day)';
COMMENT ON COLUMN planned_maintenance.starts_on IS 'The first due date; later ones are counted from it (M4)';
COMMENT ON COLUMN planned_maintenance.next_due_on IS 'The next due date without a work order yet; the daily job raises it lead_time_days before (M4)';
COMMENT ON COLUMN planned_maintenance.priority_code IS 'The priority of the work orders it raises; the SLA policy in force on the day is used (P8-D5)';

CREATE FUNCTION app.planned_maintenance_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a planned-maintenance schedule is deactivated, not deleted' USING ERRCODE = 'insufficient_privilege', DETAIL = 'planned-kept';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.property_id, NEW.unit_id) IS DISTINCT FROM (OLD.property_id, OLD.unit_id) THEN
    RAISE EXCEPTION 'the place of a schedule is fixed; start a new schedule' USING ERRCODE = 'insufficient_privilege', DETAIL = 'planned-place-fixed';
  END IF;
  IF NEW.unit_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM units u WHERE u.company_id = NEW.company_id AND u.id = NEW.unit_id AND u.property_id = NEW.property_id) THEN
    RAISE EXCEPTION 'the unit is not of this property' USING ERRCODE = 'check_violation', DETAIL = 'planned-unit';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;
CREATE TRIGGER planned_maintenance_guard BEFORE INSERT OR UPDATE OR DELETE ON planned_maintenance
  FOR EACH ROW EXECUTE FUNCTION app.planned_maintenance_guard();

-- -----------------------------------------------------------------------------
-- 2. Planned work orders (W8-S5)
-- -----------------------------------------------------------------------------
ALTER TABLE maintenance_requests
  ADD COLUMN planned_due_on date,
  ADD CONSTRAINT maintenance_requests_planned_due
    CHECK ((planned_due_on IS NULL) = (planned_maintenance_id IS NULL)),
  ADD CONSTRAINT maintenance_requests_planned_source
    CHECK (planned_maintenance_id IS NULL OR source = 'planned');
CREATE UNIQUE INDEX maintenance_requests_planned_once_idx ON maintenance_requests (company_id, planned_maintenance_id, planned_due_on)
  WHERE planned_maintenance_id IS NOT NULL;
COMMENT ON COLUMN maintenance_requests.planned_due_on IS
  'The due date of the planned-maintenance schedule this work order was raised for; one work order per schedule and due date (W8-S5)';

CREATE FUNCTION app.maintenance_requests_planned_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.planned_maintenance_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM planned_maintenance s
          WHERE s.company_id = NEW.company_id AND s.id = NEW.planned_maintenance_id
            AND s.property_id = NEW.property_id AND s.unit_id IS NOT DISTINCT FROM NEW.unit_id) THEN
      RAISE EXCEPTION 'a planned work order is at its schedule''s place' USING ERRCODE = 'check_violation', DETAIL = 'planned-place';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.planned_maintenance_id, NEW.planned_due_on) IS DISTINCT FROM (OLD.planned_maintenance_id, OLD.planned_due_on) THEN
    RAISE EXCEPTION 'a work order keeps the schedule and due date it was raised for' USING ERRCODE = 'insufficient_privilege', DETAIL = 'planned-fixed';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER maintenance_requests_planned_guard BEFORE INSERT OR UPDATE OF planned_maintenance_id, planned_due_on ON maintenance_requests
  FOR EACH ROW EXECUTE FUNCTION app.maintenance_requests_planned_guard();

-- -----------------------------------------------------------------------------
-- 3. SLA breaches (P8-D5)
-- -----------------------------------------------------------------------------
ALTER TABLE maintenance_requests
  ADD COLUMN response_breached_at timestamptz,
  ADD COLUMN resolution_breached_at timestamptz;
COMMENT ON COLUMN maintenance_requests.response_breached_at IS
  'When the response due time passed without a response (the due time); recorded once (M4, P8-D5)';
COMMENT ON COLUMN maintenance_requests.resolution_breached_at IS
  'When the resolution due time passed before completion (the due time); recorded once (M4, P8-D5)';
-- The SLA job's work: running requests whose clock has passed and is not yet recorded.
CREATE INDEX maintenance_response_unbreached_idx ON maintenance_requests (company_id, response_due_at)
  WHERE response_breached_at IS NULL AND first_responded_at IS NULL AND status IN ('reported', 'assigned', 'awaiting_approval', 'in_progress', 'on_hold');
CREATE INDEX maintenance_resolution_unbreached_idx ON maintenance_requests (company_id, resolution_due_at)
  WHERE resolution_breached_at IS NULL AND status IN ('reported', 'assigned', 'awaiting_approval', 'in_progress', 'on_hold');

CREATE FUNCTION app.maintenance_sla_breach_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.response_breached_at IS NOT NULL AND NEW.response_breached_at IS DISTINCT FROM OLD.response_breached_at)
     OR (OLD.resolution_breached_at IS NOT NULL AND NEW.resolution_breached_at IS DISTINCT FROM OLD.resolution_breached_at) THEN
    RAISE EXCEPTION 'a recorded SLA breach is kept' USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-breach-fixed';
  END IF;
  IF (NEW.response_breached_at IS NOT NULL AND OLD.response_breached_at IS NULL AND NEW.response_breached_at IS DISTINCT FROM NEW.response_due_at)
     OR (NEW.resolution_breached_at IS NOT NULL AND OLD.resolution_breached_at IS NULL AND NEW.resolution_breached_at IS DISTINCT FROM NEW.resolution_due_at) THEN
    RAISE EXCEPTION 'a breach is recorded at the due time it passed' USING ERRCODE = 'check_violation', DETAIL = 'maintenance-breach-time';
  END IF;
  IF (NEW.response_breached_at IS NOT NULL AND OLD.response_breached_at IS NULL AND (NEW.response_due_at > now() OR (OLD.first_responded_at IS NOT NULL AND OLD.first_responded_at <= OLD.response_due_at)))
     OR (NEW.resolution_breached_at IS NOT NULL AND OLD.resolution_breached_at IS NULL AND (NEW.resolution_due_at > now() OR (OLD.completed_at IS NOT NULL AND OLD.completed_at <= OLD.resolution_due_at))) THEN
    RAISE EXCEPTION 'only a due time that passed without the response or completion is a breach' USING ERRCODE = 'check_violation', DETAIL = 'maintenance-breach-time';
  END IF;
  -- A late response or completion records its breach as it happens.
  IF NEW.response_breached_at IS NULL AND OLD.first_responded_at IS NULL AND NEW.first_responded_at IS NOT NULL
     AND NEW.response_due_at IS NOT NULL AND NEW.first_responded_at > NEW.response_due_at THEN
    NEW.response_breached_at := NEW.response_due_at;
  END IF;
  IF NEW.resolution_breached_at IS NULL AND NEW.status = 'completed' AND OLD.status <> 'completed'
     AND NEW.resolution_due_at IS NOT NULL AND now() > NEW.resolution_due_at THEN
    NEW.resolution_breached_at := NEW.resolution_due_at;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER maintenance_requests_sla_breach BEFORE UPDATE ON maintenance_requests
  FOR EACH ROW EXECUTE FUNCTION app.maintenance_sla_breach_guard();
