# EstatePro Phase 9 · Independent accountant review (gate G5): scope and acceptance criteria

| | |
|---|---|
| Purpose | Define a fixed-fee engagement for an independent, qualified accountant to review the design of EstatePro's operational finance before any posting functionality is built |
| Gate | G5 of the Phase 9 readiness report (`PHASE-9-READINESS-REPORT.md`, decision P9-D18). F1 (posting engine) and later milestones stay blocked until the review is accepted |
| Commissioned by | The EstatePro product owner. Fee, dates and contract terms are agreed between the product owner and the reviewer; this document does not set them |
| Status | Draft for the product owner to use when approaching reviewers |

## 1. Background for the reviewer

EstatePro is multi-tenant software for property businesses (agencies and property managers). Each company using it records leases, rent charges, tenant receipts and their allocation, deposits, maintenance costs, sales and commissions. Phase 9 adds operational finance: postings to party ledgers, client money, landlord statements and payouts, fees and tax, supplier invoices, agent commissions, bank reconciliation, period close and export of journals to the company's own accounting system.

EstatePro is **not** intended to be a general ledger. The company's accounting system remains its general ledger; EstatePro produces balanced operational journals for it.

The first target markets named in the project are Ghana, Qatar and the United Kingdom. Nothing has been reviewed for any market's law; the review below is of accounting design, not of legal compliance (see §5).

## 2. Reviewer requirements

- A qualified accountant holding a current membership of a recognised professional accountancy body (for example a chartered or certified accountant), able to state the body and membership in the report.
- Practical experience with client money held by property agents or managers (receipts, landlord statements, payouts, deposits, reconciliation).
- **Independent:** not an employee, owner or relative of the product owner, not involved in building EstatePro, and not an automated or AI system. Any relationship with the product owner is disclosed in the report.
- Works under a confidentiality agreement. Receives design documents and **synthetic test data only**; no real customer, landlord or tenant data is shared.

## 3. Materials provided to the reviewer

| Item | Location in the repository |
|---|---|
| Phase 9 readiness report: architecture (§4), capabilities (§5), separation of duties (§6), immutability and audit (§7), decisions P9-D1 to P9-D20 (§10) | `docs/phase-9/PHASE-9-READINESS-REPORT.md` |
| Finance requirements FIN-01 to FIN-08 and workflows §7.1 to §7.4 | `docs/PHASE-1-DETAILED-SPECIFICATION.md` §5.7, §7 |
| Money and ledger principles and worked example | `docs/PHASE-2-DATABASE-ENGINEERING.md` §9 |
| Database tables and controls already in place | `database/migrations/0008_leases_rent.sql`, `0010_finance.sql`, `0035_money_integrity_tenancy_p7_0.sql` (and the P9-0 design once written) |
| Tenancy money and retention rules | `docs/decisions/ADR-009-tenancy-records-money-integrity-retention-erasure.md`, ADR-003 (money as decimal with currency) |
| Posting rule catalogue and chart of operational accounts | Prepared by engineering for the review (P9-0 design); one row per operational event with the accounts debited and credited: `docs/phase-9/g5-review-pack/POSTING-RULE-CATALOGUE.md` |
| Worked scenarios with synthetic data | Prepared by engineering: see §6 and `docs/phase-9/g5-review-pack/SYNTHETIC-SCENARIOS.md`; package index `docs/phase-9/g5-review-pack/G5-REVIEW-PACKAGE.md` |

Engineering answers the reviewer's questions in writing; answers become part of the record.

## 4. Scope of review

The reviewer assesses whether the design is sound accounting practice for a property business holding client money, and records any change required.

