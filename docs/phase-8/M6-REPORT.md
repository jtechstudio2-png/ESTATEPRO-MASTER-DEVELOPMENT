# Phase 8 · Milestone report: M6 Maintenance screens and technician user experience

| | |
|---|---|
| Date | 17 December 2026 |
| Branch | `phase-8/readiness`. Commits: `2addb1c` (M5 approvals recorded), `d82d67e` (screens, technician jobs, portal repairs, API support, tests), `d64f16a` (phone overflow of photo buttons; vite 8.3.8) |
| Approvals | M5 approved with M5-D1 to M5-D9 and risks M5-R1 to M5-R4 (16 December 2026). Earlier: M1 to M4, P8-0, P8-W (wireframes approved 13 December 2026 with W8-D1 to W8-D8) and the Phase 8 readiness report with P8-D1 to P8-D18 |
| Scope | Readiness report §11, M6 ("Screens to the approved wireframes"): every P8-W screen except MD-1 (the maintenance dashboard is M7): SH-4, MR-1 to MR-10, PM-1, PM-2, SU-1, TJ-1 to TJ-3, ST-3, PT-5, PT-6, PL-3, PL-4 and the panels X-P4, X-U2, X-L8, X-I4, X-C4, X-PT, X-PL. Accessibility (§10), localisation and right to left (§11), mobile (§9) |
| Architecture | One work-order model for every user: staff, technician and portal screens read and write the same `maintenance_requests` rows through the endpoints of M1 to M5, under the same database rules. Planned maintenance raises work orders into that same workflow (M4). No screen keeps its own state of a job |
| Not in scope | MD-1 maintenance dashboard and SLA reporting (M7); notifications (Phase 12); offline use (P8-D11) |
| Result | **M6 approved and closed (17 December 2026).** Decisions in §9, risks in §10 |

## 1. Deliverables

### 1.1 Screens

