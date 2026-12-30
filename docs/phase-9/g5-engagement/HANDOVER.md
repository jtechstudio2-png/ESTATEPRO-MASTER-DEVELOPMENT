# Phase 9 · G5 engagement · Handover and engagement checklist

**Status:** preparation. The independent accountant has **not** been appointed. **Gate G5 is open.** F1 to F9 remain blocked.

This folder supports the engagement of the independent accountant. The review material itself is the review package in `docs/phase-9/g5-review-pack/`, which remains the authoritative material. Nothing here changes the package, the scope or any decision.

| File | Purpose |
|---|---|
| `HANDOVER.md` (this file) | What the accountant receives, how the review runs, and the engagement checklist |
| `QUESTION-LOG.md` | Answers to Q-01 to Q-45 and to the reviewer's own questions |
| `FINDINGS-REGISTER.md` | Each required change: severity, recommended change, owner, status |
| `G5-ACCEPTANCE-CHECKLIST.md` | The steps to close gate G5 formally |

## 1. Handover

### 1.1 What the accountant receives

Documents only. The reviewer needs no access to EstatePro's production environment, no login and no database. All figures in the material are synthetic, in the ISO test currency `XTS`; no real company, landlord, tenant or bank data is shared.

1. **The review package**, which is the starting point:
   - `docs/phase-9/g5-review-pack/G5-REVIEW-PACKAGE.md`: index, decision status, risks, questions, checklist;
   - `POSTING-RULE-CATALOGUE.md`: 28 rules and the chart of accounts;
   - `SYNTHETIC-SCENARIOS.md`: 17 scenarios with 80 journal entries.
2. **The scope:** `docs/phase-9/ACCOUNTANT-REVIEW-SCOPE.md`.
3. **The background documents** listed in package §1.1:
   - the readiness report;
   - the database controls record (ADR-010, P9-0 report and decisions review);
   - the finance wireframes and their verification;
   - the specification and money principles;
   - optionally, the database migrations.

The product owner decides how the documents are shared (for example an export of these files) under the confidentiality agreement.

### 1.2 The 13 review areas

These are the areas of scope §4. The reviewer gives each one an outcome.

| Area | Subject |
|---|---|
| A1 | Ledger model |
| A2 | Posting rules |
| A3 | Client money |
| A4 | Fees |
| A5 | Statements |
| A6 | Payouts |
| A7 | Supplier invoices and commissions |
| A8 | Fee invoices |
| A9 | Bank reconciliation |
| A10 | Periods, reversals and manual journals |
| A11 | Multi-currency and tax rounding |
| A12 | Export and opening balances |
| A13 | Audit trail and evidence |

### 1.3 The 45 questions

The questions are in package §6 (Q-01 to Q-45). Each names its area and the rules and scenarios where it arises. They cover the points where the design needs professional judgement or where the engineering material marks a treatment **Pending G5 Review**.

The reviewer may answer within the report or separately. Every answer is recorded in `QUESTION-LOG.md`. Questions that depend on a market's law or tax rules can be referred to the legal and tax advisers (#23).

### 1.4 The expected signed review report

As scope §7 requires:

1. a written report, signed and dated, stating the reviewer's qualification, professional body, membership and independence, and disclosing any relationship with the product owner;
2. an outcome for each area A1 to A13 (accepted, accepted with changes, or not accepted with reasons);
3. a list of required changes, each with a severity;
4. any further posting rules or controls the reviewer considers necessary;
5. the question log with engineering's written answers attached.

The report is an accounting design review. It is not an audit opinion, assurance report or certification, and it does not cover legal compliance in any market (scope §5).

### 1.5 How findings are classified

Each required change takes one of the three severities in scope §7:

| Severity | Meaning |
|---|---|
| **Before F1** (critical) | Must change before any finance build |
| **Before first live company** | May be built, but must change before real money |
| **Recommended** | Advised, not required |

Only the reviewer sets or changes a severity. A "not accepted" area counts as Before F1 until the reviewer accepts a revised design. The full rules are in `FINDINGS-REGISTER.md` §1 and §2.

### 1.6 How critical findings are resolved

For each Before F1 finding (full procedure in `FINDINGS-REGISTER.md` §3):

1. Engineering records the finding.
2. Engineering writes the change as a decision for approval.
3. The product owner approves it.
4. Engineering reflects it in the design through a reviewed pull request: catalogue, regenerated scenarios, decisions and, only where the finding requires it, database controls with tests.
5. The reviewer confirms the fix in writing.
6. The product owner closes the finding.

A Before F1 finding cannot be declined or deferred without the reviewer's written agreement. A material financial or security issue in already-merged work stops related work and is reported to the product owner first.

### 1.7 How gate G5 is formally accepted

The product owner completes `G5-ACCEPTANCE-CHECKLIST.md`. This needs:

- the six criteria of scope §8 met;
- the package's completeness checks done;
- no Before F1 finding open;
- the Pending G5 items resolved in the documents;
- acceptance recorded in the readiness report's approval table.

Accepting G5 does not by itself unblock F1. F1 needs a separate approval from the product owner.

## 2. Engagement checklist

For the product owner. Engineering can prepare the document export (item 6) and the question log, but does not choose, contact or contract the reviewer. Placeholders such as `[reviewer]` are filled in by the product owner in the engagement record, which may be kept outside the repository to protect personal details.

| # | Step | Owner | Evidence | Done |
|---|---|---|---|---|
| 1 | Shortlist candidates meeting scope §2: qualified accountant, current membership of a recognised professional body, practical client-money experience with property agents or managers | Product owner | Shortlist | ☐ |
| 2 | Confirm independence: not the product owner, an employee, owner or relative; not involved in building EstatePro; not Claude or any other AI system; any relationship disclosed | Product owner | Signed declaration from `[reviewer]` | ☐ |
| 3 | Verify the professional membership with the body's public register | Product owner | Register check, dated | ☐ |
| 4 | Agree terms: fee (fixed fee suggested), timetable for the four stages of scope §9, liability, and the report deliverables of scope §7 | Product owner and `[reviewer]` | Signed engagement letter | ☐ |
| 5 | Sign the confidentiality agreement | Product owner and `[reviewer]` | Signed agreement | ☐ |
| 6 | Prepare the document set from package §1.1 at a named commit of `main`, so the reviewer and engineering refer to the same version | Engineering, on request | Commit id recorded in the engagement record | ☐ |
| 7 | Share the documents under the agreed terms; confirm the reviewer received synthetic data only | Product owner | Transmission record | ☐ |
| 8 | Agree how the reviewer sends questions (stage 1) and how engineering answers in writing | Product owner and `[reviewer]` | Agreed channel | ☐ |
| 9 | Record in the readiness report that a reviewer has been appointed (G5 row and P9-D18 row: "appointed", date). G5 stays open | Product owner, via pull request | Merged pull request | ☐ |

Engagement stages (scope §9):

1. questions;
2. review of areas and scenarios;
3. discussion of findings;
4. review of any revised design, and the final signed report.

Until the checklist in `G5-ACCEPTANCE-CHECKLIST.md` is complete, G5 is open, F1 to F9 remain blocked, and no document may describe the financial design as independently reviewed.
