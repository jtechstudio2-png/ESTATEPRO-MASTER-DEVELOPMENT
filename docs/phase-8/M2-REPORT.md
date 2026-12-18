# Phase 8 · Milestone report: M2 Assignment, quotes, supplier insurance and landlord approval

| | |
|---|---|
| Date | 14 December 2026 |
| Branch | `phase-8/readiness`. Commits: `3a8c6b3` (M1 approvals recorded), `0ebbd2b` (migration 0044, SQL suite 27, dispatch API, documents of work orders and suppliers, tests), `8f9308d` (insurance filter fix, performance seed), `73e8379` (report draft), and this report. CI run 278 (`73e8379`, all six jobs green) and performance run 51 (`8f9308d`, both jobs green) |
| Approvals | M1 approved with M1-D1 to M1-D10 and risks M1-R1 to M1-R4 (14 December 2026). Earlier: P8-0, P8-W and the Phase 8 readiness report with P8-D1 to P8-D18 |
| Scope | Readiness report §11, M2: assignment to staff and suppliers, visits, supplier insurance (P8-D7, gap W8-S6), quotes, landlord approval by the management agreement's limit (P8-D9) with the staff-recorded written decision and its evidence (gap W8-S2), the technician's assigned scope (P8-D8). Wireframes MR-5 to MR-7, SU-1 (API only; the screens are M6) |
| Not in scope | Starting, recording and completing work, close and cost (M3); planned maintenance (M4); the landlord deciding in the portal, portal reports and the technician API (M5); screens (M6); dashboard (M7) |
| Result | **M2 approved (14 December 2026).** Decisions in §9, risks in §10 |

## 1. Deliverables

### 1.1 Database (migration 0044)

| Item | Change |
|---|---|
| Assignment trail | A new assignment is active and only on a triaged request that is not completed, closed or cancelled. Active ⇔ no end time; ending (completed, reassigned, declined) stamps the end; an ended assignment never changes; assignee, assigner, time and override are fixed; assignments are never deleted. One active assignment per request (0009) |
| Insurance override (W8-S6) | `insurance_override_reason` and `insurance_override_by` (a member), both or neither, only on a supplier assignment |
| Amount asked (P8-D9) | `approval_amount` and `approval_currency_code`: the amount (tax included) the landlord is asked about, set as a round opens, fixed through the decision, cleared only when no approval is needed |
| Written decision (W8-S2) | `approval_reason` (required to reject) and `approval_document_id` (a document of this work order); fixed while the decision stands, cleared by a new round |
| Documents | Upload sessions accept work orders and contacts; document types `quote` and `approval_evidence` |
| Erasure (ADR-009 §7) | The maintenance step of erasure also blanks the landlord's approval reason (`[Erased]`) and reports `maintenance_approvals`; the decision, who, when and the evidence link stay. The P8-0 request guard lets an erasure change that column only |

The P8-0 rules are unchanged: a recorded decision is not rewritten and a new round goes back to pending (P8-0 approval transitions); work does not start while approval is pending or after a rejection.

### 1.2 API

| Endpoint | Purpose | Permission |
|---|---|---|
| `GET /work-orders/{id}/assignments` | The trail, oldest first: assignee (member or supplier), status, visit, who assigned, end, insurance override | `maintenance.view` |
| `POST /work-orders/{id}/assignments` | Assign or reassign (If-Match): exactly one of a member who does maintenance work for the property's office, or a supplier; an uninsured supplier needs a reason and `maintenance.approve`; optional visit. Reported becomes Assigned; the first assignment is the first response | `maintenance.assign` |
| `POST /work-orders/{id}/schedule` | Book or move the visit of the active assignment | `maintenance.assign`, or the assignee |
| `GET /suppliers` | Suppliers (active supplier relationship) with insurance status (valid, expiring within 30 days, expired, missing), open jobs and last assignment; search by name; filter by insurance; cursor pages | `maintenance.view` (not technicians) |
| `POST /suppliers/{id}/insurance` | Record when the insurance in a clean insurance document of the supplier ends | `maintenance.assign` |
| `GET`/`POST /work-orders/{id}/quotes` | Quotes with amount, tax, total, validity, document; add a quote from a supplier before the work starts | view; add `maintenance.assign` |
| `POST /work-orders/{id}/quotes/{q}/accept`, `/reject` | Accept one quote (not expired; one accepted at a time; its total becomes the estimate); reject with a reason added to its notes | `maintenance.assign` |
| `POST /work-orders/{id}/approval-requests` | Ask the landlord (If-Match): the accepted quote, else an estimate given here; refused when not required or already covered. Awaiting approval, pending | `maintenance.assign` |
| `POST /work-orders/{id}/approval` | Record the landlord's written decision with its evidence (If-Match); a rejection needs a reason and rejects the accepted quote; back to Assigned | `maintenance.approve` |
| `GET /work-orders/{id}/documents`, `GET /suppliers/{id}/documents` | Documents in scope | `document.view` |
| `POST /documents/uploads` (Phase 7, extended) | Entity types `maintenance_request` and `contact` (suppliers, insurance documents only) | `document.upload` |
| `GET /work-orders/{id}` (M1, extended) | Adds `estimate`, `approval` (rule, reason, amount, limit, agreement, landlord, amount asked, cleared, decision, evidence), `activeAssignment`, `canAssign`, `canRecordDecision` | `maintenance.view` |