| Wireframe | Route or place | What it does |
|---|---|---|
| SH-4 | Navigation | Maintenance section (Work orders with the unassigned count, Approvals with the awaiting-approval count, Planned, Suppliers) for staff who see maintenance beyond their own assignments; My jobs for Maintenance Staff and anyone who can be assigned work; Settings → Maintenance (`settings.manage`); "Report a problem" in Create. Maintenance Staff land on My jobs, with only My jobs on the phone bar |
| MR-1 | `/work-orders` | Search, queue, status, priority, office and show (open, closed and cancelled, all) filters in the URL; the running SLA clock in words with an icon ("Overdue by 40 min (response)"); row actions Triage and Close by permission |
| MR-2 | `/work-orders/new` | Property and unit or common areas, the live lease found automatically, possible duplicates on the unit, reporter (the lease's tenant, someone else, me) and channel, category with the company's emergency guidance, access; Report, or Report and triage. From a lease, a property or an inspection item the place comes with it |
| MR-3 | `/work-orders/{id}` | Header with one primary lifecycle action and a menu (assign, book the visit, hold, not fixed, cancel); overview (problem, access, work, cost and approval, unit availability); tabs Updates (audience chosen before posting, shown in text), Quotes, Work (assignments, time and materials), Photos (stage and caption), History |
| MR-4 to MR-10 | Dialogs | Triage (targets, duplicates, working hours missing, holidays not applied, unit under maintenance), Save and assign; assign and schedule (staff or insured supplier, override with a reason for `maintenance.approve`, visit in the property's time zone, tell the tenant); add, accept, reject quotes; send for approval (quote or estimate); the landlord's written decision with evidence; hold, resume, cancel, start, not fixed; complete with what was done, time, the required "after" photo and the supplier invoice; close with actual cost (nil), who pays, the tenant recharge (`rent.manage`), the unit made available |
| PM-1, PM-2 | `/planned-maintenance` | Schedules with repeats, next due, raised on, supplier and last work order; new and edit with the next three due dates, deactivate and activate |
| SU-1 | `/suppliers` | Insurance in words with its end date, open jobs, last job; filter by insurance; upload insurance with the date cover ends |
| ST-3 | `/settings/maintenance` | SLA targets per priority in minutes, hours or days (company or platform default), working hours per office, emergency categories and guidance, categories that need an "after" photo |
| TJ-1 | `/my-jobs` | Cards by visit then due time: visit, priority and category, place, due in words, status › next step; done today; offline notice; refreshes every two minutes |
| TJ-2, TJ-3 | `/my-jobs/{id}` | The primary action first (Start job, Resume, Mark complete), Call (only while assigned), Directions, add an update (internal or tenant), a photo (camera), time and materials, hold; problem, address, access, entry, photos, updates |
| PT-5, PT-6 | `/portal/tenant/repairs`, `/new`, `/{id}` | Report on a running tenancy (emergency guidance, "No ID or bank numbers"), "We'll be in touch"; repairs with status, visit, assignee's name, timeline, updates for tenants, messages, photos (camera, scanned before others see them), "It's fixed" or "Not fixed"; "Your tenancy has ended" |
| PL-3, PL-4 | `/portal/landlord/approvals`, `/portal/landlord/repairs` | Approvals with amount, limit, supplier and the quote document; approve, or reject with a reason; repairs on their properties without tenant names, landlord updates, messages, photos, the final cost; report on a unit or common area |
| Panels | Property, lease, unit, inspection, contact, portal homes | X-P4 property Maintenance tab (work orders and schedules); X-L8 lease Maintenance tab; X-U2 "Under maintenance" links its work order; X-I4 "Create work order" on poor, damaged, missing or action-required items; X-C4 supplier panel on the contact overview; X-PT "Open repairs" on the tenant home; X-PL "Approvals waiting" and "Open maintenance" on the landlord home |

### 1.2 API support added in M6

| Change | Why |
|---|---|
| `timezone` (the property's) on work orders, the list and the technician's jobs | §11: SLA and visit times in the property's time zone with the zone named |
| `GET /suppliers?filter[contactId]` | X-C4: one supplier's insurance and jobs on the contact record |
| `inspectionItemId` on `POST /work-orders` (source inspection) | X-I4: the item's clean photos become the work order's "before" photos (the same documents, linked; captions stay with the inspection). Refused for another channel, another place, or an item the member cannot see |
| `POST /portal/documents/{id}/download` also opens repair photos and quote documents the contact sees (row-level security, M5), view only, once clean, audited | PT-6 photos and the PL-3 quote document could not be opened from the portal |

All additive (OpenAPI checked against the previous document).

## 2. Requirement checklist

| Item | Source | Result | Evidence |
|---|---|---|---|
| Every P8-W screen except MD-1 | Readiness §11 M6 | ✅ | §1.1; browser spec `work-orders.spec.ts` |
| One work-order model for staff, technicians and portals | User instruction | ✅ | One flow in the browser spec: the tenant's report, staff triage, the technician's job, the landlord's approval |
| Navigation by permission; MS see only My jobs | SH-4 | ✅ | Unit tests; browser spec (technician lands on My jobs, never sees the register) |
| SLA state in words and an icon, never colour only | §10 | ✅ | `DueText`; browser spec |
| Audience chosen before posting, shown in text | §10, P8-D10 | ✅ | Browser spec |
| Primary lifecycle action first; phone targets 44 px | §10 | ✅ | TJ-2 layout; axe at 320 px |
| axe in English and Arabic at desktop and 320 px on every screen, no sideways scroll | §10, ADR-002 | ✅ | Browser spec (staff, technician, tenant, landlord) |
| All labels in English and Arabic; categories and priorities from picklists | §11 | ✅ | Messages check (4,986 keys × 2) |
| Times in the property's time zone with the zone named; durations localised | §11 | ✅ | API test; `DueText` uses Intl units |
| Amounts per currency; references, names and addresses in `<bdi>` | §11, ADR-003 | ✅ | Screens |
| Phone: technicians do everything; other staff open quotes, approval and close on a larger screen | §9, W7-D3 | ✅ | `useNarrow` on MR-1 and MR-3 |
| Portal screens at 320 px | §9 | ✅ | Browser spec |
| Screen budgets | Readiness §10 | ✅ | §8 |

## 3. Review

| # | Finding | Fix |
|---|---|---|
| 1 | The portal could not open repair photos or quote documents (the download allowed shared documents only) | The download also opens a document of a repair the contact sees under row-level security, view only, once clean, audited (§1.2) |
| 2 | Times would have been shown in the member's zone, not the property's (§11) | `timezone` added to the work-order and job summaries |
| 3 | The contact record had no way to read one supplier | `filter[contactId]` on the supplier list |
| 4 | X-I4 says the item's photos are carried; the API had no way to do it | `inspectionItemId` links the item's clean photos as "before" photos (no copy, no caption copy, so one erasure covers both) |
| 5 | Browser test: the quotes table scrolled but could not be reached by keyboard (axe `scrollable-region-focusable`) | The table region is focusable and labelled |
| 6 | Browser test: "Save and assign" was offered only once the work order could be assigned, i.e. never on an untriaged one | Offered to members who may assign; the assign dialog opens on the triaged record |
| 7 | Browser test: closing a dialog opened from the list navigated, and the page briefly had no title | The `?dialog=` parameter is dropped with `history.replaceState` (no navigation) |
| 8 | Phone: the wireframe keeps quotes, approval and closing for larger screens for office staff (§9) | Hidden on phones with a "larger screen" notice; technicians keep everything |
| 9 | The tenant portal menu would have shown Repairs to guarantors, who cannot report | Repairs only for tenants of a lease |
| 10 | The shared browser sign-in helper did not expect My jobs as a landing page | Added |
| 11 | CI run 294: at 320 px in the runner's fonts the photo buttons ("Add a photo for WO-…") widened the page by 8 px (they fitted locally) | The buttons read "Add photo" with the reference in their accessible name; buttons in the technician's actions, photo lists and portal repair cards wrap |
| 12 | CI run 294: OSV-Scanner reported vite 8.3.5 (GHSA-p4f5-76q4-ffq7, critical, fixed in 8.3.7), installed by vitest as a peer | Both apps pin vite 8.3.8 (released 11 November 2026) as a development dependency; an override does not reach auto-installed peers. No exception added |

## 4. Tests

| Suite | Result |
|---|---|
| SQL, `verify.sh` | **47 migrations, 31 files passed** (no migration in M6) |
| API (`test:ci`) | **68 files, 780 tests passed** (CI run 295); coverage 96.22 % statements, 90.22 % branches (thresholds 95 % and 90 %). New: `m6-screen-support.e2e.test.ts` (3); `m5-portal-repairs.e2e.test.ts` extended (portal downloads) |
| API performance | **19 files, 24 tests passed** (performance run 63); maintenance p95 93 ms, portals p95 126 ms |
| Web unit, messages | 23 files, 138 tests (new: `test/maintenance/maintenance.test.ts`, 8); 4,986 keys × 2 languages (+579) |
| Browser | **126 tests passed, none flaky** (CI run 295). New: `work-orders.spec.ts` (7) |
| Web performance | **Passed** (performance run 63): 48 screens within budget, nine of them new (§8) |
| Lint and typecheck | API and web clean (9 existing web warnings) |

### 4.1 What the new tests cover

- **API (`m6-screen-support.e2e.test.ts`, 3):** the property's time zone on a work order, the list and the technician's jobs; one supplier by contact, several, unknown, invalid, another company; a work order from an inspection item: wrong channel, other place and unknown item refused, the clean photo carried as "before" (pending one not), the same document linked to both, the audit, an item without photos, another company refused.
- **API (`m5-portal-repairs.e2e.test.ts`, extended):** a repair photo opens from the portal only once clean, for the tenant and the landlord who see the repair, not another landlord or tenant, audited; the quote document opens for the deciding landlord, not the tenant.
- **Unit (`maintenance.test.ts`, 8):** navigation by role (sections, My jobs, settings, quick create), the technician's landing page and phone bar, Approvals and Work orders current, SLA durations, SLA targets in units, the list's default "open" and fixed filters.
- **Browser (`work-orders.spec.ts`, 7):** every staff maintenance screen and tab (and the panels on property, lease and contact records) passes axe at 1280 and 320 px without sideways scroll, in English and Arabic; triage from the queue opens assignment, the SLA clock in words with the zone, an update posted to an audience shown in text, the approval wait named; the technician lands on My jobs, the job shows the primary action, Call and the tenant update, the register shows nothing of other work, in both languages; the tenant reports a problem and sees tenant updates but not internal ones, in both languages; the landlord approves the quote above their limit, sees no tenant name, in both languages.

### 4.2 Earlier code changed

| Item | Change | Reason |
|---|---|---|
| Navigation, app shell (SH-1 to SH-3) | Maintenance section, badges, My jobs landing and phone bar | SH-4 |
| Property record (P-2), units tab (P-4), lease record (LS-2), contact record (C-2), inspection record (IN-2) | Maintenance tab, work-order link, supplier panel, "Create work order" | X-P4, X-U2, X-L8, X-C4, X-I4 |
| Tenant and landlord portal shells and homes (PS-1, PT-1, PL-1) | Repairs and Approvals in the menus; repair and approval cards | X-PT, X-PL |
| Portal documents (L5) | Repair documents open view only once clean | §3 #1 |
| Work orders, jobs, suppliers (M1, M2, M5) | Additive fields and filter (§1.2) | §3 #2 to #4 |
| `e2e/support/fixtures.ts` | Sign-in expects My jobs as a landing page | §3 #10 |
| `e2e/perf.spec.ts` | Nine maintenance screens added to the screen budgets | §8 |
| `apps/api/package.json`, `apps/web/package.json`, `pnpm-lock.yaml` | vite 8.3.8 pinned for the tests | §3 #12 |

## 5. Security impact

- Screens follow the API's permissions and can* flags; the API and the database decide. Maintenance Staff see only My jobs (assigned scope); portal users only their portal screens.
- The reporter's phone appears only on the technician's job while assigned (W8-D6), and its showing is audited (M5).
- Portal downloads of repair documents are limited by row-level security to repairs the contact sees, need a clean scan, are view only and audited.
- Carrying inspection photos to a work order needs `inspection.view` on the inspection and `maintenance.create` on the place; the documents are linked, not copied.
- Directions open OpenStreetMap with the property's address only when the technician taps it (§9 M6-D7).

## 6. Compliance impact

- No new personal data. Captions of carried inspection photos are not copied, so erasure of inspection captions (T-D15) is unaffected.
- Accessibility (WCAG 2.2 AA target, axe 2.1 A/AA rules): every new screen checked in English and Arabic at desktop and 320 px.
- Localisation: 579 new message keys in English and Arabic; plural forms per language; durations, dates and amounts through Intl.

## 7. Audit impact

New: `maintenance.photo_added` with `fromInspectionItem` when photos are carried; `document.viewed` with `portal: true` when a repair document opens in the portal. Every action on the screens is one of the audited M1 to M5 actions.

## 8. Performance impact

Performance run 63 (`d64f16a`); production build, budgets: time to data and LCP under 4,000 ms, JavaScript transferred under 300 KB:

| Screen | Time to data | LCP | Script |
|---|---|---|---|
| Work orders (MR-1) | 272 ms | 360 ms | 235 KB |
| Report a problem (MR-2) | 249 ms | 348 ms | 254 KB |
| Lease maintenance tab (X-L8) | 348 ms | 296 ms | 289 KB |
| Planned maintenance (PM-1) | 263 ms | 332 ms | 261 KB |
| Suppliers (SU-1) | 230 ms | 320 ms | 260 KB |
| Maintenance settings (ST-3) | 349 ms | 340 ms | 228 KB |
| My jobs (TJ-1) | 220 ms | 284 ms | 263 KB |
| Tenant repairs (PT-6) | 214 ms | 252 ms | 230 KB |
| Tenant report (PT-5) | 342 ms | 284 ms | 230 KB |

The API figures are unchanged by M6 (maintenance p95 93 ms over 159 requests; portals p95 126 ms); every earlier screen and file stayed within budget in the same run.

## 9. Decisions taken in M6 (approved)

| ID | Decision | Reason |
|---|---|---|
| M6-D1 | **One work-order model in every screen**: staff, technician and portal screens use the same work orders and endpoints; no screen keeps its own copy of a job | User instruction; P8-W |
| M6-D2 | **Staff reports add photos after reporting**: the report form sends the problem, then opens the new work order's Photos tab (photos upload to the work order, W8-S1); from an inspection item its clean photos come with it | MR-2, X-I4 |
| M6-D3 | **Times in the property's time zone, the zone named** on SLA, visit and record times for staff and technicians; portal users see their browser's zone (L6-D7) | §11 |
| M6-D4 | **Navigation**: badges for unassigned and awaiting-approval work in scope; My jobs also for staff who can be assigned work (`maintenance.update`); Maintenance Staff land on My jobs with only My jobs on the phone bar | SH-4 |
| M6-D5 | **Phones**: technicians do everything on a phone; other staff report, read, post updates, hold and resume there, and are sent to a larger screen for quotes, approval and closing | §9, W7-D3 |
| M6-D6 | **Repair documents in the portal** open view only, once clean, for those who see the repair; downloads stay for shared documents | PT-6, PL-3 |
| M6-D7 | **Directions** open OpenStreetMap search with the address in a new tab, only when the technician taps it; no map is embedded | TJ-2 |
| M6-D8 | **Supplier panel** on the contact overview for suppliers, to staff who see maintenance; insurance uploaded with the date cover ends | X-C4, P8-D7 |
| M6-D9 | **"Save and assign"** in triage for members who may assign; the assignment opens on the triaged work order | MR-4 |
| M6-D10 | **SLA targets entered in minutes, hours or days**, stored in minutes; resolution not sooner than response | ST-3 |

## 10. Risks and open items

| # | Risk | Rating | Owner / when |
|---|---|---|---|
| M6-R1 | The technician's job needs a connection (no offline, P8-D11); the screen says when the browser is offline | Medium | P8-D11 by design; revisit after field use |
| M6-R2 | The maintenance dashboard (MD-1) and SLA performance reporting are not on screen until M7 | Low | M7 |
| M6-R3 | Directions use a public map service chosen by the technician's tap; a company may prefer another | Low | Settings in a later phase if asked |
| M6-R4 | Staff photos are added after the report is sent, one more step than the wireframe drawing | Low | M6-D2 for approval |
| M6-R5 | The inspection API suite (L4) failed once locally when run next to ten other suites and passed alone and in CI runs 294 and 295 | Low | Watch in CI |
| M6-R6 | The lease Maintenance tab transfers 289 KB of script against the 300 KB budget (the lease record and the work-order list together) | Low | Split the tab's code if it grows (M7) |

## 11. GitHub references

| Item | Reference |
|---|---|
| CI | Run 295 (`d64f16a`): success, all six jobs (SQL 47 migrations, 31 files; API 68 files, 780 tests, 96.22 % / 90.22 %; web lint, typecheck, messages, unit tests and build; browser 126 passed, none flaky; gitleaks; OSV) — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/50115909905. Run 294 (`d82d67e`) failed on three phone-width checks and OSV (§3 #11, #12) |
| Performance | Run 63 (`d64f16a`): success, both jobs (API 19 files, 24 tests; web screens) — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/50115973419. Run 62 measured `d82d67e` (also green) |

## Approval

| Item | Decision | Date |
|---|---|---|
| M6 | **Approved and closed** | 17 December 2026 |
| M6-D1 to M6-D10 | **Approved**, each individually | 17 December 2026 |
| M6-R1 to M6-R6 | **Reviewed and accepted**, each individually; M6-R6 (lease Maintenance tab script size) to be monitored in M7 | 17 December 2026 |
