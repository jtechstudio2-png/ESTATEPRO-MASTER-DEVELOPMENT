# Phase 8 · Milestone report: M7 Maintenance dashboard, performance at scale and close-out

| | |
|---|---|
| Date | 17 December 2026 |
| Branch | `phase-8/readiness`. Commits: `96966bb` (M6 approvals recorded), `6443f15` (maintenance dashboard, SLA performance panel, at-risk queue, lease tab, tests), `bb6718f` (P8-D18: ESLint on `minimatch` 11; dependency-scan exception narrowed) |
| Approvals | M6 approved and closed with M6-D1 to M6-D10 and risks M6-R1 to M6-R6 (17 December 2026). Earlier: M1 to M5, P8-0, P8-W (wireframes, W8-D1 to W8-D8) and the Phase 8 readiness report with P8-D1 to P8-D18 |
| Scope | Readiness report §11, M7 ("Maintenance dashboard, performance at scale, close-out"): MD-1 (Phase 3 design 06 §7) with the SLA panel for the last 90 days (readiness §2.2); performance at the readiness size (§10); the lease Maintenance tab's script size (M6-R6); P8-D18 (dependency-scan exceptions due 31 December 2026); the Phase 8 close-out report (`PHASE-8-CLOSE-OUT-REPORT.md`) |
| Architecture | The dashboard reads the same work orders through the work-order list's own query (M1): no copy, no summary table, no second engine. Planned maintenance still raises work orders into that one workflow (M4) |
| Not in scope | The full SLA performance report with drill-down (Phase 11 Reporting, readiness §2.2); notifications (Phase 12) |
| Scope changes for review | **One**, additive: a new `at_risk` value for the work-order list's `filter[queue]`, so the dashboard's SLA risk figure opens exactly the rows it counts (MD-1 rule "every figure opens its list"). No other endpoint, field or screen beyond MD-1 |
| Result | **M7 approved (18 December 2026).** Decisions in §9 (M7-D1 to M7-D8 approved, M7-D9 conditionally approved), risks in §10 (M7-R1 to M7-R4 accepted, M7-R5 accepted temporarily under M7-D9) |

## 1. Deliverables

### 1.1 Dashboard (MD-1)

