# Phase 8 · Milestone report: M3 Work execution, evidence, photos, recharges and completion controls

| | |
|---|---|
| Date | 14 December 2026 |
| Branch | `phase-8/readiness`. Commits: `c79431c` (M2 approvals recorded), `b080f5b` (migration 0045, SQL suite 28, work and completion API, recharge, tests, performance), `989d38d` (history order, contact merges), and this report. CI run 283 (`989d38d`, all six jobs green) and performance run 53 (`989d38d`, both jobs green on its second attempt) |
| Approvals | M2 approved with M2-D1 to M2-D10 and risks M2-R1 to M2-R4 (14 December 2026). Earlier: M1, P8-0, P8-W and the Phase 8 readiness report with P8-D1 to P8-D18 |
| Scope | Readiness report §11, M3 and §5.5: start, hold, resume, work logs, photos, complete with evidence (P8-D16), "not fixed" from staff (P8-D4), close with cost and who pays, the tenant's repair recharge (P8-D3) and the unit made available (P8-D14). Gaps W8-S1 (photos with a stage) and W8-S3 (recharge traced to its work order). Wireframes MR-8 to MR-10, TJ-2, TJ-3 (API only; the screens are M6) |
| Not in scope | Planned maintenance (M4); the tenant's confirmation and "not fixed" from the portal, portal photos, landlord approvals in the portal and the technician's `/me/jobs` API (M5); screens (M6); dashboard (M7); landlord ledger postings and supplier invoice approval (Phase 9, P8-D3) |
| Result | **M3 approved (14 December 2026).** Decisions in §9, risks in §10 |

## 1. Deliverables

### 1.1 Database (migration 0045)

| Item | Change |
|---|---|
| Work starts with someone | A request moves into In progress (start, resume, reopen) only with an active assignment |
| Completion evidence (P8-D16) | `completion_note` (what was done) required to complete; `supplier_invoice_document_id` required when a supplier is assigned, and a document of this work order; both set as the request completes and not edited afterwards |
| "Not fixed" (P8-D4) | `reopen_reason` required on Completed → In progress; the completion and the tenant's confirmation are cleared; the status history note keeps the completion note and the reopen reason |
| Closing (§7.3 step 7) | "No cost" (`none`) closes with an actual cost of 0 |
| Assignments end with the request | Closing completes the active assignment, cancelling cancels it (new status `cancelled`), so a supplier no longer stays "active" on finished work |
| Work logs | `labour_cost` apart from the materials; the materials are a list |
| Photos (W8-S1) | `maintenance_request_documents`: an image of the work order with a stage (before, after, evidence) and a caption; added until closed or cancelled, removed only while open; never edited; portal policies as P8-0 (seen with the request; added by a portal member only on a request they see; never changed or removed by them); document type `maintenance_photo` |
| Recharges (W8-S3) | `rent_charges.maintenance_request_id`: only on a `repair_recharge`, for a closed request the tenant pays, on its lease, in its currency and at most its actual cost; one per request; fixed once set |
| Erasure (ADR-009 §7) | Captions written by the person are blanked; the photos stay as evidence (P8-D13) |
| History order | Each status history row is stamped with the moment of its change, so several changes in one transaction keep their order |
| Contact merges (C-4) | The work order's reporter, deciding landlord, quoting and assigned suppliers and photo authors stay with the contact as recorded (`history`); planned maintenance still follows the kept contact |

### 1.2 API

| Endpoint | Purpose | Permission |
|---|---|---|
| `POST /work-orders/{id}/start` | Assigned → In progress (If-Match): someone assigned and the landlord's approval cleared (M2-D5); a rejection of an earlier, dearer cost is closed as a finished round | `maintenance.update` in scope (assignee or office staff) |
| `POST /work-orders/{id}/hold`, `/resume` | With a reason; the SLA clock keeps running (P8-D5) | as above |
| `GET`/`POST /work-orders/{id}/work-logs` | Time, labour cost and materials (unit prices to 4 decimals, line totals rounded to the currency); the first cost names the work order's currency; recorded on started work until closed | view; add `maintenance.update` in scope |
| `GET`/`POST /work-orders/{id}/photos`, `DELETE …/photos/{documentId}` | A scanned image uploaded to the work order, with stage and caption; removal while open only | view; change `maintenance.update` in scope |
| `POST /work-orders/{id}/complete` | What was done; the "after" photo for categories the company marks (ST-3); the supplier's invoice (type `invoice`) on a supplier's job | `maintenance.update` in scope |
| `POST /work-orders/{id}/reopen` | "Not fixed" with the reason | `maintenance.close` |
| `POST /work-orders/{id}/close` | Actual cost and who pays (landlord, tenant, agency, insurance, warranty, none); a tenant's repair recharge on the lease through the rent charge path (L2), posted today; the unit made available when "Under maintenance" for this work order | `maintenance.close`; recharge `rent.manage`; unit `property.update` |
| `GET /work-orders/{id}` (extended) | Adds the completion note, invoice, reopen reason, tenant confirmation, who pays, actual cost, cost summary (accepted quote, work logged), recharge, photo rule and `canStart`, `canHold`, `canResume`, `canComplete`, `canReopen`, `canClose` | `maintenance.view` |