| # | Area | Questions to answer |
|---|---|---|
| A1 | Ledger model (P9-D1) | Is a balanced operational journal over the proposed chart of operational accounts adequate, without a general ledger? Are any accounts missing or wrongly classified (asset, client liability, income, tax payable)? |
| A2 | Posting rules (P9-D2) | For every operational event in the catalogue, are the accounts debited and credited correct? Are any events missing (for example bounced cheques, refunds, partial deposit returns, recharges)? |
| A3 | Client money (P9-D3) | Are segregation, the "no client ledger below zero" rule and the agency advance path appropriate? Is a monthly three-way reconciliation (bank statement = cash book = sum of client ledgers) the right control and frequency as a default? |
| A4 | Fees (P9-D4) | Is the timing of fees per agreement basis (rent collected, rent due, fixed per period, one-off) correct, including fees owed when funds are short? |
| A5 | Statements (P9-D5) | Do statement contents, continuity (opening = previous closing) and the correction method (superseding statement or next-period adjustment) meet what landlords and auditors expect? |
| A6 | Payouts (P9-D6) | Is the definition of verified available funds (cleared receipts only, less float, less approved unpaid landlord bills, less requested payouts) correct and sufficient? |
| A7 | Supplier invoices (P9-D7) and commissions (P9-D8) | Are the separation-of-duties rules and the "commission payable once the fee is received" rule appropriate? |
| A8 | Fee invoices (P9-D9) | Should fee invoices be issued in EstatePro, or only in the company's accounting system? Are gapless numbering and credit notes the right approach? |
| A9 | Bank reconciliation (P9-D10) | Are the safeguards (continuity of statement balances, no auto-confirmation, audited matching, unmatching only in an open period) sufficient? |
| A10 | Periods, reversals and manual journals (P9-D11, P9-D14) | Is "no reopening; corrections by reversal in an open period" workable? Are manual journal controls adequate? |
| A11 | Multi-currency (P9-D12) and tax rounding (P9-D13) | Is single-currency posting with no conversion acceptable for Phase 9? Is per-line rounding, half away from zero, with snapshotted rates acceptable? |
| A12 | Export (P9-D15) and opening balances (P9-D19) | Does the journal export contain what an accounting system and an external auditor need? Is the opening-balance method sound? |
| A13 | Audit trail and evidence (P9-D20) | Is the evidence recorded for each money movement sufficient for an external audit of the company's client money? |

## 5. Out of scope

- Legal compliance with any market's client-money, deposit-protection, tax or invoicing law (to be reviewed separately by legal and tax advisers per market, issue #23 and risk R4).
- Tax advice, tax rates or tax filing.
- An audit opinion, assurance report or certification of EstatePro or of any company using it.
- Review of source code quality, security testing or hosting (covered by other reviews, for example the penetration test #21).
- Any real customer data.

## 6. Synthetic scenarios engineering will provide

Each scenario lists the operational events, the postings the design would make, and the resulting ledgers, statement and reconciliation, using invented companies, people and amounts:

1. A month of rent for a managed property: charge, cheque received pending, cleared, allocated; percent-of-collected management fee with tax; landlord statement; payout leaving the float.
2. Rent short and a repair cost larger than the landlord's funds: fee owed, agency advance, recovery next month.
3. Deposit received, held, partially returned with deductions to the landlord.
4. Bounced cheque after allocation; reversal and re-presentation.
5. A sale completed with an agency fee invoice, fee received, two agents' commissions approved, one clawback.
6. Month-end: bank statement import, matches, an unexplained difference, the three-way reconciliation, period lock, and a correction posted in the next period.
7. A landlord with rent in two currencies.
8. Opening balances for a company already trading.

## 7. Deliverables

1. A written report, signed and dated, stating the reviewer's qualification, membership and independence.
2. For each area A1 to A13: **accepted**, **accepted with changes** (each change stated precisely), or **not accepted** (with reasons).
3. A list of required changes, each with a severity (must fix before F1; must fix before first live company; recommended).
4. Any additional posting rules or controls the reviewer considers necessary.
5. Answers to the reviewer's questions and engineering's responses, attached.

## 8. Acceptance criteria

The review is accepted, and gate G5 is met, when all of these hold:

1. The report is delivered by a reviewer meeting §2, with qualification and independence stated.
2. Every area A1 to A13 has an explicit outcome.
3. No area is "not accepted", or each "not accepted" area has a revised design that the reviewer has accepted in writing.
4. Every "must fix before F1" change is reflected in the Phase 9 decisions, approved by the product owner, and reflected in the P9-0 design.
5. The worked scenarios in §6 balance and reconcile as the reviewer expects, or the reviewer's corrected postings are adopted.
6. The product owner records acceptance of the review in the readiness report's approval table.

## 9. Engagement structure (suggested fixed-fee stages)

| Stage | Content | Output |
|---|---|---|
| 1 | Read the materials; written questions to engineering | Question list |
| 2 | Review areas A1 to A13 and the scenarios | Draft findings |
| 3 | Discussion of findings with the product owner and engineering | Agreed change list |
| 4 | Review of the revised design for any "not accepted" areas | Final signed report |

Fee, timetable, liability and confidentiality terms are for the product owner and the reviewer to agree.
