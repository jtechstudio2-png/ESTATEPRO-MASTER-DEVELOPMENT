# Phase 9 Readiness Report (Finance)

| | |
|---|---|
| Date | 18 December 2026 |
| Branch | `phase-9/readiness`, from `main` at `06fb486` (PR #54, Phase 8) |
| Scope | Readiness for Phase 9: operational finance for property businesses — party ledgers and client money, landlord statements and payouts, fees and tax, supplier invoices and payments, agent commissions, bank import and reconciliation, period close and export (specification FIN-01 to FIN-08, workflows §7.1 step 12, §7.2 step 8, §7.4; Phase 2 design §6.10 and §9; Phase 3 designs 02, 03 C and E, 06 §8) |
| **Recommendation** | **GO for Phase 9 design work once the decisions in §10 (P9-D1 to P9-D20) are approved; GO for implementation only after gate G5 (an accountant's review of the posting rules and client-money design) is met.** Phase 9 starts with P9-0 (database controls for money that is not yet protected) and P9-W (wireframes). No finance feature is built before P9-0 is approved |
| Code | None. This report changes no code; Phase 9 implementation has not started |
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
| G5 | Accountant review of the Phase 9 design (specification risk register: "accountant reviewer in the design of Phase 9"; Phase 4 plan: "external accounting review before the first live company") | ❌ Not met | No reviewer named. **Required before F1 (posting engine) is built** (P9-D18) |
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

| # | Risk | Rating | Mitigation |
|---|---|---|---|
| R1 | Finance correctness: a wrong posting rule misstates landlord money | High | Balanced postings enforced in the database; property-based tests; reconciliation before lock; accountant review (G5) |
| R2 | No accountant has reviewed the design yet | High | Gate G5 before F1; findings fed into P9-D1 to P9-D11 |
| R3 | Tax rates, invoice formats and numbering rules not reviewed (#23) | High (launch) | Not reviewed labels; no live company before review |
| R4 | Client-money law differs by market (for example UK client money protection, deposit schemes); not reviewed | High (launch) | Conservative defaults (P9-D3); legal review with #23 and #20 |
| R5 | Real bank details before production key management (#17) | High (launch) | Test data only until #17; reveal audited |
| R6 | Bank statement formats vary by bank and country | Medium | CSV with a mapping per account and OFX; unknown formats refused with a reason |
| R7 | Statement runs and reconciliation slow at scale | Medium | Budgets in §11; set-based queries as the L7 arrears run |
| R8 | Rounding differences between EstatePro and the landlord's or agency's accounts | Medium | One rounding rule, per line, snapshotted (P9-D13) |
| R9 | Manual journals misused to move client money | Medium | Second-person approval, reason, audit, never into a locked period (P9-D14) |
| R10 | Payouts are executed outside EstatePro, so paid status depends on reconciliation | Medium | Sent → paid only on a matched bank line or a recorded bank reference; unmatched payouts on the dashboard |
| R11 | Opening balances for companies already trading are wrong at go-live | Medium | One dated opening posting per party, reconciled to the bank before the first lock (P9-D19) |
| R12 | Dependency-scan exception #53 expires 31 March 2027 | Low | Monthly review in #53; no automatic extension |
| R13 | Launch blockers #6, #19, #20, #21, #24 to #28 unchanged | High (launch) | Unchanged by Phase 9; finance stays local |

**Dependencies on Phases 1 to 8:** ADR-003 money rules and ADR-009 retention (Phases 4 and 7); the identity, roles and row-level security model (Phase 5); deals, offers and `sales_transactions` (Phase 6); leases, agreements with fee terms, charges, payments, allocations, deposits and portal contact-keyed policies (Phase 7); maintenance actual cost, cost responsibility, supplier invoice documents, landlord approvals (Phase 8). No earlier phase's behaviour needs to change; Phase 9 adds postings beside it.

## 10. Required decisions (P9-D1 to P9-D20)

| ID | Decision | Recommendation |
|---|---|---|
| P9-D1 | **Ledger model** | Operational double-entry journal: a posting header with balanced lines (`ledger_entries` as lines) over the fixed operational accounts of §4; a deferred database constraint rejects unbalanced postings. Not a general ledger; the company's accounting system stays the general ledger (FIN-07) |
| P9-D2 | **Where postings come from** | Server-side posting rules, one per operational event (allocation, charge, adjustment, deposit received and returned, maintenance close, supplier invoice approved and paid, payout paid, commission approved and paid), in the same transaction; a unique source key makes each event post once |
| P9-D3 | **Client money** | Segregated client and deposit accounts; no landlord ledger below zero through a payout or fee; monthly three-way reconciliation required before a period locks |
| P9-D4 | **When fees are charged** | As each agreement's recorded `fee_basis` says: percent of rent collected on allocation, percent of rent due on the charge, fixed per period once per statement period, one-off once; letting fees on lease activation; sales fees on completion; each with its tax code (`fee_tax_code_id`) snapshotted. Fees are taken only from money received (P9-D3) |
| P9-D5 | **Statements** | Per landlord, currency and calendar month by default (agreement may choose quarterly); generated from posted lines; issued statements frozen; corrections by superseding statement (#13) or next-period adjustment; PDF from a template; issued statements in the landlord portal |
| P9-D6 | **Payouts** | On the agreement's recorded `payout_frequency` and `payout_day`, to its `payout_account_id`; amount = available cleared balance less the agreement's `float_amount` held for repairs; ≤ cleared funds in the same currency; requester ≠ approver; recorded and exported as a payment file (CSV); EstatePro does not send money |
| P9-D7 | **Supplier invoices** | Entered from a closed work order or directly; approver ≠ creator; landlord-chargeable above the limit only with the landlord's recorded approval; paid by payout |
| P9-D8 | **Commissions** | Created on deal won from the agent's plan in force, with snapshot and split; approver ≠ agent and ≠ creator; payable once the agency fee is received; clawback by negative adjustment; paid outside EstatePro and recorded |
| P9-D9 | **Fee invoices** | Invoices for sales and letting fees to sellers and landlords, with gapless per-company numbering and tax lines; legal wording per market reviewed with #23 before live use |
| P9-D10 | **Bank import and matching** | CSV (column mapping saved per bank account) and OFX; import batch record; suggestions by amount, date window and reference; every match confirmed by a person; L3 receipt import unchanged |
| P9-D11 | **Periods** | Monthly; lock only when the checklist passes; no reopening; all money tables check locked periods (closing gap 3) |
| P9-D12 | **Multi-currency** | Single-currency postings, ledgers, statements and payouts; no conversion in postings; `fx_rates` for reporting only |
| P9-D13 | **Tax and rounding** | Company-configured dated tax codes, shown as not reviewed until #23; tax computed per line, rounded half away from zero to the currency's minor unit, rate and amount snapshotted |
| P9-D14 | **Manual journals and reversals** | Manual journal only with `finance.post`, a reason and approval by a second person; reversals with `finance.reverse` and a reason, linked to the original, only in an open period |
| P9-D15 | **Export** | CSV journal export per period (balanced lines, accounts, parties, tax, source reference); connectors later |
| P9-D16 | **Finance dashboard** | Design 06 §8 as written, every figure opening its list; Accountant all offices, Office Administrator read |
| P9-D17 | **Data protection and retention** | Financial records kept; personal details erased on request (ADR-009 extended to finance); bank details encrypted, masked, reveals audited; real bank details only after #17 |
| P9-D18 | **Accountant review** | An accountant reviews P9-D1 to P9-D11 and the posting rules before F1; you name the reviewer; findings come back for approval |
| P9-D19 | **Opening balances** | One dated opening posting per party and bank account, entered once before the first period, reconciled to the bank before the first lock |
| P9-D20 | **Dependency exception during Phase 9** | Review #53 monthly as approved; if no fix by March 2027, the scan fails and a new decision is needed (no automatic extension) |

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
| P9-0 | Database controls before any finance feature: balanced postings (deferred constraint), posting source keys, period checks on every money table, statement-line exclusivity, payout ≤ available funds and same currency, supplier-invoice creator ≠ approver, commission creator ≠ approver, portal policy for issued statements; SQL suite | Approval of this report |
| P9-W | Wireframes and verification: finance dashboard, transactions and postings, bank reconciliation, supplier invoices, fee invoices, statement run and statement, payouts, commissions, period close, landlord portal statements | Approval of this report (alongside P9-0) |
| P9-A | Accountant review of the posting rules and client-money design (G5) | P9-0 design; reviewer named |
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

| Item | Decision | Date |
|---|---|---|
| Phase 9 readiness report | Pending | |
| P9-D1 to P9-D20 | Pending, each individually | |
| Risks R1 to R13 | Pending | |
| Accountant reviewer (G5, P9-D18) | To be named by the product owner | |
| Next | After approval: P9-0 and P9-W, then P9-A before F1 | |