Every change is audited without free text and emits an outbox event (`maintenance.started`, `.held`, `.resumed`, `.completed`, `.reopened`, `.closed` with the cost, who pays, the recharge and the invoice for Phase 9). The OpenAPI contract adds 9 paths and 11 schemas; `WorkOrderDto` gains 15 response fields. No path, operation, schema or property was removed (checked by script against M2).

Earlier work (Buildora, Praiseflow, Cleanora, Phases 1 to 7, P8-0, M1, M2) is unchanged apart from §4.2.

## 2. Requirement checklist

| Item | Source | Result | Evidence |
|---|---|---|---|
| Start, hold with reason, resume | MR-8, TJ-2 | ✅ | SQL suite 28; API tests "start, hold and resume" |
| Work starts only with someone assigned and the approval cleared | §7.3, P8-D9 | ✅ | SQL suite 28; API tests |
| Labour and materials | MNT-06, TJ-3 | ✅ | SQL suite 28; API tests "work logs" |
| Photos with a stage and caption; kept as evidence | W8-S1, P8-D13 | ✅ | SQL suite 28; API test "photos" |
| Completion: note, "after" photo by category, supplier invoice | P8-D16, MR-9 | ✅ | SQL suite 28; API tests "completion" |
| "Not fixed" reopens with a reason | P8-D4 | ✅ | SQL suite 28; API test |
| Close with cost and who pays; nil is 0 | MNT-07, §7.3 step 7 | ✅ | SQL suites 25, 28; API tests "close" |
| Tenant cost becomes a repair recharge on the lease, only with `rent.manage` | P8-D3, W8-S3 | ✅ | SQL suite 28; API tests |
| Unit "Under maintenance" made available at close, by a person | P8-D14 | ✅ | API test |
| Assignments end with the request | P8-0 audit trail | ✅ | SQL suite 28; API tests |
| Erasure of captions; photos kept | ADR-009 §7 | ✅ | SQL suite 28 |
| Scopes (two technicians, agent, accountant), other company | P8-W §2 | ✅ | API tests |
| API p95 under 1,000 ms at 100,000 work orders, two companies | Readiness §10 | ✅ | §8 |

## 3. Review

The migration, the service and the tests were re-read adversarially before this report. Findings fixed in M3:

| # | Finding | Fix |
|---|---|---|
| 1 | Cancelling a work order (M1) left its assignment active, so a supplier stayed "with open maintenance" and could not be erased | The database ends the active assignment when a request is closed or cancelled (0045) |
| 2 | Under M2-D5 a rejected decision stays on record, but the 0009 check lets work start only with approval "not required" or "approved", so a cheaper quote within the limit could never start | Starting closes the finished round (rejected → pending → not required, the P8-0 path), audited with the earlier decision |
| 3 | The work-log table kept one cost, so labour could not be told from materials | `labour_cost` added; cost = labour + materials |
| 4 | The first draft refused material unit prices finer than the currency (for example 0.333) | Unit prices to 4 decimals; each line total is rounded to the currency |
| 5 | A first draft of a test let either result pass for the office administrator's recharge | Asserts the actual rule: no `rent.manage`, so 403 and nothing closed |
| 6 | CI run 282: status history rows written in one transaction shared its start time and were ordered by an id precise to the millisecond only, so suite 25 saw two rows out of order (it passed locally) | The history trigger stamps each row with the moment of its change (0045) |
| 7 | CI run 282: the new photo author column was not classified for contact merges; checking it showed that merging anyone who reported, decided, quoted or was assigned would have been refused by the P8-0 and M2 rules that keep those references fixed (since P8-0) | Those references are kept as recorded through a merge (`history`), as updates' authors already were; suite 28 merges a supplier with work orders (M3-D12) |

## 4. Tests

| Suite | Result |
|---|---|
| SQL, `verify.sh` | **45 migrations, 29 files passed**. New: suite 28 (35 assertions) |
| API (`test:ci`) | **64 files, 741 tests passed** (CI run 283); coverage 96.09 % statements, 90.02 % branches (thresholds 95 % and 90 %). New: `m3-work-completion.e2e.test.ts` (16) |
| API performance | **19 files, 23 tests passed** (performance run 53). Extended: `maintenance.performance.test.ts` |
| Web unit, messages | 22 files, 130 tests; 4,407 keys (no change: M3 adds no screen) |
| Browser | **119 tests passed, none flaky** (CI run 283) (no screen changed) |
| Lint and typecheck | API and web clean (9 existing web warnings) |

