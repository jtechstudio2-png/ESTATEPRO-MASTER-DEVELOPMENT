# Phase 8 · Milestone report: P8-0 Maintenance controls and data protection

| | |
|---|---|
| Date | 13 December 2026 |
| Branch | `phase-8/readiness` (from `main` at `1afe6eb`, after PR #52), commits `ded0af6` (readiness approval recorded), `d2624fe` (migration 0042, SQL suite 25, ADR-009 extended, blocker explanations, API test), `34ccf83` (test fixture, §3 finding 6), `1563558` and this report. CI run 268 (`dadc13a`, all 6 jobs green) and performance run 49 (`1563558`, same code as `d2624fe` plus documents) green |
| Approvals | Phase 8 Readiness Report approved 13 December 2026, with P8-D1 to P8-D18 and risks R1 to R9 |
| Scope | Readiness report §4: P8-0.1 (audit trail), P8-0.2 (lifecycle), P8-0.3 (closing), P8-0.4 (approval integrity), P8-0.5 (portal isolation), P8-0.6 (data protection, ADR-009 extended, P8-D13) |
| Not in scope | Work-order features and screens (M1 to M7). No maintenance endpoint is added. P8-W (wireframes) is reported separately |
| Result | **P8-0 approved (13 December 2026).** All six items are delivered as database controls with tests. Where the readiness wording left a detail open, the choice is listed for approval in §9 (P80-D1 to P80-D12) |

## 1. Deliverables

### 1.1 Documentation

| Document | Change |
|---|---|
| `docs/decisions/ADR-009-tenancy-records-money-integrity-retention-erasure.md` | §7 Maintenance records: T-D12 (work orders kept as property records), T-D13 (`open_maintenance` blocker), T-D14 (erasure of the person's words), T-D15 (photos as evidence, captions erased); status line and "Implemented by" updated |
| `docs/phase-8/PHASE-8-READINESS-REPORT.md` | Approval recorded |

### 1.2 Database (migration 0042)

| Item | Control |
|---|---|
| Lifecycle (P8-0.2) | Trigger allowing only the §12.4 transitions (`app.maintenance_transition_allowed`): reported → assigned, cancelled; assigned → awaiting approval, in progress, cancelled; awaiting approval → assigned, cancelled; in progress → on hold, completed, cancelled; on hold → in progress, cancelled; completed → in progress (not fixed), closed. Closed and cancelled are final. A request starts as reported, is never deleted, and keeps its reference, property, unit, source, reporter and report time. `completed_at` and `closed_at` are stamped by the database (a supplied time is ignored); reopening clears `completed_at`; leaving hold clears the hold reason |
| Audit trail (P8-0.1) | One `maintenance_status_history` row for every status set, written by a trigger in the same statement, with the acting member (new helper `app.current_membership_id()`) and the hold reason as its note. The runtime role has no INSERT, UPDATE or DELETE on the history; a guard refuses any other writer. Updates (comments) and work logs are not changed once the request is completed; updates are added afterwards, work entries until it is closed or cancelled |
| Closing (P8-0.3) | Check: closed needs `cost_responsibility` and `actual_cost` (0 is the explicit nil) |
| Approval (P8-0.4) | An accepted quote keeps supplier, currency, amount, tax, validity and document; it can only be rejected afterwards and is never deleted; rejected and expired quotes are final. A recorded decision (approved or rejected) needs who and when, is not rewritten, and moves only to a new round (pending), which clears it; the earlier decision stays in the audit log. Work still cannot start while approval is pending (0009) |
| Portal isolation (P8-0.5) | Restrictive contact-keyed policies, as L5: tenants see requests on leases they are a tenant of and those they reported; landlords see requests on units and common areas they own or manage and the quotes of those requests; each sees only updates whose audience includes them, and their own; status history and assignments of visible requests; never work logs, planned maintenance or internal updates. Portal writes: report on their own running lease or their own units (marked as a portal report, in their own name), update a request they see, post an update to their own audience. A portal request without its contact sees nothing (fail closed) |
| Data protection (P8-0.6) | `open_maintenance` erasure blocker (an open request the person reported, or an active assignment to them as supplier), added to the ADR-009 blockers. The erasure blanks the description, access instructions and availability of requests they reported and the updates they wrote, keeps the job's facts, and returns the touched ids so audit and outbox text is erased with them (ADR-007 §8). Column comments carry the free-text guidance (#35) |

### 1.3 API and web

| Item | Change |
|---|---|
| `apps/api/src/privacy/requests.service.ts` | Explanations for `open_maintenance` and for the L5 `portal_access` blocker, which had none and fell back to a generic sentence |
| `apps/web/src/components/privacy/request-record.tsx`, `messages/{en,ar}/privacy.json` | The same two explanations in English and Arabic |
| `apps/api/src/database/schema.ts` | Regenerated: column comments only |

## 2. Requirement checklist

| Item | Result | Evidence |
|---|---|---|
| P8-0.1 History append-only; updates and work logs corrected by new rows once completed | ✅ | Suite 25 §2 |
| P8-0.2 Transitions of §12.4, history in the same statement | ✅ | Suite 25 §1 (every allowed path, refused jumps, reopen) |
| P8-0.3 Closed only with who pays and a cost or nil | ✅ | Suite 25 §3 |
| P8-0.4 Accepted quote and recorded decision frozen | ✅ | Suite 25 §4 |
| P8-0.5 Portal isolation with two tenants, two landlords and a guarantor in one company, and another company | ✅ | Suite 25 §5 |
| P8-0.6 ADR-009 extended; blocker; erasure keeps facts, removes words | ✅ | Suite 25 §6; API test (privacy request blocked, then erased) |
| No feature or screen added | ✅ | No endpoint or route added |

## 3. Review

The migration and tests were re-read adversarially before this report. Findings fixed in P8-0:

| # | Finding | Fix |
|---|---|---|
| 1 | The first draft of the portal visibility function evaluated the tenant and landlord rules once per request row of the company | Rewritten set-based (two indexed queries joined by UNION) |
| 2 | The first draft allowed history inserts under a transaction setting that any session can set | History writes are allowed only from inside the lifecycle trigger (trigger depth), and the runtime role holds no INSERT on the table |
| 3 | "Write" policies on assignments and quotes were `FOR ALL`, which would also have hidden those rows from portal reads | Split into INSERT, UPDATE and DELETE policies |
| 4 | An erasure on a closed or cancelled request was allowed to change any column | The erasure may change only the description, access instructions and availability |
| 5 | The L5 `portal_access` blocker had no explanation of its own on the privacy screen | Explanation added in English and Arabic |
| 6 | CI run 266: three earlier API files failed (property access, properties, workspace). Their shared fixture for the Phase 4 `assigned` scope inserted a work order directly as Assigned, which the new lifecycle refuses | The fixture reports the work order, then assigns it (`34ccf83`); the rule is unchanged, and the three files pass |

## 4. Tests

| Suite | Result |
|---|---|
| SQL, `verify.sh` | **42 migrations, 26 files passed** (local and CI). New: `25_maintenance_controls_p8_0.sql`, 81 assertions |
| API (`test:ci`) | **61 files, 693 tests passed** (CI run 268); coverage 96.32 % statements, 90.4 % branches. New: privacy request blocked by `open_maintenance`, then erased, job kept (`privacy-requests.e2e.test.ts`) |
| API performance | **18 files, 22 tests passed** (performance run 49) |
| Web unit, messages | 22 files, 130 tests passed; **4,407 keys** in English and Arabic (2 new) |
| Browser | **119 tests passed, none flaky** (CI run 268) (no screen changed) |
| Lint and typecheck | API and web clean (9 existing web warnings, none new) |

Local runs of three earlier API files (data protection, portal shares, privacy access report) fail only where they read back object storage or call the virus scanner, which the local stubs do not provide; the erasure steps themselves pass. CI runs them against real services (CI run 268: 693 of 693).

## 5. Security impact

- **No new access.** No endpoint is added. Portal policies only narrow what portal members see and write; staff reads and writes are unchanged.
- **Assignment isolation for technicians** is a staff scope (`assigned`), applied by the API as every staff scope is; the database keeps company isolation for staff. It is built and tested with two technicians in M5 (P80-D12).
- **Row and column:** the database decides which rows a portal member reaches; which columns they see (costs, access instructions, internal fields) is decided by the portal API's responses, as in L5 (P80-D7).

## 6. Compliance impact

- ADR-009 §7: work orders are kept as property records; the person's words are erased; erasure is blocked while their request is open or their supplier work is active.
- No legal or regulatory value is introduced.

## 7. Audit impact

- Status history is now complete by construction: every status set writes a row with the member, in the same statement, and no one else can write or change it.
- Approval rounds: the decision being replaced stays in the audit log of the API action (M2).

## 8. Performance impact

The controls act on the maintenance tables, which hold no rows outside tests. The portal policies of L5 are unchanged; the maintenance policies are evaluated only for queries on maintenance tables. Performance run 49: all API files within budget (portals p95 91 ms, access job 1.4 s), all 39 screens within budget. Performance run 48 on `d2624fe` failed one screen by 1 ms: the contact register's server response took 3.7 s once (ready 4,001 ms against 4,000 ms) while the other 38 screens took 204 to 956 ms; the screen does not touch the maintenance tables, and in run 49 it took 689 ms (earlier runs 385 to 581 ms). One re-run, recorded here

## 9. Decisions taken in P8-0 (approved)

| ID | Decision | Reason |
|---|---|---|
| P80-D1 | **History is written only by the database**, one row per status set, with the acting member; its note is the hold reason when the status is On hold, otherwise empty | P8-0.1; nothing can add, change or remove history |
| P80-D2 | **A request starts as Reported**; "report and assign" is two steps in one API transaction | One starting state; the triage step stays visible in the history |
| P80-D3 | **Work logs**: entries are added until the request is closed or cancelled; an entry is changed or removed only while the request is open | Corrections by new rows after completion (readiness), and the cost at close can still take late materials |
| P80-D4 | **Updates** can be corrected while the request is open; after completion they are added, not changed | As P8-0.1 |
| P80-D5 | **Approval rounds**: an approved or rejected decision moves only back to pending (a new round), which clears it; the earlier decision is kept in the audit log | "Not rewritten except by a new quote" (readiness §4) |
| P80-D6 | **Accepted quotes** can later be rejected (the landlord said no) but never edited, reopened or deleted; rejected and expired quotes are final | P8-0.4 |
| P80-D7 | **Portal policies are row-level**; the portal API decides the columns shown (no costs or access details for tenants), as L5 does for contacts | Row-level security cannot vary columns per capacity |
| P80-D8 | **Portal writes**: a tenant reports on their own running lease; a landlord on units and common areas they own or manage; either may update a request they see (approval, confirmation) and post to their own audience | P8-D10, W8-D7; the API limits which fields change |
| P80-D9 | **`open_maintenance` also covers a supplier person with an active assignment** | A sole trader at work on a job cannot be erased mid-job |
| P80-D10 | **The request title is kept on erasure**; the description, access instructions and availability are erased | The title is the job's short label on the property's history; field guidance (#35) |
| P80-D11 | **Explanation for the L5 `portal_access` blocker** added with `open_maintenance` | It had no wording of its own |
| P80-D12 | **Technician isolation** (`assigned` scope) is built and tested in the API in M5, with two technicians | Staff scopes are API rules in every phase; P8-0 is database controls |

## 10. Risks and open items

| # | Risk | Rating | Owner / when |
|---|---|---|---|
| P80-R1 | A portal member may update any column of a request they see if the API allowed it; the database limits rows and status transitions only | Low | M5: portal endpoints accept only the fields of each action |
| P80-R2 | A request title kept on erasure could contain personal details | Low | Field guidance (#35) |
| P80-R3 | Photo captions are erased only once the photo link exists (W8-S1, M3) | Low | M3 |
| P80-R4 | History notes (staff hold reasons) are not erased | Low | Staff text; field guidance |

Readiness risks R1 and R2 are partly met by P8-0 (portal isolation in the database); their API and penetration-test parts stay open as planned.

## 11. GitHub references

| Item | Reference |
|---|---|
| CI | Run 268 (`dadc13a`): success, all six jobs (SQL 42 migrations, 26 files; API 61 files, 693 tests, 96.32 % / 90.4 %; web 22 files, 130 tests; browser 119 passed; gitleaks; OSV) — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/49143468027. Run 266 (`1563558`): failed, the test fixture of §3 finding 6. Runs 264, 265 and 267: cancelled by later pushes |
| Performance | Run 49 (`1563558`): success, both jobs — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/49142708881. Run 48 (`d2624fe`): API success; web failed one screen by 1 ms (§8) |

## Approval

| Item | Decision | Date |
|---|---|---|
| P8-0 | **Approved** | 13 December 2026 |
| P80-D1 to P80-D12 | **Approved** | 13 December 2026 |
| P80-R1 to P80-R4 | **Reviewed and accepted** | 13 December 2026 |
