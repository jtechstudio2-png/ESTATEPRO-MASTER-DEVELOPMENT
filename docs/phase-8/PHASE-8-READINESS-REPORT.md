# Phase 8 Readiness Report (Maintenance)

| | |
|---|---|
| Date | 12 December 2026 |
| Branch | `phase-8/readiness`, from `main` at `1afe6eb` (PR #52, Phase 7) |
| Scope | Readiness for Phase 8: maintenance requests (work orders), triage and SLAs, assignment to staff and suppliers, quotes and landlord approval, completion evidence and cost, planned maintenance, tenant repair requests and landlord approvals in the portals, the technician job list and the maintenance dashboard (specification MNT-01 to MNT-08, §7.3, §12.4; Phase 3 designs 02, 03 D, 06 §7 and §10, 07 §2.6) |
| **Recommendation** | **GO for Phase 8 once the decisions in §9 (P8-D1 to P8-D18) are approved**, starting with P8-0 (database controls and data protection for maintenance records). No work-order feature is built before P8-0 is approved. No screen is built before the P8-W wireframes are approved |
| **Approval** | **Approved** by the product owner on 13 December 2026, with P8-D1 to P8-D18 and risks R1 to R9 (see Approval at the end) |
| Code | None. This report changes no code; Phase 8 implementation has not started |

## Contents

1. [Gate status](#1-gate-status)
2. [Phase 8 scope](#2-phase-8-scope)
3. [What exists today](#3-what-exists-today)
4. [P8-0 scope: controls before any work-order feature](#4-p8-0-scope-controls-before-any-work-order-feature)
5. [Workflows](#5-workflows)
6. [Portals and the technician view](#6-portals-and-the-technician-view)
7. [Rules and reference data without reviewed values](#7-rules-and-reference-data-without-reviewed-values)
8. [Open risks](#8-open-risks)
9. [Required decisions (P8-D1 to P8-D18)](#9-required-decisions-p8-d1-to-p8-d18)
10. [Standards](#10-standards)
11. [Proposed milestone order](#11-proposed-milestone-order)

## 1. Gate status

| # | Gate | Status | Evidence |
|---|---|---|---|
| G1 | Phase 7 merged to `main` through a reviewed pull request, CI green | ✅ Met | PR #52 merged as `1afe6eb` (12 December 2026); `main` green after the merge in CI run 259, all six jobs (12 December 2026) |
| G2 | Phase 7 approved as complete | ✅ Met | Phase 7 close-out approved 12 December 2026 (`docs/phase-7/PHASE-7-CLOSE-OUT-REPORT.md`) |
| G3 | Phase 7 issues closed | ✅ Met | #1, #2, #3, #9, #12, #13, #22 closed on approval, 12 December 2026 |
| G4 | Existing maintenance schema reviewed against the specification | ✅ Met | §3: migration 0009 covers MNT-01 to MNT-08; gaps in §3.3 and §4 |
| G5 | Lettings records Phase 8 depends on | ✅ Met | Leases, lease parties, management agreements with `expense_approval_limit`, units with `availability`, contact-keyed portal policies (L5), the documents upload and scan pipeline (W7-A1) and photo links (W7-S1) |
| G6 | Technician job list wireframe (#10) | ❌ Not yet | Proposed as P8-W after this report is approved (§11) |
| G7 | Reference data: public holidays and business hours (#23) | ❌ Not met | No reviewed public holidays; no working-hours setting. Phase 8 can proceed under P8-D6 (§7); SLA reports for business-hours priorities stay approximate until #23 |
| G8 | Launch-track items keep their accepted status for local development | ✅ Met | #6, #21, #28 unchanged; tenant and landlord portal features stay local (W7-R5) |
| G9 | `phase-7-complete` tag | ✅ Met | Created on `1afe6eb` by the repository owner (12 December 2026) |
| G10 | Dependency-scan exceptions | ⚠ Due | The two `minimatch` exceptions (L5-R8) expire on 31 December 2026, during Phase 8: upgrade or a reviewed extension before then (P8-D18) |

## 2. Phase 8 scope

### 2.1 In scope (specification §5.6)

| ID | Requirement | Phase 8 |
|---|---|---|
| MNT-01 | Work order lifecycle: Reported → Triaged/Assigned → In Progress → Completed → Closed; plus On Hold and Cancelled | ✅ with Awaiting approval (§12.4) |
| MNT-02 | Reported by tenant (portal), staff, or inspection; category, description, photos, access arrangements | ✅ (landlord-reported too, `landlord_portal`) |
| MNT-03 | Priority with SLA targets, configured per company | ✅ (P8-D5, P8-D6) |
| MNT-04 | Assignment to in-house staff or an external supplier contact | ✅ (P8-D7, P8-D8) |
| MNT-05 | Quotes and landlord approval when cost exceeds the management agreement's limit | ✅ (P8-D9) |
| MNT-06 | Completion evidence: notes, photos, time and materials, supplier invoice | ✅ supplier invoice attached as a document; its approval and payment with Phase 9 (P8-D3) |
| MNT-07 | Cost recharged to the landlord ledger or absorbed, as configured | ✅ cost and responsibility recorded; tenant recharge as a lease charge; **landlord ledger posting with Phase 9** (P8-D3) |
| MNT-08 | Planned and recurring maintenance (S) | ✅ (P8-D12) |
| LET-10 (rest) | Tenant portal: repair requests | ✅ (P7-D15) |
| LET-11 (rest) | Landlord portal: work orders awaiting approval | ✅ (P7-D15) |
| — | Maintenance dashboard (design 06 §7) and My jobs (06 §10, 07 §2.6, #10) | ✅ |
| — | Property and unit records: Maintenance tab; unit "Under maintenance" (PRP-05) linked to open work | ✅ (P8-D14) |

### 2.2 Not in scope

| Item | Where |
|---|---|
| Landlord ledger postings, supplier invoice approval and payment, payouts, statements | Phase 9 Finance (P8-D3), as P7-D2 |
| Notification delivery (email, SMS, push) | Phase 12; Phase 8 writes outbox events (as S1-R2, L2-R4) |
| Supplier portal or supplier self-service quotes | Not in the specification; suppliers with system access use the Maintenance Staff role (P8-D8) |
| Offline capture on phones | W-D6 (no offline); confirmed for Phase 8 (P8-D11) |
| SLA performance report | Phase 11 Reporting (design 06 §7 click-through); the dashboard panel shows the last 90 days |
| Sensitive-data detection in free text | #35 |

## 3. What exists today

### 3.1 Database (Phase 2, migration 0009, untouched since)

| Table | Purpose | State |
|---|---|---|
| `sla_policies` | Priority, rank, response and resolution minutes, business-hours flag; platform defaults (emergency, urgent, routine, planned) with company overrides | Complete for MNT-03; business hours have no calendar (§3.3) |
| `maintenance_requests` | Reference, property, unit, lease, source, reporter, category, priority, status, SLA due times, access, cost responsibility, estimate and actual cost, approval status, duplicate link, planned link | Mostly complete for MNT-01, -02, -05, -07; lifecycle and closing rules partly enforced by checks only (§4) |
| `maintenance_assignments` | Staff member or supplier contact, schedule; one active assignment per request | Complete for MNT-04 |
| `maintenance_status_history` | Status changes with who and when | **Not protected**: updatable and deletable (§4) |
| `maintenance_updates` | Comments with an audience (internal, tenant, landlord, all parties) | Complete; no edit rule (§4) |
| `maintenance_quotes` | Supplier quotes with document; one accepted per request | Complete for MNT-05; amounts not frozen once accepted (§4) |
| `maintenance_work_logs` | Labour, materials, cost | Complete for MNT-06 |
| `planned_maintenance` | Recurrence rule (RFC 5545), next due date, lead time | Complete for MNT-08; no rule engine (P8-D12) |
| `finance_transactions`, `supplier_invoices` (0010) | Link to a request | Phase 9 |
| `documents` (0011) | Entity type `maintenance_request` already allowed | Photos and invoices through the W7-A1 pipeline |
| `reference_sequences` | `work_order` → `WO` | Seeded per company |
| Picklist `maintenance_category` | 12 categories | Seeded |
| `units.availability` | `under_maintenance` blocks viewings (S1) and new lets | In use |

All are tenant tables under row-level security. Their permissions are seeded: `maintenance.view`, `.create`, `.update`, `.assign`, `.approve`, `.close`. Roles: owner and office administrator (all but approve for the administrator), property manager (all, office), agent (view, create; own), accountant (view), maintenance staff (view, update; **assigned**), landlord (view, create, approve; linked), tenant (view, create; linked).

### 3.2 API and web

No maintenance module exists. Phase 8 builds on:
- the `assigned` scope, already resolved for properties through active maintenance assignments (`property-access.ts`);
- the lettings records (leases, parties, management agreements, approval limits) and the portal resolver and contact-keyed policies (L5);
- the documents upload, scan and photo-link patterns (W7-A1, W7-S1);
- the worker with batching, lock renewal and per-local-day jobs (#42, L7-D8);
- the shared screens, mobile patterns (X-1 to X-3, T-1), navigation and badges (SH-3), the dashboard harness (RD-1) and the performance harness.

### 3.3 Gaps

| Gap | Resolution |
|---|---|
| Status history and updates can be edited or deleted | P8-0 (append-only guards) |
| Lifecycle transitions not enforced in the database (any status to any status) | P8-0 (transition guard, §12.4) |
| "Cannot close without cost recorded or marked nil" (§7.3 step 7) only partly checked | P8-0 |
| Accepted quote and approval can change after approval | P8-0 (frozen once accepted or approved) |
| Maintenance records not covered by erasure (reporter, access instructions, availability, free text, photos) | P8-0: ADR-009 extended to maintenance records (P8-D13) |
| Portal reads of maintenance tables have no contact-keyed policies | P8-0, as L5 (P8-D10) |
| No supplier insurance record ("supplier insurance must be valid", §7.3 step 3) | M2 (P8-D7) |
| No working hours for business-hours SLAs | M1 setting (P8-D6) |
| No recurrence engine | M4 (P8-D12) |

## 4. P8-0 scope: controls before any work-order feature

Each item is a database control, so it holds whatever the API does, with a test reproducing the risk.

| # | Item | Control | Test |
|---|---|---|---|
| P8-0.1 | Audit integrity of the work-order trail | `maintenance_status_history` append-only (no update or delete for application roles); `maintenance_updates` and `maintenance_work_logs` corrected by new rows, not edits, once the request is completed | Update and delete refused for every application role |
| P8-0.2 | Lifecycle | Trigger enforcing the transitions of §12.4 (including Completed → In progress on "not fixed", and Cancelled only from open states); every change writes a history row in the same statement | Each allowed and refused transition |
| P8-0.3 | Closing | Closed only with `cost_responsibility` and either an actual cost or an explicit nil; completed before closed | The §7.3 control |
| P8-0.4 | Approval integrity | Once a quote is accepted, its amount, tax and currency are frozen; once approval is `approved` or `rejected`, it is not changed except by a new quote; work cannot start while approval is pending (existing check) | Edits refused |
| P8-0.5 | Portal isolation | Contact-keyed policies for maintenance tables: tenants see requests on their own leases or reported by them, landlords requests on their own properties, and only updates whose audience includes them; internal notes never | Two tenants and two landlords in one company |
| P8-0.6 | Data protection | ADR-009 extended (P8-D13): work orders are property records, kept; reporter personal details, access instructions, tenant availability and contact-authored free text erased on request; photos kept as evidence with captions erased (as L4-R3); erasure blocked while the person's request is open | As ADR-009 suites |

P8-0 changes no screen and adds no feature. It ends with a milestone report and your approval, as P7-0 did.

## 5. Workflows

### 5.1 Report (§7.3 steps 1–2, MNT-02)

- **Sources:** tenant portal, landlord portal, staff (phone, email, walk-in), inspection item (L4: "Create work order" from a failed item), planned maintenance.
- **Fields:** property and unit (and the live lease, found automatically), category, title, description, photos, access instructions, tenant availability, permission to enter.
- **Emergency categories:** the company sets which categories are emergencies and the guidance text shown; no safety advice is invented (P8-D15).
- **Duplicates:** open requests on the same unit and category are shown at triage; a duplicate is cancelled with a link (`duplicate_of_id`).

### 5.2 Triage and SLA (MNT-03)

- Triage sets priority; the SLA due times are computed from the priority's policy at that moment and stored (`response_due_at`, `resolution_due_at`), so a later policy change does not move existing jobs.
- The response clock stops at the first response (assignment or a tenant-visible update); resolution at completion. On hold pauses neither (§7.3 does not define pause rules; P8-D5), and the hold reason is shown.
- Business-hours priorities use the office's working hours and company holidays (P8-D6).

### 5.3 Assign and schedule (MNT-04)

- In-house: a member with the Maintenance Staff role (assigned scope) or any member with `maintenance.update`.
- Supplier: a contact with the supplier relationship; insurance must be on file and unexpired, or an override with a reason by someone with `maintenance.approve` (P8-D7).
- One active assignment at a time (existing index); reassignment ends the previous one. Visits are scheduled in the property's time zone.

### 5.4 Quote and approval (MNT-05)

- Quotes are recorded per supplier (amount, tax, validity, document). One is accepted.
- **Landlord approval** is needed when the accepted quote, or the estimate without a quote, exceeds the management agreement's `expense_approval_limit` (P8-D9). The landlord approves or rejects in the portal (MFA, as P7-D12) or staff record a landlord's written approval with the document.
- Rejected: the job goes back to triage for another quote, or is cancelled.
- Above the limit, work cannot start without approval (existing check, P8-0.4).

### 5.5 Work, completion and close (MNT-06, MNT-07, §12.4)

- Technician: start, hold with reason, notes and photos, labour and materials, complete with evidence (P8-D16).
- Tenant confirmation is optional; "not fixed" reopens the job (Completed → In progress).
- Close: property manager confirms cost responsibility and actual cost (or nil). Landlord cost is recorded for Phase 9 posting; tenant cost becomes a `repair_recharge` charge on the lease through the existing charge path (L2), only with `rent.manage` (P8-D3).
- The unit's "Under maintenance" flag, if set at triage, is offered for clearing at close (P8-D14).

### 5.6 Planned maintenance (MNT-08)

- A schedule per property or unit with a recurrence (P8-D12), a lead time and an optional supplier.
- A daily job per local day (L7-D8) creates the work order `lead_time_days` before each due date, idempotently per schedule and due date, then advances `next_due_on`.

## 6. Portals and the technician view

### 6.1 Tenant portal (LET-10 rest)

- **Report a problem** from the tenant home or lease, for units on their live leases (and read-only leases for 12 months after the end, view only).
- **Shows:** their requests, status, scheduled visit, updates whose audience includes tenants; confirm fixed or report not fixed.
- **Never:** internal notes, costs, quotes, supplier details beyond the name given for access, other tenants' requests.

### 6.2 Landlord portal (LET-11 rest)

- **Approvals:** requests awaiting their approval with the quote and its document; approve or reject with a reason (MFA).
- **Shows:** requests on their own properties with status, cost once closed (Phase 9 statements show the posting), and updates for landlords.

### 6.3 Technician view (#10)

- **My jobs:** active assignments ordered by scheduled time, then SLA due time (06 §10); job detail with access instructions, contact for access, photos, history; start, hold, add photos, record work, complete (07 §2.6).
- **Scope:** only assigned work and what it needs (`assigned` scope); access instructions shown only while assigned.
- Mobile-first responsive web, camera through the browser, no offline storage (P8-D11).

### 6.4 Isolation and exposure

- Tested with two tenants, two landlords and two technicians in one company, and another company.
- Portal features stay local until #6, #21 and #28 (W7-R5).

## 7. Rules and reference data without reviewed values

As P7-D3: nothing legal or regulatory is invented.
- **SLA targets:** the Phase 2 platform defaults (emergency 2 h / 24 h; urgent 24 h / 72 h; routine 72 h / 14 days, business hours; planned 7 / 30 days, business hours) are operational defaults, not legal values; companies change them (P8-D5).
- **Business hours:** office working hours are a new company setting; company holidays are used; public holidays only where reviewed values exist (#23). Until then the screen says public holidays are not applied (P8-D6).
- **Emergency guidance:** company-entered text only (P8-D15).
- **Landlord approval limits:** from the management agreement as entered (L1).

## 8. Open risks

| # | Risk | Rating | Mitigation |
|---|---|---|---|
| R1 | Contractor access: a technician or supplier user seeing other jobs or tenant data | High | `assigned` scope on every maintenance read; access details only while assigned; tests with two technicians (P8-0.5, P8-D8) |
| R2 | Portal isolation for repair requests and approvals | High | Contact-keyed policies (P8-0.5) as L5; penetration test #21 before external users |
| R3 | Free text and photos holding personal or sensitive data (descriptions, access codes, photos of occupants) | Medium | Field guidance (#35); access instructions shown only to assignees; erasure per P8-D13 |
| R4 | Costs recorded in Phase 8 but posted to landlord ledgers only in Phase 9 | Medium | P8-D3; closed jobs with landlord cost listed for Phase 9; stated on the landlord portal |
| R5 | SLA business hours without reviewed public holidays | Low | P8-D6; shown on screen; #23 |
| R6 | Notifications (tenant, landlord, technician) not delivered until Phase 12 | Medium | Outbox events; the portals and My jobs show the current state; Phase 12 |
| R7 | Supplier insurance checked from a recorded document and date, not verified with the insurer | Low | P8-D7; override audited |
| R8 | Launch-track items #6, #20, #21, #23, #24, #25, #28 | High (launch) | Unchanged; portal features stay local |
| R9 | `minimatch` exceptions expire 31 December 2026 (L5-R8) | Low | P8-D18 |

## 9. Required decisions (P8-D1 to P8-D18)

| # | Decision | Recommendation |
|---|---|---|
| P8-D1 | **Phase 8 scope** | MNT-01 to MNT-08, LET-10 and LET-11 remainders, the maintenance dashboard and My jobs, as §2.1; the items in §2.2 excluded |
| P8-D2 | **P8-0 first** | The controls of §4 before any work-order feature |
| P8-D3 | **Costs** | Phase 8 records quotes, actual cost, cost responsibility and the supplier invoice document. Tenant cost becomes a `repair_recharge` lease charge (L2 path, `rent.manage`). Landlord ledger postings, supplier invoice approval and payment are Phase 9 |
| P8-D4 | **Lifecycle** | §12.4 as drawn, with Completed → In progress on "not fixed"; Closed and Cancelled are final (a new request links to the old) |
| P8-D5 | **SLA** | Due times computed at triage from the priority's policy and stored; response stops at the first assignment or tenant-visible update; On hold does not pause the clock; the Phase 2 defaults kept as editable operational defaults |
| P8-D6 | **Business hours** | New office working-hours setting; company holidays applied; public holidays only from reviewed values (#23); a company with no working hours set runs business-hours priorities on the clock, and the screen says so |
| P8-D7 | **Supplier insurance** | Recorded on the supplier contact as a document of type insurance with an expiry date; assignment refused without a valid one unless overridden with a reason by `maintenance.approve` (audited) |
| P8-D8 | **Supplier and technician access** | No supplier portal. In-house technicians and suppliers who need the system are members with the Maintenance Staff role (`assigned` scope); other suppliers are handled by staff |
| P8-D9 | **Landlord approval** | Required when the accepted quote, else the estimate, exceeds the agreement's `expense_approval_limit`; no limit set means approval is required for every quoted job; no management agreement means no landlord route (the agency decides). Landlords approve in the portal or staff record written approval with the document |
| P8-D10 | **Portal visibility** | Tenants: requests on their leases or reported by them, tenant-audience updates, no costs or internal notes; landlords: requests on their properties, approvals, landlord-audience updates, cost once closed; contact-keyed policies as defence in depth |
| P8-D11 | **Technician view** | Mobile-first responsive web, camera through the browser, no offline storage (W-D6) |
| P8-D12 | **Planned maintenance** | Recurrence limited to a documented subset of RFC 5545 (weekly, monthly or yearly with an interval), evaluated in the property's time zone; a daily local-day job creates the work order `lead_time_days` ahead, idempotently; no new dependency |
| P8-D13 | **Maintenance records protection** | ADR-009 extended: work orders kept as property records; reporter details, access instructions, availability and contact-authored text erased on request; photos kept as evidence with captions erased; erasure blocked while the person has an open request |
| P8-D14 | **Unit "Under maintenance"** | Set by a person at triage when the unit cannot be let or viewed, linked to the request; cleared by a person, offered at close; never automatic |
| P8-D15 | **Emergency categories** | Company-configured list and guidance text; nothing invented |
| P8-D16 | **Completion evidence** | At least a note; photos required for categories the company marks as needing them; the supplier invoice as a document when a supplier did the work |
| P8-D17 | **Milestone order** | As §11, with P8-0 and P8-W first |
| P8-D18 | **Dependency-scan exceptions (L5-R8)** | Before 31 December 2026: upgrade ESLint and Redocly if they support `minimatch` 11, else a reviewed extension of the exception, for your approval |

## 10. Standards

The standards of Phases 4 to 7 continue unchanged:
- **Tenant isolation:** row-level security, cross-company tests, contact isolation for portals, and assignment isolation for technicians.
- **Data protection:** ADR-008, ADR-009 and its extension (P8-D13).
- **Audit:** every state change audited in the same transaction; append-only work-order history.
- **Erasure:** protections as above.
- **Accessibility, RTL, localisation:** axe in English and Arabic at 320 px and desktop; messages in both languages; the technician view tested at 320 px.
- **CI:** green CI and the full performance suite before each milestone report.
- **Performance budgets:**

| Measure | Budget |
|---|---|
| API p95 | Under 1,000 ms at 100,000 work orders (20,000 open), 300,000 status history rows and 200,000 updates, with two companies of that size |
| Daily planned-maintenance and SLA jobs | Under 60 s for the largest test company |
| Web screens | Data shown within 4,000 ms with at most 300 KB of script; My jobs within the same budget on a mid-range phone profile |

**Money:** decimal strings with currency (ADR-003), never summed across currencies; every amount check in the database as well as the API.

## 11. Proposed milestone order

| Milestone | Content | Depends on |
|---|---|---|
| P8-0 | Work-order controls and data protection (§4) | Approval of this report |
| P8-W | Wireframes and verification for the Phase 8 screens: requests list and record, triage, quotes and approval, close-out, maintenance dashboard, My jobs and job detail (#10), tenant "report a problem" and request status, landlord approvals, planned maintenance, settings | Approval of this report (can run alongside P8-0) |
| M1 | Requests: report, triage, priorities and SLA, duplicates, settings (categories, emergencies, working hours) | P8-0 |
| M2 | Assignment and scheduling, supplier insurance, quotes and landlord approval | M1 |
| M3 | Work, evidence, completion, reopening, close, cost and recharge, unit availability | M2 |
| M4 | Planned maintenance and the daily jobs | M3 |
| M5 | Portals: tenant repair requests, landlord approvals; technician API (`assigned` scope) | M3 |
| M6 | Screens to the approved wireframes | P8-W, M1 to M5 |
| M7 | Maintenance dashboard, performance at scale, close-out | M6 |

Each milestone ends with its report in the standard format and your approval before the next begins. The Phase 8 branch is merged to `main` through one reviewed pull request after Phase 8 close-out.

## Approval

| Item | Decision | Date |
|---|---|---|
| Phase 8 readiness report | **Approved** | 13 December 2026 |
| P8-D1 to P8-D18 | **Approved** | 13 December 2026 |
| Risks R1 to R9 | **Reviewed and accepted** | 13 December 2026 |
| Next | P8-0 (maintenance database controls, status transitions, portal isolation, ADR-009 maintenance extension, data protection), then P8-W (wireframes and verification), then M1 to M7 in the approved order; P8-0 and P8-W reported for approval before M1 | 13 December 2026 |
