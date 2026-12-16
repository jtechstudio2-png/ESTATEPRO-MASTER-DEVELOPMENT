# Phase 8 · Milestone report: M5 Portals and technician API

| | |
|---|---|
| Date | 15 December 2026 |
| Branch | `phase-8/readiness`. Commits: `7c009f1` (M4 approvals recorded), `e8e2c58` (migration 0047, SQL suite 30, portal repairs, landlord approvals, portal photos, `/me/jobs`, tests), `4fbc8c1` (upload size test past the signed URL; semver 7.8.6) |
| Approvals | M4 approved with M4-D1 to M4-D9 and risks M4-R1 to M4-R4 (15 December 2026). Earlier: M1 to M3, P8-0, P8-W and the Phase 8 readiness report with P8-D1 to P8-D18 |
| Scope | Readiness report §11, M5 ("Portals: tenant repair requests, landlord approvals; technician API (`assigned` scope)"); verification report §3.1 row M5: `/portal/tenant/repairs` (list, report, record, message, confirm), `/portal/landlord/repairs` (list, report, message), `/portal/landlord/approvals` (list, decide), `/me/jobs` (list, record). Wireframes PT-5, PT-6, PL-3, PL-4, TJ-1, TJ-2 (API only; the screens are M6). W8-R1 mitigation (audit of job views) |
| Architecture | No parallel engine: portal reports, messages, photos, decisions and confirmations act on the same `maintenance_requests` rows, under the same database rules and workflow as staff (P8-0 to M4). Technicians record their work through the existing work-order actions; `/me/jobs` only reads |
| Not in scope | Screens (M6); the maintenance dashboard (M7); notifications of the events (Phase 12); a supplier portal (not specified, P8-D8) |
| Result | **M5 approved (16 December 2026).** Decisions in §9, risks in §10 |

## 1. Deliverables

### 1.1 Database (migration 0047)

