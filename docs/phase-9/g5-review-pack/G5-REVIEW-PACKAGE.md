# Phase 9 · Independent accountant review (G5) · Review package

| | |
|---|---|
| Purpose | Everything an independent, qualified accountant needs to review EstatePro's proposed operational finance design, without access to EstatePro's production environment or any real data |
| Status | **Prepared by engineering for P9-A, 29 December 2026. Not reviewed.** The reviewer has not been appointed. Nothing in this package is approved accounting policy |
| Gate | G5 is mandatory. F1 to F9 stay blocked until the review is complete, critical findings are resolved and the product owner records approval (readiness report, approval table) |
| Data | Fictional only. All names, companies, properties, bank accounts and figures in the scenarios are synthetic test data |

## Contents of the package

| # | Item | Document |
|---|---|---|
| 1 | Independent accountant review scope | `docs/phase-9/ACCOUNTANT-REVIEW-SCOPE.md` (governing document, unchanged); summary in §1 |
| 2 | Posting rule catalogue | `POSTING-RULE-CATALOGUE.md` (this folder) |
| 3 | Synthetic accounting scenarios | `SYNTHETIC-SCENARIOS.md` (this folder) |
| 4 | Approved and provisional financial decisions | §4 below |
| 5 | Outstanding risks | §5 below |
| 6 | Questions requiring professional judgment | §6 below |
| 7 | Reviewer acceptance checklist | §7 below |

## 1. Review scope (summary)

The governing document is `ACCOUNTANT-REVIEW-SCOPE.md`. In brief:

