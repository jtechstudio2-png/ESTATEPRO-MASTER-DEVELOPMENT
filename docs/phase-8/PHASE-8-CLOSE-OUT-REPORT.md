# Phase 8 · Close-out report: maintenance

| | |
|---|---|
| Date | 17 December 2026; approvals recorded 18 December 2026 |
| Branch | `phase-8/readiness`, **merged into `main`** through PR #54: merge commit `06fb486bf82d2a20f1e6e2289f888e4b2abba3e2` (18 December 2026), from head `08b658a`; `main` green after the merge (CI run 308, all six jobs) |
| Scope | The approved Phase 8 roadmap (readiness report §11): P8-0, P8-W, M1 to M7. Specification MNT-01 to MNT-08, LET-10 and LET-11 (repairs and approvals), the maintenance dashboard and My jobs; readiness decisions P8-D1 to P8-D18 |
| Architecture | One work-order model: Planned maintenance → work orders → the one maintenance workflow, used by staff, technicians, tenants and landlords through the same `maintenance_requests` rows and endpoints, under the same database rules. No parallel maintenance engine |
| Result | **All Phase 8 milestones delivered and approved; Phase 8 close-out approved (18 December 2026).** Phase 8 is complete as a development phase. EstatePro is **not production-ready**: the launch blockers in §8 and the independent security, operational and legal reviews in §6 to §8 remain |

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
| M7 | Maintenance dashboard (MD-1) with the 90-day SLA panel, performance at scale, P8-D18 | `M7-REPORT.md` | **Approved** 18 December 2026 (M7-D1 to M7-D8; M7-D9 conditionally; M7-R1 to M7-R4 accepted, M7-R5 temporarily; `at_risk` scope change approved) |

## 2. Completed capabilities

Built, tested and approved in Phase 8, for local development use (see §8 before any real user):

| Capability | Specification | Where |
|---|---|---|
| Work-order life cycle: reported → triaged → assigned → in progress → completed → closed, with awaiting approval, on hold, cancelled and reopen; transitions enforced in the database | MNT-01 | P8-0, M1 to M3 |
| Reporting by staff, tenant (portal), landlord (portal) and from an inspection item; category, description, access, photos (scanned before others see them) | MNT-02 | M1, M3, M5, M6 |
| Priorities with SLA targets per company, working hours per office, the SLA clock in the property's time zone, duplicate detection, the daily SLA-breach job | MNT-03 | M1, M4 |
| Assignment to staff or an insured supplier, override with a reason, visit scheduling; the technician's My jobs with `assigned` scope | MNT-04, #10 | M2, M5, M6 |
| Quotes and landlord approval above the agreement's limit, in the landlord portal or as a written decision with evidence | MNT-05, LET-11 | M2, M5 |
| Completion evidence: notes, time and materials, before and after photos, supplier invoice attached as a document | MNT-06 | M3 |
| Close with actual cost and who pays; tenant recharge posted as a lease charge; unit made available | MNT-07 (recording and tenant recharge only; see §3) | M3 |
| Planned and recurring maintenance raising work orders into the same workflow, with the daily job | MNT-08 | M4 |
| Tenant repairs in the portal: report, follow, confirm or say not fixed | LET-10 | M5, M6 |
| Maintenance dashboard (MD-1): SLA risk, queues, SLA performance for the last 90 days | Design 06 §7 | M7 |
| Maintenance tabs and panels on property, unit, lease, inspection and contact records; maintenance settings | PRP-05, P8-D14 | M1, M6 |

## 3. Deferred capabilities (not built in Phase 8)

| Item | Where | Source |
|---|---|---|
| Landlord ledger postings of maintenance costs, supplier invoice approval and payment, payouts, landlord statements | Phase 9 Finance | P8-D3; readiness §2.2; M3-R1 |
| Notification delivery (email, SMS, push) to tenants, landlords, technicians and staff; Phase 8 only writes outbox events | Phase 12 | Readiness §2.2; W8-R4, M5-R1 |
| Full SLA performance report with drill-down and longer periods (MD-1 shows the last 90 days, not linked) | Phase 11 Reporting | Readiness §2.2; M7-D5 |
| Public holidays in SLA and planned due times | #23 | P8-D6; M1-R1, M4-R4, M7-R2 |
| Offline capture for technicians | Not planned; revisit after field use | P8-D11; M6-R1 |
| Supplier portal or supplier self-service quotes | Not in the specification; suppliers with system access use the Maintenance Staff role | P8-D8 |
| Sensitive-data detection in free text and photos | #35 | Readiness §2.2, R3 |
| Configurable "about to breach" threshold | On request, with Phase 11 | M7-R1 |
| Recurrence beyond weekly, monthly and yearly | Not planned | P8-D12; M4-R3 |

## 4. Resolved defects and closed items