| Item | Change |
|---|---|
| Documents a portal contact sees | `app.portal_document_ids()` adds, to what was shared with them (L5): photos of work orders they see, quote documents of work orders they see as landlord, and documents they uploaded |
| Portal uploads (defence in depth) | Restrictive policies for portal members: upload sessions only their own, for a photo of a work order they see; documents only maintenance photos they created (no delete); versions only their own (no change); links only to a work order they see (no change or delete) |
| Landlord decision (P8-D9) | `app.portal_decide_approval(request, decision, reason)`: an active landlord portal member, the landlord of the management agreement in force (the unit's, else the whole property's, on the property's local date), on a work order awaiting approval with the request pending; approved or rejected (a rejection needs a reason); records the decision with `approved_by_membership_id` empty (a staff-recorded written decision names the recorder), moves the work order to `assigned`; a rejection also rejects the accepted quote |
| Tenant confirmation (PT-6) | `maintenance_confirm_guard`: "confirmed fixed" only while the work order is and stays completed, once, and cleared only by reopening (completed → in progress) |
| Names only | `app.portal_maintenance_assignees(ids)` and `app.portal_quote_suppliers(ids)` (landlord capacity): the name of who is assigned or who quoted; supplier contact records stay invisible to portal members |
| Portal visibility at scale | `app.portal_maintenance` (P8-0) rewritten as one indexed branch per way in (reporter, tenant lease, landlord lease, owned unit, common area of an owned property); same result, used by every portal policy on maintenance tables |

### 1.2 API

| Endpoint | Purpose | Permission |
|---|---|---|
| `GET /portal/tenant/repairs/options` | The tenant's running tenancies (active, periodic, notice given), the categories and the emergency guidance (PT-5) | `maintenance.create` |
| `GET /portal/tenant/repairs` | Repairs on their tenancies and those they reported, newest first; `filter[open]`; cursor paging | `maintenance.view` |
| `GET /portal/tenant/repairs/{id}` | Status, timeline, booked visit, assignee's name, tenant-audience updates, photos, confirmation; no costs, quotes, approvals or internal notes (P8-D10) | `maintenance.view` |
| `POST /portal/tenant/repairs` | Report on a running tenancy, with access instructions, availability and permission to enter; enters as `reported`, untriaged, source `tenant_portal` | `maintenance.create` |
| `POST …/{id}/messages` | A message to the agency in the tenant's audience; not on closed or cancelled work | `maintenance.view` |
| `POST …/{id}/confirm` | "It's fixed" (once, on completed work), or "Not fixed" with what is still wrong: reopens the work (P8-D4) | `maintenance.view` |
| `POST …/{id}/photo-uploads`, `…/{uploadId}/confirm` | A JPEG or PNG photo through the documents pipeline (signed upload, size check, scan), linked as evidence with a caption | `maintenance.view` |
| `GET /portal/landlord/repairs/options`, list, record | The landlord's properties (common areas) and units, by ownership or an active agreement; tenant names, access instructions and availability hidden (W8-D5); landlord-audience updates; the final cost and who pays once closed | `maintenance.create` / `maintenance.view` |
| `POST /portal/landlord/repairs`, messages, photos | Report on a property or unit they own or manage (W8-D7; source `landlord_portal`; a let unit's live lease is linked so its tenant sees it); messages in the landlord audience; photos as above | as above |
| `GET /portal/landlord/approvals` | Work orders waiting for this landlord's decision: amount asked, limit, basis (quote or estimate), supplier's name, quote document | `maintenance.approve` |
| `POST /portal/landlord/approvals/{id}` | Approve, or reject with a reason (P8-D9) | `maintenance.approve` |
| `GET /me/jobs` | The member's active assignments (assigned, awaiting approval, in progress, on hold) by booked visit then SLA due time (at most 200), and jobs completed today in the property's day (TJ-1) | `maintenance.view` |
| `GET /me/jobs/{id}` | The job: description, address, access instructions, availability, permission to enter, who to call for access (name and primary phone, only while assigned, W8-D6), internal and tenant updates, photo rule, allowed actions and version; no costs, quotes or approvals (TJ-2) | `maintenance.view` |

All portal endpoints are `@PortalEndpoint`; staff endpoints still refuse portal members. Technicians act with the existing actions (`start`, `hold`, `resume`, `work-logs`, `photos`, `complete`), already limited to their own jobs by the `assigned` scope.

## 2. Requirement checklist

| Item | Source | Result | Evidence |
|---|---|---|---|
| Tenant reports a repair on their tenancy, with access and availability | LET-10, PT-5 | ✅ | API tests "tenant portal" |
| Tenant follows status, visit and updates; no costs, quotes or internal notes | P8-D10, PT-5 | ✅ | API test; SQL suite 30 |
| Tenant confirms or reports "not fixed" | P8-D4, PT-6 | ✅ | SQL suite 30; API test |
| Photos from the portal, scanned before others see them | PT-5, W8-S1 | ✅ | SQL suite 30; API tests "photos" |
| Landlord sees their properties' repairs, tenant names hidden; reports problems | PL-3, W8-D5, W8-D7 | ✅ | API tests "landlord portal" |
| Landlord approves or rejects in the portal, only their own, with MFA | MNT-05, P8-D9, P7-D12 | ✅ | SQL suite 30; API test |
| Technician API: own jobs, access details only while assigned | P8-D8, TJ-1, TJ-2, W8-D6 | ✅ | API tests "technician jobs" (two technicians) |
| Audit of job views showing the reporter's phone | W8-R1 | ✅ | API test |
| Same work orders and workflow; no parallel engine | User instruction; readiness §5 | ✅ | §1; every portal write passes the P8-0 to M4 rules |
| Isolation: other tenants, other landlords, co-owners, another company | P8-0, L5 | ✅ | SQL suite 30; API tests |
| API p95 under 1,000 ms at scale | Readiness §10 | ✅ | §8 |

## 3. Review

Found and fixed while building and testing M5:

| # | Finding | Fix |
|---|---|---|
| 1 | A portal insert with `RETURNING` was refused: the returned row must pass the portal's SELECT policy, which cannot see a row its own statement inserted | The API generates the ids; the policies are unchanged |
| 2 | `app.portal_maintenance` (P8-0) joined its conditions with OR and read every work order of the company on each portal query; with 100,000 work orders the landlord's approvals took 590 ms | One indexed branch per way in, same result (migration 0047 §6): approvals 101 ms, record 73 ms, list 52 ms |
| 3 | Portal members cannot read supplier contact records, so names of assignees and suppliers were not available | Name-only functions; no supplier record reaches the portal |
| 4 | Portal members may not change quotes (P8-0), so a rejection could not reject the accepted quote | The decision is one database function that checks the landlord and records both |
| 5 | Putting the tenant's "not fixed" words in `reopen_reason` (a staff column) would keep them out of erasure | The words are the tenant's update (erased with them, P8-D13); the reopen reason is a fixed text |
| 6 | W8-R1 assigned an audit of job views by suppliers to M5 | Every job view that shows a reporter's phone is audited (`maintenance.job_viewed`); suppliers with system access use the Maintenance Staff role (P8-D8), so this covers them |
| 7 | The new code's branch coverage was 79 % at first | Edge tests (options without places, validation, filters and paging, who reported, closed work, upload checks, estimate basis, co-owner): 91 % |
| 8 | The performance seed gave the technician no running job, so `/me/jobs` was not measured | 300 active assignments given to the technician (the list shows 200) |
| 9 | CI run 290: the wrong-size upload test sent a larger body through the signed URL, which binds the length, so real storage refused it and the size check was never reached (the local storage stub accepted it) | The test writes the object through the storage port, reaching the check in every environment |
| 10 | CI run 290: OSV-Scanner reported semver 7.8.5 (GHSA-rfgr-cjwv-66j6, published after M4), loaded at run time by sharp and by the TypeScript ESLint parser | An override moves both to 7.8.6 (published 2 November 2026), as the existing overrides do; no exception added |

## 4. Tests

| Suite | Result |
|---|---|
| SQL, `verify.sh` | **47 migrations, 31 files passed**. New: suite 30 (30 assertions) |
| API (`test:ci`) | **67 files, 777 tests passed** (CI run 291); coverage 96.21 % statements, 90.22 % branches (thresholds 95 % and 90 %). New: `m5-portal-repairs.e2e.test.ts` (13) |
| API performance | **19 files, 24 tests passed** (performance run 59). Extended: `maintenance.performance.test.ts` (portal reads and `/me/jobs`) |
| Web unit, messages | 22 files, 130 tests; 4,407 keys (no change: M5 adds no screen; web API types regenerated) |
| Browser | **119 tests passed, none flaky** (CI run 291) (no screen changed) |
| Lint and typecheck | API and web clean (9 existing web warnings) |

### 4.1 What the new tests cover

- **SQL suite 30:** documents a tenant, the landlord and another landlord see; portal upload policies (own session, photo type, visible work order, no delete or change); the portal decision (tenant refused, other landlord refused, invalid decision, rejection without reason, approval recorded and the history naming the portal member, no second decision, a rejection rejecting the quote, a direct quote change reaching no row); names only; the tenant's confirmation (completed only, once, cleared only by reopening).
- **API (`m5-portal-repairs.e2e.test.ts`, 13):** the tenant's options, report (untriaged, portal source, audit), list and isolation from the neighbour and another landlord's tenant, staff endpoints refused; tenant-audience updates and the visit without internal notes, costs or quotes, and a message seen by staff; confirming once, "not fixed" reopening with the tenant's words; a real photo upload, pending for others until clean; the landlord's view without tenant names, a common-area report, refusal outside their properties, landlord messages unseen by tenants, the cost once closed; the approvals list, refusals (other landlord, tenant, rejection without reason), approval recorded with the audit, no second decision, a rejection rejecting the quote; `/me/jobs` order, the second technician's isolation, the job with access and phone, updates without landlord notes, done today, gone once closed, the phone view audited; edge paths (§3 #7); another company.

### 4.2 Earlier code changed

| Item | Change | Reason |
|---|---|---|
| `app.portal_document_ids`, `app.portal_maintenance` (L5, P8-0) | Replaced in 0047 (§1.1); results for earlier callers unchanged (portal and landlord-visibility suites pass) | PT-5, PL-4; §3 #2 |
| `DocumentsService` (L1, M2) | Upload opening and recording split into private steps; portal photo upload and confirm added; `maintenance_photo` filed as media | Portal photos through the same pipeline |
| `maintenance-settings.service.ts` (M1) | `emergencyGuidance` exported | Shown in the tenant's options |
| `maintenance.performance.test.ts` | Portal members, a tenancy, the technician's jobs and seven timed reads | §8 |
| `package.json`, `pnpm-lock.yaml` | `semver@7` overridden to 7.8.6 | §3 #10 |

## 5. Security impact

- Portal endpoints reach only work orders the contact sees through `app.portal_maintenance` (row-level security, P8-0); every write is checked again by the database: reports by `portal_contact_insert` (P8-0), uploads by the new restrictive policies, decisions inside `app.portal_decide_approval`.
- A landlord decides only as the landlord of the agreement in force; co-owners and other landlords are refused (403 or 404). Landlord memberships always require MFA (L5 trigger, P7-D12).
- Tenants never see costs, quotes, approvals or internal notes; landlords never see tenant names, access instructions or availability; supplier records never reach the portal (names only).
- Technicians see only their active assignments; the reporter's phone only while assigned, and its showing is audited.
- Isolation: another company reaches none of it (tested).

## 6. Compliance impact

- Personal data added by portal members (report text, access instructions, availability, messages, photo captions, "not fixed" words) are contact-authored maintenance data already covered by ADR-009 as extended in P8-0 (P8-D13): erased on request; photos kept as evidence with captions erased.
- The reporter's phone is shown to an assignee only while assigned, and audited (W8-D6, W8-R1).
- No legal value is introduced: approval limits and categories are the company's.
- Accessibility, RTL and localisation: no screen changes in M5; the 4,407 message keys are unchanged; the screens (M6) carry the axe, RTL and EN/AR checks.

## 7. Audit impact

New audited actions: `maintenance.tenant_confirmed`; `maintenance.job_viewed` (reporter's phone shown). Existing actions recorded from the portal with `portal: true`: `maintenance.reported` (portal source), `maintenance.update_posted`, `maintenance.photo_added`, `maintenance.approved` and `maintenance.rejected` (with the landlord contact), `maintenance.reopened` (`by: tenant`). Outbox events: `maintenance.reported`, `maintenance.update_posted`, `maintenance.tenant_confirmed`, `maintenance.reopened`, `maintenance.approval_recorded`. The status history names the portal member for a portal decision.

## 8. Performance impact

Performance run 59 (`4fbc8c1`), two companies each with 100,000 work orders (20,000 open), 300,000 history rows, 200,000 updates, 500 suppliers, 40,000 quotes, work logs, photos and 2,000 schedules; a landlord with a managed block and a tenant of one of its flats; a technician with 300 active jobs; budget p95 1,000 ms:

| Measure | Result |
|---|---|
| Tenant's repairs; one repair | 39; 46 ms |
| Landlord's repairs; one repair; approvals | 39; 46; 76 ms (before the indexed `app.portal_maintenance`, locally: 280; 414; 590 ms) |
| `/me/jobs` (200 shown); one job | 17; 42 ms |
| Earlier requests (M1 to M4) | at most 187 ms (all work orders, owner) |
| **All 159 requests** | **median 32, p95 119 ms** |
| Daily planned-maintenance job; SLA-breach job | 12.4 s; 2.4 s (budget 60 s) |

The earlier files stayed within budget in the same run: the L5 portals p95 160 ms (they share the portal functions), receipts and arrears p95 607 ms, rent p95 606 ms; web screens within budget.

## 9. Decisions taken in M5 (approved)

| ID | Decision | Reason |
|---|---|---|
| M5-D1 | **Portal reports enter the existing workflow** as `reported` and untriaged, with the portal source and the reporting contact; staff triage, assign and close as for any work order | No parallel engine; readiness §5 |
| M5-D2 | **Where a tenant may report**: their running tenancies (active, periodic, notice given). **A landlord**: properties (common areas) and units they own or manage under an active agreement; a report on a let unit links its live lease so the tenant sees it | P8-D10, W8-D7 |
| M5-D3 | **What the portals show**: tenants see status, timeline, visit, the assignee's name, tenant updates and photos, never costs, quotes, approvals or internal notes; landlords also see landlord updates, decisions and the final cost and who pays once closed, never tenant names, access instructions or availability; the reporter is shown as "you", "tenant", "landlord" or "agency" | P8-D10, W8-D5 |
| M5-D4 | **Messages** from the portal are updates in the member's own audience (tenant or landlord), seen by staff; none on closed or cancelled work | §7.3; P8-D10 |
| M5-D5 | **Landlord decisions in the portal**: only by the landlord of the agreement in force, on work awaiting their approval; a rejection needs a reason and rejects the accepted quote; recorded without a staff recorder (so it is told apart from a written decision staff record), audited with `portal: true`; co-owners not on the agreement see the work but do not decide | P8-D9 |
| M5-D6 | **Tenant confirmation**: "fixed" is recorded once on completed work; "not fixed" needs what is still wrong, posted as the tenant's update, and reopens the work with a fixed reopen reason; when nobody is assigned any more, the tenant is told the agency will contact them | P8-D4, P8-D13 |
| M5-D7 | **Portal photos**: JPEG or PNG through the documents pipeline, as evidence with an optional caption; the uploader sees their own photo at once, others once the scan is clean | PT-5, W8-S1 |
| M5-D8 | **Technician API is read-only**: `/me/jobs` lists active assignments by visit then due time (200 at most) and today's completed jobs; the job shows access details and who to call while assigned, without costs, quotes or approvals; work is recorded through the existing actions | P8-D8, P8-D11, TJ-1, TJ-2 |
| M5-D9 | **Job views showing a reporter's phone are audited**, for every assignee (technicians and suppliers' staff share the Maintenance Staff role) | W8-R1 |

## 10. Risks and open items

| # | Risk | Rating | Owner / when |
|---|---|---|---|
| M5-R1 | Portal messages, reports and decisions reach staff only through the work-order record and queues until notifications exist | Medium | Phase 12 |
| M5-R2 | A tenant's "not fixed" after the assignment has ended (an unusual manual change) cannot reopen the work; the tenant is told the agency will contact them | Low | By design; staff reopen (M3) |
| M5-R3 | `/me/jobs` shows at most 200 active jobs and 50 done today; a technician with more sees the soonest first | Low | By design; review with M6 screens |
| M5-R4 | A photo whose scan never completes stays invisible to everyone but its uploader and staff | Low | Scanner monitoring (L1) |

## 11. GitHub references

| Item | Reference |
|---|---|
| CI | Run 291 (`4fbc8c1`): success, all six jobs (SQL 47 migrations, 31 files; API 67 files, 777 tests, 96.21 % / 90.22 %; web lint, typecheck, messages, unit tests and build; browser 119 passed, none flaky; gitleaks; OSV) — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/49660007217. Run 290 (`e8e2c58`) failed on one API test and OSV (§3 #9, #10) |
| Performance | Run 59 (`4fbc8c1`): success, both jobs, 19 files and 24 tests — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/49660072823. Run 58 measured `e8e2c58` |

## Approval

| Item | Decision | Date |
|---|---|---|
| M5 | **Approved** | 16 December 2026 |
| M5-D1 to M5-D9 | **Approved**, each individually | 16 December 2026 |
| M5-R1 to M5-R4 | **Reviewed and accepted** | 16 December 2026 |
