# Phase 7 · Milestone report: L5 Tenant and landlord portals, portal invitations and payment instructions

| | |
|---|---|
| Date | 9 December 2026 |
| Branch | `phase-7/readiness`. Commits: `2a94243` (L4 approvals recorded), `0ecc140` (migration 0040, SQL suite 23), `5d92f10` (portal API), `ee7295e` (performance test), `6be0bca` (S4 and staff invitations under the portal rules, §3 findings 1 and 2), `480b8a5` (dependency scan, §3 finding 4), `3674139` (edge-case tests, performance test in `test:performance`), `cc97f1a`, `0ec7ea6` (performance test set-up, §3 findings 8 and 9), and the report commits. CI run 233 on `0ec7ea6` (the last commit changing code or tests): success |
| Approvals | L4 approved with L4-D1 to L4-D15 and risks L4-R1 to L4-R6; W7-S1 completed (8 December 2026). Earlier: L3, L2, L1, P7-0, ADR-009, P7-W (including W7-A2 and W7-D4) and their decisions |
| Scope | Readiness report §6 and §11, L5: portals (#12, LET-10, LET-11; P7-D7, P7-D12, P7-D13): the tenant resolver, contact-keyed row-level security, invitations, and the tenant and landlord portal API. Verification report §3.1 row L5: `/portal/me`, tenant home, lease, ledger, receipt, landlord home, property, documents; invitations and access (PI-1). W7-A2 (payment instructions, ST-2). W7-D4 (`portal.invite`). Wireframes PS-1, PT-1 to PT-4, PL-1, PL-2, PD-1, PI-1 |
| Not in scope | Delivery of invitation emails (Phase 12; tokens are issued at delivery). Repair requests (Phase 8, P7-D15). Landlord statements (Phase 9) and work orders awaiting approval (Phase 8). Screens, including the printable receipt (L6). Exposure to real external users (#6, #21, #28, readiness §6.4) |
| Result | **L5 complete and approved (9 December 2026).** Decisions in §9 |

## 1. Deliverables

### 1.1 Database (migration 0040)

| Change | Purpose |
|---|---|
| Permission `portal.invite` (W7-D4) | Owner and office administrator (all), property manager (office). Governs invitations, removing portal access and document shares |
| Request context: `app.current_contact_id()`, `app.portal_viewer()` | The API sets `app.contact_id` for every portal request. A user holding a portal membership whose request carries no contact sees nothing (fail closed) |
| What a contact may see: `app.portal_landlord_units`, `app.portal_leases`, `app.portal_access_ended_on` and the id-set functions (leases, payment leases, units, properties, contacts, documents, bank accounts) | Leases where the contact is a tenant, co-tenant or occupant, guarantor or landlord party with portal access, and leases of units they own or manage through an active agreement (from the day that link began until the day after it ends, in the property's time zone). An ended lease stays visible, read only, for 12 months after its end date. Guarantors see a lease and its charges, not its payments. SECURITY DEFINER, each filtered by the company explicitly |
| Restrictive `portal_contact` policies on 24 tables | Added to company isolation for portal requests only: leases, parties, charges, adjustments, allocations, payments, deposits, deductions, inspections, items, item photos, agreements, properties, units, contacts (names of visible parties), documents, versions, links, shares (own active shares only), bank accounts (named in the payment instructions only). Contact methods, identity documents, payment accounts and KYC checks: never |
| `app.contact_display_name(contact)` | The S4 landlord listing views name an offer's maker through this function (display name only, current company) instead of reading the contact row the portal policy now hides (§3 finding 1) |
| Portal invitations (`invitations`: `portal`, `contact_id`, `token_issued_at`, `accepted_at`, `revoked_at`, `revoked_by`, `membership_id`; `token_hash` nullable) and `app.invitations_guard` | One open invitation per contact. The token hash is set when the invitation is delivered and may be replaced while it is open; accepted or revoked once, then final. Staff invitations (no portal) keep their earlier rules: a token at creation, no change of kind (§3 finding 2) |
| Portal memberships: one live portal membership per contact; `app.portal_memberships_guard` | A portal membership has a contact; a landlord membership always requires multi-factor authentication (P7-D12) |
| Document shares: `app.contact_related_to_lease`, `app.contact_related_to`, `app.document_shares_guard` | Only scanned-clean, unarchived documents; only with a contact related to the document's record (a party of its lease, the landlord of its agreement or unit, the contact itself); never a document of a bank account. Revoked once, never deleted |
| Erasure (ADR-009): `app.contact_erasure_blockers`, `app.erase_contact_tenancy` (replaced) | A person with portal access (invited, active or suspended) is not erased until it ends; erasure revokes their open invitations and replaces the invitation email address |

### 1.2 API

| Area | Endpoints |
|---|---|
| Portal (PS-1) | `GET /portal/me`: companies, portals (tenant, landlord), MFA requirement, `accessEndedOn` |
| Tenant portal (PT-1 to PT-4) | `GET /portal/tenant/home` (lease cards: balance, next due, recent payments, payment instructions); `GET /portal/tenant/leases/{id}` (terms, parties, deposit, inspections); `GET /portal/tenant/leases/{id}/ledger` (charges, payments, adjustments, running balance); `GET /portal/tenant/payments/{id}/receipt` (receipt data) |
| Landlord portal (PL-1, PL-2) | `GET /portal/landlord/home` (properties: units, let, vacant, rent due and received this month); `GET /portal/landlord/properties/{id}` (units, current lease, deposit, twelve months of rent, agreements) |
| Documents (PD-1) | `GET /portal/documents`; `POST /portal/documents/{id}/download` (view share: inline link; download share: attachment) |
| Invitations and access (PI-1) | `POST /portal-invitations/accept` (public; the sign-in token is checked in the handler); `GET`, `DELETE /contacts/{id}/portal-access`; `POST /contacts/{id}/portal-invitations`, `/resend` |
| Document shares (PD-1, staff) | `GET`, `POST /documents/{id}/shares`; `DELETE /documents/{id}/shares/{shareId}` |
| Payment instructions (W7-A2, ST-2) | `PUT /settings/lettings` takes `paymentInstructions` ([{ bankAccountId, text }]; left out: kept); shown on the tenant home |
| Worker | Daily `portal.access` job: ends portal memberships with nothing left to see (P7-D13), in batches of 500, with audit |
| Request pipeline | Portal requests carry the membership's contact into the transaction (`app.contact_id`); portal members reach only `@PortalEndpoint` routes (existing guard) |

The OpenAPI contract adds 15 paths (17 operations). Changed schemas are additions only: `paymentInstructions` on the lettings settings.

No web screen changed. Earlier work (Buildora, Praiseflow, Cleanora, Phases 1 to 6, P7-0, L1 to L4) is unchanged, apart from the items in §4.3.

## 2. Requirement checklist

| Item | Wireframe | Result | Evidence |
|---|---|---|---|
| LET-10 tenant portal: lease, documents, balance, payment history, receipts | PT-1 to PT-4, PD-1 | ✅ Met; repair requests with Phase 8 (P7-D15) | API tests; suite 23; performance |
| Visibility through `lease_parties` with `portal_access` (tenant, co-tenant, occupant) | PT-1 | ✅ Met: party with portal access turned off sees nothing of the lease | API tests; suite 23 |
| Guarantor: balance, not payment detail (P7-D13) | PT-1 | ✅ Met: charges and balance; payments and receipts hidden by policy | API tests; suite 23 |
| LET-11 landlord portal: properties, tenancies, rent due and received, documents | PL-1, PL-2 | ✅ Met; statements with Phase 9, work orders with Phase 8 (P7-D2, P7-D15) | API tests; suite 23; performance |
| S4 sale activity kept for landlords | — | ✅ Met: S4 views unchanged in result (§3 finding 1) | S4 tests |
| Isolation: no record not linked to the contact; two tenants and two landlords in one company (#12) | — | ✅ Met: API checks plus restrictive policies keyed on `app.contact_id`, failing closed | API tests; suite 23 |
| Landlord access ends the day after ownership ends, in the property's time zone | PS-1 | ✅ Met | suite 23 |
| Tenant access read only for 12 months after the end, then removed (P7-D13) | PS-1 | ✅ Met: hidden by policy at 12 months; membership ended by the daily job; "access ended on" shown | API tests; suite 23; performance |
| MFA required for landlords, offered to tenants (P7-D12) | PS-1 | ✅ Met: enforced by the database on landlord memberships and by the guard | API tests; suite 23 |
| Invitations create the portal membership (staff invite a contact) | PI-1 | ✅ Met: 7 days; verified invited email; one membership per contact | API tests; suite 23 |
| `portal.invite` permission (W7-D4) | PI-1 | ✅ Met: Own, Adm all; PM office | suite 23; API tests |
| Payment instructions per bank account (W7-A2) | PT-1, ST-2 | ✅ Met: active accounts only; text the company enters | API tests |
| Shared documents (W7-A1 shares) | PD-1 | ✅ Met: clean, related, not bank documents; view or download; expiry; revoke | API tests; suite 23 |
| Receipt | PT-4 | ✅ Met as data; the printable receipt comes with the screens (L5-D17) | API tests |

## 3. Review

The migration, services and tests were re-read adversarially before this report. The findings below were fixed in L5:

| # | Finding | Fix |
|---|---|---|
| 1 | **S4 regression.** The S4 landlord listing views joined `contacts` to name an offer's maker; the new portal policy on contacts hid that row from a landlord, so offers disappeared from the landlord's listing view (found by the S4 tests in the first full run) | `app.contact_display_name` returns the display name only, and the views read it instead of joining contacts; the portal still sees no other contact rows (`6be0bca`; suite 23) |
| 2 | **Staff invitations.** The new invitation checks applied to staff invitations too: a staff invitation fixture without a token broke, and existing staff rows could have failed the migration | The token, final and accepted checks apply to portal invitations only; staff invitations keep their token at creation and cannot be turned into portal invitations (`6be0bca`; suite 23 staff section) |
| 3 | **A view-only share could be downloaded.** The download endpoint gave every share an attachment link | A view share gets an inline link and is audited `document.viewed`; a download share gets an attachment and `document.downloaded` (API tests) |
| 4 | **Dependency scan (CI run 227).** New advisories: `cross-spawn` 7 and `ws` 8 (patched releases exist), and `minimatch` 10 under ESLint 10 (no patched 10.x release) | pnpm overrides `cross-spawn@7` → 7.1.2 and `ws@8` → 8.23.0; the minimatch advisory recorded in `osv-scanner.toml` until 31 December 2026, dev-only (`480b8a5`; L5-R7, L5-R8) |
| 5 | **"Next due" was empty** when the rent schedule had not yet posted the next charge | It reads posted or scheduled charges after today, and the contract says it stays empty until the schedule's lead time reaches it (L5-D13) |
| 6 | **Portal access showed "revoked"** for a contact with an open invitation after an older revoked one | The open invitation is shown first, then the latest |
| 7 | **Branch coverage 89.94 %** in the first full run (CI run 229) | Edge-case tests (deposits, inspections, adjustments in the statement, vacant property, share refusals, accept with a pending, locked or differently linked user, tenant upgraded to landlord): 90.30 % (`3674139`) |
| 8 | **The first full performance run failed on the L3 receipts test:** the arrears workflow took 648 s (budget 60 s; 11.5 s in L4) and the arrears request 4.3 s. Run alone, the same test passed (workflow 2.7 s, p95 564 ms), so the new policies were not the cause. Cause, shown with the slow plans: the file ran after two others (rent, then the new portal file) had removed their bulk rows, and that clean-up analyses the emptied tables; the receipts seed then ran its requests before autovacuum had analysed the half million new rows, so the planner planned for empty tables. In production autovacuum analyses such a load within a minute; a test artefact | `settleDatabase` analyses after a seed (`cc97f1a`). Proven in the failing order (rent, portal, receipts, forced): with the fix p95 850 ms and the workflow 3.8 s; with the analyse removed, as a control, p95 4,496 ms (failed) |
| 9 | **The second full run failed on the S1 viewings test** (p95 5,133 ms; S3 measured 307 ms): every request was slower (median 448 ms against 42 ms), not one plan; alone it passed (p95 264 ms), and after the sales dashboards file too (286 ms) | The viewings file settles the database after its seed as the large lettings files do (checkpoint, autovacuum finished) (`0ec7ea6`); final run p95 249 ms |

## 4. Tests

| Suite | Result |
|---|---|
| SQL, `verify.sh` | **40 migrations, 24 files passed.** New: `23_portals_l5.sql` (67 assertions) |
| API (`test:ci`) | **59 files, 676 tests passed**; coverage 96.23 % statements, 90.30 % branches (thresholds 95 % and 90 %). New: `portal.e2e.test.ts` (24) |
| API performance (`test:performance`) | **18 files, 22 tests passed** in one run (the 17 earlier files and the new portal test; figures in §8). Two earlier full runs failed on earlier files' test set-up (§3 findings 8 and 9). In the passing run vitest ran the receipts file first (it had failed before), so the order of finding 8 is not repeated there; that order was run separately with the fix (passed) and without it (failed) |
| Web unit and message check | Unchanged by L5 (no web change); run in CI |
| Browser (Playwright, axe, English and Arabic, 320 px to desktop) | Unchanged by L5; run in CI |
| Lint and typecheck | API clean |

### 4.1 What the API tests cover

- **Payment instructions:** an active account of the company, once, with text; closed accounts and unknown ids refused; kept when left out; shown on the tenant home only for active accounts.
- **Invitations (PI-1):** the portal chosen from what the contact can see (tenant, landlord); refused for archived, merged or anonymised contacts, without an email, with nothing to show, with a live membership (except a tenant invited to the landlord portal) or an open invitation; an expired invitation revoked automatically; resend; office scope of property managers; isolation.
- **Accepting:** verified email matching the invitation; invalid, accepted, revoked and expired tokens; a suspended company; the user found by sign-in, linked by email, created, or a pending user activated; locked or differently linked users refused; staff of the company refused; another contact's membership refused; nothing left to show refused; a tenant upgraded to the landlord portal with the same sign-in only, then MFA required.
- **Tenant portal:** home cards (balance, next due, recent payments, instructions); lease page (terms, parties, deposit, inspections); statement with charges, payments and adjustments (the reason stays internal) and the running balance equal to the card; receipt; guarantor sees the balance and no payments; a party without portal access sees nothing; unknown leases 404.
- **Landlord portal:** home (units, let, vacant, rent this month), property (units, current lease and deposit, twelve months, agreements), a vacant property, MFA required.
- **Documents and shares:** only clean, related documents; bank account documents and documents being scanned refused; unknown contacts refused; view and download permissions; expiry; revoke; the portal list shows only own active shares.
- **Isolation:** two tenants and two landlords in one company, and another company: each sees only their own; portal members cannot reach staff endpoints.
- **Access end:** after 12 months the lease disappears, "access ended on" is shown, and the daily job ends the membership once, with audit; removing access ends the membership and revokes open invitations.

### 4.2 What suite 23 covers (67 assertions)

- **Permission:** `portal.invite` seeded for owner and administrator (all) and property manager (office).
- **Visibility:** tenant, co-tenant, occupant, guarantor and landlord capacities; portal access off; guarantors without payments; landlord links from the day they began until the day after they end; ended leases for 12 months; `portal_access_ended_on`; the portal member without a contact sees nothing; contact methods, identity documents, payment accounts and KYC never; bank accounts only through payment instructions; display names through `contact_display_name` only.
- **Invitations and memberships:** one open invitation and one live membership per contact; token rules; final states; landlord MFA; staff invitations unchanged.
- **Shares:** clean, unarchived, related, never bank account documents; revoked once; never deleted; own shares only.
- **Erasure:** portal access blocks erasure; invitations revoked and their email replaced.
- **Isolation:** another company sees none of it.

### 4.3 Earlier tests and code changed

| Item | Change | Reason |
|---|---|---|
| `rent.e2e.test.ts` (L2), lettings settings | The expected settings include `paymentInstructions: []` | W7-A2 added the setting; an addition |
| `contacts.e2e.test.ts` (Phase 3) | Its landlord portal memberships are inserted with `mfaRequired: true` | Migration 0040 requires MFA on landlord memberships (P7-D12) |
| `test/support/fixtures.ts` | A landlord portal member defaults to `mfaRequired: true` | Same rule |
| `landlord-views.service.ts` (S4) | Offer maker's name read through `app.contact_display_name` | §3 finding 1; results unchanged |
| `database.module.ts` | The transaction also sets `app.contact_id` (empty for staff) | P7-D13 contact-keyed security |
| Root `package.json`, `pnpm-lock.yaml`, `osv-scanner.toml` | Overrides and one recorded advisory | §3 finding 4 |
| `test/support/settle.ts` (L4) | `settleDatabase` also analyses (planner statistics) before the checkpoint | §3 finding 8. Measured requests and budgets unchanged |
| `viewings.performance.test.ts` (Phase 6, S1) | Calls `settleDatabase` after its seed | §3 finding 9. Measured requests and budgets unchanged |

## 5. Security impact

- **Defence in depth:** every portal read is filtered twice: by the API (the contact's leases, units and shares) and by restrictive policies keyed on the transaction-local `app.contact_id`. A portal request without a contact sees nothing. Staff requests are unaffected in results (the policies apply when the user holds a portal membership in the company or a contact is set).
- **Authentication:** portal members sign in through the same identity design; MFA is required for landlords by the database and the guard, offered to tenants. Accepting an invitation requires a verified email equal to the invited one.
- **Tokens:** 32 random bytes, only the SHA-256 hash stored; issued when delivered; re-issuing replaces the hash, so the earlier token stops working; 7 days; one use.
- **Permissions:** `portal.invite` (new, W7-D4) for invitations, access removal and shares; `contact.view` to read portal access; `document.view` to list shares. Portal members hold the system tenant or landlord role and reach only portal endpoints. No existing permission was widened.
- **Exposure:** the portals are built and tested locally only; no real external user before #6, #21 and #28 (readiness §6.4).
- **Isolation:** every API test and suite 23 include a second company; two tenants and two landlords in one company.

## 6. Compliance impact

- ADR-009: a person with portal access cannot be erased until it ends; erasure revokes open invitations and replaces the invited email; the portal `users` row follows the user account rules, not contact erasure (L5-R2).
- No legal values are invented (P7-D3); the 12-month read-only period is the approved company practice (P7-D13, 22 November 2026).
- Invitation and access events are written to the outbox; nothing is sent until Phase 12.

## 7. Audit impact

| Record | Audit actions |
|---|---|
| Portal access | `portal.invitation_created`, `.invitation_resent`, `.invitation_accepted`, `.access_removed`, `.access_ended` (daily job, in one statement per batch) |
| Documents | `document.shared`, `.share_revoked`, `.viewed`, `.downloaded` (portal) |
| Receipts | `portal.receipt_viewed` |
| Settings | `settings.lettings_updated` (with the payment instructions) |

Invitations and shares write outbox events (`portal.invitation_created`, `portal.invitation_resent`, `document.shared`) with ids only; the token never appears in audit or outbox rows.

## 8. Performance impact

Measured in the passing full run (`test:performance`, 18 files) through the full API for one company: 2,000 properties (10 units each) owned by 200 landlords, 20,000 active leases, 260,000 rent charges (13 per lease), 240,000 payments and allocations, 2,400 portal members (2,200 tenants, 200 landlords), 200 of whom have nothing left to see. Tenants, landlords (MFA), the owner and a property manager; 51 requests:

| Measure | Result | Budget |
|---|---|---|
| API p95 / median (portal and staff requests) | **143 ms / 36 ms** | 1,000 ms |
| Tenant: home / lease / statement (25 entries) / receipt / documents / me | 140 / 72 / 40 / 47 / 12 / 37 ms | |
| Landlord: home (10 properties) / property (10 units, 12 months) / documents / me | 157 / 137 / 11 / 53 ms | |
| Staff on the same tables, under the new policies: leases list / lease / charges / payments / contacts / portal access | 148 / 22 / 21 / 11 / 17 / 20 ms | |
| Daily portal-access job (200 memberships ended, audit) | **2.8 s**; a second run 2.6 s (nothing to end) | 60 s |

Staff requests through the restrictive policies stay within the figures of earlier milestones. Earlier milestones in the same run: L1 lettings p95 159 ms; L2 rent p95 564 ms, daily job 25.2 s; L3 receipts p95 602 ms (arrears at most 673 ms), arrears workflow 2.8 s; L4 tenancy end p95 111 ms, renewal job 4.9 s; S1 viewings p95 249 ms; all other files within their budgets.

## 9. Decisions taken in L5 (approved 9 December 2026)

| ID | Decision | Reason |
|---|---|---|
| L5-D1 | **One portal membership per contact.** A tenant who is also a landlord has one membership; a landlord invitation upgrades it to the landlord role (both portals shown), for the same sign-in only | One identity per person per company; no second account to manage |
| L5-D2 | **MFA** is required for every landlord membership (database rule) and offered to tenants | P7-D12 |
| L5-D3 | **Invitations** last 7 days; the token is issued when delivered (hash only) and re-issuing invalidates the earlier one; the sign-in's verified email must equal the invited one; an expired open invitation is revoked when a new one is made | PI-1; one open invitation per contact |
| L5-D4 | **Accepting** links the sign-in to an existing user (by sign-in, else by email), activates a pending user, or creates one; locked or disabled users, users signed in elsewhere for that email, and staff of the company are refused | No account takeover through an invitation; staff keep staff access |
| L5-D5 | **Contact-keyed row-level security** as restrictive policies on every table the portal reads, failing closed when the contact is missing | P7-D13 defence in depth |
| L5-D6 | **Guarantors** see the lease, its charges and the balance, not payments or receipts | P7-D13 |
| L5-D7 | **Ended leases** stay visible read only for 12 months after their end date; then the portal shows "access ended on" and the daily job ends a membership with nothing left | P7-D13 (12 months approved 22 November 2026) |
| L5-D8 | **Landlord portal** shows units they own or manage through an active agreement from the day the link began; rent due and received per tenancy (deposits not counted as rent); `statementsAvailable: false` until Phase 9 | Readiness §6.2; P7-D2 |
| L5-D9 | **Shares:** only clean, unarchived documents, only with a related contact, never bank account documents; view opens inline, download as an attachment; optional expiry | PD-1; W7-A1 |
| L5-D10 | **`portal.invite`** also governs removing portal access and document shares | W7-D4: who gives portal access also takes it away and decides what is shown |
| L5-D11 | **Payment instructions** are company settings per active bank account, as text the company enters, shown on the tenant home; the portal sees only those accounts | W7-A2 |
| L5-D12 | **Erasure** is blocked while a person has portal access; erasure revokes their open invitations and replaces the invited email | ADR-009 |
| L5-D13 | **"Next due"** is the next posted or scheduled charge after today with an amount outstanding; empty until the rent schedule's lead time reaches it | No charge is invented in the portal (P7-D8) |
| L5-D14 | **Daily `portal.access` job** ends memberships with nothing left to see, in batches of 500, with audit | P7-D13 "removed automatically" |
| L5-D15 | **S4 offer names** read through `app.contact_display_name` (display name only) | §3 finding 1: keeps S4 without widening the portal's view of contacts |
| L5-D16 | **Staff invitations** are unchanged by the portal rules | §3 finding 2 |
| L5-D17 | **Receipt** is returned as data; the printable receipt comes with the screens (L6), as the inspection report (L4-D14) | No PDF library added before the print views |

## 10. Risks and open items

| # | Risk | Rating | Owner / when |
|---|---|---|---|
| L5-R1 | Invitations are created but not delivered until Phase 12: no token is issued (and no one can accept) until then, except in tests | Medium | Phase 12 |
| L5-R2 | Contact erasure does not erase the portal `users` row (email, name); it follows the user account rules | Low | Retention rule (#20) |
| L5-R3 | Landlord statements are not in the portal until Phase 9; work orders until Phase 8 | Medium | Phase 9, Phase 8 |
| L5-R4 | The portal-access job, like the other daily jobs (L2-R1, L3-R3, L4-R5), runs once per UTC day; access already ends at once through the policies | Low | L7 |
| L5-R5 | The restrictive policies add a check to staff reads of the same tables (one portal membership lookup per statement) and extra clauses the planner estimates | Low | Measured in §8 and in the earlier files of the full run (no budget moved); revisit if a staff p95 moves |
| L5-R6 | The existing dashboards count portal invitations among invitations | Low | L6/L7 (split staff and portal counts) |
| L5-R7 | `cross-spawn` 7.1.2 is a recent release, pinned by override | Low | Re-check at each dependency scan |
| L5-R8 | The `minimatch` advisory exception (dev-only ESLint) expires on 31 December 2026 | Low | Before 31 December 2026: upgrade ESLint or extend with review |

## 11. GitHub references

| Item | Reference |
|---|---|
| CI | Run 233 (`0ec7ea6`, the last commit changing code or tests): success, all six jobs (API, database, web, Playwright with axe in English and Arabic, dependency scan, secret scan) — https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/48185633088. Runs 231 (`0474a4a`) and 232 (`cc97f1a`) also succeeded. Earlier L5 runs: 225, 226 and 227 failed (§3 findings 1, 2 and 4, and lint), 228 and 230 were cancelled by later pushes, 229 failed (branch coverage 89.94 %, §3 finding 7) |

## Approval

| Item | Decision | Date |
|---|---|---|
| L5 | Approved | 9 December 2026 |
| L5-D1 to L5-D17 | Each approved (reviewed individually) | 9 December 2026 |
| L5-R1 to L5-R8 | Reviewed and accepted | 9 December 2026 |
