# Phase 9 · P9-W · Wireframe Verification Report

| | |
|---|---|
| Status | **Draft for approval**, together with the [wireframes](./P9-W-WIREFRAMES.md) |
| Scope | Checks the Phase 9 wireframes against the approved readiness report (§2.1, §5, §6, §8, §11, P9-D1 to P9-D20), the seeded permission model (migration 0014), the schema and the P9-0 controls on `main` (migrations 0010, 0048, 0049; ADR-010 FC-1 to FC-28). Lists the endpoints each F milestone must provide, the schema gaps, and the decisions needed before F8 builds the screens |
| Result | **Ready for approval**, subject to eight decisions (§5). Every in-scope requirement has a screen. Two schema gaps (§4). One documentation inconsistency found in the P9-0 decisions review (§4.2). No business, accounting, tax or legal rule is re-decided; every accounting treatment remains provisional until G5 |
| Order | P9-W runs beside P9-A (G5). It builds nothing: F1 to F9 stay blocked until the accountant review and the product owner's approvals. Findings from G5 may change these wireframes before F8 |

## 1. Requirements coverage

### 1.1 Readiness report §2.1

| ID | Requirement | Screens | Coverage |
|---|---|---|---|
| FIN-01 | Operational transactions | FP-1, FP-2, FI-1 to FI-3, FO-1 to FO-3 | Full (postings from F1 to F7 rules) |
| FIN-02 | Ledgers per landlord, tenant, property, company | FP-6, X-C5, X-L9 | Full |
| FIN-03 | Landlord statements per period | FS-1, FS-2, PL-5 | Full |
| FIN-04 | Commission records | FC-1W, FC-2W, X-D10 | Full |
| FIN-05 | Bank statement import, suggestions, manual confirmation | FB-3, FB-4, FB-5 | Full (CSV mapping: W9-S2) |
| FIN-06 | Tax on fees by configurable rate | FF-2, FI-2 (tax code), provisional notice | Structure only; values not reviewed (#23) |
| FIN-07 | CSV export | FL-3 | Full |
| FIN-08 | Period lock; corrections by reversal | FL-1, FL-2, FP-3 | Full |
| §7.1 step 12 | Commission approved, invoiced to the seller, paid to the agent | FC-2W, FF-1, FF-2 | Full (fee invoices: W9-S1) |
| §7.2 step 8 | Statement, deductions, payout, lock | FS-1, FO-2, FL-2 | Full |
| §7.4 | Month-end | FD-1, FB-3 to FB-5, FS-1, FO-1, FC-1W, FL-2, FL-3 | Full |
| — | Deferred items: agreement fees, statements and payouts, maintenance landlord cost, deposit returns to landlords | FF-2, FS-1, FO-2, FI-2, X-W2 | Screens drawn; deposit-return postings are F1 rules |
| — | Finance dashboard (06 §8) | FD-1 | Full; three-way columns added |

### 1.2 Readiness §11 standards and budgets

| Standard | Where |
|---|---|
| WCAG 2.2 AA; axe in English and Arabic at desktop and 320 px | Wireframes §11 (F8 browser suite) |
| English and Arabic; amounts per currency, never summed across currencies | §11; FD-1, FP-6, FS-1 |
| Screens within 4,000 ms and 300 KB of script | F8 screen performance; FB-4 and FS-1 as separate route bundles |
| Statement run 60 s; bank import 30 s; checklist 10 s | FS-1, FB-3, FL-2 name the budgets |
| Rules in the database as well as the API | Every screen's "Database rule" row; refusals drawn as states |

## 2. Permission and scope verification

| Check | Result |
|---|---|
| Every action names its seeded permission (0014) | ✅, except four payout actions with no database permission check today, listed as W9-D8 |
| Postings, reversals, advances, period locks, statement issue need company-wide authority (FC-19) | ✅ FP-3 to FP-5, FI-3, FL-2, FS-1 |
| Requester ≠ approver for payouts; creator ≠ approver for supplier invoices, commissions and postings; agent ≠ approver for commissions; preparer ≠ reviewer for reconciliations; changer ≠ verifier for payee accounts | ✅ FO-3, FI-3, FC-2W, FP-5, FB-5, FO-4 (database checks in 0010, 0048, 0049) |
| Sensitive permissions ask for step-up MFA | ✅ `finance.reverse`, `payout.approve`, `period.lock`, `bank_account.manage`, `bank_details.manage` (flagged in 0014) |
| Office administrators read finance and statements, change nothing, and create no staff accounts | ✅ (product owner decision, 28 December 2026) |
| Property managers: read in their offices; enter supplier invoices | ✅ FI-2, FD-1 (no lock) |
| Agents: their own commissions only, read-only | ✅ SH-5, FC-1W |
| Sales managers: approve commissions in their office | ✅ FC-2W |
| Landlords: issued statements of their own properties only | ✅ PL-5 (P9-0 portal policy) |
| Tenants: no finance screen beyond the Phase 7 portal ledger | ✅ |
| Bank numbers masked; reveals and payment files audited | ✅ FB-1, FO-3, FO-4 |
| Counts and badges from scoped server queries | ✅ SH-5, FD-1 |

## 3. API mapping

No finance endpoint exists. Every endpoint below is built in its F milestone, after G5 and the product owner's approval.

| Milestone | Endpoints |
|---|---|
| F1 | `GET /postings`, `/postings/{id}`, `GET /ledger-accounts`, `GET /ledgers/{kind}/{partyId}`, available funds; opening balances `GET/POST /bank-accounts/{id}/opening-balance`, decision |
| F2 | `GET/POST /fee-invoices`, issue, credit notes (after W9-S1) |
| F3 | `GET/POST /supplier-invoices`, `/{id}`, approve with funds check and advance, dispute, void; `GET/POST /payouts`, approve, sent, paid, failed, cancel, payment file; `GET /contacts/{id}/payment-accounts`, verify |
| F4 | `POST /statement-runs`, `GET /statements`, `/{id}`, issue, void; `GET /portal/landlord/statements`, `/{id}`, `/{id}/pdf` |
| F5 | `GET /commissions`, `/{id}`, approve, hold, payable, paid, adjustment |
| F6 | `GET/POST/PATCH /bank-accounts`, `POST /bank-accounts/{id}/statements`, lines, suggestions, matches; reconciliations, complete, difference approval |
| F7 | `GET /financial-periods`, checklist, lock; manual journal `POST /postings`, approve, reject; `POST /postings/{id}/reversal`; `GET /financial-periods/{id}/journal.csv` |
| F9 | `GET /dashboards/finance`, `GET /finance/queues` |

## 4. Gaps found

### 4.1 Schema gaps

| # | Gap | Needed by | Proposal |
|---|---|---|---|
| W9-S1 | No fee invoice, line, credit note or numbering tables (P9-D9; readiness gap 7) | FF-1, FF-2 | F2 migration: invoices, lines, credit notes and a per-company series table; the number allocated under a row lock at issue; frozen once issued; locked-period and audit rules as FC-5 and FC-14. Subject to G5 and the alternative in P9-D9 (record only the receivable) |
| W9-S2 | No saved CSV column mapping per bank account (readiness R6) | FB-3 | F6: a mapping record per bank account (columns, date format, sign convention), changed only with `bank_account.manage` and audited |

No other table is needed. Statements already carry `document_id` for the PDF (0010, settable after issue). Supplier invoices carry `document_id`. Payee holds use `company_settings` key `finance.payee_change_hold_hours` (0049). Bank statement batches, matches, reconciliations and opening balances exist (0048, 0049).

### 4.2 Documentation inconsistency

`P9-0-DECISIONS-REVIEW.md` §A1, row D4, says client ↔ operating transfers need a "second member with `finance.approve`". No `finance.approve` permission exists; the database checks `finance.post` with company-wide scope (0048 posting approval, 0049 FC-19). The code is correct; the review text should say `finance.post`. Proposed fix: a one-word correction with the P9-W approval record.

## 5. Decisions needed before F8

| # | Decision | Proposal |
|---|---|---|
| W9-D1 | **Navigation and landing** | A Finance section (Postings, Bank reconciliation, Supplier invoices, Fee invoices, Landlord statements, Payouts, Commissions, Periods) with four badges; accountants land on the finance dashboard (Phase 3 02); others keep their current landing pages |
| W9-D2 | **Phone scope** | Finance on a phone is read-only; approvals, issue, lock, reversal and matching say "Open on a larger screen" (as W7-D3, W8-D3) |
| W9-D3 | **Provisional notice** | Every finance screen shows "Finance is provisional" until the product owner records G5 and the market review (#23) for the company; the notice cannot be dismissed |
| W9-D4 | **Tenant names on landlord statements** | Statement lines show the property, unit and lease reference; tenant names hidden by default, consistent with W8-D5. A company setting to show them is deferred until a market requires it |
| W9-D5 | **Fee invoice permission** | Draft, issue and credit notes need `finance.post`, company-wide; no new permission key |
| W9-D6 | **Manual journals** | Second-person approval for every manual journal (P9-D14), not only client ↔ operating transfers; client, deposit and tenant ledgers cannot be used in a manual journal (corrections to them go through reversals of their source postings). F7 enforces both; G5 to confirm |
| W9-D7 | **Payouts to an unverified or held payee account** | Requests are accepted and show the block; approval, sending and payment are refused by the database (FC-20) |
| W9-D8 | **Payout follow-up actions** | Mark sent and export a payment file: `payout.approve`; mark paid and failed: `finance.post`; F3 adds database checks for these, as 0049 did for approval and cancellation |

## 6. Risks found

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| W9-R1 | A company with one finance member cannot complete payouts, invoice approvals, reconciliations or manual journals (separation of duties needs two people) | Medium | Intended (FC-8). Onboarding states the two-person requirement; the owner holds every finance permission and can act as the second member |
| W9-R2 | Users read provisional figures as final | High | W9-D3 notice; exports marked provisional while the period is open; no live company before G5 and #23 |
| W9-R3 | The three-way panel shows a difference that is a timing item, not an error | Medium | Difference shown as "not explained" until FB-5 records the explanation and approval (FC-18) |
| W9-R4 | Phone users try to approve money | Low | W9-D2 |
| W9-R5 | The wireframes depend on accounting treatments G5 may change (agency advance, fee timing, manual journal accounts) | Medium | Each such treatment is marked provisional; G5 findings change the wireframes before F8 |

## 7. Verification method

- Every screen traced to a readiness §2.1 item (§1); every action to a seeded permission (§2) and a planned endpoint (§3).
- Every field and status checked against the schema on `main` (0010, 0048, 0049); every refusal drawn checked against a P9-0 rule tested in SQL suites 31 to 34.
- Approved rules (P9-D1 to P9-D20, P90-D1 to P90-D16 as amended) drawn as given, not re-decided. Rules that exist only as proposals are marked as decisions (§5).
- Accessibility and right-to-left rules checked against ADR-002, Phase 3 04, and the Phase 4 to 8 browser suites.

## 8. Exit criteria for P9-W

1. Wireframes approved, with any changes recorded.
2. Decisions W9-D1 to W9-D8 recorded.
3. Gaps W9-S1 and W9-S2 accepted into F2 and F6; the §4.2 correction made.
4. Risks W9-R1 to W9-R5 reviewed.
5. G5 findings, when they arrive, applied to the wireframes before F8.

F1 does not start on approval of P9-W. It starts only after G5 and the product owner's approval.
