# Phase 7 · Milestone report: L7 Rent dashboard, lettings close-out and performance at scale

| | |
|---|---|
| Date | 9 December 2026 |
| Branch | `phase-7/readiness`. Commits: `608a720` (L6 approvals recorded), `0cf1b98` (migration 0041, SQL suite 24, rent dashboard API, list filters, daily jobs per local day), `0e0a0e3` (stored owing amount, covering index, arrears query; two-company performance test), `59f50ca` (performance workflow: failures fail the job, Postgres shared memory), `4035d66` (rent dashboard screen, lettings close-out on the screens, landing), `187bee4` ("Rent schedule not set up", §3 finding 5), and this report. CI run 253 and performance run 42 green (§11) |
| Approvals | L6 approved with L6-D1 to L6-D18 and risks L6-R1 to L6-R7 (9 December 2026). Earlier: L5, L4, L3, L2, L1, P7-0, ADR-009, P7-W (W7-D1 to W7-D8) and their decisions |
| Scope | Readiness report §11, L7: the rent dashboard (Phase 3 design 06 §6, wireframe RD-1), performance at scale, close-out. The risks earlier milestones assigned to L7: L2-R1, L2-R3, L3-R1, L3-R2, L3-R3, L4-R5, L4-R6, L5-R4, L6-R3 |
| Not in scope | Finance dashboard for accountants, landlord statements and payouts (Phase 9). Repair requests and work orders (Phase 8). Delivery of notices and invitations (Phase 12). Exposure to real external users (#6, #21, #28; W7-R5) |
| Result | **L7 approved (12 December 2026).** Every risk assigned to L7 is closed (§10). Decisions in §9 |

## 1. Deliverables

### 1.1 Rent dashboard (RD-1)

`/dashboards/rent` answers the two questions of design 06 §6: what money is due or late, and which leases need a decision. Every figure is a link to the list that shows the same records, with the same filters, so the count on the dashboard equals the rows the list opens.

| Panel | Figure | Link opens |
|---|---|---|
| Arrears ageing | Per currency: 1–30, 31–60, 61–90 and over 90 days (amount and leases), total outstanding | Arrears list filtered by the band (`owedIn`), currency and as-of date |
| Arrears actions due | Leases in arrears whose next arrears step is due | Arrears list, next action due |
| Due in the next 7 days | Per currency: posted charges and amount | Charges list, due-date window |
| Leases ending | Within 30 days (of which no renewal decision), 31–60, 61–90 | Lease list, end-date window and renewal status |
| Rent reviews due | Leases with a scheduled or proposed review within 60 days | Lease list, review-date window |
| Deposits to protect | Deposits with a protection deadline within 7 days; **the panel is shown only where a deadline is known** (P7-D11) | Lease list, protection-deadline window |
| Cheques to bank | Pending cheques dated up to 3 days ahead | Cheques list, instrument date and office |
| Receipts to allocate | Per currency: cleared receipts with an unallocated amount | To-allocate list (or the receipts list without `payment.allocate`) |

- **Money is per currency**, never added across currencies (ADR-003); each currency has its own row on a desktop and its own card on a phone.
- **As of**: a date up to today, in the office's time zone (else the company's). Arrears are reproduced as they stood at the end of that day, including charges waived or cancelled later (§1.2). The other panels count today's records in windows that start on that date (L7-D3).
- **Office filter**: one of the member's offices (any office with an "all" scope). Every figure is in the member's `rent.view` scope (the lease's office, through its property).
- **Layout**: one column on a phone, two on a tablet (768 px), three on a desktop (1200 px); the ageing table on wide screens, per-currency cards on narrow ones; each figure link is at least 44 px.
- **Set-up notice (W7-R3)**: members with `settings.manage` are told when the rent schedule (no charge lead time) or the arrears workflow (no arrears steps) is not set up, with a link to the lettings settings; the settings page shows the same notice.
- **Landing and navigation**: property managers and accountants land on the rent dashboard (L7-D9); it is in the Home section for every member with `rent.view` outside the portal scope, and on the phone bar for members who land on it.

### 1.2 API and database

| Item | Change |
|---|---|
| `GET /dashboards/rent` | New: `filter[officeId]`, `asOf`; `rent.view` (§1.1) |
| `GET /arrears` | `filter[owedIn]` (age band), `filter[currency]`; per-band totals |
| `GET /leases` | `filter[rentReviewDate][gte|lte]`, `filter[depositProtectionDeadline][gte|lte]`; the arrears line (amount and age band per currency) for members with `rent.view` (LS-1) |
| `GET /payments` | `filter[officeId]` (cheques and receipts to allocate by office) |
| `GET /management-agreements` | `filter[unitId]`: the agreements covering a unit (its own and its whole property's), on the server (L6-R3) |
| Migration 0041 | `rent_charges.closed_on`: the day (property time zone) a posted charge was waived or cancelled, set by the database and fixed once set, backfilled from the audit trail (L3-R1). `rent_charges.owing_amount`: the amount still owing, a stored generated column, with the open-charges index rebuilt on it, covering the columns the arrears figures read (L4-R6, L3-R2, L2-R3). An index on closed charges by `closed_on` |
| Arrears query | Rewritten to read open charges from the covering index (an index-only scan) and to rebuild past balances from what changed after the date (closures, allocations, adjustments); the arrears list, the dashboard and the arrears workflow share it |
| Worker | The daily lettings jobs (rent schedule, arrears workflow, renewal reminders, portal access) run once per local day of each time zone the company's properties are in, with the key `job:timezone:local-date` (L2-R1, L3-R3, L4-R5, L5-R4) |

The OpenAPI contract adds 1 path (1 operation); other schema changes are additions only. `LeaseSummaryDto` stays published (L7-D12).

### 1.3 Screens changed for the close-out

| Screen | Change |
|---|---|
| Lease register (LS-1) | Arrears column for `rent.view` holders (L6-R3); filter chips for end date, rent review date, deposit protection deadline and renewal status, so each dashboard link is visible and removable |
| Arrears (AR-1) | Chips for age band and currency |
| Cheques, receipts to allocate (RP-6, RP-5) | Office and date chips |
| Lettings settings (ST-2) | The set-up notice; the charge lead time help corrected (§3 finding 5) |
| Lease form (LS-2) | Agreements for the unit come from `filter[unitId]` (L6-R3) |
| Navigation (SH-3) | Rent dashboard in Home; landing per L7-D9; phone bar per L7-D10 |

Earlier work (Buildora, Praiseflow, Cleanora, Phases 1 to 6, P7-0, L1 to L6) is unchanged, apart from the items in §4.3.

## 2. Requirement checklist

| Item | Source | Result | Evidence |
|---|---|---|---|
| Arrears ageing per currency, as of a date | 06 §6, RD-1 | ✅ Met | API test (12,000 GHS total, 6,000 in 61–90 days as of 4 August); browser test |
| Every figure links to its list with an equal count | 06 §6 | ✅ Met | API test, figure by figure; browser test clicks each link and counts the rows |
| Money per currency, never summed | ADR-003 | ✅ Met | API test with GHS and QAR leases |
| As of reproduces a month-end after later waivers | 06 §6, L3-R1 | ✅ Met | API test (waiver after the date); SQL suite 24 |
| Deposits panel only where a deadline is known | P7-D11 | ✅ Met | API test (null without a known deadline) |
| Office filter and scope | 06 §6, RBAC | ✅ Met | API test: another office 422, agent 403, other company sees nothing |
| Phone cards, tablet two columns | 06 §6, wireframes §12 | ✅ Met | Browser test at 320, 768 and 1280 px, no sideways scroll |
| "Rent schedule not set up" for `settings.manage` | W7-R3 | ✅ Met (§3 finding 5) | Browser tests: the owner sees the notice and its link, the settings page shows it, the property manager does not; axe in English and Arabic |
| Arrears at readiness size with two companies, within budget | L4-R6, L3-R2, L2-R3 | ✅ Met (§8); dashboard margin L7-R5 | Performance run 42 |
| Daily jobs per local day | L2-R1, L3-R3, L4-R5, L5-R4 | ✅ Met | API test (Asia/Qatar and UTC properties, one job per local day each) |
| Agreements of a unit and arrears on the lease register on the server | L6-R3 | ✅ Met | API tests; browser test |
| WCAG 2.2 AA (axe) in English and Arabic, 320 px to desktop; right to left | §13, §14 | ✅ Met | Browser tests |
| Screen ready within 4,000 ms, script within 300 KB | Verification §2 | ✅ Met (§8) | Web performance run 42 |

## 3. Review

The dashboard, the list filters, the query rewrite and the tests were re-read adversarially, and the full performance suite was run locally and in CI. Findings fixed in L7:

| # | Finding | Fix |
|---|---|---|
| 1 | **Arrears over budget at readiness size with two companies** (L4-R6): with a second company of the same size in the same tables, the dashboard p95 measured 1.5 to 2.0 s locally. The planner estimated 498,862 open charges where there were 100,000, because the open test was an expression (`allocated <> amount + tax + adjusted`) without statistics, and scanned every posted charge of the company (340 ms for that step alone) | Stored `owing_amount` with statistics, the open-charges index on it covering the read columns, and the query rewritten to an index-only scan (30 ms for that step; whole query 160 to 250 ms) (`0e0a0e3`) |
| 2 | **The performance workflow hid failures.** Performance run on `0e0a0e3` reported success although 4 of 18 files failed: the step piped the tests through `tee` without `pipefail`. The failures were `could not resize shared memory segment … No space left on device`: concurrent `VACUUM`s of the larger two-company data each asked for a 64 MB parallel-vacuum segment, more than Docker's default 64 MB `/dev/shm` | The step runs under `bash` with `pipefail`; the Postgres service has 1 GB of shared memory (`59f50ca`). Earlier runs were checked: runs 37 and 38 passed all 22 tests |
| 3 | **`LeaseSummaryDto` dropped out of the OpenAPI contract** once no response referenced it directly, which would have removed the type the web uses | Kept with `@ApiExtraModels` (`4035d66`) |
| 4 | **Test data**: the deposit charge counts in arrears; a cheque is pending only when dated after today; the to-allocate list counted pending receipts | Expectations corrected; the cheque is dated two days ahead; the list link carries `filter[status]=cleared` (`0cf1b98`, `4035d66`) |
| 5 | **W7-R3 was not met in L6.** The L6 checklist marked "not set up" as met, but neither the settings page nor any screen said that the rent schedule or the arrears workflow was off; and the charge lead time help said a blank value posts charges on the due date, when blank leaves the schedule idle (W7-D7) and 0 posts on the due date | The set-up notice on the rent dashboard and the settings page, the help text corrected in English and Arabic, browser tests (`187bee4`). The L6 report is left as approved; this row records the correction |

## 4. Tests

| Suite | Result |
|---|---|
| SQL, `verify.sh` | **41 migrations, 25 files passed**. New: suite 24 (`closed_on` set and fixed, backfill, `owing_amount` values and read-only, index definitions) |
| API (`test:ci`) | **61 files, 692 tests passed** (CI run 253); coverage 96.32 % statements, 90.4 % branches (thresholds 95 % and 90 %). New: `l7-api.e2e.test.ts` (9) |
| API performance (`test:performance`) | **18 files, 22 tests passed** (performance run 42, §8); `receipts.performance.test.ts` now seeds two companies of readiness size |
| Web unit (`vitest`) | **22 files, 130 tests passed**; coverage 97.93 % statements, 92.8 % branches. New: rent dashboard links (`listHref`), landing and navigation per role, phone bar |
| Web messages | **4,405 keys in English and Arabic** (57 new) |
| Browser (Playwright, axe, English and Arabic, 320 px to desktop) | **119 tests passed, none flaky** (CI run 253), including 3 new rent dashboard tests |
| Web performance (Playwright) | **39 screens within budget**, 1 new (§8) |
| Lint and typecheck | API and web clean (9 existing web warnings, none new) |

### 4.1 What the new tests cover

- **API (`l7-api.e2e.test.ts`)**: two leases in two offices and currencies (GHS and QAR); every panel as of 4 August and today; each figure against the list its link opens; office filter, other office (422), agent (403) and another company (nothing); today by default, future dates and malformed values refused; a waiver after the as-of date leaves the past figure unchanged; deposits panel only with a known deadline; arrears line on the lease register for `rent.view` only; lease filters by review and deposit dates; agreements of a unit; the daily jobs once per local day of each property time zone.
- **Browser (`tenancies.spec.ts`, "L7 rent dashboard")**: each figure clicked through to its list with the same count; axe in English at 1280, 768 and 320 px, no sideways scroll, and the as-of date changing the figures; the set-up notice for the owner, its link to the settings page, and none for the property manager; Arabic right to left with axe, and the property manager landing on the dashboard.
- **Performance**: dashboard (company, office, as of a month-end), arrears by band, leases ending, charges due, deposits, reviews, cheques, receipts to allocate and the register, for both companies.

### 4.2 Earlier tests and code changed

| Item | Change | Reason |
|---|---|---|
| `apps/api/test/arrears.e2e.test.ts` (L3) | Typed destructuring of the June and July charges | Typecheck of the new filters' types |
| `apps/api/test/receipts.performance.test.ts` (L3) | Seeds a second company of the same size; deposits, reviews and cheques for the dashboard; times the dashboard and its lists | L4-R6 measured as a permanent test |
| `apps/web/test/crm/navigation.test.ts` (Phase 5) | Property manager, accountant and tenant permissions added; landing expectations | L7-D9 |
| `apps/web/e2e/perf.spec.ts` | Rent dashboard added | §8 |
| `.github/workflows/performance.yml` | `pipefail`; Postgres `--shm-size=1g` | §3 finding 2 |
| Arrears, receipts and arrears-workflow queries (L3) | Read `owing_amount` | §3 finding 1; results unchanged (L3 tests pass unchanged) |

## 5. Security impact

- **One new endpoint**, `GET /dashboards/rent`, requires `rent.view`; every panel is counted in the `rent.view` scope; the office filter accepts only the member's offices; portal members (linked scope) have no dashboard and are refused by the staff guard as before.
- **New list filters** narrow existing lists; they add no access. The arrears line on the lease register is returned only to members with `rent.view`.
- **Isolation**: the API test includes another company; the performance test runs two companies of readiness size in the same tables.
- No new secret, dependency or external call.

## 6. Compliance impact

- ADR-008 and ADR-009: `closed_on` is set by the database and cannot be changed afterwards; posted charges stay frozen (P7-0); `owing_amount` is derived and cannot be written. Nothing on the dashboard edits money.
- Erasure: the dashboard shows figures and counts only, no names; erased data never appears.
- No legal values are invented (P7-D3).

## 7. Audit impact

L7 adds no audited action: the dashboard and the filters are reads, like the other lettings reads. The `closed_on` backfill reads the existing `rent_charge.waived` and `rent_charge.cancelled` audit entries; the audit log is unchanged.

## 8. Performance impact

**API** (performance run 42 on `187bee4`, 18 files, 22 tests; budget p95 1,000 ms, daily jobs 60 s):

| File | Volume | Result |
|---|---|---|
| Receipts and arrears, **with the rent dashboard** (two companies of this size) | 500,000 charges, 300,000 payments, 400,000 allocations per company | 79 requests, p95 532 ms (run 41: 639 ms); arrears list max 532 ms, month-end 427 ms, `owedIn` 403 ms; **rent dashboard max 922 ms** (property manager, office filter; run 41: 852 ms), its lists: leases ending 115 ms, deposits 107 ms, register 117 ms, reviews 51 ms, others under 20 ms; arrears workflow 2.1 s |
| Rent (L2) | 20,000 leases, 500,000 charges | p95 512 ms; daily job 21.8 s |
| Lettings (L1) | 20,000 leases | p95 131 ms (lease list with the arrears line: max 171 ms) |
| Tenancy end (L4) | 20,000 leases, 40,000 inspections | p95 96 ms; renewal job 3.8 s |
| Portals (L5) | 20,000 leases, 2,400 portal members | p95 126 ms; access job 2.2 s |
| Earlier files (Phases 2 to 6) | As before | All within their budgets (slowest p95: dashboards 362 ms) |

Before the L7 fix (§3 finding 1), the same two-company run measured the dashboard at p95 1.5 to 2.0 s locally, and L4 had measured the arrears list at 4.7 to 5.7 s on a cold cache. The arrears list now answers within 532 ms. **The dashboard is within budget but its slowest request is close to it** (12 samples: 852 and 922 ms in the two runs): it runs eight queries, the arrears one being the largest. L7-R5.

**Web screens** (performance run 42, production build; budgets: ready 4,000 ms, LCP 4,000 ms, script 300 KB):

| Screen | Ready | LCP | Script |
|---|---|---|---|
| Rent dashboard (RD-1), new | 309 ms | 276 ms | 230 KB |
| Lease register (LS-1), with the arrears column | 351 ms | 320 ms | 252 KB |
| Arrears (AR-1) | 242 ms | 336 ms | 255 KB |
| Receipts (RP-1) | 347 ms | 72 ms | 263 KB |

The other screens stayed within budget, unchanged from L6.

## 9. Decisions taken in L7 (approved)

| ID | Decision | Reason |
|---|---|---|
| L7-D1 | **`rent_charges.closed_on`**: the day, in the property's time zone, a posted charge was waived or cancelled; set by the database, fixed once set; earlier closures backfilled from the audit trail (else the last update) | RD-1 "As of" must reproduce a month-end; closes L3-R1 |
| L7-D2 | **Stored `owing_amount` and a covering open-charges index**, rather than a per-lease balance table | Fixes the cause (no statistics, a scan of every posted charge) with no second store to keep in step; closes L4-R6, L3-R2 and L2-R3 within budget |
| L7-D3 | **As of**: arrears are historical (as they stood at the end of the date); the other panels count today's records in windows that start on the date | Charges and allocations have a history; cheques, reviews, deposits and lease ends are current records, and their lists filter by the same windows, so each figure still equals its list |
| L7-D4 | **As of is today or earlier**, in the office's time zone, else the company's | Arrears ahead of today would be a forecast |
| L7-D5 | **One endpoint**, every panel in the `rent.view` scope; the office filter takes only the member's offices | One request per page; the same scope rule as the arrears list |
| L7-D6 | **List filters so each figure equals its list**: arrears `owedIn` and currency; leases by review date, deposit protection deadline and renewal status; payments by office; cheques by instrument date | Design 06 §6: every figure links to its list |
| L7-D7 | **Arrears line on the lease register** (LS-1) for `rent.view` holders; **agreements of a unit** on the server (`filter[unitId]`) | Closes L6-R3 |
| L7-D8 | **Daily lettings jobs per local day** of each property time zone, keyed `job:timezone:local-date`; each job keeps comparing with each property's own date and stays idempotent | Closes L2-R1, L3-R3, L4-R5, L5-R4 |
| L7-D9 | **Landing**: property managers and accountants land on the rent dashboard; agents on My day, owners and administrators on the admin dashboard, sales managers on the CRM dashboard, as before | Phase 3 02 §3; the accountant's finance dashboard comes with Phase 9 |
| L7-D10 | **Phone bar**: for members who land on the rent dashboard, it takes the CRM dashboard's place | Four places on the bar; the home page comes first |
| L7-D11 | **Deposits panel** shown only when at least one live deposit has a known protection deadline | P7-D11: no invented legal deadline |
| L7-D12 | **`LeaseSummaryDto` stays in the OpenAPI contract** (`@ApiExtraModels`) | The web uses the type; additions-only contract |
| L7-D13 | **Performance workflow**: a failing suite fails the job (`pipefail`); Postgres gets 1 GB of shared memory | §3 finding 2: CI verification must not pass a failed run |

## 10. Risks and open items

| # | Risk | Rating | Owner / when |
|---|---|---|---|
| L7-R1 | Lists opened from the dashboard use their own permission scopes (the lease list `lease.view`, the dashboard `rent.view`). For the seeded roles the scopes are the same; a custom role with a narrower `lease.view` than `rent.view` would see fewer rows on the list than the figure | Low | Revisit if custom roles are offered (Phase 14 consoles) |
| L7-R2 | For a past as-of date, cheques, reviews, deposits and lease ends are counted from today's records (L7-D3), not as they stood then | Low | Accepted with L7-D3; arrears, the month-end figure, are historical |
| L7-R3 | The as-of date input shows the browser's date format, which can differ from the app's language | Low | Native date input for accessibility; revisit with #24 usability testing |
| L7-R5 | The rent dashboard is within budget (the p95 over the run 532 ms) but its slowest request at readiness size with two companies is 852 to 922 ms, near the 1,000 ms budget | Medium | Before external users (#27 load testing): cache the figures per office and as-of day for a few minutes, or run the panels in parallel; measured again with #27 |
| L7-R4 | The daily jobs now run once per property time zone; a company with properties in many zones enqueues one job per zone each day (idempotent, no repeated work) | Low | Measured within budget; revisit if a company spans many zones |

**Earlier risks closed by L7**: L2-R1, L3-R3, L4-R5, L5-R4 (L7-D8); L2-R3, L3-R2, L4-R6 (L7-D2, §8: the arrears list and long-range totals; the dashboard's own margin is L7-R5); L3-R1 (L7-D1); L6-R3 (L7-D7). L6-R1 (exposure), L6-R2, L6-R4 to L6-R7 unchanged.

## 11. GitHub references

| Item | Reference |
|---|---|
| CI | Run 253 (`6ef5b0e`; code as `187bee4`, documents only after it): success, all six jobs (SQL 41 migrations, 25 files; API 61 files, 692 tests, 96.32 % / 90.4 %; web 22 files, 130 tests, 97.93 % / 92.8 %; browser 119 passed; gitleaks; OSV) — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/48335512166. Runs 251 and 252 were cancelled by later pushes |
| Performance | Run 42 (`187bee4`, the final code; this report commit changes documents only): success, both jobs, 18 files and 22 tests — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/48335167253. Run 41 (`4035d66`): success, both jobs, 22 of 22 — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/48333240191 |
| Earlier L7 runs | Performance run on `0e0a0e3` (48327691426): reported success with 4 files failed (§3 finding 2), so not counted as green. CI on `0e0a0e3` (48327693100) and `0cf1b98` (48320134589): success |

## Approval

| Item | Decision | Date |
|---|---|---|
| L7 | **Approved** | 12 December 2026 |
| L7-D1 to L7-D13 | **Approved** | 12 December 2026 |
| L7-R1 to L7-R5 | **Reviewed and accepted** | 12 December 2026 |
