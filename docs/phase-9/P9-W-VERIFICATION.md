# Phase 9 · P9-W · Wireframe Verification Report

| | |
|---|---|
| Status | **Approved by the product owner on 28 December 2026** as the Phase 9 finance interface-design baseline, together with the [wireframes](./P9-W-WIREFRAMES.md). W9-D1 to W9-D4 approved; W9-D5 to W9-D8 provisionally approved (§5.0). Not independently verified |
| Scope | Checks the Phase 9 wireframes against the approved readiness report (§2.1, §5, §6, §8, §11, P9-D1 to P9-D20), the seeded permission model (migration 0014), the schema and the P9-0 controls on `main` (migrations 0010, 0048, 0049; ADR-010 FC-1 to FC-28). Lists the endpoints each F milestone must provide, the schema gaps, and the decisions needed before F8 builds the screens |
| Result | **Approved** on 28 December 2026, with four decisions provisional and three clarifications (§5.0). Every in-scope requirement has a screen. Three schema gaps (§4.1). One documentation inconsistency in the P9-0 decisions review, now corrected (§4.2). No business, accounting, tax or legal rule is re-decided; every accounting treatment remains provisional until G5 |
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
| Every action names its seeded permission (0014) | ✅, except four payout steps with no database permission check today (file, submission, confirmation, failure), listed in W9-D8 and closed by W9-S3 in F3 |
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
| W9-S3 | Payouts record who requested, approved and cancelled, but not who generated the payment file, recorded submission, confirmed payment or recorded failure; no payment-file record exists | FO-3, W9-D8 | F3 migration: payment-file records; `sent_by`, `confirmed_by` with the matched bank line, `failed_by`; permission and separation checks in the database as in W9-D8; SQL tests including concurrency |

No other table is needed. Statements already carry `document_id` for the PDF (0010, settable after issue). Supplier invoices carry `document_id`. Payee holds use `company_settings` key `finance.payee_change_hold_hours` (0049). Bank statement batches, matches, reconciliations and opening balances exist (0048, 0049).

### 4.2 Documentation inconsistency (corrected)

`P9-0-DECISIONS-REVIEW.md` named a `finance.approve` permission in four places (A1 rows D4 and D12; Part B D4 and D12). No such permission exists. The database checks `finance.post`, company-wide since D9 (0048 `postings_guard` and `posting_money_checks`, 0049 FC-19). On 28 December 2026 the product owner directed that the documentation be corrected and the working controls left unchanged. The four places now say `finance.post`, and the review's header records the correction. No migration, test or control changed.

This verification also found that the first draft of the wireframes understated a control. FP-5 said the database required a second approval only for client ↔ operating transfers. In fact the database requires it for every manual journal and every opening-balance posting (0048 `postings_guard`, P90-D12). FP-5 and W9-D6 are corrected.

## 5. Decisions

The product owner reviewed the wording below and approved all eight decisions on 28 December 2026 as the Phase 9 finance interface-design baseline, subject to the recorded accountant, security and implementation dependencies.

### 5.0 Approval record (28 December 2026)

| Decision | Status | Condition |
|---|---|---|
| W9-D1 Navigation and landing | **Approved** | — |
| W9-D2 Phone scope | **Approved** | Clarification C2 below |
| W9-D3 Provisional notice | **Approved** | Clarification C3 below |
| W9-D4 Landlord statement privacy | **Approved** | — |
| W9-D5 Fee invoice permission | **Provisionally approved** | Subject to G5 and market review #23 |
| W9-D6 Manual journals | **Provisionally approved** | Subject to G5 |
| W9-D7 Payouts to an unverified or held payee account | **Provisionally approved** | Subject to G5 |
| W9-D8 Payout permission matrix | **Provisionally approved** | Subject to G5 and to F3 implementing the missing database controls (W9-S3); clarification C1 below |

