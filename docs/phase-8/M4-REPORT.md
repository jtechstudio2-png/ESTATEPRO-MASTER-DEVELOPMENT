# Phase 8 · Milestone report: M4 Planned maintenance and recurring work orders

| | |
|---|---|
| Date | 14 December 2026 |
| Branch | `phase-8/readiness`. Commits: `477237f` (M3 approvals recorded), `19e0486` (migration 0046, SQL suite 29, planned-maintenance API, the daily planned and SLA-breach jobs, tests, performance), `90d3825` (SLA job on the database clock, edge-path tests, CI apt step), and this report. CI run 287 (`90d3825`, all six jobs green) and performance run 55 (`90d3825`, both jobs green) |
| Approvals | M3 approved with M3-D1 to M3-D12 and risks M3-R1 to M3-R5 (14 December 2026). Earlier: M1, M2, P8-0, P8-W and the Phase 8 readiness report with P8-D1 to P8-D18 |
| Scope | Readiness report §5.6 and §11, M4; verification report §3.1 row M4: planned-maintenance schedules (MNT-08, P8-D12), the daily job raising work orders lead-time days ahead, once per schedule and due date (gap W8-S5), and the SLA breach flag for the queues (P8-D5). Wireframes PM-1, PM-2 and the MR-1 breach flag (API only; the screens are M6) |
| Not in scope | Portals and the technician API (M5); screens (M6); the maintenance dashboard (M7); notifications of the events (Phase 12) |
| Result | **M4 approved (15 December 2026).** Decisions in §9, risks in §10 |

## 1. Deliverables

### 1.1 Database (migration 0046)

| Item | Change |
|---|---|
| Schedules (P8-D12) | `planned_maintenance` (0009) gains a first due date (`starts_on`), a priority, a description and who created it. The recurrence is the documented subset `FREQ=WEEKLY|MONTHLY|YEARLY;INTERVAL=n` (a check); the lead time is at most a year; the next due date is never before the first; the unit belongs to the property; the place is fixed; a schedule is deactivated, never deleted |
| Planned work orders (W8-S5) | `maintenance_requests.planned_due_on`: set exactly when the work order names its schedule, only for the planned source, at the schedule's place; unique per schedule and due date; fixed |
| SLA breaches (P8-D5) | `response_breached_at` and `resolution_breached_at`: recorded once, at the due time that passed, only when that due time passed without the response or completion; a late first response or completion records it as it happens; kept when the priority later changes. Partial indexes for the SLA job |

### 1.2 API and jobs

| Endpoint or job | Purpose | Permission |
|---|---|---|
| `GET /planned-maintenance` | Schedules in the member's offices, next due first (or by title); filters property, unit, category, active (inactive hidden by default, PM-1); search; cursor pages | `maintenance.view` at office or company scope (not technicians or agents) |
| `GET /planned-maintenance/{id}` | The schedule with its next three due dates (PM-2), the day its work order is raised, and the last work order it raised | as above |
| `GET /planned-maintenance/preview` | The next three due dates of a recurrence from today, in the property's time zone (PM-2 form) | as above |
| `POST /planned-maintenance`, `PATCH …/{id}` | Plan or change a schedule (If-Match on change); a new recurrence or first due date counts the next due date again from today, skipping due dates already raised | `maintenance.assign` for the property |
| `POST …/{id}/deactivate`, `/activate` | Stop or restart; reactivated, it continues from today (due dates passed meanwhile are not raised) | as above |
| `GET /work-orders` (extended) | `slaBreached` on each row; `filter[breached]` | `maintenance.view` |
| `GET /work-orders/{id}` (extended) | `responseBreachedAt`, `resolutionBreachedAt`, and `planned` (the schedule and due date) | `maintenance.view` |
| Job `maintenance.planned` | Once per local day of each time zone the company's properties are in (L7-D8): every due date whose day has come (due date less the lead time) gets its work order, at most 24 per schedule per run, then the schedule moves to its next due date; batches of 200 schedules, the lock renewed between them (#42) | system |
| Job `maintenance.sla_breaches` | Every 15 minutes: running work orders past a due time not yet recorded get the breach, audited and announced; batches of 500 | system |

