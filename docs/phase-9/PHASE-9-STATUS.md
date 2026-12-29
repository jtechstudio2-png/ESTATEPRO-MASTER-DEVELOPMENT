# Phase 9 · Finance: status report (28 December 2026)

| | |
|---|---|
| Purpose | Checkpoint after P9-0 and P9-W, as the product owner requested on 28 December 2026. Records what is complete, what remains, what blocks it, and what can safely proceed without any financial posting functionality. Does not reopen planning or widen the approved scope |
| Status | P9-0 and P9-W complete and merged. **G5 not started: the independent accountant has not been appointed.** F1 to F9 blocked |
| Not a certification | Nothing in Phase 9 is financially certified, independently verified or production-ready. Merged work is design and database controls only |

## 1. Completed milestones

| Milestone | Content | Pull request and merge commit | Verification |
|---|---|---|---|
| Readiness | Phase 9 readiness report, decisions P9-D1 to P9-D20 (conditionally approved), risks R1 to R13, accountant review scope | Earlier phase work | Accepted as the Phase 9 checkpoint, 25 December 2026 |
| P9-0 | Financial database controls: migrations 0048 and 0049; ADR-010 rules FC-1 to FC-28; SQL suites 31 to 34 including concurrency; three review rounds, ten defects corrected | #59, `6e561fa`; report #60, `16cc349` | Six required checks green on `main` at both merges. Product owner closed P9-0, 28 December 2026 |
| P9-W | Finance wireframes (about 30 screens) and verification report; decisions W9-D1 to W9-D8; clarifications C1 to C3; correction of the `finance.approve` documentation error to `finance.post` | #61, `bbaff13` | Six required checks green on the pull request and on `main` (§7). Documentation only |

