# Phase 8 · P8-W · Wireframe Verification Report

| | |
|---|---|
| Status | **Approved** (product owner, 13 December 2026), together with the [wireframes](./P8-W-WIREFRAMES.md) |
| Scope | Checks the Phase 8 wireframes against the approved readiness report (§2.1, §5 to §7, §9, §10), the seeded permission model (migration 0014), the schema (migrations 0004, 0006, 0008, 0009, 0011, 0042) and the P8-0 controls. Lists the endpoints M1 to M5 must provide, the schema gaps, and the decisions needed before M1 |
| Result | **Ready for approval**, subject to eight decisions (§5). Every in-scope requirement has a screen, including the technician job list (#10). Six small schema gaps, each placed in the milestone that first needs it (§4). No business or legal rule is re-decided |
| Order | The readiness report puts P8-W after the readiness approval, alongside P8-0, and before M1 (§11). The wireframes come before the API, so each screen names the endpoint its milestone builds |

## 1. Requirements coverage

### 1.1 Readiness report §2.1

| ID | Requirement | Screens | Coverage |
|---|---|---|---|
| MNT-01 | Lifecycle with On hold and Cancelled | MR-1, MR-3, MR-4, MR-8 to MR-10, TJ-2 | Full (§12.4, enforced by P8-0) |
| MNT-02 | Reported by tenant, landlord, staff or inspection; category, description, photos, access | MR-2, PT-5, PL-4, X-I4 | Full |
| MNT-03 | Priority with SLA targets per company | MR-4, MR-1 due column, MD-1, ST-3 | Full (P8-D5, P8-D6) |
| MNT-04 | Assignment to staff or supplier | MR-5, SU-1, TJ-1 | Full (P8-D7, P8-D8) |
| MNT-05 | Quotes and landlord approval above the limit | MR-6, MR-7, PL-3 | Full (P8-D9) |
| MNT-06 | Completion evidence: notes, photos, time and materials, invoice | MR-9, TJ-3 | Full (P8-D16; photo link W8-S1) |
| MNT-07 | Cost recharged or absorbed | MR-10, X-L8 | Recorded; tenant recharge to the lease ledger; landlord posting Phase 9 (P8-D3) |
| MNT-08 | Planned and recurring maintenance | PM-1, PM-2 | Full (P8-D12) |
| LET-10 (rest) | Tenant repair requests | PT-5, PT-6, X-PT | Full |
| LET-11 (rest) | Landlord work orders awaiting approval | PL-3, PL-4, X-PL | Full |
| — | Maintenance dashboard (06 §7) | MD-1 | Full; SLA report Phase 11 |
| — | My jobs and job detail (06 §10, 07 §2.6, #10) | TJ-1 to TJ-3 | Full; #10 to close on approval of M6 |
| — | Unit "Under maintenance" with its work order | MR-4, MR-10, X-U2 | Full (P8-D14; link W8-S4) |

### 1.2 Readiness §10 standards and budgets

| Standard | Where |
|---|---|
| WCAG 2.2 AA; axe in English and Arabic at desktop and 320 px | Wireframes §10 (M6 browser suite) |
| English and Arabic; amounts per currency | §11; MR-6, MR-10 |
| Screens within 4,000 ms and 300 KB of script; My jobs on a phone profile | M6 screen performance; TJ-1 is a separate route bundle |
| Rules in the database as well as the API | MR-3, MR-6, MR-10 show the P8-0 refusals as screen states |

## 2. Permission and scope verification

| Check | Result |
|---|---|
| Every action names its seeded permission (0014) | ✅ |
| Triage, assignment and quotes only for `maintenance.assign` (Own, Adm all; PM office) | ✅ MR-4 to MR-6 |
| Closing only for `maintenance.close` (Own, Adm; PM office); recharge also `rent.manage` | ✅ MR-10 |
| Written landlord decisions and insurance overrides only for `maintenance.approve` (Own; PM office); office administrators do not hold it | ✅ MR-5, MR-7 |
| Maintenance staff see only assigned work (`assigned` scope) and only My jobs | ✅ SH-4, TJ-1, TJ-2 |
| Agents create and see their own reports (`own`), nothing else of maintenance | ✅ MR-1, MR-2 (W8-D4) |
| Accountants read every work order and cost (`maintenance.view` all) and change nothing | ✅ |
| Tenants: their leases' and own repairs; no costs, quotes or internal notes | ✅ PT-5, PT-6 (P8-D10, P8-0 policies) |
| Landlords: their properties' repairs, quotes for approval, decisions with MFA; tenant names hidden | ✅ PL-3, PL-4 (W8-D5) |
| Counts and badges from scoped server queries | ✅ SH-4, MD-1 |

## 3. API mapping

### 3.1 Endpoints by milestone

| Milestone | Endpoints |
|---|---|
| M1 | `GET/POST /work-orders`, `GET /work-orders/{id}`, updates, history, triage, cancel; `GET/PUT /settings/maintenance`; `GET/PUT /sla-policies`; `POST /units/{id}/availability` |
| M2 | Assignments (assign, reassign, schedule, insurance override); `GET /suppliers`; quotes (add, accept, reject); approval requests; written decisions |
| M3 | Start, hold, resume, work logs, photos, complete, reopen ("not fixed" from staff), close with cost, responsibility, recharge and unit availability |
| M4 | `GET/POST/PATCH /planned-maintenance`; the daily planned-maintenance job; the SLA breach flag for queues |
| M5 | `/portal/tenant/repairs` (list, report, record, message, confirm); `/portal/landlord/repairs` (list, report, message); `/portal/landlord/approvals` (list, decide); `/me/jobs` (list, record) |
| M7 | `GET /dashboards/maintenance` |

## 4. Schema gaps found

| # | Gap | Needed by | Proposal |
|---|---|---|---|
| W8-S1 | Photos cannot carry a stage (before, after, evidence) or a caption per work order; documents link to a request only (`document_links`) | MR-2, MR-9, TJ-3, PT-5 | M3 migration: `maintenance_request_documents` (request, document, stage, caption), as W7-S1; photos frozen once the request is closed; captions erased under T-D15; portal policies as P8-0 |
| W8-S2 | A landlord's rejection reason and the evidence of a written decision have no columns | MR-7, PL-3 | M2: `approval_reason` and `approval_document_id` on the request, fixed with the decision (P8-0 rule); the reason is erased with the landlord when they wrote it (ADR-009 §7) |
| W8-S3 | A tenant recharge cannot be traced to its work order | MR-10, X-L8 | M3: `rent_charges.maintenance_request_id` (nullable, company-scoped key), set only on a `repair_recharge` charge |
| W8-S4 | "Under maintenance" cannot name its work order | MR-4, X-U2 | M1: `units.availability_request_id`, cleared when the unit is made available |
| W8-S5 | Planned work orders cannot be made idempotent per due date | M4 job | M4: `maintenance_requests.planned_due_on` with a unique index on (company, schedule, due date) |
| W8-S6 | An insurance override has no reason column | MR-5 | M2: `insurance_override_reason` and who overrode it on the assignment (audited) |

No other table is needed. Settings use `company_settings` (keys: working hours per office, emergency categories and guidance, photo-required categories). Supplier insurance uses `documents` of type `insurance` with `expires_on`, linked to the supplier contact (P8-D7). Company SLA overrides use `sla_policies` rows with the company id.

## 5. Decisions needed before M1

| # | Decision | Proposal |
|---|---|---|
| W8-D1 | **Names** | Staff screens say "Work orders" and the API is `/work-orders` (specification API catalogue); the portals say "Repairs"; the tables stay `maintenance_*` |
| W8-D2 | **Navigation and landing** | A Maintenance section (Work orders, Approvals, Planned, Suppliers) with two badges; the maintenance dashboard under Home for PM, Own and Adm; property managers keep the rent dashboard as their landing page (L7-D9); Maintenance Staff land on My jobs and see nothing else |
| W8-D3 | **Phone scope (office staff)** | Read, report, update, hold and resume on a phone; quotes, approvals and closing say "Open on a larger screen" (as W7-D3). Technicians do everything on a phone |
| W8-D4 | **Agent scope** | `own` means work orders the agent reported; agents can add updates to those only |
| W8-D5 | **Tenant names to landlords** | Hidden in the landlord's maintenance views (unit and category only), as Phase 3 06 §11's default; no setting in Phase 8 |
| W8-D6 | **What the assignee sees of the reporter** | Name and the primary phone number, only while the assignment is active; never email, identity or other contact methods (P8-D10) |
| W8-D7 | **Landlords report problems** | In the portal, for units and common areas they own or manage (landlord portal source, P8-0 policy) |
| W8-D8 | **Gaps** | W8-S4 in M1; W8-S2 and W8-S6 in M2; W8-S1 and W8-S3 in M3; W8-S5 in M4 — each before the screens that use it |

## 6. Risks found

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| W8-R1 | Suppliers with system access see a reporter's phone number | Medium | Only while assigned, primary phone only (W8-D6); audit of job views by suppliers (M5) |
| W8-R2 | Photos of a home can show occupants or belongings | Medium | Capture hint; photos kept as evidence with captions erased (T-D15); #35 |
| W8-R3 | Technicians without signal lose an unsaved entry | Low | No offline (P8-D11); each sheet saves on its own; the offline bar says writes are blocked |
| W8-R4 | Tenants and landlords are not notified of visits or approvals until Phase 12 | Medium | Outbox events; status visible in the portals (readiness R6) |
| W8-R5 | Landlords without portal access cannot approve online | Low | MR-7 records a written decision with evidence |

## 7. Verification method

- Every screen traced to a readiness §2.1 item (§1); every action to a seeded permission (§2) and a planned endpoint (§3).
- Every field checked against the schema as of migration 0042; every refusal drawn checked against a P8-0 rule tested in SQL suite 25.
- Approved rules (P8-D1 to P8-D18) drawn as given, not re-decided.
- Accessibility and right-to-left rules checked against ADR-002, Phase 3 04, and the Phase 4 to 7 browser suites.

## 8. Exit criteria for P8-W

1. Wireframes approved, with any changes recorded.
2. Decisions W8-D1 to W8-D8 recorded.
3. Gaps W8-S1 to W8-S6 accepted into their milestones.
4. Risks W8-R1 to W8-R5 reviewed.

Then M1 starts, after approval of the P8-0 report.

## Approval

| Item | Decision | Date |
|---|---|---|
| P8-W wireframes and this verification report | **Approved** | 13 December 2026 |
| W8-D1 to W8-D8 | **Approved** | 13 December 2026 |
| W8-S1 to W8-S6 | **Approved**: W8-S4 in M1; W8-S2, W8-S6 in M2; W8-S1, W8-S3 in M3; W8-S5 in M4 | 13 December 2026 |
| W8-R1 to W8-R5 | **Reviewed and accepted** | 13 December 2026 |
