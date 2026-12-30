# Phase 9 · G5 engagement · Findings register

**Status:** template, no findings recorded. The independent accountant has not been appointed. Gate G5 is open.

This register tracks every change the independent accountant requires, from the moment it is reported until it is closed. It does not replace the signed report: the report is the authority, and each row cites it.

## 1. Severity

The severities are those of `docs/phase-9/ACCOUNTANT-REVIEW-SCOPE.md` §7 item 3. No other scale is used.

| Severity | Meaning | Effect on F1 to F9 |
|---|---|---|
| **Before F1** (critical) | The design is wrong or unsafe for client money if built as it stands | G5 cannot be accepted until the change is approved by the product owner and reflected in the design (scope §8 item 4) |
| **Before first live company** | The design can be built, but must change before any company uses EstatePro finance with real money | Tracked to its milestone; it blocks the first live company, not F1 |
| **Recommended** | An improvement the reviewer advises but does not require | Product owner decides; may be declined with a recorded reason |

The engineering side does not set or lower a severity. Only the reviewer sets it; only the reviewer can change it, in writing.

**Area outcomes.** Each area A1 to A13 also receives an outcome from the reviewer: accepted, accepted with changes, or not accepted (scope §7 item 2). A "not accepted" area is entered here as a **Before F1** finding until the reviewer accepts a revised design in writing (scope §8 item 3).

## 2. Status

| Status | Meaning | Who moves it here |
|---|---|---|
| Open | Reported by the reviewer, no response yet | Engineering, on receipt |
| Change proposed | Engineering has written the change as a decision for approval | Engineering |
| Approved | The product owner has approved the change | Product owner |
| Reflected in design | The change is merged into the Phase 9 documents (and, where the finding requires it, into the database controls) through a reviewed pull request | Engineering, with the merge commit |
| Confirmed by reviewer | The reviewer has confirmed in writing that the change resolves the finding | Reviewer |
| Closed | All the above are recorded | Product owner |
| Declined | Recommended findings only; the product owner's reason is recorded | Product owner |
| Referred to #23 | The finding depends on a market's law or tax rules; it goes to the legal and tax advisers (gate G4) | Product owner |

A **Before F1** finding can be closed only through "Confirmed by reviewer". It cannot be declined, deferred or referred elsewhere without the reviewer's written agreement.

## 3. How a Before F1 finding is resolved

1. **Record.** Engineering enters the finding here within the agreed engagement timetable, quoting the report reference and the reviewer's exact wording of the required change.
2. **Propose.** Engineering writes the change as a numbered decision for approval, in the same form as the existing Phase 9 decisions: the finding, the change, what it affects (accounts, posting rules, scenarios, database controls, screens), and alternatives where the reviewer allowed any. No financial rule is invented beyond what the reviewer required.
3. **Approve.** The product owner approves, amends or asks the reviewer for clarification. Nothing is changed before approval.
4. **Reflect.** Engineering updates the design on a dedicated branch through a pull request: posting rule catalogue, synthetic scenarios (regenerated, so they still balance and reconcile), decision records and, only where the finding requires it, a new database migration with tests. The pull request is not merged without the product owner's approval.
5. **Confirm.** The reviewer confirms in writing that the revised design resolves the finding. For a "not accepted" area this is the written acceptance of the revised design (scope §8 item 3; engagement stage 4).
6. **Close.** The product owner closes the row, citing the reviewer's confirmation.

If a finding reveals a **material financial or security issue in work already merged** (for example a database control from P9-0 that is wrong), engineering stops related work and reports it to the product owner before any further merge.

## 4. Register

Finding ids are G5-F01, G5-F02 and so on, in the order the report lists them. The question log (`QUESTION-LOG.md`) records which question, if any, led to each finding.

| Id | Area | Severity | Report reference | Finding (reviewer's wording, summary) | Recommended change | Affects | Owner | Decision id | Status | Evidence of resolution | Date closed |
|---|---|---|---|---|---|---|---|---|---|---|---|
| G5-F01 | | | | | | | | | Open | | |

**Columns:**
- **Affects:** the rules (PR-), scenarios (S), accounts (including N1 to N8), decisions (P9-D, P90-D, W9-D) and controls (FC-) that change.
- **Owner:** who must act next: reviewer, engineering, product owner, or legal and tax advisers (#23).
- **Evidence of resolution:** the merge commit of the design change and the reviewer's written confirmation.

## 5. Area outcomes

| Area | Outcome (accepted / accepted with changes / not accepted) | Report reference | Findings |
|---|---|---|---|
| A1 Ledger model | | | |
| A2 Posting rules | | | |
| A3 Client money | | | |
| A4 Fees | | | |
| A5 Statements | | | |
| A6 Payouts | | | |
| A7 Supplier invoices and commissions | | | |
| A8 Fee invoices | | | |
| A9 Bank reconciliation | | | |
| A10 Periods, reversals and manual journals | | | |
| A11 Multi-currency and tax rounding | | | |
| A12 Export and opening balances | | | |
| A13 Audit trail and evidence | | | |

## 6. Summary (to complete at the end of the review)

| Count | Value |
|---|---|
| Before F1: open / closed | 0 / 0 |
| Before first live company: open / closed | 0 / 0 |
| Recommended: open / closed / declined | 0 / 0 / 0 |
| Referred to #23 | 0 |
| Areas not accepted | not yet reviewed |
