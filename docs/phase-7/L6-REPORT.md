# Phase 7 · Milestone report: L6 Lettings screens, portal screens, printable reports and receipts

| | |
|---|---|
| Date | 9 December 2026 |
| Branch | `phase-7/readiness`. Commits: `7209fce` (web API types), `57e9e16` (API for the screens: bank accounts, ledger entry parts, ledger CSV export, split invitation counts), `b945408` (navigation, queue badges, upload helpers), `138e5bb` (lettings components, history API, messages), `99a99aa` (rent, receipts, bank import, settings, route pages), `439c1e9` (cross-record links), `60a6ec0` (tenant and landlord portal), `34a8623` (web unit tests), `bdcf3c8` (browser journeys and screen performance; §3 findings 1 and 2), `0210932` (§3 findings 3 to 7: wireframe gaps, keyboard access, read-only fields, spec order), `ef9e178` (report). CI: run 246 and performance run 38 green (§11) |
| Approvals | L5 approved with L5-D1 to L5-D17 and risks L5-R1 to L5-R8 (9 December 2026). Earlier: L4, L3, L2, L1, P7-0, ADR-009, P7-W (W7-D1 to W7-D8) and their decisions |
| Scope | Readiness report §11, L6: the screens to the approved wireframes. Wireframes SH-3, MA-1, MA-2, LS-1 to LS-7, RL-1, RC-1 to RC-4, RR-1, RP-1 to RP-7, AR-1, AR-2, DP-1, IN-1 to IN-3, ST-2, PS-1, PT-1 to PT-4, PL-1, PL-2, PD-1, PI-1, and the panels X-C3, X-D9, X-U1. Printable receipt (L5-D17), statement of account and inspection report (L4-D14). Phone scope W7-D3. Accessibility (wireframes §13), localisation and right to left (§14) |
| Not in scope | RD-1 rent dashboard (L7, readiness §11). Delivery of invitation emails (Phase 12, L5-R1). Landlord statements (Phase 9) and repair requests and work orders (Phase 8). Exposure to real external users (#6, #21, #28; W7-R5) |
| Result | **L6 approved** (9 December 2026). Decisions in §9, risks in §10 |

## 1. Deliverables

### 1.1 Staff screens

| Area | Wireframes | Routes |
|---|---|---|
| Navigation (SH-3, W7-D1) | SH-3 | Lettings section (agreements, leases, renewals, inspections) and Rent section (charges, receipts, to allocate, arrears, cheques), by permission; queue badges for renewals due, receipts to allocate and cheques due, counted by the API in the member's scope; Create menu: lease, receipt |
| Management agreements | MA-1, MA-2 | `/agreements`, `/agreements/new`, `/agreements/{id}` (terms, activate, suspend, end, documents, activity), `/agreements/{id}/edit` |
| Leases | LS-1 to LS-7 | `/leases` (filters, ending within 30/60/90 days), `/leases/new` (also from a letting deal), `/leases/{id}` with tabs Parties (LS-4, portal access PI-1), Ledger (RL-1), Reviews (RR-1), Deposit (DP-1), Inspections, Arrears (AR-2), Documents, Activity; send for signature and activate (LS-5), notice, end and close (LS-6), renewal (LS-7); `/leases/{id}/edit`; `/renewals` |
| Rent | RL-1, RC-1 to RC-4, RR-1 | Ledger tab with running balance, ageing, "as of" date, upcoming charges and CSV export; `/rent/charges`; add, adjust, waive and cancel dialogs with the server's preview |
| Receipts | RP-1 to RP-7 | `/rent/receipts` (record a receipt), `/rent/receipts/{id}` (allocate, reverse an allocation, clear, bounce, refund, void), `/rent/imports` (bank file: upload, check, match, commit; queue), `/rent/to-allocate`, `/rent/cheques` |
| Arrears | AR-1, AR-2 | `/rent/arrears` (ageing buckets, next action due), Arrears tab (actions, payment plan and instalments) |
| Deposits and inspections | DP-1, IN-1 to IN-3 | Deposit tab (register, protect, deduct, return); `/inspections`; `/inspections/{id}` (items, photos per item, finish and sign off) |
| Settings | ST-2 | `/settings/lettings`: charge lead days, signed-lease rule, arrears steps, inspection areas, payment instructions (W7-A2) |
| Panels on existing records | X-C3, X-D9, X-U1 | Contact record: Lettings tab (rent balance per currency, portal access, leases); letting deal at offer accepted: "Create draft lease" (LS-2 prefilled); property record: Leases tab (each unit with its current lease, then every lease) |
| Phone (W7-D3) | §12 | Below 768 px, allocation, bank import and charge corrections (adjust, waive, cancel) say "Open on a larger screen"; reading, recording a receipt, cheques and arrears actions work |

### 1.2 Portal screens

| Area | Wireframes | Routes |
|---|---|---|
| Shell and sign-in | PS-1 | `/portal` (tenant first when both), top bar with company, portal switch, language (EN / عربي), account menu (switch portal or company, two-step sign-in, sign out), "access ended on" banner, bottom bar on phones; landlords without a second step are sent to step up first (P7-D12) |
| Tenant | PT-1 to PT-4 | `/portal/tenant` (lease cards: amount due, next due, recent payments with receipt links, how to pay), `/portal/tenant/leases/{id}` (terms, parties by name, deposit, inspections), `/portal/tenant/leases/{id}/payments` (statement of account), `/portal/tenant/receipts/{id}`; guarantors see the balance without payments or receipts |
| Landlord | PL-1, PL-2 | `/portal/landlord` (properties with units let and vacant, rent due and received this month; S4 listing activity; "statements will appear here once Finance is available"), `/portal/landlord/properties/{id}` (units, current tenancy and deposit, twelve months of rent, agreements) |
| Documents | PD-1 | `/portal/tenant/documents`, `/portal/landlord/documents` (view inline or download, as shared) |
| Invitations | PI-1 | `/portal-invitation?token=…`: sign in with the invited email, accept, the portal opens; a malformed link explains what to do |

### 1.3 Printable reports and receipts

| Print view | Route | Notes |
|---|---|---|
| Receipt (staff) | `/rent/receipts/{id}/print` | Company, receipt reference, payer, lease, amount, method, allocations |
| Receipt (tenant) | `/portal/tenant/receipts/{id}` | The same receipt, printable from the portal (L5-D17) |
| Statement of account (tenant) | `/portal/tenant/leases/{id}/payments` | Print or save as PDF |
| Inspection report | `/inspections/{id}/print` | Items, conditions, photos and sign-off (L4-D14) |

Each print view hides navigation in print and is saved as PDF from the browser (L6-D9).

### 1.4 API added for the screens

| Endpoint | Purpose |
|---|---|
| `GET /bank-accounts` | Active accounts to choose from (RP-2, RP-3, DP-1, ST-2), masked to the last four digits, by purpose, company-wide plus the member's offices; managed in Finance (Phase 9) |
| `GET /leases/{id}/history`, `GET /management-agreements/{id}/history` | The audit trail of the record (MA-2, LS-3 Activity), newest first, in scope only |
| `POST /leases/{id}/ledger/exports` | The ledger as CSV through the export pipeline (L2-D11): `lease.export`, purpose, audit, requester-only download |
| `GET /contacts/{id}/rent-balance` | X-C3 Rent panel: balance per currency over the leases the contact is tenant, co-tenant or guarantor of, with the ledger's definition, within the member's `rent.view` scope |
| Ledger entries (staff and portal) | Carry the charge description, receipt reference and status, and the adjustment reason (staff only), so each screen words the entry in its own language |
| Admin dashboard | Counts staff and portal invitations separately (closes L5-R6) |

The OpenAPI contract adds 6 paths (6 operations); changed schemas are additions only. No migration: L6 adds no table or column.

Earlier work (Buildora, Praiseflow, Cleanora, Phases 1 to 6, P7-0, L1 to L5) is unchanged, apart from the items in §4.3.

## 2. Requirement checklist

| Item | Wireframe | Result | Evidence |
|---|---|---|---|
| Lettings and Rent navigation with badges (W7-D1) | SH-3 | ✅ Met | Unit tests (navigation); browser sweep |
| Management agreements list and record | MA-1, MA-2 | ✅ Met | Browser sweep EN/AR |
| Leases: list, new (and from a deal), record, parties, signature and activation, notice, end, close, renewal | LS-1 to LS-7, X-D9 | ✅ Met | Browser sweep EN/AR; unit tests (lease state helpers) |
| Rent ledger with running balance, ageing, "as of", export | RL-1 | ✅ Met | Browser journey; API tests (entry parts, export) |
| Charges: add, adjust, waive, cancel, with correction path explained (W7-R2) | RC-1 to RC-4 | ✅ Met | Browser sweep; unit tests (amount maths) |
| Rent reviews | RR-1 | ✅ Met | Browser sweep |
| Receipts: record, import, allocate, queue, cheques, bounce, refund, void | RP-1 to RP-7 | ✅ Met | Browser sweep; unit tests (unwind actions) |
| Arrears list and tab, payment plans | AR-1, AR-2 | ✅ Met | Browser sweep; unit tests (instalments) |
| Deposit; inspections on a tablet, finish and report | DP-1, IN-1 to IN-3 | ✅ Met | Browser sweep; print view |
| Lettings settings, including payment instructions; "not set up" (W7-R3) | ST-2 | ✅ Met | Browser sweep |
| Contact Rent, Leases and Portal panels | X-C3, PI-1 | ✅ Met (§3 finding 3) | API test; browser journey |
| Unit current lease and occupancy | X-U1 | ✅ Met (§3 finding 3) | Unit test; browser journey |
| Phone scope (W7-D3) | §12 | ✅ Met (§3 finding 3) | Browser journey at 320 px |
| Portal shell, language, MFA step-up, access ended | PS-1 | ✅ Met | Browser journeys (tenant, landlord) |
| Tenant home, lease, payments and receipts; guarantor view | PT-1 to PT-4 | ✅ Met; tables scroll inside their region on phones (L6-D12) | Browser journey; unit tests (portal navigation) |
| Landlord home and property | PL-1, PL-2 | ✅ Met; statements with Phase 9 | Browser journey |
| Portal documents | PD-1 | ✅ Met | Browser journey |
| Invitation link and acceptance | PI-1 | ✅ Met | Browser journeys; web server tests |
| Printable receipt, statement, inspection report | L5-D17, L4-D14 | ✅ Met | Browser sweep (print views) |
| WCAG 2.2 AA: axe in English and Arabic, desktop and 320 px, every screen (§13) | All | ✅ Met: every staff list, record and tab, and every portal screen | Browser suite |
| Right to left, `<bdi>` for mixed direction, Arabic plurals (§14) | All | ✅ Met; 4,348 keys in both languages | Message check; browser suite |
| Screens ready within 4,000 ms, script within 300 KB | Verification §2 | ✅ Met (§8) | Web performance run |
| Rent dashboard | RD-1 | ⏭ L7 (readiness §11) | — |

## 3. Review

The screens, the API additions and the tests were re-read adversarially before this report, and the new browser journeys were run against the full stack. The findings below were fixed in L6:

| # | Finding | Fix |
|---|---|---|
| 1 | **Tenant statement scrolled sideways at 320 px** (147 px). The table scrolled inside its region, but its visually hidden caption is absolutely positioned and its containing block lay outside the non-positioned region, so the caption widened the page | Portal and lettings table regions are positioned, so the caption is clipped with the table (`bdcf3c8`); the overflow check now names the element that sticks out |
| 2 | **Arabic receipt link label** "إيصال الدفعة …" did not contain its visible text "الإيصال" (axe `label-content-name-mismatch`) | Reworded "الإيصال للدفعة …" (`bdcf3c8`) |
| 3 | **Three wireframe items were missing** on review against P7-W: the contact Rent panel (X-C3), each unit's current lease (X-U1), and the phone scope (W7-D3) | `GET /contacts/{id}/rent-balance` with API tests; the Rent panel; the occupancy table; "Open on a larger screen" for allocation, bank import and corrections (`0210932`) |
| 4 | **Lettings tables were not reachable by keyboard when they scroll** (axe `scrollable-region-focusable`), found by the new Arabic sweep of the staff records, where the wider Arabic text made the ledger scroll | Each lettings table region is focusable and named by its caption, as the shared tables and the portal already were (`0210932`) |
| 5 | **Read-only members could open two settings dropdowns** (arrears step action, payment instruction account); the API refused the save | Both are disabled without `settings.manage` or in a read-only company (`0210932`) |
| 6 | **CI run 244: two earlier specs failed** (property register expected 56 rows, saw 57; map "No location: 1" saw 2): the new spec ran before them (files run in name order on one worker) and its villa joined their counts | The spec is named to run last (`tenancies.spec.ts`), with the reason in the file (`0210932`); earlier specs unchanged |
| 7 | **CI run 238: web coverage below the thresholds** (lines 85.71 %) when the lettings helpers landed before their tests | Unit tests for the helpers (`138e5bb`); now 97.93 % statements, 92.8 % branches |
| 8 | **Test data:** the first allocation in the journey data picked the first posted charge, which was the pro-rated first period, and was refused as above the outstanding amount | The journey data allocates to the first full month (`bdcf3c8`) |

Observed and not changed: when a portal user opens a staff address, the staff layout redirects them to `/portal` after its API lookups, and the web server logs one `TypeError: controller[kState].transformAlgorithm is not a function`. The redirect works (asserted in the tenant journey). The log comes from Next's streamed response being cut off by the redirect after the response had started; the signed-out redirect, which happens before any lookup, does not log it. L6-R5.

## 4. Tests

| Suite | Result |
|---|---|
| SQL, `verify.sh` | **40 migrations, 24 files passed** (no L6 migration) |
| API (`test:ci`) | **60 files, 682 tests passed** on the final commit; coverage 96.26 % statements, 90.30 % branches (thresholds 95 % and 90 %). New: `l6-api.e2e.test.ts` (6) |
| API performance (`test:performance`) | **18 files, 22 tests passed** (performance run 38, §8) |
| Web unit (`vitest`) | **22 files, 127 tests passed**; coverage 97.93 % statements, 92.8 % branches. New: `lettings.test.ts` (15), `portal.test.ts` (6); added to `upload`, `hooks`, `auth-flow`, `routes` tests |
| Web messages | **4,348 keys in English and Arabic** |
| Browser (Playwright, axe, English and Arabic, 320 px to desktop) | **116 tests passed, none flaky** (CI run 246), including the new `tenancies.spec.ts` (7 tests) |
| Web performance (Playwright) | **38 screens within budget**, 10 of them new in L6 (§8) |
| Lint and typecheck | API and web clean (9 existing web warnings, none new) |

### 4.1 What the browser journeys cover (`tenancies.spec.ts`)

- **Staff, English:** every lettings list, form, record and tab (35 addresses: agreements, leases and their 8 tabs, renewals, inspections and the inspection report, charges, receipts and the receipt print, to allocate, cheques, imports, arrears, settings, the contact Lettings tab and the property Leases tab), each at 1280 px and at 320 px, with axe and no sideways scroll.
- **Staff, details:** the ledger shows the payment; the Parties tab shows portal access; the receipt prints its amount; the contact shows "Owes …" across one lease; the property shows the unit's current lease and tenant; on a phone the ledger shows "Open on a larger screen" and no Adjust button, on a desktop it shows Adjust.
- **Staff, Arabic:** every list (Doha company), and every Accra record and tab read by a property manager in Arabic, right to left, axe at both widths.
- **Tenant:** from the invitation link: sign in, accept, the portal opens on the tenant home with amount due, how to pay and the receipt link; a staff address returns them to the portal; home, lease, statement, receipt and documents at both widths with axe, in English and, after the language switch, in Arabic; parties are shown by name without contact details.
- **Landlord:** accepts, is asked for the second step, sees the property, its tenancy and the Finance notice, never the tenant's contact details; the three landlord screens in English and Arabic.
- **Broken link:** a malformed invitation link explains what to do, with axe.

### 4.2 What the unit and server tests cover

- Lettings helpers: amounts and money maths in minor units, instalment splitting, notice dates, monthly dates, lease state rules (editable, cancellable, live), ledger wording, renewal and cheque queues, navigation per permission, current lease per unit, balance wording.
- Portal: portal choice and navigation (lease and payments links only with exactly one lease; payments for tenants only), payment-method labels with the fallback, receipt unwind actions, access state.
- Upload: document type and size checks before any request, CSV accepted however the system labels it, idempotent ticket, scan wait with deadline and abort.
- Server: the portal membership is confirmed through `/portal/me` (staff confirmation refused), page context for portal users and `ep_lang`, landlord MFA required, the BFF lets only `me` and `portal-invitations/accept` through without a company.
- API (`l6-api.e2e.test.ts`): bank accounts masked and scoped; ledger entry parts; the CSV export (purpose, permission, scope, audit, requester-only download, no payer names); history newest first and in scope; the contact rent balance equal to the sum of the ledgers, tenants and guarantors only, per currency, contact and lease scope, other company, unknown and malformed ids.

### 4.3 Earlier tests and code changed

| Item | Change | Reason |
|---|---|---|
| `test/lib/hooks.test.tsx` (Phase 5) | The expected error names both providers: "useFormat outside SessionProvider or FormatZoneContext" | `useFormat` also works in the portal, which has no staff session |
| `test/server/routes.test.ts` (Phase 4) | Two more BFF requests (the invitation allowance) | PI-1 acceptance comes before a company is chosen |
| `test/lib/upload.test.ts` (Phase 4) | Lettings document tests added; earlier tests unchanged | W7-A1 uploads |
| `apps/api/test/dashboards.e2e.test.ts` (Phase 5) | Expects the portal invitation counts beside the staff ones | L5-R6 closed |
| `apps/api/test/portal.e2e.test.ts` (L5) | Expects the new entry parts | Additions only |
| `apps/api/test/portal.performance.test.ts` (L5) | Also times the contact rent balance | §8 |
| `select-company` page and picker (Phase 4) | Portal memberships open their portal; the "portal coming soon" text removed | PS-1 |
| `deal-record.tsx` (S3) | A letting deal at offer accepted offers "Create draft lease"; the S3 note that letting deals stop there removed | X-D9 |
| `(app)/layout.tsx`, `app/page.tsx`, sign-in page | Portal users go to `/portal` | L6-D13 |
| `e2e/support/sales-data.ts` (S7) | `accessToken` exported for the lettings data | Reuse |
| `e2e/perf.spec.ts` (Phase 4) | Lettings and portal screens added; one results file written at the end | §8 |

## 5. Security impact

- **No new access.** The screens call the existing endpoints with the member's own session; every permission and scope is the API's (L1 to L5). Buttons follow the same permissions and the read-only company banner, so a member is not offered what the API would refuse.
- **New endpoints:** `GET /contacts/{id}/rent-balance` requires `rent.view`; the contact must be within the member's `contact.view` scope (else 404) and only leases within the `rent.view` lease scope are summed. `GET /bank-accounts` shows the last four digits only. The ledger export needs `lease.export` and a purpose and is downloaded by its requester only.
- **Portal separation:** portal users are sent to `/portal` from staff pages (the API refuses staff endpoints to them in any case); the BFF forwards no company-less request except `me` and `portal-invitations/accept`; choosing a portal company is confirmed through `/portal/me`.
- **Invitation tokens** stay in the address only, are sent once to the API on acceptance, and the invitation page sets `Referrer-Policy: no-referrer`; a token that is not 43 base64url characters is rejected before any request.
- **Exposure:** the portals are built and tested locally only; no real external user before #6, #21 and #28 (W7-R5).
- **Isolation:** the API tests include another company; the browser journeys use the tenant's and landlord's own sign-ins and check that other parties' contact details do not appear.

## 6. Compliance impact

- ADR-008: history screens read the append-only audit log; nothing on screen edits money in place (corrections are adjustments, reversals or waivers).
- ADR-009: free-text fields on inspections and arrears carry the hints of W7-R4; no screen shows erased data; erasure blockers from L5 are shown as the API words them.
- No legal values are invented (P7-D3); empty lettings settings leave the rent schedule idle and the screen says so (W7-D7, W7-R3).

## 7. Audit impact

L6 adds one audited action: `lease.ledger_exported` (with the export id, row count and "as of" date). The rent-balance, bank-account and history reads are not audited, as with the other lettings reads. Every write from the screens is audited by the L1 to L5 endpoints it calls.

## 8. Performance impact

**Web screens** (performance run 37 and the local run, production build, Playwright; budgets: ready 4,000 ms, LCP 4,000 ms, script 300 KB):

| Screen | Ready | LCP | Script |
|---|---|---|---|
| Lease register (LS-1) | 408 ms | 392 ms | 251 KB |
| Lease record (LS-2) | 365 ms | 364 ms | 283 KB |
| Lease ledger (RL-1) | 665 ms | 408 ms | 283 KB |
| Receipts (RP-1) | 349 ms | 104 ms | 262 KB |
| Receipt print | 639 ms | 428 ms | 262 KB |
| Arrears (AR-1) | 288 ms | 408 ms | 254 KB |
| Tenant home (PT-1) | 373 ms | 340 ms | 224 KB |
| Tenant lease (PT-2) | 609 ms | 388 ms | 224 KB |
| Tenant statement (PT-3) | 381 ms | 356 ms | 224 KB |
| Tenant receipt (PT-3) | 393 ms | 392 ms | 224 KB |

The 28 earlier screens stayed within budget (slowest: property map 1,175 ms ready, 538 KB with its map budget of 600 KB).

**API** (performance run 38 on `ef9e178`, 18 files, 22 tests): unchanged by the screens. L1 lettings p95 98 ms; L2 rent p95 364 ms, daily job 12.5 s; L3 receipts p95 309 ms, arrears workflow 1.4 s; L4 tenancy end p95 68 ms, renewal job 2.4 s; L5 portals p95 74 ms, access job 1.4 s; all earlier files within their budgets. The contact rent balance is timed with the L5 staff requests at 20,000 leases and 260,000 charges: slowest 7 ms (budget p95 1,000 ms).

## 9. Decisions taken in L6 (for approval)

| ID | Decision | Reason |
|---|---|---|
| L6-D1 | **Queue badges** (renewals due, receipts to allocate, cheques due) count up to 100 rows in the member's scope and show "99+" beyond; refreshed each minute; hidden at zero | SH-3; one bounded request per badge instead of a count endpoint per queue |
| L6-D2 | **Bank accounts** are chosen from `GET /bank-accounts` (active, masked to the last four, company-wide plus the member's offices); they are created and managed in Finance (Phase 9) | RP-2, RP-3, DP-1, ST-2 need a list; account management belongs to Finance |
| L6-D3 | **Ledger entries carry their parts** (charge description, receipt reference and status; the adjustment reason for staff only), and each screen words the entry in its own language | Server text was English only; the portal keeps reasons internal (L5) |
| L6-D4 | **Ledger CSV** goes through the export pipeline (L2-D11): `lease.export`, a purpose, audit, requester-only download; payer names are left out | Same controls as every other export |
| L6-D5 | **History** of leases and agreements is read from the audit log; an action without a label is shown by its code | ADR-008; no second history store |
| L6-D6 | **Contact Rent panel** shows the balance per currency across the leases the contact is a tenant, co-tenant or guarantor of, with the ledger's definition (charges posted and due by each property's today, with adjustments, less allocations), within the member's `rent.view` scope | X-C3; the panel and the ledgers agree; currencies are never added together (ADR-003) |
| L6-D7 | **Portal times** are shown in the browser's time zone; dates (due dates, business dates) are shown as stored | `/portal/me` carries no time zone; dates are business dates already (§14) |
| L6-D8 | **Portal language** for a person without a staff locale is the EN / عربي choice in the portal (cookie `ep_lang`, one year), else the browser's language | PS-1; portal users have no staff settings page |
| L6-D9 | **Receipts, the statement and the inspection report are print views**, saved as PDF by the browser; no PDF library | L4-D14, L5-D17; no server rendering or new dependency |
| L6-D10 | **Payment methods in the portal** are named from the portal's own messages for the methods the company uses (cash, cheque, bank transfer, mobile money, card, standing order, direct debit), else "Other method" | Portal users cannot read company picklists |
| L6-D11 | **Landlord listing activity** (S4) on the landlord home shows counts per property; it is hidden if the S4 view is refused; no listing detail page in the portal in Phase 7 | Keeps S4 as built; the detail page is not in the L6 wireframes |
| L6-D12 | **Portal tables on phones**: the statement and the landlord's twelve months stay tables that scroll inside a labelled, keyboard-reachable region; the lease cards, lists and receipt are cards | Wireframes §12 says "tables become cards"; a statement of account reads as columns, and the same table prints. For approval as a variation |
| L6-D13 | **Portal users never see staff pages**: the staff layout, the start page and sign-in send them to `/portal`; staff layouts need a staff session | PS-1; the API refuses them anyway |
| L6-D14 | **Invitation link** is `/portal-invitation?token=…` (web app), with no referrer; Phase 12 delivery will use it | PI-1; L5-R1 |
| L6-D15 | **Phone scope** (W7-D3): below 768 px, allocation (and reversing an allocation), bank import, and adjust, waive and cancel say "Open on a larger screen" | W7-D3 lists adjustments; waive and cancel are the same correction family (RC-3, RC-4) |
| L6-D16 | **Unit occupancy** (X-U1): the property's Leases tab lists each unit with its live lease (active, periodic or under notice) or "No current lease", then every lease | X-U1 |
| L6-D17 | **"Create draft lease"** is offered on a letting deal at the offer-accepted stage | X-D9 says "terms agreed"; the sales pipeline (S3) has no such stage class, and offer accepted is where the terms are settled |
| L6-D18 | **Agreements on a unit** are filtered on the client from the property's agreements; the lease list does not offer a deal filter | No API change for a list of a handful of rows; noted in L6-R3 |

## 10. Risks and open items

| # | Risk | Rating | Owner / when |
|---|---|---|---|
| L6-R1 | Portals shown to real users before #6, #21 and #28 (W7-R5) | High (launch) | Local only (readiness §6.4) |
| L6-R2 | Print views depend on the browser's print to PDF: page breaks and headers differ between browsers | Low | Phase 9 statements may need server PDFs; revisit then |
| L6-R3 | Two lists filter on the client (agreements of a unit; no per-lease arrears column on LS-1) | Low | L7 (performance at scale): add `filter[unitId]` to agreements and an arrears column if the lists grow |
| L6-R4 | Portal times use the browser's time zone (L6-D7): a tenant abroad sees times in their own zone | Low | Add the company time zone to `/portal/me` if users ask |
| L6-R5 | A portal user who opens a staff address is redirected correctly, but the web server logs one stream `TypeError` (§3) | Low | Watch with the Next.js and Node.js upgrades; alternative is to keep the membership type in the session so the redirect happens before any lookup |
| L6-R6 | The browser suite is order-dependent: the lettings data must run after the specs that count Accra records | Low | Named and documented (§3 finding 6); a per-spec company would remove it |
| L6-R7 | The queue badges count at most 100 rows (L6-D1) | Low | A count endpoint if a queue routinely exceeds 99 |

Earlier risks affected by L6: **L5-R6 closed** (staff and portal invitations counted separately). L5-R1 (delivery), L5-R3 (statements, work orders) unchanged.

## 11. GitHub references

| Item | Reference |
|---|---|
| CI | Run 246 (`ef9e178`, includes `0210932`): success, all six jobs (SQL; API 60 files, 682 tests, 96.26 % / 90.30 %; web 22 files, 127 tests, 97.93 % / 92.8 %; browser 116 passed, 0 flaky; gitleaks; OSV) — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/48269540500 |
| Earlier L6 runs | 245 (`0210932`): cancelled by the report push (same code as 246). 243 (`34a8623`): success. 242 (`60a6ec0`): success. 244 (`bdcf3c8`): failed, two earlier specs counted the new data (§3 finding 6). 238 (`b945408`): failed, web coverage (§3 finding 7). 235 to 237 and 239 to 241: cancelled by later pushes |
| Performance | Run 38 (`ef9e178`): success, both jobs — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/48273242020. Run 37 (`bdcf3c8`): success, both jobs — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/48264600309 |

## Approval

| Item | Decision | Date |
|---|---|---|
| L6 | **Approved** | 9 December 2026 |
| L6-D1 to L6-D18 | **Approved**, including the L6-D12 variation from wireframes §12 | 9 December 2026 |
| L6-R1 to L6-R7 | **Reviewed and accepted** | 9 December 2026 |