### 4.1 What the new tests cover

- **SQL suite 28:** work starts only with an assignee; a labour cost has its currency, labour and materials apart; photos only of this work order, images only, with a stage and who added them, never edited, kept once completed, none added after closing; completing needs what was done, a supplier's invoice, a document of this work order, not edited afterwards, kept in the history; "not fixed" needs a reason, clears the completion and the tenant's confirmation, kept in the history, recorded only as the request reopens; nil is 0; recharges only for a closed request the tenant pays, on its lease, only as a repair recharge, at most the cost, one per request, fixed; closing completes and cancelling cancels the assignment; a supplier with work orders is merged and the trail keeps them as recorded; erasure blanks the person's captions and keeps the photos and staff captions.
- **API (`m3-work-completion.e2e.test.ts`, 16 tests):** start, hold, resume by the assignee with history, audit and outbox; refusals (status, version, other technician, agent, accountant, unassigned); approval holding the start and a rejected round closed; work logs with computed totals and refusals; photos (stages, captions, non-images, other work orders, removal, kept after completion); completion with the note, the "after" photo rule and the supplier's invoice; "not fixed"; close by the landlord, by the tenant with the recharge on the lease, refusals including no `rent.manage` (nothing closed), making the unit available; cancelling ending the assignment and the supplier erased; another company.

### 4.2 Earlier code changed

| Item | Change | Reason |
|---|---|---|
| `database/tests/25_maintenance_controls_p8_0.sql` (P8-0) | The lifecycle walk assigns before starting and records the completion notes and the reopen reason; the approval test assigns first, so its start is still refused for the pending approval alone | 0045 requires them; the rules the suite tests are unchanged |
| `app.maintenance_requests_history` (M1) | The note also keeps the completion note and the reopen reason | §1.1 |
| `app.erase_contact_maintenance` (M2) | Also blanks photo captions | ADR-009 §7 |
| `maintenance_assignments` status (0009) | Adds `cancelled` | §1.1 |
| `contact_reference_columns` (C1, 0022) | Four maintenance columns from `repoint` to `history`; the photo author added as `history` | §3 #7 |
| `ChargesService.create` (L2) | An optional work-order link for the recharge; the rent API is unchanged | P8-D3, W8-S3 |
| `maintenance.performance.test.ts` (M1, M2) | Extended with M3 data and requests | §8 |

## 5. Security impact

- **New endpoints** are staff endpoints; portal members are refused by the existing guard. Each checks the `maintenance.*` scope on the work order: technicians act only on their own jobs; reopening and closing need `maintenance.close`.
- **Money:** a recharge needs `rent.manage` on the lease and is refused (with nothing closed) without it; the database checks the lease, the currency and that it is at most the cost; a posted recharge is corrected by the rent adjustment path, not edited.
- **Evidence:** photos, the invoice and the completion note cannot be edited; photos cannot be removed once the work is completed.
- **Isolation:** another company reaches no work log, photo or action (tested); portal policies on photos as P8-0.

## 6. Compliance impact

- ADR-009 §7: the captions a person wrote are erased with them; photos stay as evidence (P8-D13). Staff text (completion notes, reopen and hold reasons, work-log notes) is not personal data of a contact and is kept.
- No legal value is introduced: costs, responsibility and recharges are entered by staff.

## 7. Audit impact

New audited actions: `maintenance.started`, `.held`, `.resumed`, `.work_logged`, `.photo_added`, `.photo_removed`, `.completed`, `.reopened`, `.closed`; the recharge is audited as `rent_charge.created` with its work order. Outbox events: `maintenance.started`, `.held`, `.resumed`, `.completed`, `.reopened`, `.closed`, and `rent_charge.posted` for the recharge.

## 8. Performance impact

Performance run 53 (`989d38d`), two companies each with 100,000 work orders (20,000 open), 300,000 history rows, 200,000 updates, 500 suppliers, 40,000 quotes, about 82,000 work logs and 4,000 photos; budget p95 1,000 ms. The run's first attempt stopped before any test ran (the runner could not reach packages.microsoft.com, exit 127); it was re-run once and passed. Local run: p95 178 ms.

| Request | Slowest (ms) |
|---|---|
| M1 and M2 requests (lists, queues, search, record, suppliers, quotes, approval, writes) | at most 147 (all work orders, owner) |
| A job's work logs; its photos; the record with the M3 fields | 8; 8; 29 |
| Start, hold, resume | 27, 23, 23 |
| Record work; add a photo | 11; 13 |
| Complete; reopen | 28; 31 |
| Close with the tenant's recharge | 40 |
| **All 129 requests** | **median 23, p95 120** |

