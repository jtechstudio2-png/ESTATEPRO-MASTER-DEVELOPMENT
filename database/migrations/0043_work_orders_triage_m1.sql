-- =============================================================================
-- EstatePro · Migration 0043 · Work orders: reporting, triage, unit link (M1)
-- =============================================================================
-- Phase 8 milestone M1 (readiness report §5.1, §5.2; P8-D5, P8-D6, P8-D14;
-- wireframes MR-1 to MR-4, MR-8, ST-3, X-U2; gap W8-S4):
--
--  1. Triage sets the priority and starts the SLA clock (specification §7.3
--     step 2, P8-D5). A request is reported without a priority; triage sets
--     the policy, the priority and both due times together, and records when
--     (triaged_at, first triage) and by whom. A request moves past Reported
--     only once triaged; a cancelled one may never have been.
--  2. Cancelling needs a reason, kept on the request and in the status history
--     note (the hold reason is already kept there, migration 0042).
--  3. SLA due times (P8-D5, P8-D6): app.maintenance_due_at adds minutes on the
--     clock, or within an office's working hours in the property's time zone,
--     skipping closures given as dates. A policy on the clock, or an office
--     without working hours, runs on the clock. Public holidays are not
--     applied: the reference table carries no reviewed values (#23).
--  4. A unit "Under maintenance" may name the work order it is for (W8-S4,
--     P8-D14): an open request on that unit. Set and cleared by a person.
-- The database tests are database/tests/26_work_orders_m1.sql.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Triage
-- -----------------------------------------------------------------------------
ALTER TABLE maintenance_requests
  ALTER COLUMN sla_policy_id DROP NOT NULL,
  ALTER COLUMN priority_code DROP NOT NULL,
  ALTER COLUMN response_due_at DROP NOT NULL,
  ALTER COLUMN resolution_due_at DROP NOT NULL,
  ADD COLUMN triaged_at timestamptz,
  ADD COLUMN triaged_by uuid,
  ADD COLUMN cancelled_reason text,
  ADD FOREIGN KEY (company_id, triaged_by) REFERENCES company_memberships (company_id, id);
ALTER TABLE maintenance_requests ADD CONSTRAINT maintenance_requests_priority_set
  CHECK ((sla_policy_id IS NULL) = (priority_code IS NULL)
         AND (sla_policy_id IS NULL) = (response_due_at IS NULL)
         AND (sla_policy_id IS NULL) = (resolution_due_at IS NULL));
ALTER TABLE maintenance_requests ADD CONSTRAINT maintenance_requests_triaged_before_work
  CHECK (status IN ('reported', 'cancelled') OR sla_policy_id IS NOT NULL);
ALTER TABLE maintenance_requests ADD CONSTRAINT maintenance_requests_triage_recorded
  CHECK (triaged_at IS NULL OR sla_policy_id IS NOT NULL);
CREATE INDEX maintenance_untriaged_idx ON maintenance_requests (company_id, reported_at) WHERE status = 'reported' AND sla_policy_id IS NULL;
CREATE INDEX maintenance_requests_triaged_by_fk_idx ON maintenance_requests (company_id, triaged_by) WHERE triaged_by IS NOT NULL;
COMMENT ON COLUMN maintenance_requests.triaged_at IS
  'When the request was first triaged (priority set, SLA clock started, §7.3 step 2); a later change of priority keeps this start (M1)';
COMMENT ON COLUMN maintenance_requests.cancelled_reason IS
  'Why the request was cancelled (staff text); kept in the status history note (M1)';

-- The first triage is fixed once recorded.
CREATE FUNCTION app.maintenance_triage_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.triaged_at IS NOT NULL AND (NEW.triaged_at, NEW.triaged_by) IS DISTINCT FROM (OLD.triaged_at, OLD.triaged_by) THEN
    RAISE EXCEPTION 'the first triage of a request is fixed'
      USING ERRCODE = 'insufficient_privilege', DETAIL = 'maintenance-triage-fixed';
  END IF;
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' AND nullif(btrim(coalesce(NEW.cancelled_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'cancelling a request needs a reason'
      USING ERRCODE = 'check_violation', DETAIL = 'maintenance-cancel-reason';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER maintenance_requests_triage_guard BEFORE UPDATE ON maintenance_requests
  FOR EACH ROW EXECUTE FUNCTION app.maintenance_triage_guard();

-- The history note now also keeps the reason a request was cancelled (0042 kept the hold reason).
CREATE OR REPLACE FUNCTION app.maintenance_requests_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status <> OLD.status THEN
    INSERT INTO maintenance_status_history (company_id, request_id, from_status, to_status, changed_by, note)
    VALUES (NEW.company_id, NEW.id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, NEW.status,
            app.current_membership_id(),
            CASE NEW.status WHEN 'on_hold' THEN NEW.on_hold_reason WHEN 'cancelled' THEN NEW.cancelled_reason END);
  END IF;
  RETURN NULL;
END
$$;

-- -----------------------------------------------------------------------------
-- 3. SLA due times
-- -----------------------------------------------------------------------------
-- p_hours: {"mon": {"start": "08:00", "end": "17:00"}, …, "sun": null}; days left
-- out or null are closed. p_closed: dates (property time zone) with no work.
CREATE FUNCTION app.maintenance_due_at(p_start timestamptz, p_minutes integer, p_business_hours boolean,
                                       p_timezone text, p_hours jsonb, p_closed date[] DEFAULT '{}')
RETURNS timestamptz
LANGUAGE plpgsql STABLE AS $$
DECLARE
  days constant text[] := ARRAY['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  remaining numeric := p_minutes;
  cursor_at timestamptz := p_start;
  local_day date;
  window_ jsonb;
  opens timestamptz;
  closes timestamptz;
  available numeric;
  open_days int;
BEGIN
  IF p_minutes IS NULL OR p_minutes < 0 THEN
    RAISE EXCEPTION 'minutes must be zero or more' USING ERRCODE = 'check_violation';
  END IF;
  -- On the clock: the policy says so, or the office has no working hours.
  SELECT count(*) INTO open_days FROM unnest(days) d
   WHERE jsonb_typeof(p_hours -> d) = 'object' AND (p_hours -> d ->> 'start') IS NOT NULL AND (p_hours -> d ->> 'end') IS NOT NULL
     AND (p_hours -> d ->> 'start')::time < (p_hours -> d ->> 'end')::time;
  IF NOT p_business_hours OR p_hours IS NULL OR open_days = 0 THEN
    RETURN p_start + make_interval(mins => p_minutes);
  END IF;
  FOR i IN 1..3700 LOOP
    local_day := (cursor_at AT TIME ZONE p_timezone)::date;
    window_ := p_hours -> days[extract(isodow FROM local_day)::int];
    IF NOT (local_day = ANY (coalesce(p_closed, '{}'))) AND jsonb_typeof(window_) = 'object'
       AND (window_ ->> 'start')::time < (window_ ->> 'end')::time THEN
      opens := (local_day + (window_ ->> 'start')::time) AT TIME ZONE p_timezone;
      closes := (local_day + (window_ ->> 'end')::time) AT TIME ZONE p_timezone;
      IF cursor_at < closes THEN
        cursor_at := greatest(cursor_at, opens);
        available := extract(epoch FROM closes - cursor_at) / 60;
        IF available >= remaining THEN
          RETURN cursor_at + make_interval(secs => remaining * 60);
        END IF;
        remaining := remaining - available;
      END IF;
    END IF;
    cursor_at := (local_day + 1)::timestamp AT TIME ZONE p_timezone;
  END LOOP;
  RAISE EXCEPTION 'no working time within ten years' USING ERRCODE = 'check_violation';
END
$$;
COMMENT ON FUNCTION app.maintenance_due_at(timestamptz, integer, boolean, text, jsonb, date[]) IS
  'M1 (P8-D5, P8-D6): the due time p_minutes after p_start, on the clock or within working hours in the property time zone, skipping closed dates.';
GRANT EXECUTE ON FUNCTION app.maintenance_due_at(timestamptz, integer, boolean, text, jsonb, date[]) TO estatepro_app;

-- -----------------------------------------------------------------------------
-- 4. "Under maintenance" names its work order (W8-S4)
-- -----------------------------------------------------------------------------
ALTER TABLE units
  ADD COLUMN availability_request_id uuid,
  ADD FOREIGN KEY (company_id, availability_request_id) REFERENCES maintenance_requests (company_id, id);
ALTER TABLE units ADD CONSTRAINT units_availability_request
  CHECK (availability_request_id IS NULL OR availability = 'under_maintenance');
CREATE INDEX units_availability_request_fk_idx ON units (company_id, availability_request_id) WHERE availability_request_id IS NOT NULL;
COMMENT ON COLUMN units.availability_request_id IS
  'The work order a unit is "Under maintenance" for (W8-S4, P8-D14): an open request on this unit when linked; set and cleared by a person';

CREATE FUNCTION app.units_availability_request_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.availability_request_id IS NOT NULL
     AND NEW.availability_request_id IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD.availability_request_id END)
     AND NOT EXISTS (SELECT 1 FROM maintenance_requests r
                      WHERE r.company_id = NEW.company_id AND r.id = NEW.availability_request_id
                        AND r.unit_id = NEW.id AND r.status NOT IN ('closed', 'cancelled')) THEN
    RAISE EXCEPTION 'a unit is linked only to an open work order on that unit'
      USING ERRCODE = 'check_violation', DETAIL = 'unit-availability-request';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER units_availability_request_guard BEFORE INSERT OR UPDATE OF availability_request_id ON units
  FOR EACH ROW EXECUTE FUNCTION app.units_availability_request_guard();
