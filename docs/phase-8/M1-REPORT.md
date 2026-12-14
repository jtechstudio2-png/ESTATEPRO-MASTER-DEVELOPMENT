# Phase 8 · Milestone report: M1 Repair requests, triage and "Under maintenance"

| | |
|---|---|
| Date | 13 December 2026 |
| Branch | `phase-8/readiness`. Commits: `58f2255` (P8-0 and P8-W approvals recorded), `c5121ca` (migration 0043, SQL suite 26, work-order API, settings, unit link, tests), `418b94a` (performance test), and this report. CI run 273 (`7092b3d`, all six jobs green) and performance run 50 (`418b94a`, both jobs green) |
| Approvals | P8-0 approved with P80-D1 to P80-D12 and risks P80-R1 to P80-R4; P8-W approved with W8-D1 to W8-D8, gaps W8-S1 to W8-S6 and risks W8-R1 to W8-R5 (13 December 2026). Earlier: the Phase 8 readiness report with P8-D1 to P8-D18 |
| Scope | Readiness report §11, M1: requests (report, triage, priorities and SLA, duplicates), settings (categories, emergencies, working hours), unit "Under maintenance" (P8-D14, gap W8-S4). Verification report §3.1 row M1. Wireframes MR-1 to MR-4, MR-8, ST-3, X-U2 (API only; the screens are M6) |
| Not in scope | Assignment, quotes and approval (M2); work, completion, close and cost (M3); planned maintenance (M4); portal reports, landlord approvals and the technician API (M5); screens (M6); dashboard (M7) |
| Result | **M1 approved (14 December 2026).** Decisions in §9, risks in §10 |

## 1. Deliverables

### 1.1 Database (migration 0043)