The OpenAPI contract adds 11 paths and 14 schemas; `WorkOrderDto` gains five response fields and the upload body two entity types. No path, operation, schema or property was removed (checked by script against M1).

Earlier work (Buildora, Praiseflow, Cleanora, Phases 1 to 7, P8-0, M1) is unchanged apart from §4.2.

## 2. Requirement checklist

| Item | Source | Result | Evidence |
|---|---|---|---|
| Assign to staff or a supplier; one active; reassignment keeps the trail | MNT-04, MR-5 | ✅ | SQL suite 27; API tests "assignment" |
| Only members who do maintenance work for the office; not suspended, not other offices, not other companies | MR-5, P8-W §2 | ✅ | API tests |
| Supplier insurance on file; uninsured needs a reason and an approver | P8-D7, W8-S6, SU-1 | ✅ | SQL suite 27; API tests "suppliers and insurance" |
| Insurance counts only when clean, current and on the supplier | P8-D7 | ✅ | API test |
| Visits booked by those who assign or the assignee | MR-5 | ✅ | API tests |
| Technicians see only their own jobs; reassignment moves them | P8-D8 | ✅ | API test with two technicians |
| Quotes; one accepted; expired refused; none once work starts | MNT-05, MR-6 | ✅ | API tests "quotes" |
| Landlord approval above the agreement's limit; never without an agreement; always without a limit or in another currency | P8-D9, MR-6 | ✅ | API test "the rule" |
| An approval covers the amount asked and no more | P8-D9 | ✅ | SQL suite 27; API test |
| Written decision by staff with evidence; rejection needs a reason | W8-S2, MR-7 | ✅ | SQL suite 27; API tests |
| Documents of work orders and suppliers | MR-6, SU-1 | ✅ | SQL suite 27; API tests |
| Erasure of the landlord's reason; decision kept | ADR-009 §7 | ✅ | SQL suite 27; API test (retention) |
| Isolation | P8-W §2 | ✅ | API test "another company" |
| API p95 under 1,000 ms at 100,000 work orders, two companies | Readiness §10 | ✅ | §8 |

## 3. Review

The migration, the service and the tests were re-read adversarially before this report. Findings fixed in M2:

| # | Finding | Fix |
|---|---|---|
| 1 | The first draft reset a decided approval to "not required" when a new quote was accepted; P8-0 allows a decision only to move to a new round (pending), so this was refused by the database | Decisions stay on record; a round records the amount asked (0044), and an approval covers that amount and no more (M2-D5) |
| 2 | Without the amount asked, swapping an approved quote for a dearer one would have kept the approval | As 1: the approval no longer clears a dearer cost (tested) |
| 3 | A staff report without `reportedBy` (M1) failed with 500 instead of 422 | The field is required by validation (`@IsDefined`) |
| 4 | The "expiring" and "valid" insurance filters failed (date plus an untyped parameter); the first tests covered only "expired" and "missing" | Typed; the tests cover every filter |
| 5 | The API response class order made the work-order schema read the approval class before it was defined | Reordered |

## 4. Tests