A raised work order: source "planned", no reporter, the schedule's title, description, category, place and the unit's live lease; triaged at once with the schedule's priority as in force that day (its due times computed as for staff triage, M1); assigned to the schedule's supplier when they are an active supplier with valid insurance on the day (P8-D7, by the system), else left for staff with the reason in the audit. Events: `maintenance.reported` (source planned) and `maintenance.sla_breached`; audited actions `planned_maintenance.created`, `.updated`, `.activated`, `.deactivated`, `maintenance.planned_raised`, `maintenance.sla_breached` (no free text).

The OpenAPI contract adds 5 paths and 7 schemas; `WorkOrderSummaryDto` gains `slaBreached`, `WorkOrderDto` gains four fields. No path, operation, schema or property was removed (checked by script against M3).

Earlier work (Buildora, Praiseflow, Cleanora, Phases 1 to 7, P8-0, M1 to M3) is unchanged apart from §4.2.

## 2. Requirement checklist

| Item | Source | Result | Evidence |
|---|---|---|---|
| A schedule per property or unit with recurrence, lead time, optional supplier | MNT-08, §5.6, PM-2 | ✅ | SQL suite 29; API tests "schedules" |
| Recurrence as a documented RFC 5545 subset in the property's time zone; no new dependency | P8-D12 | ✅ | Unit tests (month ends, leap years); SQL suite 29 |
| Preview of the next three due dates | PM-2 | ✅ | API test |
| Daily job per local day, lead-time days ahead, idempotent per schedule and due date, then advances | §5.6, L7-D8, W8-S5 | ✅ | SQL suite 29; API tests "the daily job" |
| Catch-up after an outage; inactive schedules raise nothing | §5.6 | ✅ | API test |
| Supplier only with valid insurance | P8-D7 | ✅ | API test |
| SLA breach flag for the queues | Verification §3.1 M4, P8-D5 | ✅ | SQL suite 29; API tests "SLA breaches" |
| Office scope, technicians and agents refused, other company | P8-W §2 | ✅ | API test |
| Jobs under 60 s for the largest test company; API p95 under 1,000 ms | Readiness §10 | ✅ | §8 |

## 3. Review

The migration, the services, the jobs and the tests were re-read adversarially before this report. Findings fixed in M4:

| # | Finding | Fix |
|---|---|---|
| 1 | Counting a monthly schedule on from the previous due date drifts (31 January → 28 February → 28 March) | Every due date is counted from the first due date, keeping its day where the month has it (31 March) |
| 2 | A schedule idle for months (an outage, or reactivated) would have raised every missed due date at once | At most 24 due dates per schedule per run; a reactivated schedule continues from today |
| 3 | Re-planning a schedule could have pointed it at a due date whose work order already exists | The next due date skips due dates already raised (and the database refuses a second work order for one) |
| 4 | A breach recorded from the live clock would be lost or moved when the priority changes | Breaches are stored once at the due time and kept; the M1 "breaching" queue still shows the live clock |
| 5 | Auditing each breach one by one would have been slow at scale | One audit and one outbox insert per batch |
| 6 | The list's "active" filter read only a plain value | It reads the parsed filter either way (tested) |
| 7 | CI run 286: the SLA job took a due time as passed by the job's clock, the database rule by its own; workers with a fixed clock in tests failed the rule | The job also requires the due time passed by the database clock |
| 8 | CI run 286: API branch coverage 89.77 % (threshold 90 %), from paths of M2 to M4 left untested | Tests added for them (schedule changes and list options, the preview's validation, the job's priority fallback and a lapsed supplier, a resolution breach, an override for a member, quote dates, unknown quotes, asking twice, closing in another currency or without a lease); a refusal in "start" that could not be reached was removed and two status messages reworded |
| 9 | Performance runs 53 and 54 failed at setup: a third-party apt list on the runner answered 403, so `apt-get update` failed and Poppler was not installed | The service script goes on after such an update error and checks Poppler is installed (CI script, §4.2) |

## 4. Tests

| Suite | Result |
|---|---|
| SQL, `verify.sh` | **46 migrations, 30 files passed**. New: suite 29 (23 assertions) |
| API (`test:ci`) | **66 files, 764 tests passed** (CI run 287); coverage 96.17 % statements, 90.18 % branches (thresholds 95 % and 90 %). New: `m4-planned-maintenance.e2e.test.ts` (15), `recurrence.test.ts` (5); `m3-work-completion.e2e.test.ts` now 19 |
| API performance | **19 files, 24 tests passed** (performance run 55). Extended: `maintenance.performance.test.ts` (a second test times the jobs) |
| Web unit, messages | 22 files, 130 tests; 4,407 keys (no change: M4 adds no screen) |
| Browser | **119 tests passed, none flaky** (CI run 287) (no screen changed) |
| Lint and typecheck | API and web clean (9 existing web warnings) |

