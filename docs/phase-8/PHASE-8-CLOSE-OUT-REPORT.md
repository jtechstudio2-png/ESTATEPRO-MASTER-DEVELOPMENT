# Phase 8 · Close-out report: maintenance

| | |
|---|---|
| Date | 17 December 2026 |
| Branch | `phase-8/readiness`, not merged. Final code `bb6718f`; to be merged into `main` through one reviewed pull request after this close-out is approved (readiness §11) |
| Scope | The approved Phase 8 roadmap (readiness report §11): P8-0, P8-W, M1 to M7. Specification MNT-01 to MNT-08, LET-10 and LET-11 (repairs and approvals), the maintenance dashboard and My jobs; readiness decisions P8-D1 to P8-D18 |
| Architecture | One work-order model: Planned maintenance → work orders → the one maintenance workflow, used by staff, technicians, tenants and landlords through the same `maintenance_requests` rows and endpoints, under the same database rules. No parallel maintenance engine |
| Result | **All Phase 8 milestones delivered; M1 to M6, P8-0 and P8-W approved; M7 and this close-out for review.** Items to close in §2, risks carried in §3 |

## 1. Milestones

| Milestone | Delivered | Report | Approval |
|---|---|---|---|
| P8-0 | Work-order controls before any feature: status transitions, portal isolation (contact-keyed), technician `assigned` scope, ADR-009 maintenance extension, data protection (migration 0042, SQL suite 25) | `P8-0-REPORT.md` | **Approved** 13 December 2026 (P80-D1 to P80-D12; P80-R1 to P80-R4 accepted) |
| P8-W | Wireframes and verification for every Phase 8 screen, including the technician job list (#10) | `P8-W-WIREFRAMES.md`, `P8-W-VERIFICATION.md` | **Approved** 13 December 2026 (W8-D1 to W8-D8, W8-S1 to W8-S6; W8-R1 to W8-R5 accepted) |
| M1 | Report, triage, priorities and SLA with working hours, duplicates, settings, unit availability (0043, suite 26) | `M1-REPORT.md` | **Approved** 14 December 2026 (M1-D1 to M1-D10; M1-R1 to M1-R4 accepted) |
| M2 | Assignment and scheduling, supplier insurance, quotes, landlord approval and written decisions (0044, suite 27) | `M2-REPORT.md` | **Approved** 14 December 2026 (M2-D1 to M2-D10; M2-R1 to M2-R4 accepted) |
| M3 | Work, evidence, completion, reopening, close, cost and tenant recharge, unit availability (0045, suite 28) | `M3-REPORT.md` | **Approved** 14 December 2026 (M3-D1 to M3-D12; M3-R1 to M3-R5 accepted) |
| M4 | Planned maintenance, recurrence, the daily planned-maintenance and SLA-breach jobs (0046, suite 29) | `M4-REPORT.md` | **Approved** 15 December 2026 (M4-D1 to M4-D9; M4-R1 to M4-R4 accepted) |
| M5 | Tenant repairs and landlord approvals in the portals, portal photos, technician API (0047, suite 30) | `M5-REPORT.md` | **Approved** 16 December 2026 (M5-D1 to M5-D9; M5-R1 to M5-R4 accepted) |
| M6 | Screens to the approved wireframes: staff, technician, portals, panels | `M6-REPORT.md` | **Approved and closed** 17 December 2026 (M6-D1 to M6-D10; M6-R1 to M6-R6 accepted) |
| M7 | Maintenance dashboard (MD-1) with the 90-day SLA panel, performance at scale, P8-D18, close-out | `M7-REPORT.md` | **For review** (M7-D1 to M7-D9; M7-R1 to M7-R5) |

## 2. Items Phase 8 was to close

| Item | Outcome |
|---|---|
| #10 technician job list wireframe | Wireframed in P8-W (TJ-1 to TJ-3, approved) and built in M6 (approved). **To close** on approval of this report |
| Readiness gate G6 (#10) | Met by P8-W |
| Readiness gate G7, R5 (public holidays and business hours, #23) | Working hours per office built (M1); public holidays stay with #23 and are shown as "not applied" on triage, settings and the SLA panel (P8-D6). Open with #23 |
| Readiness gate G10, R9, P8-D18 (`minimatch` exceptions expiring 31 December 2026) | ESLint moved to `minimatch` 11 and its exception removed; one exception remains for Redocly's `minimatch` 5.1.9 (development tooling). **Extension to 31 March 2027 proposed for approval** (M7-D9) |
| Readiness R1 (contractor access) | `assigned` scope on every maintenance read; access details and the reporter's phone only while assigned, audited (P8-0, M2, M5); two technicians in the tests. Closed for Phase 8; penetration test with #21 |
| Readiness R2 (portal isolation for repairs and approvals) | Contact-keyed policies (P8-0), portal endpoints accept only each action's fields (M5, P80-R1); two tenants and two landlords in the tests. Stays open for #21 before external users |
| Readiness R3 (free text and photos) | Access instructions only to assignees; captions erased per P8-D13; field guidance stays with #35 |
| Readiness R4 (costs not posted to landlord ledgers) | Cost, who pays and the closing event recorded (M3); tenant recharge posted as a lease charge; landlord posting is Phase 9 (M3-R1) |
| Readiness R6 (notifications) | Outbox events written; status visible in the portals and My jobs; delivery Phase 12 (W8-R4, M5-R1) |
| Readiness R7 (supplier insurance) | Recorded end date and document, override audited (M2, M2-R2). By design |
| Phase 7 L5-R3 and Phase 7 readiness R6, R7 (no landlord statements, repair requests or work orders in the portals) | Repairs and approvals **closed**: tenant repairs and landlord approvals in the portals (M5, M6). Landlord statements stay with Phase 9 |
| Earlier milestone risks assigned within Phase 8 | P80-R1 (M5), P80-R3 (M3), M1-R4 (M6; no change was asked for), M3-R5 (M5), M4-R1 (addressed in M7: the SLA panel uses stored times), M5-R3 (M6), M6-R2 (M7: MD-1), M6-R6 (monitored in M7; carried as M7-R4) |

## 3. Open risks carried beyond Phase 8

| # | Risk | Rating | Owner / when |
|---|---|---|---|
| Readiness R8, W7-R5 | Portals and the technician view shown to real users before #6 (identity provider), #21 (penetration test), #28 (hosting) | High (launch) | Local only until those are resolved |
| Readiness R2 | Portal isolation for repairs and approvals verified by tests, not yet by a penetration test | High (launch) | #21 |
| M3-R1, readiness R4 | Landlord, agency, insurance and warranty costs recorded, not posted, until Finance | Medium | Phase 9 |
| W8-R4, M5-R1, M4-R2, readiness R6 | Tenants, landlords and staff are not notified (visits, approvals, portal messages, lapsed schedule suppliers) | Medium | Phase 12 |
| W8-R1 | Suppliers with system access see the reporter's phone while assigned | Medium | By design (W8-D6), audited |
| W8-R2, P80-R2, readiness R3 | Photos and free text can hold personal or sensitive data | Medium | #35 |
| M6-R1, W8-R3 | No offline use for technicians | Medium | P8-D11; revisit after field use |
| M1-R1, M4-R4, M7-R2 | Public holidays not applied to SLA or planned due times | Low | #23 |
| M7-R5 | Redocly's `minimatch` 5.1.9 exception expires 31 December 2026 | Low (fails CI) | M7-D9 before 31 December 2026 |
| M7-R4 (M6-R6) | Lease Maintenance tab 291 KB of script against 300 KB | Low | Watch each phase |
| M2-R1 | Landlords of agreements cannot be erased until retention is set, so their approval reasons stay | Low | #20 |
| P80-R4, M1-R2, M1-R3, M2-R2 to M2-R4, M3-R2 to M3-R4, M4-R3, M5-R2, M5-R4, M6-R3 to M6-R5, M7-R1, M7-R3, W8-R5 | Accepted by design in their milestone reports | Low | As accepted |
| Phase 7 carried risks (L4-R1, L5-R1, L7-R5 and the rest of its §3) | Unchanged by Phase 8 | As in Phase 7 | Their phases |
| Issues labelled `launch-blocker`: #19 (support-access grants), #20 (data residency), #21 (penetration test), #27 (load testing), #28 (infrastructure and observability) | Unchanged by Phase 8 | High / Critical (launch) | Their phases (14 to 16) |
| Other open High or Critical issues needed before external users: #6 (identity provider), #17 (field-encryption keys), #23 (legal and finance reference data, including public holidays), #24 (accessibility verification), #25 (Arabic native review), #26 (audit-log partitions) | Unchanged by Phase 8 | High / Critical | Their phases |

No High or Critical risk was introduced by Phase 8 beyond the launch-track items it was given (readiness §8).

## 3a. Functionality deferred by design

| Item | Where | Source |
|---|---|---|
| Landlord ledger postings of maintenance costs, supplier invoice approval and payment, payouts, statements | Phase 9 Finance | P8-D3; readiness §2.2; M3-R1 |
| Notification delivery (email, SMS, push) to tenants, landlords, technicians and staff; Phase 8 writes outbox events | Phase 12 | Readiness §2.2; W8-R4, M5-R1 |
| Full SLA performance report with drill-down and longer periods (MD-1 shows the last 90 days, not linked) | Phase 11 Reporting | Readiness §2.2; M7-D5 |
| Public holidays in SLA and planned due times | #23 | P8-D6; M1-R1, M4-R4, M7-R2 |
| Offline capture for technicians | Not planned; revisit after field use | P8-D11; M6-R1 |
| Supplier portal or supplier self-service quotes | Not in the specification; suppliers with system access use the Maintenance Staff role | P8-D8 |
| Sensitive-data detection in free text and photos | #35 | Readiness §2.2, R3 |
| Configurable "about to breach" threshold | On request, with Phase 11 | M7-R1 |

## 4. Standards maintained across Phase 8

| Standard | Evidence |
|---|---|
| Tenant isolation | Row-level security on every Phase 8 table, in the catalogue check (CI fails on a tenant table without it); contact-keyed policies for portal members; `assigned` scope for technicians; another company in every milestone's API tests; two companies of readiness size in the performance test |
| ADR-008 | Pipeline protections unchanged |
| ADR-009 | Maintenance extension (P8-0, P8-D13): work-order and cost records kept, personal details erased on request, captions erased with photos linked (M3); blockers tested |
| Audit integrity | Every work-order state change audited in the same transaction; append-only status history; written landlord decisions with evidence; photos and phone views audited |
| Erasure protections | Reporters, assignees, portal members and photo captions covered; landlords of agreements blocked until #20 (M2-R1) |
| Accessibility | axe (WCAG 2.2 AA target, 2.1 A/AA rules) on every Phase 8 staff, technician and portal screen, English and Arabic, 320 px and desktop; keyboard-reachable scrolling tables; 44 px targets on phone actions. Screen-reader and usability pass stays with #24 |
| Right to left and localisation | Every screen swept right to left in Arabic; `<bdi>` for references, names and addresses; times in the property's zone with the zone named; 5,018 message keys in both languages, checked in CI; native review stays with #25 |
| CI | Every milestone reported on green CI and a green full Performance run |
| Performance | API p95 155 ms across 171 maintenance requests at 100,000 work orders per company with two companies (budget 1,000 ms); daily planned-maintenance and SLA-breach jobs within 60 s; every screen ready within 4,000 ms and within 300 KB of script (M7 §8) |
| Earlier work unchanged | Buildora, Praiseflow, Cleanora and Phases 1 to 7 unchanged, apart from the changes each milestone report lists with its reason; their tests pass |

## 5. Code size and tests (Phase 8)

Migrations 0042 to 0047; SQL suites 25 to 30; API end-to-end tests for every Phase 8 endpoint (`m1` to `m7` and the portal and technician suites); one performance file at readiness size (`maintenance.performance.test.ts`); `work-orders.spec.ts` (8 browser tests: staff, dashboard, technician, tenant, landlord, with axe in both languages) and ten maintenance screens in the screen budgets; unit tests for navigation and SLA rules. Figures for the final commit are in the M7 report §4 and §11.

## 6. Merge readiness

| Check | State |
|---|---|
| All milestones approved | M1 to M6, P8-0, P8-W yes; **M7 pending** |
| CI green on the final commit | CI run 300 on `bb6718f`: success, all six jobs — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/50136341918; the report commit re-runs CI |
| Performance green on the final commit | Performance run 65 on `bb6718f`: success, 24 of 24 API tests, every screen within budget — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/50136339167 |
| Open High issues introduced by Phase 8 | None |
| Pull request | Not opened. On approval: one reviewed pull request `phase-8/readiness` → `main` |

## Approval

| Item | Decision | Date |
|---|---|---|
| M7 | Pending | |
| Phase 8 close-out | Pending | |
| Closing #10 | Pending | |
| M7-D9: extend the Redocly `minimatch` exception to 31 March 2027 | Pending | |
| One reviewed pull request `phase-8/readiness` → `main` | Pending | |