| Suite | Result |
|---|---|
| SQL, `verify.sh` | **44 migrations, 28 files passed**. New: suite 27 (29 assertions). Suites 25 and 26 unchanged and passing |
| API (`test:ci`) | **63 files, 725 tests passed** (CI run 278); coverage 96.11 % statements, 90.08 % branches (thresholds 95 % and 90 %). New: `m2-dispatch.e2e.test.ts` (22) |
| API performance | **19 files, 23 tests passed** (performance run 51). Extended: `maintenance.performance.test.ts` |
| Web unit, messages | 22 files, 130 tests; 4,407 keys (no change: M2 adds no screen) |
| Browser | **119 tests passed, none flaky** (CI run 278) (no screen changed) |
| Lint and typecheck | API and web clean (9 existing web warnings) |

### 4.1 What the new tests cover

- **SQL suite 27:** assignment only once triaged and active; the override only for suppliers and with its approver; one active; the visit rescheduled; the assignee, override and trail fixed; ending stamps the time; ended assignments never change and are not deleted; without a round no amount is kept; the amount pair; the amount fixed in a round and in the decision; a rejection needs a reason; the evidence is a document of this work order; a decision only from pending; the reason kept; no work after a rejection; a new round clears the details and asks about its own amount; uploads to work orders and suppliers; the document types; erasure blanks the reason and keeps the decision.
- **API (`m2-dispatch.e2e.test.ts`, 22 tests):** assignment with history, first response, audit and outbox; reassignment and the trail; refusals (untriaged, stale version, both or neither, agent, suspended, other office, cancelled, roles); two technicians and scheduling; another office; insured, uninsured and lapsed suppliers with and without the override and the approver; insurance that does not count; the supplier list with every insurance filter and pages; recording insurance; quotes, accepting and rejecting, refusals; the approval rule in every case; asking, recording an approval and a rejection, new rounds, the amount covered, the estimate; uploads and document lists by scope; another company; erasure and retention.

### 4.2 Earlier code changed

