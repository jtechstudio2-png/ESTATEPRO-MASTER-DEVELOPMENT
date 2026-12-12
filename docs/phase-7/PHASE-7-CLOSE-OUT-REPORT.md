# Phase 7 · Close-out report: lettings, rent and portals

| | |
|---|---|
| Date | 9 December 2026 |
| Branch | `phase-7/readiness`, **merged into `main`** through PR #52: merge commit `1afe6ebb8d7063412fab30629e08b0ab3d022cfc` (12 December 2026); tag `phase-7-complete` on that commit (pending: to be pushed by the repository owner) |
| Scope | The approved Phase 7 roadmap (readiness report §11): P7-0, P7-W, L1 to L7. Specification LET-01 to LET-11; readiness decisions P7-D1 to P7-D16 |
| Result | **All Phase 7 milestones delivered and approved; Phase 7 close-out approved (12 December 2026).** Items to close in §2, risks carried in §3 |

## 1. Milestones

| Milestone | Delivered | Report | Approval |
|---|---|---|---|
| P7-0 | Money integrity (#1, #2, #3, #13, #22): posted charges frozen with adjustments, payment amounts and statuses guarded by allocations, issued statement lines frozen, the database test gaps; ADR-009 tenancy records protection | `P7-0-REPORT.md` | **Approved** 22 November 2026 (P70-D1 to P70-D9, ADR-009; R1 to R6 accepted) |
| P7-W | Wireframes and verification for the Phase 7 screens, including the landlord portal home (#9) | `P7-W-WIREFRAMES.md`, `P7-W-VERIFICATION.md` | **Approved** 22 November 2026 (W7-D1 to W7-D8, W7-A1, W7-A2, W7-S1; W7-R1 to W7-R5 accepted) |
| L1 | Management agreements and leases: life cycle, parties, letting deal to lease, activation, listing `rented`; documents upload (W7-A1) | `L1-REPORT.md` | **Approved** 23 November 2026 (L1-D1 to L1-D9; L1-R1 to L1-R4 accepted) |
| L2 | Rent schedule and charges, adjustments, rent reviews, daily job | `L2-REPORT.md` | **Approved** 23 November 2026 (L2-D1 to L2-D12; L2-R1 to L2-R4 accepted) |
| L3 | Receipts, bank-file import, allocation, bounced cheques, arrears, payment plans, arrears workflow | `L3-REPORT.md` | **Approved** 23 November 2026 (L3-D1 to L3-D14; L3-R1 to L3-R4 accepted) |
| L4 | Deposits, inspections with item photos (W7-S1), notice, ending, closing, renewal | `L4-REPORT.md` | **Approved** 8 December 2026 (L4-D1 to L4-D15; L4-R1 to L4-R6 accepted) |
| L5 | Tenant and landlord portals: resolver, contact-keyed row-level security, invitations, portal API, payment instructions (W7-A2) (#12) | `L5-REPORT.md` | **Approved** 9 December 2026 (L5-D1 to L5-D17; L5-R1 to L5-R8 accepted) |
| L6 | Screens to the approved wireframes, portal screens, printable reports and receipts | `L6-REPORT.md` | **Approved** 9 December 2026 (L6-D1 to L6-D18; L6-R1 to L6-R7 accepted) |
| L7 | Rent dashboard (RD-1), lettings close-out, performance at scale | `L7-REPORT.md` | **Approved** 12 December 2026 (L7-D1 to L7-D13; L7-R1 to L7-R5 accepted) |

## 2. Items Phase 7 was to close

| Item | Outcome |
|---|---|
| #1 posted rent charges can be edited | Fixed in P7-0 (approved): frozen once posted; corrections by adjustment, waiver or cancellation. **To close** on approval |
| #2 payment amount can be reduced after allocation | Fixed in P7-0 (approved). **To close** on approval |
| #3 void, bounce or refund while allocated | Guard in P7-0, API action in L3 (P70-D2, approved). **To close** on approval |
| #13 issued statement lines can be changed | Freeze in P7-0 (approved); statements themselves are Phase 9. **To close** on approval |
| #22 database test gaps | SQL suites 17 and 18 in P7-0 (approved): deposits, concurrent allocations, sequences, statement arithmetic and freeze, the row-level-security catalogue check. **To close** on approval |
| #12 linked visibility resolver for portal memberships | L5 (approved): tenant and landlord resolver, contact-keyed row-level security, tested with two tenants and two landlords in one company. **To close** on approval; the penetration test of the portals stays with #21 |
| #9 landlord portal home wireframe | P7-W (approved) and built in L6 (PL-1). **To close** on approval |
| Readiness R2 (money integrity before rent features) | Closed by P7-0 |
| Readiness R3 (portal isolation) | Built and tested in L5 and L6; stays open for #21 before external users |
| Readiness R5 (rent schedule volume) | Measured: daily job within 60 s at 20,000 leases and 500,000 charges (L2), per local day (L7) |
| Phase 6 S3-R4, readiness R4 (letting deals stop at "terms agreed") | Closed: letting deal to lease (L1), "Create draft lease" (L6-D17) |
| Phase 6 S4-R3 (landlords not invited or onboarded) | Built: portal invitations and acceptance (L5, L6); delivery of the emails is Phase 12 (L5-R1) |
| Risks assigned to L7 | All closed: L2-R1, L2-R3, L3-R1, L3-R2, L3-R3, L4-R5, L4-R6, L5-R4, L6-R3 (L7 report §10). Earlier: P7-0 R1, W7-R1, L1-R4 (L3), L1-R1 (L2), L1-R2, L1-R3 (L4), L5-R6 (L6), W7-R3 (L7, §3 finding 5) |

#1, #2, #3, #9, #12, #13 and #22 closed on approval, 12 December 2026.

## 3. Open risks carried beyond Phase 7

| # | Risk | Rating | Owner / when |
|---|---|---|---|
| W7-R5, L6-R1, readiness R8 | Portals shown to real users before #6 (identity provider), #21 (penetration test, covering the portals) and #28 (hosting) | High (launch) | Local only until those are resolved |
| Readiness R1 (#23) | No reviewed legal values or templates; rules are configuration and shown "not reviewed" | High (launch) | #23 per market |
| P7-0 R2, readiness R4 (#20) | Past tenants cannot be erased until the retention period is set | Medium (by design) | #20 |
| L4-R1 | Deposit returns and deductions to landlords paid outside EstatePro | Medium | Phase 9 |
| L5-R1 | Invitations are not delivered (no token issued) until Phase 12 | Medium | Phase 12 |
| L5-R3, readiness R6, R7 | No landlord statements (Phase 9) or repair requests and work orders (Phase 8) in the portals | Medium | Phase 9, Phase 8 |
| W7-R4, readiness R9 | Free text on inspections and arrears can hold sensitive data | Medium | #35 |
| P7-0 R5 (P70-D6) | Row-level security enabled and checked, not forced | Low | As approved |
| L2-R2, L2-R4, L3-R4 | Manual charge descriptions kept on erasure; notices written to the outbox only; plans not marked broken automatically | Low | As accepted; Phase 12 for delivery |
| L4-R2 to L4-R4 | Renewal task titles in English; inspection photos kept as evidence; close conditions in the API | Low | As accepted |
| L5-R2, L5-R5, L5-R7, L5-R8 | Portal user rows on erasure; policy checks on staff reads; `cross-spawn` pin; **`minimatch` exception expires 31 December 2026** | Low | #20; dependency scan; **before 31 December 2026** |
| L6-R2, L6-R4 to L6-R7 | Browser print to PDF; portal times in the browser's zone; stream log on redirect; browser suite order; badges count to 100 | Low | As accepted |
| L7-R1 to L7-R4 | List scope versus dashboard scope for custom roles; current records for past dates; date input format; one job per time zone | Low | L7 report §10 |
| L7-R5 | Rent dashboard slowest request 852 to 922 ms at readiness size with two companies (budget 1,000 ms) | Medium | Before external users, with #27 load testing |
| Phase 6 S4-R1, S4-R2, S4-R4 | One listing's view without paging; landlords by management agreement see sale activity; typed offer conditions | Low | Unchanged by Phase 7; as accepted |
| #6, #20, #21, #23, #24, #25, #28 and other launch blockers | Unchanged by Phase 7 | High (launch) | Their phases |

No High or Critical risk was introduced by Phase 7 beyond the launch-track items it was given (readiness §8).

## 4. Standards maintained across Phase 7

| Standard | Evidence |
|---|---|
| Tenant isolation | Row-level security on every Phase 7 table, in the catalogue check of SQL suite 18 (CI fails on a tenant table without it); contact-keyed policies for portal members (L5); another company in every milestone's API tests; two companies of readiness size in the same tables in the L7 performance test |
| ADR-008 | Pipeline protections unchanged; history screens read the append-only audit log (L6) |
| ADR-009 | Tenancy financial records kept, personal details erased on request, erasure blocked while a lease is live, a balance open or a deposit held (P7-0, L1 to L5 tests); `closed_on` and `owing_amount` cannot be written (L7) |
| Audit integrity | Every lettings write audited in the same transaction; money corrected only by adjustments, reversals, waivers and cancellations (P7-0); posted charges, cleared payment amounts and issued statement lines frozen in the database |
| Erasure protections | Lettings parties, portal members and inspection captions covered; blockers shown as the API words them (L6) |
| Accessibility | axe (WCAG 2.2 AA) on every Phase 7 staff and portal screen, English and Arabic, 320 px to desktop; keyboard-reachable scrolling tables; 44 px targets on the dashboard. The screen-reader and usability pass stays with #24 |
| Right to left and localisation | Every screen swept right to left in Arabic; `<bdi>` for mixed text; 4,405 message keys in both languages, checked in CI; Arabic native review stays with #25 |
| CI | Every milestone closed on a green CI run; from L7 the performance workflow also fails on a failing suite (L7 report §3 finding 2) |
| Performance | API p95 under 1,000 ms and daily jobs under 60 s at 20,000 leases, 500,000 charges and 300,000 payments, now with two such companies (L7 §8); every screen ready within 4,000 ms and within its script budget |
| Earlier work unchanged | Buildora, Praiseflow, Cleanora and Phases 1 to 6 unchanged, apart from the changes each milestone report lists with its reason; their tests pass |

## 5. Code size and tests (Phase 7)

Migrations 0035 to 0041; SQL suites 17 to 24; API end-to-end tests for every Phase 7 endpoint (P7-0, L1 to L7); 5 Phase 7 performance files (lettings, rent, receipts and arrears with the rent dashboard, tenancy end, portals); `tenancies.spec.ts` (3 groups, 10 browser tests: staff, rent dashboard, portals) and the screen performance entries; unit tests for the lettings and portal rules. Figures for the final commit are in the L7 report §4.

## 6. Merge readiness

| Check | State |
|---|---|
| All milestones approved | Yes (12 December 2026) |
| CI green on the final commit | CI run 253 on `6ef5b0e` (code of `187bee4`): success, all six jobs — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/48335512166; this report commit re-runs CI |
| Performance green on the final commit | Performance run 42 on `187bee4` (final code): success, 22 of 22 API tests, all screens within budget |
| Open High issues introduced by Phase 7 | None |
| Pull request | [#52](https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/pull/52) `phase-7/readiness` → `main`: all 12 checks green on `1166edb` (CI runs 257, 258); **merged 12 December 2026** as `1afe6eb` |

## Approval

| Item | Decision | Date |
|---|---|---|
| L7 | **Approved** (L7-D1 to L7-D13; L7-R1 to L7-R5 reviewed and accepted) | 12 December 2026 |
| Phase 7 close-out | **Approved** | 12 December 2026 |
| Closing #1, #2, #3, #9, #12, #13, #22 | **Approved**; closed | 12 December 2026 |
| One reviewed pull request `phase-7/readiness` → `main` | **Approved**; opened as #52 | 12 December 2026 |
| Merge of PR #52 into `main` | **Merged** (`1afe6eb`); `main` green after the merge (CI run 259, all six jobs, https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/49014641199); tag `phase-7-complete` pending: the push was refused from this session (HTTP 403), as for `phase-6-complete`; to be pushed by the repository owner | 12 December 2026 |
| Phase 8 | Not started until the Phase 7 pull request is merged, `main` is green, and the Phase 8 readiness report is approved. After the merge: the standard readiness process, with the Phase 8 readiness report for review | 12 December 2026 |