| Part | What it shows | Opens |
|---|---|---|
| Header | "Which jobs are breaching or about to breach their SLA, and what is waiting on someone else?"; "Updated" time; Refresh. Refreshes every two minutes | — |
| Filters | Office (when the member has more than one) and priority (from the company's SLA policies), kept in the URL | — |
| SLA risk | The count (a link) and the ten soonest due: reference and title, status, priority, place, category, due in words with the zone, assignee; Assign on unassigned triaged rows (`maintenance.assign`); "See all n" when there are more | `/work-orders?filter[queue]=at_risk` with the same office and priority |
| Queues | Unassigned, Awaiting landlord approval, On hold, Completed not closed; each a count with what to do ("Chase the landlord") | The list's matching queue with the same filters |
| SLA performance (last 90 days) | Per priority, for work orders closed in the window: jobs, response met (%, n of m), resolution met (%, n of m), median time from triage to completion; "Public holidays are not applied" (P8-D6); "The full SLA report comes with Reporting (Phase 11)" | Not linked (Phase 11) |

Route `/dashboards/maintenance`; Home menu item "Maintenance dashboard" for members who see maintenance in an office or the company. Landing pages are unchanged (§9 M7-D6).

### 1.2 API

| Change | Notes |
|---|---|
| `GET /api/v1/dashboards/maintenance?officeId&priority` | `maintenance.view` with office or company scope; agents (own scope), technicians (assigned) and portal members get 403. `officeId` must be one of the member's offices (`out-of-scope`), `priority` a code (`invalid`); any other parameter is refused (`unknown-parameter`) |
| `filter[queue]=at_risk` on `GET /api/v1/work-orders` | Open, triaged work orders whose running target (response until the first response, then resolution) is past or has a quarter or less of its time left, counted from triage (§9 M7-D1). Additive |
| `WorkOrdersService.count` | Counts with the list's own filtered query (scope, filters, queues, search), so the dashboard and the list cannot disagree |

### 1.3 Lease Maintenance tab (M6-R6)

The lease record loads the work-order list only when the Maintenance tab opens (`next/dynamic` with the standard skeleton). Measured result in §8: the lease record fell from 289 to 287 KB, and the Maintenance tab rose from 289 to 291 KB (the list now arrives as its own chunk). Both are within the 300 KB budget; most of the tab's script is the lease record and the shared application code, not the work-order list (§10 M7-R4).

### 1.4 Dependency-scan exceptions (P8-D18)

| Item | Before | After |
|---|---|---|
| ESLint, typescript-eslint | 10.12.0, 8.71.1 (`minimatch` 10.2.6) | **10.16.0** (27 November 2026), **8.74.0** (23 November 2026), both on `minimatch` 11 |
| `minimatch` 11 | — | Pinned to **11.0.10** (30 November 2026) by a pnpm override; the newest 11.0.14 and 11.0.15 were published today and are not taken |
| GHSA-c859-jr93-m5j4 exception | ESLint's `minimatch` 10.2.6 | **Removed**: no affected copy remains |
| GHSA-g3hv-75wg-m249 exception | ESLint and Redocly | **Narrowed** to `@redocly/openapi-core` 1.x, which pins `minimatch` 5.1.9 exactly; `openapi-typescript` 7.13.0 (the latest) still requires Redocly 1.x, and there is no patched 5.x release. Development tooling only. **Extended to 31 March 2027** under M7-D9's conditions (temporary risk acceptance, no automatic extension; issue #53; `docs/security/DEPENDENCY-EXCEPTIONS.md`) |

**Why the remaining exception is safe to extend (checked in the installed code, 17 December 2026).** The advisory is a regular-expression denial of service: a crafted glob pattern makes `minimatch` slow. In `@redocly/openapi-core` 1.34.22, `minimatch` is called in one place only, `match()` in `lib/utils.js`, which `readFileFromUrl()` uses to pick HTTP headers from `resolve.http.headers[].matches` patterns when a spec is fetched over HTTP. EstatePro runs it only as `openapi-typescript ../api/openapi.json` (`api:types`, a manual development command, not run in CI or any build), on a local file it generates itself, with no Redocly configuration file, so neither the pattern nor the URL can come from outside and the call is not reached. Nothing in the API, worker or web runtime loads the package (development dependency of `apps/web` only). The worst case, if it were reached, is a slow developer command. The extension keeps the scan failing on every other advisory, and the exception is removed as soon as `openapi-typescript` or Redocly move to `minimatch` 11.

## 2. Requirement checklist

| Item | Source | Result | Evidence |
|---|---|---|---|
| MD-1 as wireframed: SLA risk, queues, SLA performance, office and priority filters | Phase 3 06 §7, P8-W | ✅ | §1.1; browser spec |
| Every figure opens the list it counts, with the same filter | MD-1 | ✅ | Counts from the list's query; API test compares every figure with the list's total for owner, PM, accountant, office and priority filters; browser test clicks two figures and counts the rows |
| SLA performance for the last 90 days; the full report in Phase 11 | Readiness §2.2 | ✅ | API test (met and measured, median, rank order, filters); the Phase 11 note on screen |
| Reuse existing APIs and data models | User instruction | ✅ | No migration; the dashboard reads `maintenance_requests` through the M1 list query and the stored SLA times |
| Security, permissions and data isolation | §10 | ✅ | API test: roles, office scope, another company sees nothing |
| English and Arabic; accessibility | §10, §11 | ✅ | 32 new message keys × 2 (5,018 in all); axe at 1280 and 320 px in both languages |
| Responsive layout | §9 | ✅ | The rent dashboard's grid; tables become cards at narrow widths; no sideways scroll at 320 px (browser spec) |
| Performance at the readiness size | §10 | ✅ | §8 |
| Lease Maintenance tab against its 300 KB budget | M6-R6 | ✅ within budget | 291 KB (§8) |
| P8-D18 before 31 December 2026 | Readiness §9 | ✅ upgrade done; ⚠ one exception needs a decision | §1.4, M7-D9 |
| Existing functionality and regression coverage | User instruction | ✅ | §4 |

## 3. Review

| # | Finding | Fix |
|---|---|---|
| 1 | The SLA risk figure had no list to open: the list had a `breaching` queue (past due) but nothing for "about to breach" | `at_risk` queue added to the list, the only scope change (§1.2) |
| 2 | Counting separately from the list would let the two drift apart (MD-1 rule) | The list's filtering moved into one private query used by both the list and `count` |
| 3 | The M4 breach flags start with M4 (M4-R1), so a 90-day breach rate from flags would undercount | Performance computed from the stored due, first-response and completion times, which exist from M1 |
| 4 | The unassigned queue includes untriaged reports (M1); the API test first expected triaged ones only | Test corrected; the panel says "Open work with nobody on it" |
| 5 | Browser test (axe, Arabic): the figure links' accessible names spelt the number in words for zero and one ("أمر عمل واحد"), so the visible digit was not in the name (`label-content-name-mismatch`) | Names are "panel: number" with the number formatted as shown, as on the rent dashboard; the plural count messages were removed |
| 6 | The browser test expected the list title "Unassigned"; the list titles only the approval queue | Test expects "Work orders" for that queue |
| 7 | Lazy loading the lease tab's list did not shrink the tab (§1.3) | Reported as measured; M6-R6 carried as M7-R4 |
| 8 | P8-D18 was due during Phase 8 and no milestone had done it | ESLint upgrade and exception change (§1.4) |

## 4. Tests

| Suite | Result |
|---|---|
| SQL, `verify.sh` | **47 migrations, 31 files passed** (no migration in M7) |
| API (`test:ci`) | **69 files, 784 tests passed** (CI run 299); coverage 96.25 % statements, 90.26 % branches (thresholds 95 % and 90 %). New: `m7-maintenance-dashboard.e2e.test.ts` (4) |
| API performance | **19 files, 24 tests passed** (performance run 64); maintenance p95 155 ms over 171 requests (was 93 ms over 159 in M6; the slowest request is still the owner's full list, 187 ms) |
| Web unit, messages | 23 files, 140 tests (new: MD-1 menu by role, `share()`); 5,018 keys × 2 languages |
| Browser | **127 tests passed, none flaky** (CI run 299). New: the MD-1 figure test; MD-1 added to the staff sweep |
| Web performance | **Passed** (performance run 64): 49 screens within budget, MD-1 new (§8) |
| Dependency scan | Passed on `6443f15` (CI run 299) with both exceptions, and on `bb6718f` (CI run 300) with only the narrowed one |
| Lint and typecheck | API and web clean on ESLint 10.16.0 (9 existing web warnings) |

### 4.1 What the new tests cover

- **API (`m7-maintenance-dashboard.e2e.test.ts`, 4):** owner, property manager and accountant allowed, agent and technician refused; another office, a bad office, a bad priority and an unknown parameter refused; every queue figure equals the list's total under the same filters for owner, PM and accountant, with office and priority filters; SLA risk rows breached first then soonest due; another company sees zero; SLA performance per priority (jobs, response and resolution met of measured, median minutes, rank order), the priority filter and office isolation; the `at_risk` list queue.
- **API performance (`maintenance.performance.test.ts`):** the dashboard as owner and PM, filtered by priority, and the at-risk list, at 100,000 work orders per company with two companies.
- **Unit (`maintenance.test.ts`):** the Maintenance dashboard menu item for owner, PM and accountant and not for agents or technicians; the share of met targets.
- **Browser (`work-orders.spec.ts`):** MD-1 in the staff sweep (axe at 1280 and 320 px, English and Arabic, no sideways scroll); a new test opens the awaiting-approval and unassigned figures and finds as many rows as the figure says, and checks the SLA performance panel and the Phase 11 note.

### 4.2 Earlier code changed

| Item | Change | Reason |
|---|---|---|
| Work-order list (M1) | Filtering moved to one private query; `count`; `at_risk` queue | §3 #1, #2 |
| Navigation, app shell | Home item "Maintenance dashboard" | MD-1 |
| Maintenance labels and messages (M6) | `at_risk` queue name "SLA risk"; "Breaching" now reads "Breaching SLA" beside it | MD-1 |
| Lease record (L6, M6) | Work-order list loaded with the tab | M6-R6 |
| `e2e/work-orders.spec.ts`, `e2e/perf.spec.ts` | MD-1 in the sweep, the figure test, a screen budget | §4.1 |
| `package.json` files, `pnpm-lock.yaml`, `osv-scanner.toml` | ESLint, typescript-eslint, `minimatch` 11 pin; exceptions | §1.4 |

## 5. Security impact

- The dashboard is limited to members who see maintenance in an office or the company; its counts and rows use the same scope as the list, under the same row-level security. Agents, technicians and portal members are refused.
- `officeId` is checked against the member's offices; office and priority are bound parameters.
- No new data is exposed: the rows are the list's summaries; the performance panel shows counts and times only.
- Development tooling moved off an advisory-affected `minimatch`; one dev-only exception remains (§1.4).

## 6. Compliance impact

No new personal data, no new table and no migration; erasure and ADR-009 protections are unchanged. Accessibility checked with axe in English and Arabic at desktop and 320 px; 32 new message keys in both languages, numbers and percentages through Intl.

## 7. Audit impact

None. The dashboard only reads; every action it links to (assign) is the audited M2 action.

## 8. Performance impact

Performance run 64 (`6443f15`, the M7 code), at the readiness size: 100,000 work orders per company (20,000 open), 300,000 history rows, 200,000 updates, 500 suppliers, 40,000 quotes, work logs and photos, two companies.

| Request | Slowest of its kind | Budget |
|---|---|---|
| Maintenance dashboard, owner (all) and property manager (office) | 164 ms | p95 under 1,000 ms |
| Maintenance dashboard, PM, priority filter | 109 ms | |
| At-risk list, PM | 69 ms | |
| All 171 maintenance requests | p95 155 ms, median 33 ms | |
| Daily planned-maintenance and SLA-breach jobs | Within 60 s (test 14.5 s in all) | 60 s |

Screens (production build; time to data and LCP under 4,000 ms, script under 300 KB):

| Screen | Time to data | LCP | Script |
|---|---|---|---|
| Maintenance dashboard (MD-1) | 289 ms | 280 ms | 243 KB |
| Lease record (LS-2) | 311 ms | 284 ms | 287 KB (289 KB in M6) |
| Lease maintenance tab (X-L8) | 544 ms | 252 ms | 291 KB (289 KB in M6) |
| Work orders (MR-1) | 193 ms | 256 ms | 235 KB |

Every earlier screen and API file stayed within budget in the same run. `bb6718f` changes development tooling only; its runs are in §11.

## 9. Decisions taken in M7 (approved; M7-D9 with conditions)

| ID | Decision | Reason |
|---|---|---|
| M7-D1 | **SLA risk** means an open, triaged work order whose running target (response until the first response, then resolution) is past, or has a quarter or less of its time left counted from triage. Breached first, then soonest due. The 25 % is fixed in code | Phase 3 06 §7 ("breaching or about to breach"); one rule for every company until Phase 11 |
| M7-D2 | **One query for figure and list**: every dashboard count is the work-order list's own query with the same filters; the risk figure opens a new `at_risk` list queue (the scope change for review) | MD-1 "every figure opens its list" |
| M7-D3 | **Who sees it**: members with `maintenance.view` in an office or the company (owners, administrators, property managers, accountants); not agents, technicians or portal members | The dashboard counts work beyond one's own reports or jobs |
| M7-D4 | **SLA performance** from the stored due, first-response and completion times of work orders **closed** in the last 90 days, per priority: response met, resolution met (each of those with a target), median time from triage to completion; public holidays not applied (stated) | Readiness §2.2; M4-R1 (flags start with M4); P8-D6 |
| M7-D5 | **Performance figures are not links**; the drill-down and longer periods are the Phase 11 SLA report (stated on screen) | Readiness §2.2 |
| M7-D6 | **Navigation**: a Home item "Maintenance dashboard"; landing pages unchanged (property managers still land on the rent dashboard, Maintenance Staff on My jobs) | No change to approved landing pages (L7, M6-D4) |
| M7-D7 | **Freshness**: "Updated" time, a Refresh button, automatic refresh every two minutes | As the rent dashboard and My jobs |
| M7-D8 | **Lease Maintenance tab** loads the work-order list when opened; kept although the tab itself did not shrink, because the lease record's other tabs no longer carry it | M6-R6; §1.3 |
| M7-D9 | **P8-D18**: ESLint 10.16.0 and typescript-eslint 8.74.0 with `minimatch` pinned to 11.0.10; GHSA-c859 exception removed; **proposed: extend GHSA-g3hv-75wg-m249 for Redocly's `minimatch` 5.1.9 to 31 March 2027**, re-checked when `openapi-typescript` or Redocly move to `minimatch` 11. **Conditionally approved** 18 December 2026: this advisory and dependency only; production must not load it; no external or untrusted specifications through it; scanning unchanged for other packages; remediation issue #53 with an owner; monthly review; removed as soon as a compatible fix exists; no automatic extension; recorded in `docs/security/DEPENDENCY-EXCEPTIONS.md` | Readiness P8-D18 ("else a reviewed extension of the exception, for your approval") |

## 10. Risks and open items

| # | Risk | Rating | Owner / when |
|---|---|---|---|
| M7-R1 | The "about to breach" threshold (a quarter of the target left) is the same for every company and priority | Low | Phase 11 Reporting if companies ask for their own |
| M7-R2 | SLA times for business-hours priorities count public holidays as working days until a reviewed calendar exists, so performance can read slightly better or worse than reality | Low | #23 (M1-R1, M4-R4); stated on screen |
| M7-R3 | Closed work orders with a priority but no stored target (prioritised before M1 recorded due times) count as jobs but not in "met of measured"; closed work orders that were never triaged (no priority) are not in the panel at all | Low | By design; the panel shows jobs and "met of measured" side by side; owner: Phase 11 report to show unprioritised work |
| M7-R4 | The lease Maintenance tab transfers 291 KB of script against 300 KB (was 289 KB, M6-R6); the lease record itself is 287 KB | Low | Watch each phase; if it grows, load the lease record's tab bodies on demand |
| M7-R5 | One dependency-scan exception (Redocly's `minimatch` 5.1.9, development tooling only) remains; temporary acceptance until 31 March 2027 | Low (fails CI, not runtime) | Issue #53 (repository owner): monthly review, removal when a compatible fix exists; no automatic extension |

M6-R6 is carried as M7-R4. M6-R2 (no dashboard or SLA reporting on screen) is closed by MD-1; the full report stays with Phase 11. M4-R1 is addressed: the panel computes past results from the stored times, not the flags.

## 11. GitHub references

| Item | Reference |
|---|---|
| CI | Run 299 (`6443f15`): success, all six jobs (SQL 47 migrations, 31 files; API 69 files, 784 tests, 96.25 % / 90.26 %; web lint, typecheck, messages, unit tests and build; browser 127 passed, none flaky; gitleaks; OSV) — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/50131208556. Run 300 (`bb6718f`, final code): success, all six jobs (API 69 files, 784 tests, 96.25 % / 90.27 %; browser 127 passed, none flaky; OSV passed with the narrowed exception) — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/50136341918 |
| Performance | Run 64 (`6443f15`): success, both jobs (API 19 files, 24 tests; web screens) — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/50131219114. Run 65 (`bb6718f`, final code): success, both jobs; maintenance p95 155 ms over 171 requests (dashboard 166 ms, filtered 109 ms, at-risk 70 ms); MD-1 243 KB, lease record 287 KB, lease Maintenance tab 291 KB — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/50136339167 |

## Approval

| Item | Decision | Date |
|---|---|---|
| M7 | **Approved** | 18 December 2026 |
| M7-D1 to M7-D8 | **Approved**, each individually | 18 December 2026 |
| M7-D9 | **Conditionally approved** under the security conditions recorded in §9 and `docs/security/DEPENDENCY-EXCEPTIONS.md` | 18 December 2026 |
| M7-R1 to M7-R4 | **Accepted**, each individually | 18 December 2026 |
| M7-R5 | **Accepted temporarily** under M7-D9 (until 31 March 2027; issue #53) | 18 December 2026 |
| Exception extension (GHSA-g3hv-75wg-m249) to 31 March 2027 | **Approved** with conditions; applied in `osv-scanner.toml` | 18 December 2026 |
| Scope change: `at_risk` list queue | **Approved** | 17 December 2026 |