Provisionally approved decisions are not independently verified. They become final only after G5 (and #23 where named) and the product owner's confirmation.

Product-owner clarifications, binding on F3, F6 and F8:

| # | Clarification |
|---|---|
| C1 | **Payout confirmation.** A manually matched bank line does not by itself count as independent proof that a payout succeeded. F3 and F6 must keep four steps distinct, each with its own record, actor and evidence: payment-file generation, submission to the bank, bank confirmation, and reconciliation. Bank confirmation needs reliable supporting evidence (for example the imported bank statement line with the bank's own reference, or a bank-issued confirmation document), and the separation of duties in W9-D8. The evidence standard is for G5 to confirm |
| C2 | **Mobile security.** The read-only phone design is approved, but screen size never determines financial authorisation. The same server-side permissions, step-up multi-factor authentication and database controls apply on every device |
| C3 | **Provisional finance.** The provisional notice is not a substitute for accounting or legal review. Finance functionality that is not approved stays disabled for production use until its approval gates (G5, #23 where applicable, the product owner's approval) are satisfied |


Each decision states the recommendation, business purpose, security and financial implications, alternatives, main risks and its dependency on the accountant review (G5). None changes a P9-0 database control.

### W9-D1 Navigation and landing

| | |
|---|---|
| Recommendation | A Finance section in the staff navigation with eight items: Postings, Bank reconciliation, Supplier invoices, Fee invoices, Landlord statements, Payouts, Commissions, Periods. Each item shows only with its permission. Four badges show scoped counts of work waiting: bank lines to match, supplier invoices received, payouts this member may approve, commissions awaiting approval. Accountants land on the finance dashboard after sign-in. Every other role keeps its current landing page |
| Business purpose | Finance staff reach month-end work in one place and see at once what is waiting for them. Follows the approved information architecture (Phase 3 02) |
| Security implications | Hiding an item is convenience, not control: the API and the database refuse out-of-scope calls whatever the navigation shows. Counts come from scoped server queries, so they never reveal records outside the member's offices. "Payouts you may approve" excludes payouts the member requested |
| Financial implications | None directly. Badges reduce the chance that bank lines or approvals are left over at period end |
| Alternatives | (a) Finance items inside each operational section (lettings, maintenance, sales): scatters month-end work. (b) No badges: simpler, but waiting work is less visible. (c) Accountants keep the general dashboard: inconsistent with Phase 3 |
| Main risks | Badge queries slow on large companies (mitigated by the F9 performance budget and one combined call). A member assumes a hidden item means no access is possible: mitigated because the server is the control |
| Accountant review | None |

### W9-D2 Phone scope

| | |
|---|---|
| Recommendation | On a phone, staff can read the finance dashboard, lists and records. Every consequential action (approve, issue, lock, reverse, match, generate a payment file, record a payment) shows "Open on a larger screen" instead of the button. Tablets and desktops have everything. The landlord portal statements (PL-5) work fully at 320 px. Same approach as W7-D3 and W8-D3 |
| Business purpose | Owners and accountants can check balances and queues away from the desk without approving money on a small screen, where amounts, accounts and parties are harder to verify |
| Security implications | Reduces mistaken approvals and confirmation errors on small screens. Step-up multi-factor authentication still applies on every device. The restriction is a screen-design choice; the API applies the same rules whatever the device |
| Financial implications | Approvals made away from the desk wait until a larger screen is available. This can delay a payout by hours |
| Alternatives | (a) Full functionality on phones: faster, more error-prone. (b) Phone approvals under a value limit: more complex, needs a limit per company. (c) No finance on phones: loses useful read access |
| Main risks | Users find the restriction slow at month end. Users try to work around it by requesting the desktop site on a phone. The layout is only a usability safeguard: authorisation is always decided by the server's permissions, step-up and database controls, identical on every device (C2) |
| Accountant review | None |

### W9-D3 Provisional notice

| | |
|---|---|
| Recommendation | Every finance screen and every finance export shows a notice that cannot be dismissed: "Finance is provisional. Accounting rules await independent accountant review. Tax rates and client-money rules are not reviewed for your market. Do not rely on these figures for filings." The notice is removed for a company only when the product owner records two things for it: G5 is complete, and the market review (#23) for its jurisdiction is complete. CSV exports of an open period are also marked "provisional (period open)" in the file name and first row |
| Business purpose | Prevents users, landlords and their advisers from treating figures as reviewed accounting before they are. Supports the standing rule against unsupported compliance claims |
| Security implications | None for access control. The record that removes the notice is an audited product-owner action, not a company setting a customer can change |
| Financial implications | Reduces the risk of figures being used for tax filings or client-money returns before review. Some customers may delay adopting finance until the notice is removed |
| Alternatives | (a) A one-time acknowledgement at first use: easier to ignore. (b) Notice only on exports: on-screen figures look final. (c) Allow the company owner to dismiss it: weakens the safeguard |
| Main risks | Notice fatigue: users stop reading it. A company in a reviewed market sees the notice longer than needed if the record is late |
| Accountant review | Yes: G5 completion is a condition for removing the notice |

### W9-D4 Landlord statement privacy

| | |
|---|---|
| Preliminary product-owner direction (28 December 2026) | Hide tenant names by default. Allow disclosure only where justified, authorised and consistent with applicable privacy requirements |
| Recommendation | Statement lines, the statement PDF and the landlord portal show the property, the unit and the lease reference, never the tenant's name, by default. Disclosure, if ever offered, is a separate, explicitly authorised feature: a per-company setting changed only by the company owner with step-up authentication and a recorded reason and legal basis, audited, off by default, and available only after the market review (#23) confirms it is lawful for that jurisdiction. That feature is not part of P9-W or F4; it would need its own approval. Staff screens inside EstatePro keep showing tenant names to members with access to the lease, as today |
| Business purpose | Landlords need to see income per unit and lease to check their statement. They do not need the tenant's name for that. Hiding it limits personal data shared outside the agency, consistent with W8-D5 for maintenance |
| Security implications | Less personal data in PDFs and portal pages that landlords may forward, print or store. Lease references must not encode tenant names (they do not: they are generated sequences). The portal policy already limits a landlord to their own issued statements (P9-0) |
| Financial implications | None on amounts. A landlord querying a line uses the unit and lease reference with the agency |
| Alternatives | (a) Show tenant names always: simpler for some landlords, more personal data shared. (b) Initials only: still identifying in small buildings. (c) Landlord chooses: puts a privacy decision on someone who is not the data controller for the tenant relationship |
| Main risks | Some landlords, or some markets, expect tenant names on statements; the agency must explain the default. A future disclosure setting must not be enabled without the legal check |
| Accountant review | No for G5. The market review (#23) decides whether any disclosure is lawful in each jurisdiction |

### W9-D5 Fee invoice permission

| | |
|---|---|
| Recommendation | Drafting, issuing and crediting fee invoices (agency invoices to sellers and landlords) need `finance.post` with company-wide scope. No new permission key. Viewing needs `finance.view`. Issuing allocates the next number in a gapless per-company series inside the same transaction; an issued invoice is frozen; corrections are credit notes with a reason |
| Business purpose | Fee invoices are agency income and may be tax documents. Restricting them to finance members keeps numbering and tax treatment consistent |
| Security implications | Office-scoped members cannot issue invoices that touch other offices (FC-19). Using an existing permission avoids widening the permission model; the roles that hold `finance.post` (owner, accountant) are unchanged |
| Financial implications | Gapless numbering and frozen invoices support audit and tax requirements where they apply. Credit notes keep the original visible |
| Alternatives | (a) A new `fee_invoice.issue` permission: finer control, larger permission model, migration and role changes. (b) Let property managers or sales managers issue invoices for their offices: faster, but weaker control over numbering and tax |
| Main risks | Tax wording, numbering format and timing differ by market; the invoice cannot be used for live companies until #23 confirms them. Depends on the fee-invoice tables (W9-S1) |
| Accountant review | Yes: G5 to confirm when fee income is recognised and whether EstatePro issues invoices or records only the receivable (P9-D9 alternative). Market review #23 for tax and legal content |

### W9-D6 Manual journals

| | |
|---|---|
| Preliminary product-owner direction (28 December 2026) | Require second-person approval. Do not allow manual journals to bypass protected client-money or deposit-ledger controls |
| Recommendation | (1) Every manual journal is prepared by one member with `finance.post` and approved and posted by a different member with `finance.post` and company-wide scope. **The database already enforces this** for every manual journal and opening-balance posting (0048 `postings_guard`; preparer ≠ approver check; P90-D12), and for every client ↔ operating transfer (P90-D4). (2) Manual journals are subject to every money control that applies to other postings, which **the database already enforces**: balanced per currency (FC-1), no landlord or deposit ledger below zero (FC-6), no client or deposit bank account below zero, committed funds respected, locked periods refused (FC-5). (3) Additionally, F7 restricts which accounts a manual journal may use: landlord, tenant and deposit ledgers and client and deposit bank accounts cannot be used in a manual journal at all. Corrections to those go through a reversal of the source posting (FP-3) and re-entry through the source workflow, so every client-money movement keeps an operational source. F7 adds this restriction in the database, not only in the screen |
| Business purpose | Manual journals cover what no operational record covers (bank charges, accruals, corrections to agency accounts). Two people and restricted accounts prevent them being used to move or hide client money |
| Security implications | Closes the main route by which one person could move client money without an operational record. Requires at least two finance members (W9-R1). Both actions are audited with the signed-in member |
| Financial implications | Client-money and deposit ledgers change only through source postings and reversals, which keeps landlord statements traceable. Agency-side corrections stay possible |
| Alternatives | (a) Second approval only above a value limit: faster for small items, weaker control. (b) Allow manual journals on client ledgers with second approval: more flexible, harder to audit. (c) Forbid manual journals entirely: some agency-side entries would have no route |
| Main risks | Some legitimate client-side corrections need a reversal and re-entry, which is slower. Small agencies with one finance person cannot post manual journals (intended; the owner can act as second member) |
| Accountant review | Yes: G5 to confirm the restricted account list and the correction route for client-side errors |

### W9-D7 Payouts to an unverified or held payee account

| | |
|---|---|
| Recommendation | A payout request may be created to a payee account that is unverified or within its hold period. The request shows the block in words ("Payee details changed on [date]; payments are held until [date and time]" or "Payee details must be verified by another member"). Approval, recording submission and payment are refused until the details are verified by a member other than the one who entered them and the hold has ended. The database already refuses approval, sending and payment in that state (0049 FC-20) |
| Business purpose | Lets the requester prepare the payout while verification is in progress, without allowing money to go to unverified details. Protects against payee-detail fraud (changed bank details) |
| Security implications | The hold and the second-person verification are enforced by the database on approve, sent and paid. Payee details are masked; reveals are audited |
| Financial implications | Payouts to newly changed accounts wait at least the hold period (company setting, default 24 hours, subject to G5 advice). Landlords may be paid later after changing their bank details |
| Alternatives | (a) Refuse the request itself: stricter, but requests have to be re-entered later. (b) No hold, verification only: faster, weaker against fraud |
| Main risks | Users mistake a pending request for an approved one; mitigated by the status and the block shown on the request and in the approval queue |
| Accountant review | Yes: G5 to advise on the default hold period |

### W9-D8 Payout permission matrix

| | |
|---|---|
| Preliminary product-owner direction (28 December 2026) | Prepare an explicit permission matrix covering payout request, approval, payment-file generation, submission, bank confirmation, failure recording and reconciliation. Enforce separation of duties. Do not grant unrestricted financial control to a single user |
| Recommendation | The matrix below. Each step names its permission, scope, who must not perform it, and whether the database enforces it today or F3 must add it. Separation rule: **for any one payout, the requester cannot approve it, generate its payment file or record its submission; whoever approved it, generated the file or recorded the submission cannot confirm it paid.** Bank confirmation needs reliable supporting evidence, not a manual match alone (C1), and the reconciliation that later contains it is a separate step reviewed by another member (FC-18). This applies to every role, including the company owner, who holds all finance permissions but is still bound by the separation rule on each payout. A payout therefore always needs at least two people |
| Business purpose | Payouts move client money out of the agency. Splitting the steps between people is the main control against error and fraud |
| Security implications | No single member can take a payout from request to paid. Gaps today (marked "F3") are closed in the database by F3, with tests, before any payout screen exists. Payment files contain unmasked account numbers, so generating one is a sensitive action with step-up and an audit record |
| Financial implications | Payouts are not paid until they are confirmed against the bank statement, so a payout marked sent but not paid stays visible as outstanding. Funds stay reserved from approval until paid, failed or cancelled (FC-21) |
| Alternatives | (a) Approver may also confirm paid: fewer people needed, but the same person authorises and confirms. (b) Mark paid manually without a bank line: faster, but no bank evidence. (c) A separate `payout.execute` permission for file and submission: finer, but a new permission key and role changes |
| Main risks | With two finance members, one requests and later confirms against the bank line, the other approves, generates the file and records submission; a single absent member stops payouts (intended). Schema gap W9-S3 must be closed in F3 before any payout screen is built |
| Accountant review | Yes: G5 to confirm the confirmation evidence standard (C1) and the treatment of failed and returned payouts (tracked risk: returned-payment accounting) |

| Step | Permission and scope | Must not be performed by | Enforced today | F3 adds |
|---|---|---|---|---|
| 1. Request | `payout.request` in the paying bank account's office scope | — | Database: permission and scope (0048, 0049); funds not above available (FC-7) | — |
| 2. Approve (step-up) | `payout.approve` in scope | The requester | Database: permission, scope, approver ≠ requester (0010), funds re-checked and reserved (FC-7, FC-21), payee verified and hold ended (FC-20) | — |
| 3. Generate payment file (step-up) | `payout.approve` in scope | The requester | Not yet: no file record exists | A payment-file record (who, when, which payouts, file hash); only approved payouts; audited; requester refused (W9-S3) |
| 4. Record submission to the bank (mark sent) | `payout.approve` in scope | The requester | Database: payee verified and hold ended on `sent` (FC-20) | Who recorded it (`sent_by`, `sent_at`), the bank reference, permission check and requester refused (W9-S3) |
| 5. Bank confirmation (paid) | `finance.post` in scope, with reliable supporting evidence (C1); a manually matched bank line alone is not enough | Whoever approved it, generated its file or recorded its submission | Database: payee verified and hold ended on `paid` (FC-20); the payout names its posting only once paid (FC-25) | Who confirmed it (`confirmed_by`), the evidence (bank line with the bank's reference or a confirmation document), permission check, approver, file generator and submitter refused (W9-S3, C1) |
| 6. Record failure | `finance.post` in scope | — | Database: reason required (0010); reservation released | Who recorded it (`failed_by`), permission check (W9-S3) |
| 7. Cancel an approved payout (step-up) | `payout.approve` in scope | — | Database: permission, scope, reason, recorded by the signed-in member (0049) | — |
| 8. Reconcile | `finance.post` in scope | Reviewer must not be the preparer | Database: preparer ≠ reviewer, difference approved by another member (FC-18) | — |

## 6. Risks found

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| W9-R1 | A company with one finance member cannot complete payouts, invoice approvals, reconciliations or manual journals (separation of duties needs two people) | Medium | Intended (FC-8). Onboarding states the two-person requirement; the owner holds every finance permission and can act as the second member |
| W9-R2 | Users read provisional figures as final | High | W9-D3 notice; exports marked provisional while the period is open; no live company before G5 and #23 |
| W9-R3 | The three-way panel shows a difference that is a timing item, not an error | Medium | Difference shown as "not explained" until FB-5 records the explanation and approval (FC-18) |
| W9-R4 | Phone users try to approve money | Low | W9-D2 |
| W9-R5 | The wireframes depend on accounting treatments G5 may change (agency advance, fee timing, manual journal accounts) | Medium | Each such treatment is marked provisional; G5 findings change the wireframes before F8 |

### 6.1 Outstanding dependencies

| Dependency | Needed by | Status |
|---|---|---|
| Fee invoice, line, credit note and numbering tables (W9-S1) | F2 | Not built; designed in F2 after G5 |
| Bank CSV layout configuration per bank account (W9-S2) | F6 | Not built; designed in F6 |
| Payout actor records and payment-file records (W9-S3) | F3 | Not built; database checks and tests in F3 before any payout screen |
| Independent accountant review (G5) | F1 to F9 | Mandatory and not started. The reviewer must be independent: not the product owner, not Claude and not another AI. F1 to F9 stay blocked until it is complete and the product owner approves |
| Jurisdiction-specific financial, client-money and tax requirements (#23) | Live use of any finance feature; fee invoice content; W9-D4 disclosure | Not reviewed for any market |
| Tracked security and production-readiness risks: runtime database identity impersonation; permission-change alerting; high-volume performance; returned-payment accounting; production encryption keys | Production | Open. Nothing here is production-ready, and merging P9-W does not change that |

## 7. Verification method

- Every screen traced to a readiness §2.1 item (§1); every action to a seeded permission (§2) and a planned endpoint (§3).
- Every field and status checked against the schema on `main` (0010, 0048, 0049); every refusal drawn checked against a P9-0 rule tested in SQL suites 31 to 34.
- Approved rules (P9-D1 to P9-D20, P90-D1 to P90-D16 as amended) drawn as given, not re-decided. Rules that exist only as proposals are marked as decisions (§5).
- Accessibility and right-to-left rules checked against ADR-002, Phase 3 04, and the Phase 4 to 8 browser suites.

## 8. Exit criteria for P9-W

| # | Criterion | Status (28 December 2026) |
|---|---|---|
| 1 | Wireframes approved, with any changes recorded | Met: approved by the product owner |
| 2 | Decisions W9-D1 to W9-D8 approved in their final wording | Met: W9-D1 to W9-D4 approved; W9-D5 to W9-D8 provisionally approved (§5.0) |
| 3 | Gaps W9-S1, W9-S2 and W9-S3 accepted into F2, F6 and F3; the §4.2 correction made | Met: gaps open and carried into those milestones; correction made |
| 4 | Risks W9-R1 to W9-R5 reviewed | Met: carried forward |
| 5 | G5 findings applied to the wireframes before F8 | Open: G5 reviewer not yet appointed |

F1 does not start on approval of P9-W. It starts only after G5 and the product owner's approval.