- **What is reviewed:** the accounting design of an operational, double-entry journal for property businesses holding client money (areas A1 to A13: ledger model, posting rules, client money, fees, statements, payouts, supplier invoices and commissions, fee invoices, bank reconciliation, periods and corrections, currency and rounding, export and opening balances, audit evidence). EstatePro is not a general ledger; the company's accounting system remains its general ledger.
- **Out of scope:** legal compliance of any market (client money, deposit protection, tax, invoicing; issue #23), tax advice or rates, any audit opinion or certification, code quality and security testing, real data.
- **Reviewer:** a qualified accountant with current membership of a recognised professional body; practical experience of client money held by property agents or managers; independent of the product owner and of EstatePro's development; **not the product owner, not Claude and not any other AI system**; relationships disclosed; confidentiality agreement.
- **Deliverables:** a signed, dated report stating qualification, membership and independence; an outcome per area (accepted, accepted with changes, not accepted); required changes with severity (before F1, before first live company, recommended); additional rules or controls; the question log with engineering's answers.
- **Engagement:** fee, timetable, liability and confidentiality terms are agreed between the product owner and the reviewer. The scope suggests four fixed-fee stages (questions, review, discussion, final report).

### 1.1 How to give the package to the reviewer

The reviewer does not need EstatePro's production environment, a login or database access. They need the documents only. The product owner decides how to share them (for example an export of the files below), under the confidentiality agreement.

| Material | Location |
|---|---|
| This package (three files) | `docs/phase-9/g5-review-pack/` |
| Review scope | `docs/phase-9/ACCOUNTANT-REVIEW-SCOPE.md` |
| Readiness report: architecture, capabilities, separation of duties, decisions P9-D1 to P9-D20 | `docs/phase-9/PHASE-9-READINESS-REPORT.md` §4 to §7, §10 |
| Database controls already built and their record | `docs/decisions/ADR-010-financial-database-controls.md` (FC-1 to FC-28); `docs/phase-9/P9-0-REPORT.md`; `docs/phase-9/P9-0-DECISIONS-REVIEW.md` |
| Finance screens and payment-step decisions | `docs/phase-9/P9-W-WIREFRAMES.md`; `docs/phase-9/P9-W-VERIFICATION.md` |
| Requirements | `docs/PHASE-1-DETAILED-SPECIFICATION.md` §5.7, §7 |
| Money principles | `docs/PHASE-2-DATABASE-ENGINEERING.md` §9; ADR-003, ADR-009 |
| Database definitions (optional, technical) | `database/migrations/0008`, `0010`, `0035`, `0048`, `0049` |

## 2. Posting rule catalogue (summary)

28 proposed rules (PR-01 to PR-28), each with the twelve fields requested: business trigger, source record, debit and credit accounts, currency, tax, approval, client-money implications, idempotency, reversal, reconciliation evidence, decision and database control, and questions.

- **Proposed with existing accounts:** receipts, allocations, deposits, management and letting fees taken from rent held, client ↔ operating transfers, supplier invoices charged to landlords, payouts, refunds, reversals, client-side opening balances.
- **Pending G5 Review (alternatives given):** rent charges on the journal (PR-06), unidentified receipts (PR-02, PR-03), returned payments (PR-07), sales fees and fee invoices (PR-13), agency-charged invoices (PR-16), commissions (PR-20, PR-21), agency advances (PR-22, PR-23), agency-side opening balances (PR-25), manual journal account list (PR-26), money from landlords (PR-27), bank charges and interest (PR-28), fees owed when funds are short (PR-11).
- **Accounts the rules would need that the chart lacks:** eight, listed in catalogue §1.1 (N1 to N8). None has been added.

## 3. Synthetic scenarios (summary)

17 scenarios, 80 journals: the 16 requested plus opening balances (scope §6 item 8). Each gives fictional starting balances, business events, expected journals, expected ending balances, approval steps, reconciliation expectations, how each financial-integrity requirement is shown, risks and questions. Seven are wholly or partly marked **Pending G5 Review** (S4, S8, S9, S10, S11, S13, S17), with alternatives.

The figures are produced by a script from one data file. It refuses to produce the document if a journal is unbalanced, mixes currencies, moves money between client and operating accounts without a second approval, takes a landlord or deposit ledger below zero without an approved agency advance, overdraws a client or deposit account, or ends at a balance other than the one stated. Fault injection confirmed each check fails when it should. This checks arithmetic and the stated rules only; it is not an accounting review.

### 3.1 Financial integrity across the scenarios

| Requirement | Where it is shown |
|---|---|
| Balanced debit and credit entries | Every journal in S1 to S17 (FC-1) |
| Client-money separation | S1, S4, S9, S13, S14 (fees moved out with a second approval; agency money in a client account shown, never netted) |
| No cross-client use of funds | S4, S8, S9 (shortfalls refused or funded by agency money; a payout debits only its own landlord) |
| Correct payout reservations | S7, S9, S12 (float, committed obligations, pending requests; FC-7, FC-21) |
| Immutable posted records | S15, S16 (corrections by reversal; locked month unchanged) |
| Controlled reversals | S4, S15, S16 (mirror postings, `finance.reverse`, reason, one per posting) |
| Separation of duties | S4, S7, S9, S12, S17 (requester, approver, file, submission, confirmation; preparer and approver) |
| Currency consistency | S14 (two ledgers, two statements, two payouts; refusals) |
| Auditability | Every journal names its rule and source; S13 and S17 show evidence and approvals |

## 4. Approved and provisional financial decisions

"Provisional" means accepted by the product owner and still subject to G5. No accountant-dependent decision is final before G5. None of these is independently verified.

### 4.1 Readiness decisions P9-D1 to P9-D20

All conditionally approved by the product owner (25 December 2026) as the basis for P9-0 and P9-W. P9-D18 (G5 itself) is mandatory. P9-D1 to P9-D15 and P9-D19 are in G5 scope.

### 4.2 Round-2 decisions P90-D1 to P90-D16 (`P9-0-DECISIONS-REVIEW.md` A1)

| Status | Decisions |
|---|---|
| **Approved** | D4 (client ↔ operating transfers need a second member), D12 (manual journals need two people) |
| **Implemented as amended**, design subject to G5 advice where noted | D6 (verified opening bank balance), D7 (reconciliation differences quantified and approved; threshold for G5), D8 (actual actor of a period lock), D9 (office-scoped authority), D10 (payee changes verified and held; default 24-hour hold for G5), D14 (matching model), D15 (unmatched versus partly matched), D16 (reservation and priority; fees versus pending requests for G5) |
| **Provisional, G5** | D1 (statement adjustments), D2 (issue after lock), D5 (returned payment after payout), D11 (operating balances), D13 (landlord invoices through the agreement), D16 agency advance (accounting treatment) |
| **Accepted, subject to G5 and jurisdiction review** | D3 (lease receipts and deposits never in operating accounts) |

### 4.3 Finance wireframe decisions (`P9-W-VERIFICATION.md` §5.0)

| Status | Decisions |
|---|---|
| **Approved** | W9-D1 navigation, W9-D2 phone scope, W9-D3 provisional notice, W9-D4 landlord statement privacy |
| **Provisionally approved** | W9-D5 fee invoice permission (G5 and #23), W9-D6 manual journals (G5), W9-D7 payouts to unverified or held accounts (G5), W9-D8 payout permission matrix (G5 and F3 implementing W9-S3) |
| **Clarifications** | C1 a manually matched bank line is not proof that a payout succeeded; generation, submission, confirmation and reconciliation stay distinct. C2 screen size never determines financial authorisation. C3 the provisional notice is not a substitute for accounting or legal review; unapproved finance functionality stays disabled for production use |

### 4.4 Database controls already built

ADR-010 rules FC-1 to FC-28 (migrations 0048 and 0049). All remain in G5 scope; the reviewer's findings may change them before F1.

## 5. Outstanding risks

| Risk | Status | Source |
|---|---|---|
| Rules not reviewed by an accountant | Open until G5 | P90-R1, R1 |
| Market-specific financial, client-money, deposit and tax requirements | Not reviewed for any market (#23, gate G4) | P90-R4, R3, R4 |
| Returned-payment accounting | Path enforced (D5); treatment open | P90-R13 |
| Production encryption keys for bank details | Open (#17, gate G6) | P90-R5, P9-D17 |
| Runtime database identity impersonation | Reduced, still open: anyone holding the runtime credential can set the acting member; a signed session context is advised before live payouts | P90-R8 |
| Alerting on finance-permission grants | Grants audited; no alert yet | P90-R14 |
| High-volume performance of locks and sums | Open; measured with F1 and F9 | P90-R2 |
| Payee bank-detail fraud | Reduced (D10); call-back procedure for F-stage | P90-R12 |
| Paid status without evidence | Addressed by C1 and W9-S3 in F3 and F6 | R10 |
| Schema gaps | W9-S1 fee invoices (F2), W9-S2 bank CSV mapping (F6), W9-S3 payout actor and payment-file records (F3) | P9-W §4.1 |
| Gaps found in this package | Eight missing accounts (catalogue §1.1); no source for money received from landlords (PR-27); no rule for bank charges and interest (PR-28) | This package |
| Independent security, operational and legal reviews | Not done; required before any production-readiness claim | Standing |

## 6. Questions requiring professional judgment

Each question names the review area (scope §4) and where it arises. Engineering answers the reviewer's own questions in writing; the answers become part of the record.

| # | Area | Question | Arises in |
|---|---|---|---|
| Q-01 | A1 | Is the eleven-account chart adequate for an operational journal that is not a general ledger? Which of the missing accounts N1 to N8 should be added? | Catalogue §1 |
| Q-02 | A1, A2 | Should rent charges be posted (tenant receivables on the journal), or stay operational records with arrears reported from charges? | PR-06; S1 to S3 |
| Q-03 | A1 | Should the supplier ledger be split between invoices paid from client money and from agency money? | PR-15, PR-16; S7 |
| Q-04 | A8 | Fee invoices in EstatePro (receivable, gapless numbering, credit notes) or only in the accounting system? | PR-13; S11 |
| Q-05 | A3 | Agency advance: which account holds it, and how does agency money reach the supplier? | PR-22; S9 |
| Q-06 | A3 | Does recovery of an advance rank before fees and payouts? Cap or ageing limit? | PR-23; S9 |
| Q-07 | A4 | Is the timing of fees per agreement basis correct (collected on allocation, due on charge, fixed per period, one-off)? | PR-11; S1, S10 |
| Q-08 | A3 | How soon must earned fees leave the client account? Should agency money held in a client account be a separate figure in the reconciliation? | PR-14; S1, S14 |
| Q-09 | A4 | When a landlord's funds do not cover a fee: defer and record as owed, post with an agency advance, or use a fees-receivable account? | PR-11; S10 |
| Q-10 | A11 | Is per-line tax rounding, half away from zero, with snapshotted rates acceptable? | PR-11; S10 |
| Q-11 | A2 | Late-payment charges or interest: should EstatePro post them, and to whom do they belong? | S3 |
| Q-12 | A2, A3 | Bank charges, returned-item charges and interest on client and deposit accounts: treatment and who bears or receives them | PR-28; S4, S13 |
| Q-13 | A4, A11 | Tax point for fees on rent due that is never collected | S10 |
| Q-14 | A3 | Returned payment after payout: landlord debt or agency loss; the recovery entry (P90-D5) | PR-07; S4 |
| Q-15 | A4 | Is the fee reversed when the rent it was taken on is returned unpaid? | S4 |
| Q-16 | A3, A5 | Is a debit landlord ledger funded by agency money acceptable, and how is it shown on the landlord statement? | S4, S9 |
| Q-17 | A1 | Deposit ledger per tenant or per lease; `payout` or `deposit_return` as the source of a deposit refund | PR-08, PR-10; S5, S6 |
| Q-18 | A2 | Deposit deduction: one posting moving both ledger and bank, or two postings? | PR-09; S6 |
| Q-19 | A4 | Is a management fee charged on deposit deductions paid to the landlord? | S6 |
| Q-20 | A7 | Post a supplier invoice at approval, or only when paid? | PR-15; S7 |
| Q-21 | A7 | Is the supplier's tax shown as cost to the landlord acceptable, with recoverability left to the accounting system? | PR-15; S7 |
| Q-22 | A2 | Money received from landlords: what record and rule? | PR-27; S8 |
| Q-23 | A7 | Should commission cost be on the journal, or recorded in EstatePro and costed in payroll and the accounting system? | PR-20; S11 |
| Q-24 | A7 | Clawback against unpaid versus already-paid commission | PR-20; S11 |
| Q-25 | A5 | Statement contents, including float presentation | S12 |
| Q-26 | A6, A13 | What evidence is sufficient before a payout is recorded as paid (C1)? | PR-17, PR-18; S12 |
| Q-27 | A9 | Should approved reconciliation differences have a value threshold or a suspense posting (P90-D7)? | S13 |
| Q-28 | A9 | Post unidentified bank credits to suspense or leave them unmatched; ageing and action | PR-02, PR-03; S13 |
| Q-29 | A11 | Is single-currency posting with no conversion acceptable for Phase 9? | S14 |
| Q-30 | A10 | Should every reversal need a second person? | PR-24; S15 |
| Q-31 | A9, A10 | Matching a bank line when its posting was reversed and re-posted | S15 |
| Q-32 | A10 | Is "no reopening; corrections by reversal in an open period" workable? | S16 |
| Q-33 | A10, A11 | Tax period of corrections posted after the period lock | S16 |
| Q-34 | A5, A10 | Statements issued after the period lock (P90-D2) | S16 |
| Q-35 | A12 | Opening balances: client side balanced bank against ledgers with no opening account; which account for the agency side? | PR-25; S17 |
| Q-36 | A12 | Opening detail: per landlord only, or per property and lease? | S17 |
| Q-37 | A3 | Client-account rule (lease receipts and deposits never in operating accounts) against client-money practice (P90-D3) | PR-01, PR-08 |
| Q-38 | A3 | Should operating account balances be checked (P90-D11)? | — |
| Q-39 | A7 | Landlord invoices charged through the active management agreement (P90-D13) | PR-15 |
| Q-40 | A4, A6 | May earned fees take priority over pending (not approved) payout requests (P90-D16 point 3)? | PR-11, PR-18 |
| Q-41 | A6 | Treatment of agreement floats in available funds (P90-D16 point 5) | PR-18; S12 |
| Q-42 | A6 | Default hold after a payee bank-detail change (24 hours, range 1 to 720) | PR-18 |
| Q-43 | A3 | Is a monthly three-way reconciliation the right default control and frequency? | S13 |
| Q-44 | A2 | Post receipts on clearance, or on receipt into an uncleared account? | PR-01; S3 |
| Q-45 | A10 | Which account pairs may manual journals use (P9-D14, W9-D6)? | PR-26 |

## 7. Reviewer acceptance checklist

For the product owner to complete when the report arrives. G5 is met only when every item in part A is satisfied (scope §8).

### Part A · Acceptance criteria (scope §8)

| # | Criterion | Evidence | Met |
|---|---|---|---|
| 1 | Reviewer meets scope §2: qualification, current membership of a recognised body, client-money experience, independence and any relationship stated in the signed report; not the product owner, Claude or another AI | Signed report | ☐ |
| 2 | Every area A1 to A13 has an explicit outcome | Report | ☐ |
| 3 | No area is "not accepted", or each has a revised design accepted in writing by the reviewer | Report, revised design | ☐ |
| 4 | Every "must fix before F1" change is reflected in the Phase 9 decisions, approved by the product owner, and reflected in the P9-0 design | Decision record, approval | ☐ |
| 5 | Scenarios S1 to S17 balance and reconcile as the reviewer expects, or the reviewer's corrected postings are adopted | Report, revised scenarios | ☐ |
| 6 | Acceptance recorded in the readiness report's approval table | Approval table | ☐ |

### Part B · Completeness of the review against this package

| # | Check | Met |
|---|---|---|
| 7 | Each rule PR-01 to PR-28 accepted, accepted with changes, or replaced | ☐ |
| 8 | Each "Pending G5 Review" item has a chosen treatment or an explicit deferral with its milestone | ☐ |
| 9 | Each missing account N1 to N8 is added, rejected or deferred | ☐ |
| 10 | Each question Q-01 to Q-45 answered, or recorded as for legal or tax advisers (#23) | ☐ |
| 11 | Provisional decisions P90-D1, D2, D3, D5, D11, D13, D16, W9-D5 to W9-D8 and the agency advance treatment confirmed or changed | ☐ |
| 12 | Each required change has a severity (before F1, before first live company, recommended) | ☐ |
| 13 | The question log and engineering's written answers are attached to the report | ☐ |
| 14 | Reviewer confirms they received synthetic data only | ☐ |

Meeting G5 does not make EstatePro production-ready: market review #23 (G4), production keys #17 (G6), and the independent security, operational and legal reviews remain required.