| Item | Change |
|---|---|
| Triage (§7.3 step 2, P8-D5) | A request is reported without a priority. The policy, the priority and both due times are set together (a check); a request moves past Reported only once triaged; the first triage (time and member) is fixed once recorded, so a later change of priority keeps the clock's start. Index for the untriaged queue |
| Cancelling | A reason is required (3 to 500 characters through the API; never blank in the database), kept on the request and as the status history note |
| SLA due times (P8-D5, P8-D6) | `app.maintenance_due_at(start, minutes, businessHoursOnly, timezone, hours, closedDates)`: on the clock, or within an office's working hours in the property's time zone (daylight saving included), skipping closed dates. A policy on the clock, or an office without working hours, runs on the clock. Public holidays are not applied: the reference table has no reviewed values (#23) |
| Unit link (W8-S4, P8-D14) | `units.availability_request_id`: only when the unit is "Under maintenance", and only to an open work order on that unit; cleared in the same change that makes the unit available |

### 1.2 API

| Endpoint | Purpose | Permission |
|---|---|---|
| `GET /work-orders` | List in scope; filters status, queue (untriaged, unassigned, breaching, awaiting approval, on hold, to close), priority, category, property, unit, lease, office, open; search reference or title; sort by the running clock (untriaged by report time) or report time; cursor pages | `maintenance.view` |
| `POST /work-orders` | Report a problem (staff): property, unit or common areas, the unit's live lease found automatically, reported by me, the lease's tenant or another contact, channel phone, email, walk-in or inspection, category (picklist), title, description, access, availability, permission to enter | `maintenance.create` |
| `GET /work-orders/{id}` | The record: the SLA times, reporter, triage, duplicate, unit state, possible duplicates, emergency category, what the member may do | `maintenance.view` |
| `POST /work-orders/{id}/triage` | Set the priority and due times, or cancel as a duplicate; optionally mark the unit "Under maintenance" for this work order | `maintenance.assign` (marking also `property.update`) |
| `POST /work-orders/{id}/cancel` | Cancel with a reason or as a duplicate | `maintenance.close` |
| `GET`/`POST /work-orders/{id}/updates` | Updates with their audience; the first update tenants see is the first response | view; post: `maintenance.update` in scope, or agents on their own reports |
| `GET /work-orders/{id}/history` | Status history (written by the database) | `maintenance.view` |
| `GET`/`PUT /settings/maintenance` | Priorities, working hours per office, emergency categories and guidance, photo-required categories | read `maintenance.view`; save `settings.manage` |
| `GET /sla-policies`, `PUT /sla-policies/{priority}` | Targets in force; the company's own targets for a priority | read `maintenance.view`; save `settings.manage` |
| `POST /units/{id}/availability` (Phase 4, extended) | Optional `workOrderId` with "Under maintenance"; `UnitDto.availabilityWorkOrderId` | `property.update` |

Scopes: all; office (the property's office); own (work orders the member reported, W8-D4); assigned (an active assignment to the member, P8-D8); portal members are refused on these staff endpoints. Every write is audited without free text (reasons and bodies stay in their tables) and emits an outbox event for Phase 12, except internal updates.

The OpenAPI contract adds 12 operations; the two changed schemas (`UnitDto`, `UnitAvailabilityBody`) gain one optional field each. No path, operation or schema was removed.

Earlier work (Buildora, Praiseflow, Cleanora, Phases 1 to 7, P8-0) is unchanged apart from §4.2.

## 2. Requirement checklist

| Item | Source | Result | Evidence |
|---|---|---|---|
| Report from staff channels with category, description, access | MNT-02, MR-2 | ✅ | API test "reporting" |
| Live lease and tenant found from the unit | §5.1, MR-2 | ✅ | API test |
| Possible duplicates shown; cancel as a duplicate | §5.1, MR-2, MR-4 | ✅ | API tests |
| Priority with SLA targets per company | MNT-03, ST-3 | ✅ | API tests (settings, override) |
| Clock starts at triage; due times stored; later policy changes do not move jobs | §7.3, P8-D5 | ✅ | SQL suite 26; API tests |
| Working hours per office, company closures, daylight saving; on the clock without hours | P8-D6 | ✅ | SQL suite 26 (Accra, Doha week, London clock change); API test against the function |
| Emergency categories and guidance from company text only | P8-D15 | ✅ | API test (none until set) |
| Unit "Under maintenance" for its work order, set and cleared by a person | P8-D14, W8-S4 | ✅ | SQL suite 26; API test |
| Cancel with a reason, final | MNT-01, MR-8 | ✅ | SQL suite 26; API test |
| Updates to an audience; first response | MR-3, P8-D5 | ✅ | API test |
| Scopes: office, own, assigned (two technicians), other company | P8-W §2, P8-D8 | ✅ | API test "scopes" |
| API p95 under 1,000 ms at 100,000 work orders, two companies | Readiness §10 | ✅ | §8 |

## 3. Review

The migration, the service and the tests were re-read adversarially before this report. Findings fixed in M1:

| # | Finding | Fix |
|---|---|---|
| 1 | The SLA columns of migration 0009 were all required at insert, which would have started the clock at report time, contrary to §7.3 step 2 | Nullable until triage, set together, required past Reported (0043) |
| 2 | Business hours computed in application code would have needed a time-zone library and could drift from the database's view of local time | A database function, tested in SQL suite 26, called by the API |
| 3 | The first draft of the reporting code tried to change the reporter after insert, which P8-0 forbids | Staff reports record the reporting member from the start, and the contact when it is someone else's report |
| 4 | The first draft of the "possible duplicates" query applied the scope rule to the wrong alias | Rewritten on the scoped query |
| 5 | Suite 25 (P8-0) and the P8-0 privacy test cancelled requests without a reason, which 0043 now requires | Both give a reason; the rules they test are unchanged (§4.2) |

## 4. Tests

| Suite | Result |
|---|---|
| SQL, `verify.sh` | **43 migrations, 27 files passed**. New: suite 26 (29 assertions) |
| API (`test:ci`) | **62 files, 703 tests passed** (CI run 273); coverage 96.19 % statements, 90.1 % branches (thresholds 95 % and 90 %). New: `m1-work-orders.e2e.test.ts` (10) |
| API performance | **19 files, 23 tests passed** (performance run 50). New: `maintenance.performance.test.ts` |
| Web unit, messages | 22 files, 130 tests; 4,407 keys (no change: M1 adds no screen) |
| Browser | **119 tests passed, none flaky** (CI run 273) (no screen changed) |
| Lint and typecheck | API and web clean (9 existing web warnings) |

### 4.1 What the new tests cover

- **SQL suite 26:** a request reported without a priority; assigned only once triaged; priority, policy and due times set together; the first triage fixed; re-prioritised from it; cancelling needs a reason, kept in the history; due times on the clock, with no working hours, within one day, across an evening, a Saturday and a Sunday, across closures, over a 72-working-hour week, in Doha's Sunday-to-Thursday week, across London's clock change; the unit link only under maintenance, only to an open work order on that unit; company isolation.
- **API (`m1-work-orders.e2e.test.ts`):** reporting with history, audit (no free text) and outbox; common areas; possible duplicates; refusals (category, unit, lease, tenant, contact, office scope, accountant, portal channel); triage on the clock and in business hours with a closure, matched against the database function; re-prioritising; If-Match; duplicates; marking and freeing the unit; cancelling; updates and the first response; scopes for office, own, two technicians and another company; queues, search, sort and pages; settings and SLA overrides with refusals and the other company unaffected.

### 4.2 Earlier tests changed

| Item | Change | Reason |
|---|---|---|
| `database/tests/25_maintenance_controls_p8_0.sql` (P8-0) | The two cancellations give a reason | 0043 requires one |
| `apps/api/test/privacy-requests.e2e.test.ts` (P8-0 test) | The cancellation gives a reason | As above |

## 5. Security impact

- **New endpoints** are staff endpoints: portal members are refused by the existing guard. Every read and write checks the member's `maintenance.*` scope; marking a unit also needs `property.update` for the property.
- **Two technicians:** each sees only the jobs actively assigned to them, and nothing of the other's (tested; P80-D12 brought forward from M5 for the staff endpoints).
- **Access instructions** are returned to staff in scope and the active assignee only (P8-D10).
- **Isolation:** another company sees no work order, history or update; its SLA targets are its own.

## 6. Compliance impact

- ADR-009 §7 applies unchanged: reporters' words are erased with them; facts stay.
- No legal value is introduced: SLA targets are the Phase 2 operational defaults or the company's own; emergency guidance is company text; public holidays are not applied until reviewed (#23).

## 7. Audit impact

New audited actions: `maintenance.reported`, `maintenance.triaged`, `maintenance.reprioritised`, `maintenance.cancelled`, `maintenance.update_posted`, `settings.maintenance_updated`, `settings.sla_policy_updated`; `unit.availability_changed` now records the work order. Outbox events: `maintenance.reported`, `.triaged`, `.cancelled`, `.update_posted` (not for internal updates).

## 8. Performance impact

Performance run 50, two companies each with 100,000 work orders (20,000 open), 300,000 history rows and 200,000 updates, budget p95 1,000 ms:

| Request | Slowest (ms) |
|---|---|
| Open work orders, owner (all scope), first and next page | 111, 46 |
| All work orders, owner | 135 |
| Closed work orders by report time | 117 |
| Property manager (office) open list; queues untriaged, unassigned, breaching, awaiting approval | 111; 23, 39, 56, 24 |
| Search by reference | 113 |
| Unit's work orders; technician's jobs (assigned) | 13; 8 |
| Record, updates, history, settings | 18, 15, 14, 21 |
| Report, triage (business hours), update, cancel | 26, 27, 16, 21 |
| **All 63 requests** | **median 21, p95 117** (local run: p95 150) |

The earlier files stayed within budget in the same run (rent p95 478 ms, receipts and arrears 465 ms with the rent dashboard at most 759 ms, portals 118 ms, tenancy end 101 ms, lettings 123 ms); web screens all within budget.

## 9. Decisions taken in M1 (approved)

| ID | Decision | Reason |
|---|---|---|
| M1-D1 | **The SLA clock starts at the first triage**; untriaged requests have no due times, wait in the "untriaged" queue and sort by report time; re-prioritising recomputes the due times from the first triage | §7.3 step 2 ("SLA clock starts" at triage); P8-D5 |
| M1-D2 | **Business hours are computed in the database** from the office's working hours, in the property's time zone, skipping company-wide and office closures; public holidays are not applied (no reviewed values, #23); no working hours means on the clock | P8-D6; one tested rule for every caller |
| M1-D3 | **Staff reports always record the reporting member**, and also the contact when reporting for a tenant or someone else; an agent's "own" work orders are those they recorded | W8-D4; the reporter is fixed once reported (P8-0) |
| M1-D4 | **The unit's live lease is linked automatically** (active, periodic, under notice); work on a unit without a running lease, or on common areas, has none | MR-2 |
| M1-D5 | **Cancelling needs a reason** (kept on the request and in the history); a duplicate is cancelled with "Duplicate of …", only against a work order on the same property | MR-4, MR-8 |
| M1-D6 | **Triage is allowed until completion** (re-prioritising a job in progress); not on completed, closed or cancelled work | MR-4 |
| M1-D7 | **The Phase 4 unit availability endpoint is extended**, not replaced: an optional `workOrderId`; leaving it out keeps the link, `null` removes it, and leaving "Under maintenance" removes it | P8-D14, W8-S4; additive contract |
| M1-D8 | **Settings are readable by every maintenance member** (reporters need the emergency guidance), saved with `settings.manage`; SLA overrides are per priority, keeping the platform's names and ranks | ST-3 |
| M1-D9 | **Updates**: holders of `maintenance.update` in scope, and agents on their own reports, post to a chosen audience; internal updates write no outbox event | MR-3, W8-D4 |
| M1-D10 | **Possible duplicates** are open work orders on the same unit (or common areas) and category, in the member's scope, at most five | MR-2 |

## 10. Risks and open items

| # | Risk | Rating | Owner / when |
|---|---|---|---|
| M1-R1 | Business-hours SLAs count public holidays as working days until reviewed holidays exist | Low | #23; company closures can be entered meanwhile |
| M1-R2 | Raising a job's priority late may make it breached at once (the clock counts from the first triage) | Low | By design (M1-D1); shown as breached on the list |
| M1-R3 | Adding working hours later does not recompute jobs already triaged | Low | By P8-D5; re-prioritising recomputes |
| M1-R4 | Agents may post tenant-visible updates on their own reports, which records the first response | Low | Revisit in M6 if offices prefer internal-only for agents |

## 11. GitHub references

| Item | Reference |
|---|---|
| CI | Run 273 (`7092b3d`, the report draft over the M1 code): success, all six jobs (SQL 43 migrations, 27 files; API 62 files, 703 tests, 96.19 % / 90.1 %; web 22 files, 130 tests; browser 119 passed; gitleaks; OSV) — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/49152742028. Runs 271 and 272 cancelled by later pushes |
| Performance | Run 50 (`418b94a`): success, both jobs, 19 files and 23 tests — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/49152544861 |

## Approval

| Item | Decision | Date |
|---|---|---|
| M1 | **Approved** | 14 December 2026 |
| M1-D1 to M1-D10 | **Approved**, each individually | 14 December 2026 |
| M1-R1 to M1-R4 | **Reviewed and accepted** | 14 December 2026 |