The earlier files stayed within budget in the same run (receipts and arrears p95 505 ms with the rent dashboard at most 803 ms); web screens all within budget.

## 9. Decisions taken in M3 (approved)

| ID | Decision | Reason |
|---|---|---|
| M3-D1 | **Work starts only with someone assigned** (start, resume and reopen), enforced in the database | §7.3 step 4; P8-D8 |
| M3-D2 | **Starting needs the landlord's approval cleared** (M2-D5); when the current cost needs none and an earlier, dearer cost was rejected, starting closes that round (rejected → pending → not required), with the decision in the audit log | P8-D9; the 0009 start check; P8-0 rounds |
| M3-D3 | **Who records work**: holders of `maintenance.update` in scope (the assignee, office staff) start, hold, resume, log work, add photos and complete; reopening and closing need `maintenance.close` | MR-8 to MR-10; P8-D8 |
| M3-D4 | **Completion evidence**: what was done (always); an "after" photo for categories the company marks; the supplier's invoice (document type `invoice`) for a supplier's job; set as it completes, then fixed | P8-D16 |
| M3-D5 | **"Not fixed" from staff** reopens a completed job with a reason, clearing the completion and the tenant's confirmation; the reason is kept in the history; the tenant's own "not fixed" is M5 | P8-D4 |
| M3-D6 | **Work logs** record time, a labour cost and materials (unit prices to 4 decimals, totals rounded to the currency); the first cost sets the work order's currency; corrections are further entries (P8-0) | MNT-06 |
| M3-D7 | **Photos** are scanned images uploaded to the work order with a stage and caption; added until closed, removed only while open, never edited | W8-S1, P8-D13 |
| M3-D8 | **Close**: the actual cost (0 with "no cost") and who pays; the actual cost is entered by staff with the accepted quote and logged work shown, not computed | §7.3 step 7; MR-10 |
| M3-D9 | **The tenant's share** becomes one repair recharge on the work order's lease, posted on the closing day through the rent charge path, at most the actual cost, only with `rent.manage`; without it nothing is closed | P8-D3, W8-S3 |
| M3-D10 | **The unit** "Under maintenance" for this work order is made available at close only when the closer asks (and holds `property.update`); otherwise it stays as it is | P8-D14 |
| M3-D11 | **Assignments end with the request**: completed at close, cancelled at cancel, in the database | Audit trail; erasure of suppliers |
| M3-D12 | **Contact merges keep a work order's contacts as recorded**: the reporter, the deciding landlord, quoting and assigned suppliers and photo authors stay with the contact they were (`history`), as updates' authors do; planned maintenance follows the kept contact | P8-0 and M2 keep them fixed; wireframe C-4; ADR-009 blockers already follow merged contacts |

## 10. Risks and open items

| # | Risk | Rating | Owner / when |
|---|---|---|---|
| M3-R1 | Landlord, agency, insurance and warranty costs are recorded but not posted until Finance (Phase 9); the closing event carries what Phase 9 needs | Medium | P8-D3, readiness R4 |
| M3-R2 | The actual cost is entered by staff and not checked against the quote or the work logged | Low | By design (M3-D8); both are shown |
| M3-R3 | Photos are checked as images by their declared type and the virus scan, not by their content | Low | As the documents pipeline (W7-A1) |
| M3-R4 | A recharge on a lease whose agreement is let-only or suspended is refused by the rent rules (L2), so the tenant's share must then be handled outside the system | Low | By design (the agency does not collect that rent) |
| M3-R5 | After a merge, requests the merged contact reported are not "reported by" the kept contact, so the kept contact's portal (M5) shows them only through their lease or property | Low | M3-D12; reviewed with the portal in M5 |

## 11. GitHub references

| Item | Reference |
|---|---|
| CI | Run 283 (`989d38d`): success, all six jobs (SQL 45 migrations, 29 files; API 64 files, 741 tests, 96.09 % / 90.02 %; web lint, typecheck, messages, unit tests and build; browser 119 passed, none flaky; gitleaks; OSV) — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/49231422325. Run 282 (`b080f5b`) failed on the two findings §3 #6 and #7, fixed in `989d38d` |
| Performance | Run 53 (`989d38d`): success on attempt 2, both jobs, 19 files and 23 tests — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/49231420097. Attempt 1 failed at setup (package mirror 403) before any test; run 52 (`b080f5b`) also passed |

## Approval

| Item | Decision | Date |
|---|---|---|
| M3 | **Approved** | 14 December 2026 |
| M3-D1 to M3-D12 | **Approved**, each individually | 14 December 2026 |
| M3-R1 to M3-R5 | **Reviewed and accepted** | 14 December 2026 |
