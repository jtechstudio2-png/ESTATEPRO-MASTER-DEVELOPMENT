# Phase 9 Readiness Report (Finance)

| | |
|---|---|
| Date | 18 December 2026 |
| Branch | `phase-9/readiness`, from `main` at `06fb486` (PR #54, Phase 8) |
| Scope | Readiness for Phase 9: operational finance for property businesses — party ledgers and client money, landlord statements and payouts, fees and tax, supplier invoices and payments, agent commissions, bank import and reconciliation, period close and export (specification FIN-01 to FIN-08, workflows §7.1 step 12, §7.2 step 8, §7.4; Phase 2 design §6.10 and §9; Phase 3 designs 02, 03 C and E, 06 §8) |
| **Recommendation** | Architecture direction approved in principle by the product owner (19 December 2026). **P9-0 and P9-W may start once P9-D1 to P9-D20 have been formally reviewed. F1 to F9 stay blocked until their gates are met; F1 needs gate G5, an independent accountant's review against `ACCOUNTANT-REVIEW-SCOPE.md`.** No finance posting feature is built before then |
| Code | None in this report. P9-0 (database controls, migration 0048) followed under the approval of 25 December 2026; see `P9-0-REPORT.md` |
| Production readiness | Unchanged: EstatePro is not production-ready. Phase 9 adds client money, which raises the stakes of the open launch blockers (§9) |

## Contents

1. [Gate status](#1-gate-status)
2. [Phase 9 scope](#2-phase-9-scope)
3. [What exists today](#3-what-exists-today)
4. [Financial architecture](#4-financial-architecture)
5. [Capabilities](#5-capabilities)
6. [Financial permissions and separation of duties](#6-financial-permissions-and-separation-of-duties)
7. [Immutable records, audit and data protection](#7-immutable-records-audit-and-data-protection)
8. [Reference data and reviews without approved values](#8-reference-data-and-reviews-without-approved-values)
9. [Open risks and dependencies](#9-open-risks-and-dependencies)
10. [Required decisions (P9-D1 to P9-D20)](#10-required-decisions-p9-d1-to-p9-d20)
11. [Standards and performance budgets](#11-standards-and-performance-budgets)
12. [Proposed milestone order](#12-proposed-milestone-order)

## 1. Gate status

| # | Gate | Status | Evidence |
|---|---|---|---|
| G1 | Phase 8 merged to `main` through a reviewed pull request, CI green | ✅ Met | PR #54 merged as `06fb486` (18 December 2026); `main` green after the merge, CI run 308, all six jobs |
| G2 | Phase 8 approved as complete | ✅ Met | Phase 8 close-out approved 18 December 2026 |
| G3 | Phase 4 hard prerequisites for finance: money integrity #1, #2, #3 and IS-3 (statement lines frozen), database tests IS-11 | ✅ Met | P7-0 (approved 22 November 2026); #13 freeze and superseding statements in migration 0035; SQL suites 17 and 18 |
| G4 | Reference data for tax codes, holidays and exchange rates (#23, audit MD-7) | ❌ Not met | `tax_codes`, `tax_code_components` and `fx_rates` exist with no reviewed values. Phase 9 can proceed under P9-D13 (company-entered rates shown as not reviewed); no live company before #23 is resolved for its market |
| G5 | Independent accountant review of the Phase 9 design (specification risk register: "accountant reviewer in the design of Phase 9"; Phase 4 plan: "external accounting review before the first live company") | ❌ Not met | Reviewer not yet selected; scope and acceptance criteria in `ACCOUNTANT-REVIEW-SCOPE.md` for a fixed-fee engagement. **Required before F1** (P9-D18). The product owner and AI systems are excluded as reviewer |
| G6 | Field encryption for bank details | ⚠ Partly | Application field encryption exists (ADR-007, stages E1 to E4; `bank_accounts` and `contact_payment_accounts` store numbers encrypted with `last4`). #17 stays open for production key management; payouts must not use real bank details before it closes |
| G7 | Operational data Phase 9 posts from | ✅ Met | Rent charges, payments and allocations, adjustments, deposits (Phase 7); maintenance actual cost and cost responsibility, tenant recharges (Phase 8); deals and `sales_transactions` with agency fee (Phase 6); domain events `deal.won`, `deposit.received`, `deposit.returned`, `maintenance.closed` |
| G8 | Dependency-scan exception | ⚠ Due | GHSA-g3hv-75wg-m249 (#53) expires 31 March 2027, during Phase 9; no automatic extension |

## 2. Phase 9 scope

### 2.1 In scope (specification §5.7)

| ID | Requirement | Phase 9 |
|---|---|---|
| FIN-01 | Operational transactions: rent receipts, fees, commissions, property expenses, landlord payouts, supplier payments, deposits | ✅ posted from the operational records (P9-D2) |
| FIN-02 | Ledgers per landlord, tenant, property and company (agency income) | ✅ balanced operational journal with party ledgers (P9-D1) |
| FIN-03 | Landlord statements per period | ✅ (P9-D5), with the landlord portal (LET-11 rest) |
| FIN-04 | Commission records: deal, agent, basis, amount, status | ✅ (P9-D8) |
| FIN-05 | Bank statement import (CSV/OFX) with matching suggestions and manual confirmation | ✅ CSV and OFX (P9-D10) |
| FIN-06 | Tax on fees by configurable rate | ✅ company-configured; values not reviewed until #23 (P9-D13) |
| FIN-07 | Export to accounting systems: CSV first | ✅ CSV journal export (P9-D15); connectors later (S) |
| FIN-08 | Period lock; corrections by reversing entries | ✅ (P9-D11) |
| §7.1 step 12 | Commission approved, invoiced to the seller, paid to the agent | ✅ approval and recording; fee invoice P9-D9; agent pay is recorded, not executed |
| §7.2 step 8 | Statement, fees and expenses deducted, payout recorded, period lock | ✅ |
| §7.4 | Month-end: import, match, statements, payouts, commissions, lock, export | ✅ |
| — | Items deferred to Phase 9: fees on agreements (P7-D2), statements and payouts (P7-D2, L5-R3), landlord cost of maintenance and supplier invoices (P8-D3, M3-R1), deposit returns and deductions to landlords (L4-R1) | ✅ |
| — | Finance dashboard (design 06 §8) | ✅ |

### 2.2 Not in scope

| Item | Where |
|---|---|
| Initiating payments (bank APIs, mobile-money disbursement); EstatePro records payouts and exports a payment file | Later, with a payment provider decision |
| Accounting connectors (Xero, QuickBooks, Sage) | FIN-07 "later" (S) |
| Payroll; EstatePro records commission as payable and paid, it does not run payroll | Not in the specification |
| Tax filing and returns | Not in the specification |
| Currency conversion in postings (P9-D12) | Reporting only, Phase 11 |
| Standard financial reports with drill-down (landlord income, agency income, commissions) | Phase 11 Reporting (RPT-01, RPT-03); Phase 9 provides the data and the dashboard |
| Notification delivery (statement issued, payout sent) | Phase 12; Phase 9 writes outbox events |
| Subscription billing of companies (BIL) | Phase 14 |

## 3. What exists today

### 3.1 Database (Phase 2, migration 0010, with later controls)

| Table | Controls already in the database |
|---|---|
| `finance_transactions` | Posted and reversed rows frozen; locked periods enforced on `txn_date`; one reversal per transaction |
| `ledger_entries` | Append-only; exactly one of debit or credit; agency ledger has no contact; locked periods enforced on `entry_date` |
| `ledger_balances` (view) | Balance per party and currency, under row-level security |
| `statements`, `statement_lines` | Closing = opening + income − fees − expenses − payouts; frozen once issued; lines frozen and corrections by a superseding statement (#13, migration 0035); one live statement per landlord, currency and period start |
| `payouts` | Requester cannot approve; approved, paid and failed states need their facts |
| `commissions`, `commission_plans`, `membership_commission_plans` | Agent cannot approve own commission; one live commission per agent and deal; negative only as an adjustment; plan periods do not overlap |
| `supplier_invoices` | Unique invoice number per supplier; approved states need an approver; landlord-chargeable needs a property |
| `bank_statement_lines` | Fingerprint prevents re-import; a matched line needs a target |
| `financial_periods` | Non-overlapping periods; locked needs who and when |
| `management_agreements` (Phase 2, Phase 7) | Fee terms already recorded: `fee_basis` (percent of rent collected, percent of rent due, fixed per period, one-off), `fee_percent` or fixed amount, `fee_tax_code_id`; `float_amount` retained for repairs; `payout_frequency` (on receipt, weekly, monthly, quarterly), `payout_day`, `payout_account_id`; `expense_approval_limit` |
| `bank_accounts` | Purpose `client_money`, `deposit_holding` or `operating`; number encrypted, `last4` shown |
| `tax_codes`, `tax_code_components`, `fx_rates` | Structure only; no reviewed values (#23) |

Locked periods are enforced on `payment_allocations`, rent adjustments, `rent_charges` (L2), `finance_transactions` and `ledger_entries`.

### 3.2 API and web

- **No code writes to the finance tables.** No endpoint posts to `ledger_entries`, `finance_transactions`, `statements`, `payouts`, `commissions`, `supplier_invoices` or `bank_statement_lines`; contact merge only repoints payee references, and the deposit service notes that returns are paid outside EstatePro until Phase 9.
- The tenant "ledger" of Phase 7 (`GET /leases/{id}/ledger`) is computed from charges, payments and allocations; it is not stored in `ledger_entries`.
- Phase 7 L3 imports bank files of **receipts** (`payment_imports`, matched by reference) into payments; that is receipt intake, not bank reconciliation (FIN-05).
- The permission keys for finance are seeded: `finance.view`, `finance.post`, `finance.reverse`, `supplier_invoice.manage`, `supplier_invoice.approve`, `statement.view`, `statement.issue`, `payout.request`, `payout.approve`, `period.lock`, `bank_account.manage`, `bank_details.manage`, `commission.view`, `commission.manage`, `commission.approve`. The Accountant role holds all of them at company scope; agents hold `commission.view` (own); landlords `statement.view` (linked).

### 3.3 Gaps found in the existing design

| # | Gap | Consequence | Proposed in |
|---|---|---|---|
| 1 | Ledger lines are single-sided per party; nothing requires a posting's debits to equal its credits | Client money cannot be proven equal to the sum of client ledgers; no balanced journal to export | P9-D1, P9-0 |
| 2 | No source key on postings | The same allocation, close or payout could be posted twice | P9-D2, P9-0 |
| 3 | Payments, deposits, supplier invoices, payouts, commissions and statements do not check locked periods | Money records can be dated into a closed period | P9-D11, P9-0 |
| 4 | A ledger line can appear on two live statements | Income or a fee could be reported to a landlord twice | P9-0 |
| 5 | A payout is not limited to the landlord's available cleared funds, and its currency is not tied to the statement | Client money could be paid out that is not there (overdrawn client ledger) | P9-D3, P9-D6, P9-0 |
| 6 | A supplier invoice can be approved by the person who entered it | Separation of duties missing for supplier payments | P9-D7, P9-0 |
| 7 | No fee invoice (agency invoice to sellers and landlords) and no gapless numbering | §7.1 step 12 "invoiced to the seller" cannot be met | P9-D9 |
| 8 | `bank_statement_lines.import_job_id` has no import batch record; no OFX parser | FIN-05 needs a batch, a parser and a suggestion engine | P9-D10 |
| 9 | Statements have no portal access policy | Landlords cannot see issued statements in the portal (LET-11) | P9-0 (contact-keyed, as L5) |
| 10 | Commission tiers are free JSON; the amount is not checked against the snapshot | A wrong commission could be approved | P9-D8 |

## 4. Financial architecture

**Proposed (P9-D1 to P9-D3):** an **operational, double-entry journal**, not a general ledger. Every money event writes one *posting* whose lines balance (sum of debits = sum of credits, per currency) across a small fixed chart of operational accounts:

| Account | Kind | Notes |
|---|---|---|
| Client bank (per `client_money` bank account) | Asset | Holds landlords' and tenants' money |
| Deposit bank (per `deposit_holding` account) | Asset | Deposits held by the agency |
| Operating bank (per `operating` account) | Asset | The agency's own money |
| Landlord ledger (per landlord, property) | Client liability | What the agency holds for each landlord |
| Tenant ledger (per tenant, lease) | Client liability or receivable | Prepayments and arrears |
| Deposit ledger (per lease) | Client liability | Deposits held |
| Supplier ledger (per supplier) | Liability | Approved, unpaid invoices |
| Agency income (by fee type) | Income | Management, letting, sales fees |
| Tax payable (by tax code) | Liability | Tax on fees |
| Commission payable (per agent) | Liability | Approved commissions not yet paid |
| Unallocated receipts / suspense | Client liability | Money received not yet allocated |

The existing `ledger_entries` table becomes the lines of a posting; a new posting header holds the source, date, currency and status, and a deferred database constraint rejects an unbalanced posting. `finance_transactions` remain the human-readable events (income, expense, payout) that a posting records.

**Client money (P9-D3):** client money and agency money are separate accounts. A landlord's ledger may not go below zero through a payout or fee. The agency takes its fee only from rent actually received (P9-D4). Each month, before a period locks, a three-way reconciliation must agree: bank statement balance = cash book (posted bank account lines) = sum of client ledgers, per client-money account and currency (design 05 §108, 06 §8).

**One model, one source of truth:** postings are written by the server from the operational records that already exist (allocations, charges, deposits, maintenance close, supplier invoices, payouts, commissions), in the same transaction, through named posting rules. There is no second copy of rent or maintenance logic in finance, mirroring Phase 8's single work-order model.

## 5. Capabilities

### 5.1 Landlord statements and ledgers (FIN-02, FIN-03, §7.2 step 8)
- Landlord ledger per landlord and currency, broken down by property; tenant ledger per lease (the stored form of today's computed ledger, reconciled to it in tests).
- Statement run per period (monthly by default, P9-D5): opening balance, rent received, fees, expenses (maintenance landlord cost, supplier invoices), payouts, float held (`float_amount`), closing balance. The arithmetic check already exists.
- Issue freezes the statement and its lines (exists); a correction is a void with a superseding statement in an open period (exists, #13) or an adjustment in the next period.
- PDF from a statement template (DOC-04) and the landlord portal list (LET-11), view only, for issued statements of the landlord's own properties.

### 5.2 Supplier invoices and payments (FIN-01, P8-D3, M3-R1)
- From a closed work order (its supplier invoice document and actual cost) or entered directly; chargeable to landlord, agency, tenant or development (exists).
- Landlord-chargeable invoices above the agreement's limit need the landlord's approval already recorded in Phase 8.
- Approval by someone other than the person who entered it (P9-D7); paid through a payout; duplicates refused (exists).

### 5.3 Agent commissions (FIN-04, §7.1 step 12)
- Created when a deal is won (sale on completion, letting on lease activation), from the agent's plan in force, with the calculation snapshot (exists); split between agents; clawback as a negative adjustment (exists).
- Approved by someone other than the agent (exists) and other than its creator; payable when the agency fee has been received (P9-D8); paid outside EstatePro and recorded (payroll reference exists).

### 5.4 Financial reconciliation (FIN-05, §7.4 steps 1–2)
- Import CSV (the L3 format family) and OFX bank statements per bank account into `bank_statement_lines` with an import batch; duplicates refused by fingerprint (exists).
- Suggestions by amount, date window and reference against payments, payouts and transactions; an accountant confirms each match; unmatched lines stay visible.
- Three-way reconciliation per client-money account before a period locks (§4).

### 5.5 Multi-currency (P9-D12)
- Every posting, ledger, statement and payout is in one currency; balances are never summed across currencies (ADR-003).
- A landlord with rent in two currencies gets one statement per currency (the unique index already allows it).
- Exchange rates (`fx_rates`) are used only for reporting totals in Phase 11, never in postings; a payout in another currency than the money held is refused.

### 5.6 Tax configuration (FIN-06, P9-D13)
- Tax codes per jurisdiction and company with dated components (simple and compound, exists); the code in force on the fee date applies; the rate and amount are snapshotted on the posting.
- Rounding per line to the currency's minor unit, half away from zero (P9-D13).
- Until #23 provides reviewed values, companies enter their own rates and screens say they are not reviewed.

### 5.7 Period close and export (FIN-07, FIN-08, §7.4 steps 7–8)
- Monthly periods; a period locks only when its checklist passes: reconciliation agreed, statements issued, no draft postings (P9-D11).
- Locked periods cannot be reopened; corrections are reversing entries in an open period (FIN-08).
- CSV journal export per period: balanced lines with account, party, currency, tax code and source reference (P9-D15).

### 5.8 Finance dashboard (design 06 §8)
Bank lines to match, receipts to allocate, statements to issue, payouts awaiting approval, commissions to approve, client money by account (bank against client ledgers), agency income for the period, and the period-close checklist. Every figure opens its list (as MD-1 and RD-1).

## 6. Financial permissions and separation of duties

| Control | Today | Phase 9 |
|---|---|---|
| Payout: requester ≠ approver | Database check | Kept; payout also ≤ available funds (P9-0) |
| Commission: agent ≠ approver | Database check | Kept; creator ≠ approver added (P9-D8) |
| Supplier invoice: approver required | Database check | Creator ≠ approver added (P9-D7) |
| Manual journal | No feature | `finance.post`, a reason, and approval by a second person (P9-D14) |
| Reversal | Permission seeded | `finance.reverse`, a reason, linked to its original; never across a locked period |
| Period lock | Permission seeded | `period.lock`, checklist passed; no unlock |
| Bank details | `bank_details.manage` | Unmasked only to this permission; every reveal audited |
| Scope | Roles seeded | Accountant all; Office Administrator read (design 06 §8); agents their own commissions; landlords their issued statements (contact-keyed, as L5) |

## 7. Immutable records, audit and data protection

- **Immutable:** posted postings and lines, issued statements and lines, paid payouts and approved commissions are frozen in the database; corrections are reversals or superseding records (Phase 2 §9.1, P7-0). Tested with the runtime role, as in P7-0.
- **Audit:** every finance action audited in the same transaction, with the posting reference; the audit log stays append-only (#26 for deployment partitions).
- **Property-based tests** of the invariants (every posting balances; client ledgers equal client bank after reconciliation; a statement's closing equals the next opening), as the specification's risk register requires.
- **Data protection:** bank and wallet numbers stay encrypted (ADR-007) and masked to `last4`. Financial records are kept for the retention period and a person's details are erased on request, as ADR-009 already does for tenancy money (P9-D17). The retention period itself waits on #20.

## 8. Reference data and reviews without approved values

| Item | State | Phase 9 approach |
|---|---|---|
| Tax rates and codes per market (#23) | None reviewed | Company-entered, shown as not reviewed; no live company before review |
| Legal format of tax invoices, gapless numbering rules (#23) | None reviewed | Fee invoices built with gapless per-company numbering (P9-D9); legal wording reviewed per market before use |
| Client-money rules per market (segregation, reconciliation frequency, interest) | None reviewed | P9-D3 defaults (segregated, monthly three-way); legal review per market (R4) |
| Exchange rates (#23) | None | Reporting only (P9-D12) |
| Accounting review of posting rules (G5) | None | Required before F1 (P9-D18) |

## 9. Open risks and dependencies

Owners are roles, not named people. "Product owner" is the person who approves EstatePro phases; "Engineering" is the development work in this repository; "Accountant reviewer" is the independent professional of gate G5 (not yet engaged); "Legal or tax adviser" is a professional per market, engaged by the product owner.

| # | Risk | Severity | Mitigation | Owner | Target milestone | Launch implications |
|---|---|---|---|---|---|---|
| R1 | Finance correctness: a wrong posting rule or account mapping misstates landlord, tenant or agency money | High | Balanced postings enforced in the database (P9-D1); one posting per source event (P9-D2); property-based tests of the invariants; three-way reconciliation before every period lock (P9-D3); accountant review of every posting rule (G5) | Engineering (controls and tests); accountant reviewer (rules) | P9-0 controls; P9-A review; F1 to F7 tests | **Blocker** until the accountant's acceptance criteria are met and reconciliation tests pass at scale |
| R2 | No independent accountant has reviewed the design | High | Review scope and acceptance criteria prepared (`ACCOUNTANT-REVIEW-SCOPE.md`); F1 to F9 blocked until G5 | Product owner (engagement) | P9-A, before F1 | **Blocker**: no posting feature without the review |
| R3 | Tax rates, invoice wording and numbering rules not reviewed per market (#23) | High | Company-entered rates shown as not reviewed (P9-D13); fee invoices not used live until reviewed (P9-D9) | Product owner with a tax adviser per market | Before the first live company in each market | **Blocker per market** |
| R4 | Client-money rules differ by market (segregation, reconciliation frequency, interest, deposit protection) and are not reviewed | High | Conservative defaults (P9-D3: segregation, no client ledger overdrawn, monthly three-way reconciliation); stated on screen as not legally reviewed | Product owner with legal counsel per market | Before the first live company in each market | **Blocker per market**; no compliance claim may be made until reviewed |
| R5 | Real bank details handled before production key management (#17) | High | Bank and wallet numbers already encrypted per company (ADR-007); test data only until #17 closes; reveals and payment files audited (P9-D17) | Product owner and engineering (#17) | Before any real bank detail; Phase 16 at the latest | **Blocker** |
| R6 | Bank statement formats vary by bank and country | Medium | CSV with a saved column mapping per bank account, and OFX; unknown or malformed files refused with a reason; nothing auto-confirmed (P9-D10) | Engineering | F6 | Not a blocker; each new bank format is validated during company onboarding |
| R7 | Statement runs, reconciliation and close slow at scale | Medium | Budgets in §11; set-based queries (as the L7 arrears run); measured in the performance suite | Engineering | F9; load test #27 | Launch needs #27 (load testing) |
| R8 | Rounding differences against the landlord's or agency's own accounts | Medium | One rounding rule per line, snapshotted with rate and amount (P9-D13); reviewed by the accountant | Engineering; accountant reviewer | P9-A, F2 | Not a blocker once the rule is accepted in G5 |
| R9 | Manual journals used to move client money improperly | Medium | Second-person approval, reason, audit, restricted accounts, never into a locked period (P9-D14) | Engineering (controls); company owner (operation) | F7 | Not a blocker; operational procedure for customers |
| R10 | Payouts are executed outside EstatePro, so "paid" depends on evidence | Medium | Paid only with a bank reference and, at month end, a matched bank line; unmatched payouts shown on the dashboard (P9-D6, P9-D10) | Engineering | F3, F6 | Customers need a documented payout procedure |
| R11 | Opening balances for companies already trading are wrong at go-live | Medium | One dated opening posting per party and bank account, reconciled to the bank before the first lock (P9-D19) | Company's accountant (data); engineering (tooling) | F1 | Onboarding procedure per company; first lock only after reconciliation |
| R12 | Dependency-scan exception #53 expires 31 March 2027 | Low | Monthly review in #53; no automatic extension (M7-D9) | Repository owner | Monthly until 31 March 2027 | None for runtime (development tooling); CI fails if not resolved |
| R13 | Launch blockers #6, #19, #20, #21, #24 to #28 unchanged | High | Finance stays local; no external user | Product owner | Phases 14 to 16 | **Blocker** |

**Dependencies on Phases 1 to 8:** ADR-003 money rules and ADR-009 retention (Phases 4 and 7); identity, roles and row-level security (Phase 5); deals, offers and `sales_transactions` (Phase 6); leases, agreements with fee and payout terms, charges, payments, allocations, deposits and portal contact-keyed policies (Phase 7); maintenance actual cost, cost responsibility, supplier invoice documents and landlord approvals (Phase 8). No earlier behaviour changes; Phase 9 adds postings beside it.

## 10. Required decisions (P9-D1 to P9-D20)

### 10.1 Coverage of the critical requirements (product owner, 19 December 2026)

| # | Requirement | Decisions | Enforced first in |
|---|---|---|---|
| 1 | Balanced operational journal | P9-D1 | P9-0 |
| 2 | Immutable posted transactions | P9-D2 | P9-0 |
| 3 | Reversal and correction procedures | P9-D14 | P9-0 (rules), F7 (screens) |
| 4 | Full period-lock enforcement | P9-D11 | P9-0 |
| 5 | Payout limits on verified available funds | P9-D6, P9-D3 | P9-0 |
| 6 | Supplier invoice approval separation | P9-D7 | P9-0 |
| 7 | Statement-line integrity | P9-D5 | P9-0 |
| 8 | Multi-currency controls | P9-D12 | P9-0 |
| 9 | Bank reconciliation safeguards | P9-D10 | P9-0 (rules), F6 |
| 10 | Tenant and landlord financial isolation | P9-D16 | P9-0 |
| 11 | Financial audit trails | P9-D20 | P9-0 |
| 12 | Production encryption-key requirements | P9-D17 | Before real bank details (#17) |

### 10.2 Decisions

Each decision is for approval individually. "Accountant review" means the item is in the G5 scope and may change before F1.

#### P9-D1 Balanced operational journal
| | |
|---|---|
| Recommendation | A posting header (company, posting date, currency, source, status, reversal link) with balanced lines; the existing `ledger_entries` become the lines, each with an account from the fixed operational chart of §4. A deferred database constraint rejects any posting whose debits and credits differ or whose lines are in another currency. Not a general ledger: the company's accounting system stays its general ledger (P9-D15) |
| Business purpose | Prove that client money held equals what is owed to clients, and give the accounting system balanced journals |
| Financial implications | Every movement has two sides; agency income separated from client money; balances derived, never stored |
| Database implications | New posting table; `posting_id` and `account` on `ledger_entries` (no rows exist yet, so no migration of data); deferred constraint trigger; row-level security and company-leading indexes |
| Security implications | Lines written only by server posting functions; the runtime role cannot update or delete them (existing trigger) |
| Alternatives | Keep single-sided party ledgers (simpler; cannot reconcile or export balanced journals). A full general ledger with a configurable chart (out of scope; duplicates the accounting system) |
| Main risks | Wrong account mapping (R1), mitigated by G5 and invariant tests |

#### P9-D2 Posting sources and immutability
| | |
|---|---|
| Recommendation | Postings are written only by named server-side posting rules, one per operational event (allocation, charge, adjustment, deposit received or returned, maintenance close, supplier invoice approved or paid, payout paid, commission approved or paid), in the same transaction as the event. A unique key (company, source type, source id, rule) makes each event post once. Posted postings and lines never change |
| Business purpose | One source of truth: finance reflects exactly what operations recorded, without re-keying |
| Financial implications | Ledgers always agree with charges, receipts and costs; corrections are visible reversals |
| Database implications | Source columns and unique index; existing append-only and freeze triggers; a completeness check (every allocation, close and payout has its posting) in SQL tests and the close checklist |
| Security implications | No endpoint writes arbitrary lines; manual entries only through P9-D14 |
| Alternatives | Nightly batch posting (window where ledgers disagree with operations). Accountant posts by hand (error-prone, no link to source) |
| Main risks | An event type without a rule leaves money unposted; mitigated by the completeness check |

#### P9-D3 Client money protection
| | |
|---|---|
| Recommendation | Client and deposit money only in `client_money` and `deposit_holding` accounts; no payout or fee may take a landlord's client ledger below zero (per landlord and currency); an expense that exceeds the landlord's funds needs an explicit agency advance (operating money to the landlord ledger, recoverable) approved by a second person; monthly three-way reconciliation (bank statement = cash book = sum of client ledgers, per client account and currency) required before a period locks |
| Business purpose | Never use one client's money for another or for the agency |
| Financial implications | Shortfalls appear immediately; the agency funds them openly; landlord balances stay explainable |
| Database implications | Balance check in the posting function with a per-ledger lock against concurrent postings; account-purpose checks on bank lines; reconciliation record per account and period |
| Security implications | A defect or a misuse cannot overdraw a client ledger |
| Alternatives | Allow landlord debit balances with a warning (common practice in some markets; to be confirmed by the accountant and per-market law) |
| Main risks | Legitimate repairs blocked when funds are short (handled by the advance path); per-market law (R4) |

#### P9-D4 Fees
| | |
|---|---|
| Recommendation | Each agreement's recorded `fee_basis` decides when the fee arises: percent of rent collected on allocation; percent of rent due on the charge; fixed per period once per statement period; one-off once. Letting fees on lease activation; sales fees on completion. Tax code and rate snapshotted. A fee is deducted only from money held; otherwise it is recorded as owed by the landlord and taken when funds arrive |
| Business purpose | Charge agency fees exactly as each agreement says |
| Financial implications | Agency income recognised per basis; no fee taken from money not received (P9-D3) |
| Database implications | Fee postings with tax lines; fee owed account; reference to the agreement version in force |
| Security implications | Active agreement fee terms already limited by L1 rules; fee postings only by rule |
| Alternatives | Cash basis only (simpler; ignores agreements that bill on rent due) |
| Main risks | Basis interpreted differently from the agreement; accountant review |

#### P9-D5 Landlord statements and statement-line integrity
| | |
|---|---|
| Recommendation | One statement per landlord, currency and period (monthly by default; quarterly where the agreement's `payout_frequency` is quarterly), generated from posted lines. Database rules: a ledger line appears on at most one live statement; a statement's totals equal the sum of its lines when issued; a statement's opening equals the previous issued closing for that landlord and currency; issued statements and lines frozen (exists); corrections by a superseding statement in an open period (exists, #13) or an adjustment in the next period. PDF from a template; issued statements in the landlord portal |
| Business purpose | Statements landlords can trust and reconcile month to month |
| Financial implications | No income or fee reported twice or omitted; continuity between periods |
| Database implications | Partial unique index over live statement lines; issue-time total and continuity checks in the statement guard |
| Security implications | Landlords see only their own issued statements (P9-D16) |
| Alternatives | Statements as reports computed on demand (cannot freeze what was sent) |
| Main risks | Late corrections after issue; handled by supersede or next-period adjustment |

#### P9-D6 Payouts on verified available funds
| | |
|---|---|
| Recommendation | Available funds = landlord client ledger balance from **cleared** receipts only (pending cheques excluded), less the agreement's `float_amount`, less approved unpaid landlord-chargeable supplier invoices, less payouts already requested. A payout must not exceed this, must match the ledger, payee account and bank account currency, follows the agreement's `payout_frequency` and `payout_day` to its `payout_account_id`, and needs an approver other than the requester (exists). Checked in the database at request, approval and payment. Paid only with a bank reference; matched to a bank line at reconciliation. EstatePro records payouts and exports a payment file; it does not send money |
| Business purpose | Pay landlords only money that is actually there |
| Financial implications | No overpayment; float kept for repairs; payouts explainable on the statement |
| Database implications | Available-funds function used in the payout guard, with a per-ledger lock; currency checks |
| Security implications | Separation of duties; payment file generation audited (P9-D17) |
| Alternatives | Approver override above available funds (rejected: defeats the control) |
| Main risks | Concurrent payouts (lock); paid status without evidence (R10) |

#### P9-D7 Supplier invoice approval separation
| | |
|---|---|
| Recommendation | Invoices entered from a closed work order (its invoice document and actual cost) or directly. Database rules: approver ≠ the person who entered it; an invoice chargeable to a landlord above the agreement's limit needs the landlord's approval recorded in Phase 8; an invoice above the approved quote needs a new approval; duplicates refused (exists). Paid by payout |
| Business purpose | No one can both enter and approve a supplier bill |
| Financial implications | Supplier costs charged to the right party, within approvals |
| Database implications | `created_by` check against `approved_by`; link to the maintenance approval; amount check against the approved quote |
| Security implications | Separation of duties enforced below the API |
| Alternatives | Single-person approval under a threshold (possible later per company; not recommended now) |
| Main risks | Very small agencies with one finance user need the owner as second approver |

#### P9-D8 Agent commissions
| | |
|---|---|
| Recommendation | Created when a deal is won (sale on completion, letting on lease activation) from the agent's plan in force, with the calculation snapshot and split (exists). Approver ≠ the agent (exists) and ≠ the creator; tiers validated against a schema; the amount must equal the snapshot's calculation. Payable once the related agency fee has been received; clawback by negative adjustment (exists). Paid outside EstatePro (payroll) and recorded |
| Business purpose | Correct, approved commissions tied to money actually earned |
| Financial implications | Commission payable recognised only on received fees; clawbacks traceable |
| Database implications | Creator column and check; tier schema validation; payable requires the fee receipt posting |
| Security implications | Agents see only their own commissions |
| Alternatives | Payable on completion regardless of fee receipt (risk of paying before the agency is paid) |
| Main risks | Plan or split disputes; the snapshot is the evidence |

#### P9-D9 Fee invoices
| | |
|---|---|
| Recommendation | Fee invoices to sellers and landlords for sales and letting fees, with lines and tax, gapless numbering per company and series allocated at issue inside the transaction, immutable once issued, corrected by credit note. Legal wording per market reviewed (#23) before live use |
| Business purpose | §7.1 step 12: commission invoiced to the seller |
| Financial implications | Agency receivables tracked to payment |
| Database implications | New invoice, line and numbering tables; number allocated under a row lock (database sequences leave gaps) |
| Security implications | Issued invoices frozen; credit notes need the same permission and a reason |
| Alternatives | Issue fee invoices in the company's accounting system and record only the receivable in EstatePro (less scope; a viable choice if the accountant prefers it) |
| Main risks | Legal format per market (R3) |

#### P9-D10 Bank reconciliation safeguards
| | |
|---|---|
| Recommendation | CSV (column mapping saved per bank account) and OFX imports into `bank_statement_lines` through an import batch stored as a scanned document. Safeguards: the file's account and currency must match the bank account; duplicates refused (fingerprint, exists); statement opening must equal the previous closing, so gaps and overlaps are refused; suggestions never auto-confirm; every match confirmed by a person and audited; split matches must sum exactly; unmatching only in an open period with a reason. The Phase 7 receipt import stays as it is |
| Business purpose | Bank and books agree, and nobody can hide a difference |
| Financial implications | Month-end reconciliation becomes evidence for the period lock |
| Database implications | Import batch table; balance continuity check; match records with amounts; period check on matching |
| Security implications | Bank files scanned before parsing; parsing limits against oversized or hostile files |
| Alternatives | Auto-confirm high-confidence matches (faster; rejected until the accountant agrees a threshold) |
| Main risks | Format variety (R6) |

#### P9-D11 Full period-lock enforcement
| | |
|---|---|
| Recommendation | Monthly periods. Every money table checks locked periods: today allocations, adjustments, rent charges, finance transactions and ledger lines do; P9-0 adds payments, deposits, supplier invoices, payouts, commissions, statements, fee invoices and bank matches. A period locks only when its checklist passes (each client account reconciled, statements issued, no draft postings, unmatched lines explained); no reopening; corrections are reversals in an open period |
| Business purpose | Closed months stay closed (FIN-08) |
| Financial implications | Statements and exports stable after close |
| Database implications | Period triggers on the remaining tables with the date that places each row in a period; checklist query |
| Security implications | `period.lock` only; lock audited; no unlock path exists |
| Alternatives | Owner may reopen with a reason (common in accounting software; conflicts with FIN-08) |
| Main risks | Late corrections land in the next period; shown on the next statement |

#### P9-D12 Multi-currency controls
| | |
|---|---|
| Recommendation | Every posting, ledger, statement, invoice and payout is in one currency (database checks: lines = posting currency; bank lines = bank account currency; payout = ledger = payee account currency). No conversion in postings and no transfers between currencies in Phase 9. `fx_rates` only for reporting totals (Phase 11) |
| Business purpose | Never mix currencies silently (ADR-003) |
| Financial implications | Landlords with two currencies get two statements; no FX gains or losses arise in EstatePro |
| Database implications | Currency checks in posting, payout and bank-match guards |
| Security implications | Prevents value moving between currencies through a defect |
| Alternatives | Conversion postings at a recorded rate (needs FX policy and review; later) |
| Main risks | Rent agreed in one currency and paid in another must be handled outside EstatePro until a later phase |

#### P9-D13 Tax configuration and rounding
| | |
|---|---|
| Recommendation | Company-configured tax codes with dated components (exists), shown as not reviewed until #23. Fees tax-exclusive; tax computed per line, rounded half away from zero to the currency's minor unit; rate, components and amount snapshotted on the posting; tax payable account per code |
| Business purpose | FIN-06: tax on fees by configurable rate |
| Financial implications | Tax payable traceable to each fee |
| Database implications | Snapshot columns; tax payable account lines |
| Security implications | Tax settings changed only with settings permission; changes audited and dated |
| Alternatives | Tax-inclusive fees per company (later option); rounding on the invoice total (differs per market) |
| Main risks | Rates and rules unreviewed (R3); rounding accepted in G5 (R8) |

#### P9-D14 Reversals, corrections and manual journals
| | |
|---|---|
| Recommendation | A reversal is a mirror posting linked to its original, dated in an open period, with `finance.reverse` and a reason; the original is marked reversed and both stay visible. A correction is a reversal plus a new posting. Manual journals need `finance.post`, a reason, an allowed account pair, and approval by a second person; they never touch a locked period |
| Business purpose | Every correction is visible and explained |
| Financial implications | History preserved; month totals stable after close |
| Database implications | Reversal link and one-reversal index (pattern exists); manual journal approval columns and check |
| Security implications | Separation of duties for manual journals; audit of every reversal |
| Alternatives | Editing posted lines with history (rejected: breaks immutability) |
| Main risks | Misuse of manual journals (R9) |

#### P9-D15 Export to accounting systems
| | |
|---|---|
| Recommendation | CSV export of balanced journal lines per period (provisional before lock, final after), with account, party, currency, tax code and source reference, mapped to the company's own chart codes through a mapping it maintains. Connectors (Xero, QuickBooks, Sage) later |
| Business purpose | FIN-07: the accounting system remains the general ledger |
| Financial implications | Agency books receive the same numbers as EstatePro |
| Database implications | Account mapping table per company; export job (existing export pattern) |
| Security implications | Export permission; file audited and stored like other exports |
| Alternatives | Connectors first (more scope and third-party dependencies) |
| Main risks | Mapping errors; validated by a balanced-total check on every export |

#### P9-D16 Financial access and isolation
| | |
|---|---|
| Recommendation | Row-level security on every finance table by company (as today); office-scoped roles see their offices' properties; landlords see only issued statements and lines of their own properties (contact-keyed, as L5); tenants see only their own lease ledger; agents only their own commissions; finance dashboard for the Accountant (all offices) and Office Administrator (read). Tested with two companies, two landlords and two tenants |
| Business purpose | No party sees another's money |
| Financial implications | None directly; protects confidentiality of client money |
| Database implications | Portal policies for statements; catalogue check covers new tables |
| Security implications | Isolation in the database, not only the API |
| Alternatives | API-only filtering (rejected: weaker) |
| Main risks | Policy gaps on new tables; caught by the catalogue check and cross-party tests |

#### P9-D17 Data protection and production encryption keys
| | |
|---|---|
| Recommendation | Bank and wallet numbers stay encrypted per company (ADR-007) and masked to `last4`; unmasked only with `bank_details.manage`, every reveal audited. Payment files with full numbers are generated on demand, downloaded through a short-lived link, not kept, and audited. **Production requirement:** #17 closed (keys in a managed key service, rotation tested, access logged) before any real bank detail is stored. Financial records kept for the retention period; personal details erased on request (ADR-009 extended to finance) |
| Business purpose | Protect bank details and personal data while keeping financial records |
| Financial implications | Records remain complete for audit after erasure |
| Database implications | Erasure function extended to finance tables; no plaintext columns |
| Security implications | Key management is the control that matters; today's keys are for development |
| Alternatives | Store only `last4` and keep bank numbers outside EstatePro (no payment files possible) |
| Main risks | Real data before #17 (R5) |

#### P9-D18 Independent accountant review (G5)
| | |
|---|---|
| Recommendation | An independent, qualified accountant, engaged by the product owner on a fixed fee, reviews P9-D1 to P9-D15, the chart of operational accounts and every posting rule against the scope and acceptance criteria in `ACCOUNTANT-REVIEW-SCOPE.md`. Not the product owner and not an AI system. F1 to F9 blocked until accepted; findings come back as decisions for approval |
| Business purpose | Specification requirement; protects landlords' money and the business |
| Financial implications | Fixed fee (set by the product owner with the reviewer) |
| Database implications | Review outcome may change P9-0 design before F1 |
| Security implications | Reviewer receives design documents and synthetic data only; no real client data |
| Alternatives | Proceed without review (rejected by the specification and the product owner) |
| Main risks | Delay until a reviewer is found (R2) |

#### P9-D19 Opening balances
| | |
|---|---|
| Recommendation | One dated opening posting per party and bank account, entered once by the company before its first period, balanced against a single opening account, reconciled to bank statements before the first lock; not editable afterwards (corrections by reversal) |
| Business purpose | Companies already trading start with correct balances |
| Financial implications | Historic detail before go-live stays in the old system |
| Database implications | Opening posting source type; once-per-party rule |
| Security implications | Same approval as manual journals |
| Alternatives | Import full history (large scope, low value) |
| Main risks | Wrong opening figures (R11) |

#### P9-D20 Financial audit trail
| | |
|---|---|
| Recommendation | Every finance action (post, reverse, approve, issue, lock, match, unmatch, reveal, export) writes an audit event in the same transaction with actor, time, before and after, reason and source reference; the audit log stays append-only (exists); a finance audit view for Accountants and Company Owners (specification §15.6) |
| Business purpose | Who did what, when and why, for every money movement |
| Financial implications | Evidence for disputes and external review |
| Database implications | Existing audit tables; finance event types; indexes for the finance view |
| Security implications | Audit cannot be changed by the application role; monthly partitions in deployment (#26) |
| Alternatives | Rely on posting history alone (misses approvals, reveals and exports) |
| Main risks | Volume growth; partitions (#26) |

## 11. Standards and performance budgets

The standards of Phases 4 to 8 continue: tenant isolation (row-level security, catalogue check, cross-company tests, contact-keyed portal policies), ADR-008 and ADR-009, audit in the same transaction, erasure protections, accessibility (axe in English and Arabic, 320 px and desktop), localisation and right to left, green CI and the full performance suite before every milestone report.

| Measure | Proposed budget |
|---|---|
| API p95 | Under 1,000 ms at 20,000 leases, 500,000 charges, 300,000 payments and 2,000,000 ledger lines, with two companies of that size |
| Statement run | All landlords of the largest test company (5,000) for one month within 60 s |
| Bank import | 10,000-line statement checked and suggested within 30 s |
| Period-close checklist | Within 10 s for the largest test company |
| Web screens | Data shown within 4,000 ms with at most 300 KB of script |

**Money:** decimal strings with a currency (ADR-003), never summed across currencies; every amount rule in the database as well as the API.

## 12. Proposed milestone order

| Milestone | Content | Depends on |
|---|---|---|
| P9-0 | Database controls before any finance feature (critical requirements 1 to 11, §10.1): balanced postings (deferred constraint) and posting source keys; immutability and reversal rules; period checks on every money table; statement-line exclusivity, totals and continuity; payout ≤ verified available funds and currency checks; supplier-invoice and commission creator ≠ approver; single-currency checks; bank-match safeguards; portal policies for issued statements; finance audit event types; SQL suite. No posting rule or endpoint | Formal review of P9-D1 to P9-D20 |
| P9-W | Wireframes and verification: finance dashboard, transactions and postings, bank reconciliation, supplier invoices, fee invoices, statement run and statement, payouts, commissions, period close, landlord portal statements | Approval of this report (alongside P9-0) |
| P9-A | Independent accountant review (G5) against `ACCOUNTANT-REVIEW-SCOPE.md`; findings returned as decisions for approval | Reviewer engaged by the product owner; P9-0 design available |
| F1 | Posting engine and ledgers: posting rules for Phase 7 and 8 events, opening balances, tenant ledger reconciled to the computed ledger | P9-0, P9-A |
| F2 | Fees, tax and fee invoices | F1 |
| F3 | Supplier invoices and payouts | F1 |
| F4 | Landlord statements, PDF and the landlord portal | F2, F3 |
| F5 | Agent commissions | F2 |
| F6 | Bank import and reconciliation | F1 |
| F7 | Period close, manual journals and reversals, CSV export | F4 to F6 |
| F8 | Screens to the approved wireframes | P9-W, F1 to F7 |
| F9 | Finance dashboard, performance at scale, close-out | F8 |

Each milestone ends with its report in the standard format and your approval before the next begins. The Phase 9 branch is merged to `main` through one reviewed pull request after the Phase 9 close-out.

## Approval

The conditions recorded when this report was issued are kept in the second column; the decisions of 25 December 2026 are in the third and do not replace them.

| Item | Condition as issued (18 and 19 December 2026) | Decision |
|---|---|---|
| Finance architecture direction | — | **Approved in principle** by the product owner, 19 December 2026 |
| Phase 9 readiness report | Pending | Accepted as the Phase 9 checkpoint by the product owner, 25 December 2026; planning is not reopened |
| P9-D1 to P9-D20 | Pending, each individually | **Conditionally approved**, 25 December 2026. Each decision stays subject to the independent accountant review (G5, P9-D18) and changes if that review requires it; the conditions written into each decision in §10 stand |
| Risks R1 to R13 | Pending | **Accepted for tracking**, 25 December 2026; mitigations as in §9 |
| Independent accountant reviewer (G5, P9-D18) | To be engaged by the product owner on a fixed fee; not the product owner and not an AI system | **Mandatory**, 25 December 2026. Not yet appointed. The exclusions stand |
| P9-0 (database controls) | May start after the formal review of P9-D1 to P9-D20 | **Approved**, 25 December 2026. Limited to database controls: no posting engine, no live finance endpoints, no payment execution. Delivered for review in `P9-0-REPORT.md` |
| P9-W (wireframes) | May start after the formal review of P9-D1 to P9-D20 | **Approved**, 25 December 2026 (design system, accessibility, translation, role permissions). Unfinished finance functions are not built through the wireframes |
| P9-0 completion | — | **Closed and verified** by the product owner, 28 December 2026 (#59 `6e561fa`, report #60 `16cc349`). Not a financial certification |
| P9-W completion | — | **Approved** as the finance interface-design baseline, 28 December 2026 (#61 `bbaff13`). W9-D1 to W9-D4 approved; W9-D5 to W9-D8 provisionally approved, subject to G5 (and #23, F3 controls where stated); clarifications C1 to C3 (`P9-W-VERIFICATION.md` §5.0) |
| F1 to F9 | Blocked until their gates; F1 after G5 acceptance | **Not authorised**, 25 December 2026. Nothing in F1 to F9 starts until the accountant review is complete and the stage is approved |