| Item | Resolution |
|---|---|
| #10 technician job list wireframe | Wireframed in P8-W (TJ-1 to TJ-3) and built in M6; browser and axe tests in `work-orders.spec.ts`. **Closed** on approval, 18 December 2026 |
| Readiness gate G6 (#10) | Met by P8-W |
| Readiness gate G10, R9, P8-D18 (`minimatch` exceptions) | ESLint moved to `minimatch` 11 and its exception (GHSA-c859-jr93-m5j4) removed. One exception remains as a temporary acceptance (§6), not a fix |
| Phase 7 L5-R3 and Phase 7 readiness R6, R7 (no repair requests or approvals in the portals) | Repairs and approvals resolved (M5, M6). Landlord statements remain deferred to Phase 9 (§3) |
| Earlier milestone risks assigned within Phase 8 | P80-R1 (M5: portal endpoints accept only each action's fields), P80-R3 (M3: caption erasure with photo links), M3-R5 (reviewed in M5), M4-R1 (M7: the SLA panel uses stored times), M5-R3 (reviewed in M6), M6-R2 (M7: MD-1). M1-R4 was reviewed in M6 with no change asked for. M6-R6 is monitored and carried as M7-R4 |
| Defect found after approval (CI run 301, 17 December 2026) | The Arabic maintenance sweep failed once with axe `aria-prohibited-attr`: loading placeholders were plain `div`s with `aria-busy` and `aria-label`, which a `div` without a role may not carry (WCAG 4.1.2). Intermittent because it only shows when axe runs before data loads. Fixed in `08b658a` by giving all 31 such placeholders in the app `role="status"`; reproduced with axe (violation before, none after); CI runs 306 and 307 on `08b658a` and 308 on `main` green |
| Defects found and fixed in milestone reviews | **62**, each listed with its fix in the "Review" section (§3) of its report: P8-0 (6), M1 (5), M2 (5), M3 (7), M4 (9), M5 (10), M6 (12), M7 (8). Includes CI-found defects (phone-width overflow, Arabic accessible names) and two dependency advisories fixed by upgrade (vite 8.3.8 in M6; ESLint in M7) |

## 5. Accepted risks (not security, legal or launch items)

| # | Risk | Rating | Owner / when |
|---|---|---|---|
| M3-R1, readiness R4 | Landlord, agency, insurance and warranty costs recorded, not posted, until Finance | Medium | Phase 9 |
| W8-R4, M5-R1, M4-R2, readiness R6 | Tenants, landlords and staff are not notified (visits, approvals, portal messages, lapsed schedule suppliers) | Medium | Phase 12 |
| M6-R1, W8-R3 | No offline use for technicians | Medium | P8-D11; revisit after field use |
| M1-R1, M4-R4, M7-R2 | Public holidays not applied to SLA or planned due times | Low | #23 |
| M7-R4 (M6-R6) | Lease Maintenance tab 291 KB of script against 300 KB | Low | Watched on every Performance run |
| M2-R3 | An agreement in another currency always needs approval (no exchange rates) | Low | Multi-currency, with #23 (FX) |
| P80-R4, M1-R2, M1-R3, M2-R2, M2-R4, M3-R2 to M3-R4, M4-R3, M5-R2, M5-R4, M6-R3 to M6-R5, M7-R1, M7-R3, W8-R5, readiness R7 | Accepted by design in their milestone reports | Low | As accepted |
| Phase 7 carried risks (L4-R1, L5-R1, L7-R5 and the rest of its §3) | Unchanged by Phase 8 | As in Phase 7 | Their phases |

## 6. Outstanding security work

| Item | State | Owner / when |
|---|---|---|
| #21 penetration test, including contractor access (readiness R1) and portal isolation for repairs and approvals (readiness R2) | Not done. Isolation is verified by automated tests only (row-level security, contact-keyed and `assigned` scopes, two tenants, two landlords and two technicians in the tests) | Phase 15; before any external user |
| #6 managed identity provider | Not selected; local authentication only | Phase 5 decision; before external users |
| #17 field-encryption key management | Open | Before personal data of real people |
| #19 support-access grants on platform reads | Open (launch-blocker) | Phase 14 |
| #35 sensitive-data detection in free text and photos (readiness R3, W8-R2, P80-R2) | Open; access instructions shown only to assignees, captions erased on request | #35 |
| W8-R1 suppliers with system access see the reporter's phone while assigned | Accepted by design (W8-D6), primary phone only, views audited | Reviewed with #21 |
| #53 dependency-scan exception GHSA-g3hv-75wg-m249 (`minimatch` 5.1.9, development tooling only) | **Temporary risk acceptance until 31 March 2027, not a fix** (M7-D9 conditions; `docs/security/DEPENDENCY-EXCEPTIONS.md`); monthly review; no automatic extension | Repository owner (#53) |

## 7. Outstanding legal reviews

| Item | State | Owner / when |
|---|---|---|
| #23 legal and finance reference data: lease templates, legal rules, tax codes, public holidays, exchange rates | No reviewed values; rules are configuration and shown as not reviewed; SLA and planned dates ignore public holidays (stated on screen) | Per market (Phase 7 and Phase 9 labels) |
| #20 data residency, with the tenancy retention period | Not confirmed for Ghana, Qatar and the UK. Until the retention period is set, past tenants and landlords of agreements cannot be erased, so landlords' approval reasons stay (M2-R1, ADR-009) | Phase 16 (launch-blocker) |

## 8. Production launch blockers

EstatePro must not be offered to external users or described as production-ready until these are resolved and the independent security, operational and legal reviews are complete:

| Item | Label |
|---|---|
| #19 support-access grants, #20 data residency, #21 penetration test, #27 load testing against the NFR targets, #28 infrastructure, delivery pipeline and observability | `launch-blocker` |
| #6 identity provider, #17 field-encryption keys, #23 legal and finance reference data, #24 accessibility verification (screen reader, WCAG 2.2-only criteria, usability), #25 Arabic native review, #26 audit-log partition job | Open High or Critical issues required before external users |
| Readiness R8, W7-R5: portals and the technician view stay local until #6, #21 and #28 are resolved | Phase 7 and Phase 8 risk |

No High or Critical risk was introduced by Phase 8 beyond the launch-track items it was given (readiness §8).

## 9. Standards maintained across Phase 8

| Standard | Evidence |
|---|---|
| Tenant isolation | Row-level security on every Phase 8 table, in the catalogue check (CI fails on a tenant table without it); contact-keyed policies for portal members; `assigned` scope for technicians; another company in every milestone's API tests; two companies of readiness size in the performance test |
| ADR-008 | Pipeline protections unchanged |
| ADR-009 | Maintenance extension (P8-0, P8-D13): work-order and cost records kept, personal details erased on request, captions erased with photos linked (M3); blockers tested |
| Audit integrity | Every work-order state change audited in the same transaction; append-only status history; written landlord decisions with evidence; photos and phone views audited |
| Erasure protections | Reporters, assignees, portal members and photo captions covered; landlords of agreements blocked until #20 (M2-R1) |
| Accessibility | axe (WCAG 2.2 AA target, 2.1 A/AA rules) on every Phase 8 staff, technician and portal screen, English and Arabic, 320 px and desktop; keyboard-reachable scrolling tables; 44 px targets on phone actions. Automated checks only: the screen-reader and usability pass stays with #24 |
| Right to left and localisation | Every screen swept right to left in Arabic; `<bdi>` for references, names and addresses; times in the property's zone with the zone named; 5,018 message keys in both languages, checked in CI; native review stays with #25 |
| CI | Every milestone reported on green CI and a green full Performance run |
| Performance | API p95 155 ms across 171 maintenance requests at 100,000 work orders per company with two companies (budget 1,000 ms); daily planned-maintenance and SLA-breach jobs within 60 s; every screen ready within 4,000 ms and within 300 KB of script (M7 §8). Measured in CI on test data; load testing against the NFR targets is #27 |
| Earlier work unchanged | Buildora, Praiseflow, Cleanora and Phases 1 to 7 unchanged, apart from the changes each milestone report lists with its reason; their tests pass |

## 10. Code size and tests (Phase 8)

Migrations 0042 to 0047; SQL suites 25 to 30; API end-to-end tests for every Phase 8 endpoint (`m1` to `m7` and the portal and technician suites); one performance file at readiness size (`maintenance.performance.test.ts`); `work-orders.spec.ts` (8 browser tests: staff, dashboard, technician, tenant, landlord, with axe in both languages) and ten maintenance screens in the screen budgets; unit tests for navigation and SLA rules. Figures for the final code are in the M7 report §4 and §11.

## 11. Merge readiness

| Check | State |
|---|---|
| All milestones approved | Yes (18 December 2026) |
| CI green | CI run 300 on `bb6718f` (final application code): success, all six jobs — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/50136341918. Later commits change documentation and the scan exception only; the pull request re-runs every check on its head |
| Performance green | Performance run 65 on `bb6718f`: success, 24 of 24 API tests, every screen within budget — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/50136339167 |
| Open High issues introduced by Phase 8 | None |
| Pull request | [#54](https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/pull/54): 12 of 12 checks green on `08b658a`; ruleset conditions met (pull request, six required checks on an up-to-date head, 0 required approvals). CodeRabbit, requested by the owner, skipped the review (159 files over its 100-file limit); it is not a required check. **Merged 18 December 2026** as `06fb486`; `main` green after the merge (CI run 308) — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/50300688194 |

## Approval

| Item | Decision | Date |
|---|---|---|
| M7 | **Approved** (M7-D1 to M7-D8; M7-D9 conditionally; M7-R1 to M7-R4 accepted; M7-R5 accepted temporarily) | 18 December 2026 |
| Exception GHSA-g3hv-75wg-m249 to 31 March 2027 | **Approved with conditions**: temporary risk acceptance, issue #53, monthly review, no automatic extension | 18 December 2026 |
| Phase 8 close-out | **Approved** | 18 December 2026 |
| Closing #10 | **Approved**; closed | 18 December 2026 |
| One reviewed pull request `phase-8/readiness` → `main` | **Authorised**; opened as #54 | 18 December 2026 |
| Merge of PR #54 into `main` | **Approved and merged** (`06fb486`); `main` green after the merge (CI run 308, all six jobs) | 18 December 2026 |
| Phase 9 | Readiness assessment started after the merge and green `main`; no implementation until the Phase 9 readiness report and its decisions are approved | 18 December 2026 |