### 4.1 What the new tests cover

- **SQL suite 29:** the recurrence subset (daily, extra parts and interval 0 refused); the lead time; the next due date not before the first; the unit of the property; the place fixed; schedules not deleted; a planned work order names its due date, at its schedule's place, only from the planned source, once per schedule and due date, fixed; a breach only once the due time passed, at the due time, kept, kept through a new priority; a late response and a late completion record their breach, an on-time one none; another company sees no schedules.
- **Unit (`recurrence.test.ts`, 5):** the rule written and read; weeks, months and years counted from the first due date; month ends and 29 February; the next due date on or after and strictly after a date; the preview.
- **API (`m4-planned-maintenance.e2e.test.ts`, 15):** planning with the preview and audit; refusals (past or invalid start, interval, other property's unit, category, priority, non-supplier); the list (order, office scope, inactive hidden, the other office, technicians, agents, the accountant reading only, another company); changing with If-Match and the place fixed; the job raising once with the priority, lease, audit and outbox and moving on; the insured and the uninsured supplier; catching up five weekly due dates; inactive and reactivated schedules; the scheduler enqueuing the job; the SLA job recording a breach once, the list filter, a new priority keeping it; a late response recording its breach and an on-time one not; sorting, filters, paging and "all"; changing the description, supplier and priority, an unchanged change, refusals on change and activating twice; unknown, other-office and archived properties; the preview's validation; the priority fallback and a supplier who is no longer one; a resolution breach. Edge paths of M2 and M3 are in `m3-work-completion.e2e.test.ts` (3 more tests).

### 4.2 Earlier code changed

| Item | Change | Reason |
|---|---|---|
| `planned_maintenance` (0009) | Columns and checks of §1.1 | M4 |
| `WorkOrdersService.dueTimes` (M1) | The computation moved to an exported function the job also uses; behaviour unchanged | One rule for staff triage and planned work |
| `insuranceOf`, `supplierRow` (M2) | Exported for the job | P8-D7 on planned work |
| Work-order list (M1) | `slaBreached` and `filter[breached]` added | Verification §3.1 M4 |
| Worker | Two jobs added to the scheduler | §5.6, P8-D5 |
| `maintenance.performance.test.ts` | Extended with schedules, reads and a timed run of both jobs | §8 |
| `start` and `assign` messages (M2, M3) | Reworded; the unreachable "not decided yet" refusal removed | §3 #8 |
| `.github/scripts/start-test-services.sh` (CI) | Goes on after an `apt-get update` error from a third-party list and checks that Poppler is installed | §3 #9; the tests and their services are unchanged |

## 5. Security impact

- The new endpoints are staff endpoints; portal members are refused by the existing guard, and the P8-0 restrictive policy keeps planned maintenance invisible to them. Reading needs office or company scope; technicians (assigned) and agents (own) are refused; changes need `maintenance.assign` for the property.
- The jobs run per company under row-level security with the system context; the work orders and assignments they write pass every database rule of P8-0 to M3 (triage, the assignment trail, insurance).
- Isolation: another company's schedules and planned work orders are invisible (tested).

## 6. Compliance impact

- No personal data is added: schedules hold staff text and a supplier reference (merged as `repoint`, C-4); the work orders they raise have no reporter.
- No legal value is introduced: recurrences, lead times and priorities are the company's; statutory inspection intervals are not assumed.

## 7. Audit impact

New audited actions: `planned_maintenance.created`, `.updated` (field changes, free text as `[text]`), `.activated`, `.deactivated`; `maintenance.planned_raised` (schedule, due date, priority, supplier assigned or why not); `maintenance.sla_breached` (kind and due time). Outbox events: `maintenance.reported` with source planned; `maintenance.sla_breached`.

## 8. Performance impact

Performance run 55 (`90d3825`), two companies each with 100,000 work orders (20,000 open), 300,000 history rows, 200,000 updates, 500 suppliers, 40,000 quotes, work logs, photos and 2,000 schedules; budgets p95 1,000 ms and 60 s for the daily jobs:

| Measure | Result |
|---|---|
| Earlier requests (M1 to M3: lists, queues, records, suppliers, quotes, work and close) | at most 141 ms (all work orders, owner) |
| Schedule list; a schedule; open work orders not breached | 41; 7; 62 ms |
| **All 138 requests** | **median 21, p95 112 ms** (local run: p95 161) |
| Daily planned-maintenance job: 2,000 schedules, 2,000 work orders raised | **8.0 s** (re-run the same day: 0.0 s, nothing raised) |
| SLA-breach job: 17,641 breaches on 15,685 work orders | **1.4 s** |

The earlier files stayed within budget in the same run (receipts and arrears p95 411 ms with the rent dashboard at most 740 ms); web screens all within budget.

## 9. Decisions taken in M4 (approved)

| ID | Decision | Reason |
|---|---|---|
| M4-D1 | **Recurrence**: weekly, monthly or yearly every n (up to 52 weeks, 99 months, 10 years), counted from the first due date; a day missing from a month falls on its last day, and the first due date's day is kept for later months | P8-D12 |
| M4-D2 | **A schedule's work order is raised lead-time days before each due date** (default 14, at most 365), on the property's local day, once per schedule and due date | §5.6, W8-S5 |
| M4-D3 | **Raised work orders are triaged at once** with the schedule's priority as in force that day (falling back to "planned" when the company no longer has that priority); the SLA clock starts when raised | P8-D5 |
| M4-D4 | **The schedule's supplier is assigned by the system** when an active supplier with valid insurance that day; otherwise the work order waits in "unassigned" and the audit says why; there is no override by the job | P8-D7 |
| M4-D5 | **Catching up**: after an outage, every due date whose day has come is raised, at most 24 per schedule per run; a reactivated schedule continues from today | §5.6 |
| M4-D6 | **Changing a recurrence or first due date** counts the next due date again from today, skipping due dates already raised; the property and unit of a schedule are fixed; schedules are deactivated, not deleted | PM-2; audit |
| M4-D7 | **Who sees and plans**: office or company scope reads; `maintenance.assign` for the property plans; technicians and agents do not see schedules | PM-1 |
| M4-D8 | **SLA breaches are recorded once** at the due time that passed (response before the first response, resolution before completion), by the SLA job every 15 minutes or as a late response or completion happens; a later priority change keeps them; announced for notifications (Phase 12) | P8-D5; verification §3.1 M4 |
| M4-D9 | **The live "breaching" queue (M1) stays**; the recorded flags add `slaBreached` on rows and `filter[breached]` for reporting (M7) | MR-1 |

## 10. Risks and open items

| # | Risk | Rating | Owner / when |
|---|---|---|---|
| M4-R1 | Breaches before M4 were not recorded (final work orders are not changed), so breach history starts with M4 | Low | By design; M7 can compute older ones from the due times |
| M4-R2 | A schedule's supplier who lapses is not assigned and nobody is told except through the "unassigned" queue and the audit; notifications come with Phase 12 | Low | Phase 12 |
| M4-R3 | Recurrence covers weekly, monthly and yearly only (no "first Monday", no daily) | Low | P8-D12 by design |
| M4-R4 | Public holidays are not used for planned due dates or SLA times until reviewed (#23) | Low | M1-R1 |

## 11. GitHub references

| Item | Reference |
|---|---|
| CI | Run 287 (`90d3825`): success, all six jobs (SQL 46 migrations, 30 files; API 66 files, 764 tests, 96.17 % / 90.18 %; web lint, typecheck, messages, unit tests and build; browser 119 passed, none flaky; gitleaks; OSV) — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/49269180918. Run 286 (`19e0486`) failed on coverage (§3 #8) |
| Performance | Run 55 (`90d3825`): success, both jobs, 19 files and 24 tests — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/49269178360. Run 54 (`19e0486`) failed at setup (§3 #9); its API job passed |

## Approval

| Item | Decision | Date |
|---|---|---|
| M4 | **Approved** | 15 December 2026 |
| M4-D1 to M4-D9 | **Approved**, each individually | 15 December 2026 |
| M4-R1 to M4-R4 | **Reviewed and accepted** | 15 December 2026 |