| Item | Change | Reason |
|---|---|---|
| `ReportWorkOrderBody.reportedBy` (M1) | Required by validation | A missing value gave 500 (§3 #3) |
| `app.maintenance_requests_guard` (P8-0) | Re-created with `approval_reason` among the words an erasure may blank | ADR-009 §7; nothing else changes |
| `app.erase_contact_maintenance` (P8-0) | Also blanks the approval reason | As above |
| Documents (Phase 7) | Two entity types, two document types, two list routes | Additive |
| `maintenance.performance.test.ts` (M1) | Extended with M2 data and requests | §8 |

## 5. Security impact

- **New endpoints** are staff endpoints: portal members are refused by the existing guard. Each checks the member's `maintenance.*` scope on the work order; overriding insurance and recording decisions need `maintenance.approve` in scope.
- **Suppliers** are listed to office staff, not technicians; their documents are visible to those staff only; only contacts with an active supplier relationship take uploads through this route, and only insurance documents.
- **Evidence** must be a clean document of the same work order (database and API).
- **Isolation:** another company reaches no assignment, quote, supplier or document; another company's supplier or member cannot be assigned (tested).

## 6. Compliance impact

- ADR-009 §7: the landlord's approval reason is erased with them; the decision stays. While a jurisdiction has no tenancy retention period (#20), a landlord of an agreement is kept with the tenancy records and is not erased (tested; the database test shows the blanking once erasure is allowed).
- No legal value is introduced: the approval limit is the agreement's; insurance validity is the document's own end date.

## 7. Audit impact

New audited actions: `maintenance.assigned`, `.reassigned`, `.visit_scheduled`, `.quote_added`, `.quote_accepted`, `.quote_rejected`, `.approval_requested`, `.approved`, `.rejected`, `supplier.insurance_recorded` (the override is flagged in the metadata; reasons stay in their tables). Outbox events: `maintenance.assigned`, `.visit_scheduled`, `.quote_accepted`, `.approval_requested`, `.approval_recorded`.

## 8. Performance impact

Performance run 51 (`8f9308d`); local run p95 175 ms.

Two companies each with 100,000 work orders (20,000 open), 300,000 history rows, 200,000 updates, 500 suppliers (400 with insurance on file), about 19,000 completed and 1,400 active supplier assignments, 40,000 quotes and 1,000 management agreements; budget p95 1,000 ms:

| Request | Slowest (ms) |
|---|---|
| M1 requests (lists, queues, search, record, updates, history, settings, report, triage, update, cancel) | at most 130 (all work orders, owner) |
| Supplier list, next page, insurance filter, search | 15, 12, 19, 14 |
| A job's quotes; its assignments; the record with the approval state | 12; 11; 37 |
| Assign; reassign to an insured supplier | 23; 22 |
| Add a quote; accept it | 15; 13 |
| Ask the landlord; record the written decision | 45; 25 |
| **All 99 requests** | **median 19, p95 109** |

The earlier files stayed within budget in the same run (rent p95 409 ms, receipts and arrears 420 ms with the rent dashboard at most 757 ms, lettings 99 ms); web screens all within budget.

## 9. Decisions taken in M2 (approved)

| ID | Decision | Reason |
|---|---|---|
| M2-D1 | **One active assignment; reassigning ends the earlier one** ("reassigned") in the same change; the trail is never edited or deleted; the same assignee is refused (change the visit instead) | MR-5; P8-0 history |
| M2-D2 | **Who can be assigned**: an active staff member whose role holds `maintenance.update` for the property's office (or all offices), or a contact with an active supplier relationship | MR-5; P8-D8 |
| M2-D3 | **Insurance is valid** when the latest clean, current insurance document linked to the supplier ends on or after today in the property's time zone; "expiring" within 30 days still counts. Otherwise the assignment needs a reason and `maintenance.approve`, recorded with the approver | P8-D7, W8-S6 |
| M2-D4 | **Quotes** are taken and accepted only before work starts (Reported or Assigned); one accepted at a time; an expired quote is not accepted; its total (with tax) becomes the estimate | MR-6 |
| M2-D5 | **The landlord approves an amount**: a round records the amount asked (the accepted quote, else an estimate), fixed to the decision; the approval covers that amount and no more, so a dearer quote needs a new round; decisions stay on record (P8-0) | P8-D9; money integrity |
| M2-D6 | **The approval rule** from the work order's management agreement (the unit's own, else the whole property's; a common-area job uses only a whole-property agreement): none → not required (the agency decides); no limit → always; above the limit → required; another currency → required; no cost yet → not required until there is one | P8-D9 |
| M2-D7 | **Staff record a written decision** (`maintenance.approve`) with the evidence uploaded to the work order; the landlord named is the agreement's; a rejection needs the landlord's reason and rejects the accepted quote; the portal decision is M5 | W8-S2, MR-7 |
| M2-D8 | **Visits** are booked or moved by those who assign or by the active assignee | MR-5 |
| M2-D9 | **Suppliers** are company-wide: listed to staff with an office, own or all scope, not technicians; insurance documents are uploaded to the supplier contact, and only insurance documents through this route | SU-1 |
| M2-D10 | **The first assignment is the first response** (when none was recorded) and moves Reported to Assigned | P8-D5 |

## 10. Risks and open items

| # | Risk | Rating | Owner / when |
|---|---|---|---|
| M2-R1 | A landlord of an agreement cannot be erased until the jurisdiction's tenancy retention period is set (#20), so their approval reasons stay meanwhile | Low | ADR-009 by design; #20 |
| M2-R2 | Insurance status relies on the end date staff record from the document; it is not read from the file | Low | By design; the date is audited |
| M2-R3 | An agreement in another currency always needs approval (no exchange rates in Phase 8) | Low | By design; revisit with multi-currency |
| M2-R4 | Approvals recorded before M2 (none through the API) have no amount and do not clear the work; staff ask again | Low | By design (safe side) |

## 11. GitHub references

| Item | Reference |
|---|---|
| CI | Run 278 (`73e8379`, the report draft over the M2 code): success, all six jobs (SQL 44 migrations, 28 files; API 63 files, 725 tests, 96.11 % / 90.08 %; web lint, typecheck, messages, unit tests and build; browser 119 passed, none flaky; gitleaks; OSV) — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/49220460335. Runs 276 and 277 cancelled by later pushes |
| Performance | Run 51 (`8f9308d`): success, both jobs, 19 files and 23 tests — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/49220257278 |

## Approval

| Item | Decision | Date |
|---|---|---|
| M2 | **Approved** | 14 December 2026 |
| M2-D1 to M2-D10 | **Approved**, each individually | 14 December 2026 |
| M2-R1 to M2-R4 | **Reviewed and accepted** | 14 December 2026 |