P9-W decision status (verification report §5.0): W9-D1 to W9-D4 **approved**; W9-D5 to W9-D8 **provisionally approved** and not independently verified (W9-D5 subject to G5 and #23; W9-D6 and W9-D7 subject to G5; W9-D8 subject to G5 and to F3 adding the missing database controls).

## 2. Remaining milestones

| Milestone | Content | Can start when |
|---|---|---|
| P9-A | Independent accountant review (G5) against `ACCOUNTANT-REVIEW-SCOPE.md` | The product owner appoints a reviewer meeting §4 below |
| F1 | Posting engine and ledgers, opening balances | G5 accepted (scope §8), critical findings resolved, product owner approval |
| F2 | Fees, tax and fee invoices (closes W9-S1) | F1; #23 for the market before live use |
| F3 | Supplier invoices and payouts (closes W9-S3; payout matrix W9-D8 and C1 in the database) | F1 |
| F4 | Landlord statements, PDF, landlord portal | F2, F3 |
| F5 | Agent commissions | F2 |
| F6 | Bank import and reconciliation (closes W9-S2; confirmation evidence per C1) | F1 |
| F7 | Period close, manual journals (W9-D6 restricted accounts), reversals, CSV export | F4 to F6 |
| F8 | Screens to the approved wireframes | P9-W, F1 to F7; G5 findings applied to the wireframes first |
| F9 | Finance dashboard, performance at scale, close-out | F8 |

Each F milestone also needs its own product-owner approval before it starts.

## 3. Outstanding dependencies

### 3.1 Accounting

| Item | Status |
|---|---|
| G5 independent accountant review | Mandatory. Reviewer not appointed. Must not be the product owner, Claude or another AI |
| Decisions conditional on G5 | P9-D1 to P9-D20 (conditionally approved); W9-D3 notice removal; W9-D5 to W9-D8; agency-advance accounting (P90-D5); default payee-change hold (P90-D10); payout confirmation evidence (C1) |
| Market review #23 (tax codes, rates, client-money and legal rules per jurisdiction) | Not reviewed for any market. No live company before it is resolved for its market (gate G4) |
| Returned-payment accounting | Tracked risk; for G5 |

### 3.2 Schema gaps carried into F milestones

| Gap | Milestone |
|---|---|
| W9-S1 Fee invoice, line, credit note and numbering tables | F2 |
| W9-S2 Bank CSV layout configuration per account | F6 |
| W9-S3 Payout actor and payment-file records with separation checks | F3 |

### 3.3 Security and production readiness

| Risk | Status |
|---|---|
| Runtime database identity impersonation | Open |
| Alerting on permission changes | Open |
| Performance at high volume (readiness §11 budgets) | Open; measured in F milestones and F9 |
| Production encryption keys | Open |
| Independent security, operational and legal reviews | Not done; required before any production-readiness claim |
| Unapproved finance functionality | Stays disabled for production use until its gates are met (C3) |

## 4. Engaging the independent accountant

From `ACCOUNTANT-REVIEW-SCOPE.md`, which remains the governing document:

1. **Reviewer:** a qualified accountant with current membership of a recognised professional body, practical experience of client money held by property agents or managers, independent of the product owner and of EstatePro's development, not an automated or AI system; any relationship disclosed (§2).
2. **Terms:** confidentiality agreement; synthetic data only, never real customer, landlord or tenant data (§2). Fee, timetable and liability terms agreed between the product owner and the reviewer; a four-stage fixed-fee structure is suggested (§9).
3. **Materials:** the readiness report, specifications, ADR-009, ADR-010, migrations 0008, 0010, 0035, 0048 and 0049, the P9-0 report and decisions review, and the P9-W wireframes and verification report (§3).
4. **Two materials engineering has still to prepare** (§3, §6): the **posting rule catalogue** (one row per operational event, with the accounts debited and credited) and the **eight worked scenarios** using invented companies, people and amounts.
5. **Acceptance (§8):** signed report; an outcome for each area A1 to A13; no area left "not accepted"; every "must fix before F1" change reflected in the decisions and approved; scenarios balance and reconcile; the product owner records acceptance in the readiness report.

## 5. Work that can safely proceed now

None of these posts money, adds a finance endpoint or executes a payment. Each would need the product owner's go-ahead.

| Work | Why it is safe | Value |
|---|---|---|
| Prepare the G5 review pack: the posting rule catalogue and the eight synthetic scenarios (scope §3, §6) | Documents and invented data only; no code path | Required before the reviewer can start; shortens G5 |
| Reviewer question log template and engagement checklist | Documentation | Keeps the G5 record complete (scope §7) |
| Fix the untranslated lease Maintenance tab label (`lettings.tab.maintenance` shows as a raw key) | Non-finance defect found while taking screenshots; outside Phase 9 | Visible defect in English and Arabic |

Not proposed: anything in F1 to F9, any finance screen implementation, schema work for W9-S1 to W9-S3, or tax values. Those wait for G5 and approval.

## 6. Restrictions in force

- G5 is mandatory. F1 to F9 do not start until the accountant review is complete, critical findings are resolved and the product owner approves.
- No posting engine, live finance endpoint or payment execution.
- Office-scoped administrators do not create staff accounts or assign privileged roles (product-owner decision, 28 December 2026).
- No production-readiness claim until the independent security, operational and legal reviews are complete.

## 7. Verification of `main` after P9-W

| Check | Result |
|---|---|
| Merge commit | `bbaff13` (PR #61), parents `16cc349` and `46aa884` |
| Required checks on `main` | All six passed at `bbaff13`: database migrations and SQL tests; API; web; web end-to-end (English and Arabic, axe, 320 px to desktop); secret scanning; dependency scanning |
| Content merged | Three documentation files only: `P9-W-WIREFRAMES.md`, `P9-W-VERIFICATION.md`, and the `finance.post` correction in `P9-0-DECISIONS-REVIEW.md` (four references and a header note). No code, migration, test or configuration change |
| Open dependencies preserved | W9-S1, W9-S2, W9-S3; accountant-dependent decisions; tracked risks (§3) |
