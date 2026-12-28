# Phase 9 · P9-0 implementation decisions: product-owner review

| | |
|---|---|
| Date | 26 December 2026 |
| Branch | `phase-9/readiness`. **Not merged**, and not to be merged until these decisions are reviewed and approved |
| Status | **Under review (round 3: review corrections).** The PR #59 review found ten defects in the round-2 code. All ten and the recommended D16 invoice safeguard are corrected in Part 0, in a new commit on the same branch. Earlier commits are kept unchanged. Round 2 status: the isolation fix (`1b0b4a3`) was approved as an interim safeguard; the decisions as amended in Part A stand. Final approval and merge are pending |
| Purpose | Part A answers the product owner's round-2 review: decision statuses, database changes, concurrency verification, the permission-change audit, test and CI results, remaining accountant items, risks, references and a merge recommendation. Part B keeps the round-1 record unchanged, except that its statuses are superseded by Part A |
| Gates | G5 (independent accountant review) is mandatory. F1 to F9 stay blocked. P9-W is authorised and is kept separate from this branch's P9-0 files |
| Correction (28 December 2026) | Four rows (A1 D4 and D12; Part B D4 and D12) named a `finance.approve` permission. No such permission exists. The database has always checked `finance.post`, company-wide since D9 (0048 `postings_guard` and `posting_money_checks`, 0049 FC-19). The text now says `finance.post`. Only the documentation changed; no control changed. Found in the P9-W verification (§4.2) and corrected at the product owner's direction |

**Correction found during this review.** Checking point 4 showed a concurrency defect in the P9-0 code as committed at `3df9dfb`. A session at REPEATABLE READ or SERIALIZABLE isolation could read a balance from a snapshot taken before it waited for the ledger lock. Two 500 payouts from 700 available were both accepted. The application's default, READ COMMITTED, was not affected. The fix refuses any financial write that is not at READ COMMITTED. It comes with three new concurrency assertions and is in the commit after `3df9dfb` (§4.3). `3df9dfb` and its CI evidence are kept unchanged (§8).

---

# Part 0 · Round 3: review corrections (26 December 2026)

The PR #59 review (product owner, CodeRabbit and Graphify) confirmed ten defects in 0048 and 0049 as they stood at `6ba261f`. The product owner approved correcting all ten, plus the recommended safeguard for D16 supplier-invoice approval. The corrections are made in place in 0048 and 0049, because neither has been merged or applied to any shared database. No new migration was added. They come in one new commit on `phase-9/readiness`. Nothing was reset, rebased or force-pushed.

Every corrected rule has a regression test. Each test was shown to **fail against the defective code** by putting the reviewed function body back, or removing the trigger, in a copy of the verified database. Each **passes after the correction** (§0.3).

## 0.1 Findings and corrections

| # | Finding (review) | Correction | Where |
|---|---|---|---|
| 1 | `created_by` of a supplier invoice or commission could be changed. Combined with approval in one statement, this let the person who entered a record approve it by naming someone else as the entrant | `created_by` is fixed once the row exists, on every update, alone or combined with any other change (42501) | 0048 `supplier_invoices_guard`, `commissions_guard` |
| 2 | A payout's `posting_id` could name any posting, or be set at request time, releasing the payout's reservation without the money having been posted | `posting_id` cannot be set on insert. It is set once, after payment, and only to a **posted** posting of the same company whose source is this payout (`source_type = 'payout'`, `source_id` = the payout). That posting must be in the payout's currency, credit the payout's own `from_account_id` by exactly the payout amount, and debit the ledger the payout is paid from by the same amount: the payee's landlord ledger, the landlord ledgers for a supplier invoice charged to landlords, or the payee's tenant and deposit ledgers for a refund. **Follow-up (CodeRabbit re-review of `3bf5ec3`):** the reservation itself (`landlord_committed_funds`) was released by any posted posting whose source was the payout, whatever it debited. It is now released only by the debits that the payout's own postings make to the landlord's ledger, capped at the payout amount, whatever their number or rule code. (The unique source key includes the rule code, so it does not by itself stop a second posting for the same payout; the netting makes that harmless to the reservation.) | 0048 `payouts_guard`; 0049 `landlord_committed_funds` |
| 3 | D16: a landlord-chargeable invoice could be approved even though the landlord's money was already committed to approved or unposted payouts, so commitments could exceed the ledger | **Safeguard.** Approval of a landlord-chargeable invoice takes the landlord lock and checks the invoice against the landlord's balance less committed funds, for every landlord with an active agreement on the property in the invoice's currency. It is refused with the figures if short. **The only exception is an authorised agency advance** (§0.2) | 0049 `supplier_invoices_reservation` |
| 4 | A draft reversal was validated when created but not when its amount, account or original changed, or when it was posted | The reversal checks (same company, original posted, amount and accounts mirrored, one reversal per original) run on insert, on any change of the original, **and on every update of a draft, including the update that posts it** | 0048 `finance_transactions_reversal_guard` |
| 5 | A received or disputed supplier invoice in a locked period could have its financial terms changed | Any change to invoice date, due date, amount, tax, currency, chargeable party, supplier, property, unit or work order is refused when the old **or** new date is in a locked period. Status changes (for example dispute) are still allowed | 0048 `supplier_invoices_guard` |
| 6 | A paid commission's payment date and payroll reference could be edited afterwards | Once paid, every field is fixed except `notes` (and the version and timestamp). A change is recorded as an adjustment | 0048 `commissions_guard` |
| 7 | The period of a commission payment was taken from the database session's time zone, so a payment near midnight could fall into the wrong (possibly locked or open) period | The date is taken in the **agency's** time zone (`companies.default_timezone`, UTC if unset). Tested at 23:30 on 31 March in Accra (UTC+0) with the session in Pacific/Auckland. Also tested for a London agency after the change to British Summer Time (29 March 2026, UTC+1): 22:30Z on 31 March is 23:30 local, still March, and is refused (locked); 23:30Z is 00:30 on 1 April and is accepted | 0048 `commissions_guard` |
| 8 | The finance audit record lost a failed payout's failure reason. The reason was read from the first reason key present, and a JSON-null `cancellation_reason` hid `failure_reason` | The reason is the first **non-blank** of cancellation, failure, decision, difference explanation, unmatch, void and advance reasons. The before and after status of every transition is kept, as before | 0049 `finance_audit` |
| 9 | The 0048 and 0049 rollbacks checked for evidence and then dropped tables. A transaction committing evidence between the two could have it destroyed | Each rollback takes `ACCESS EXCLUSIVE` locks on all evidence tables **before** the evidence check. A concurrent writer is waited for, its commit is seen, and the rollback refuses | rollback scripts |
| 10 | Two tests passed for the wrong reason: the "own role" test was refused by a different rule (the actor did not hold the permission), and the office-scoped period-lock test was refused because the member's `period.lock` had been revoked earlier in the suite | The own-role test now removes a permission the actor holds (`user.manage`) from their own role, so only the own-role rule can refuse it. The period-lock test restores Abena's office-scoped `period.lock`, asserts she holds it, and then asserts a company-wide lock is refused | suite 33 |

Also corrected while testing: the new `advance_landlord_contact_id` references contacts. It is registered in the contact-merge catalogue (0022) as `block`, like the invoice's supplier, so a merge cannot silently repoint a financial record. The API catalogue test found this.

## 0.2 D16 agency advance (provisional until G5)

When a landlord's funds do not cover an invoice, approval is refused, unless the agency explicitly agrees to advance its own money. The advance is recorded on the invoice, never as a change to client money:

- **Recorded fields.** Amount, purpose (`advance_reason`), recovery obligation (`advance_recovery`), beneficiary landlord (`advance_landlord_contact_id`), approver and time. All or none must be set. The amount must be positive and no more than the invoice total. The invoice must be landlord-chargeable, and the reason and recovery must be non-blank.
- **Second person.** The approver must hold `payout.approve` over the property's office, and must be neither the member who entered the invoice nor the member who approves it (two CHECK constraints plus the trigger).
- **When.** Only on a received or disputed invoice, never in the same statement as a status change, and never on insert. The beneficiary must be a landlord with an active agreement on the property in the invoice's currency. The advance must cover the shortfall for that landlord.
- **Fixed.** Once recorded, the advance cannot be changed. Nor can the invoice's amount, tax, currency, chargeable party, property, unit or supplier.
- **Client money stays separate.** The advance lets the invoice be approved. The landlord's available funds then show the deficit (−300 in the test). Every later supplier payout *from client money* for that landlord, and every landlord payout, is refused until the ledger covers it. How agency money reaches the supplier, and how the advance is recovered, is not implemented: no posting engine, no payment.
- **Audit.** A `supplier_invoice.advance_approved` event records the amount, purpose, recovery obligation and beneficiary.
- **Rollback.** The 0049 rollback refuses while any advance exists.

**Accounting treatment is provisional until G5** (added to A7): the account the advance is held in, how it is paid to the supplier from operating funds, and how and when it is recovered from the landlord.

## 0.3 Regression evidence: each test fails against the defective code

Method: a copy of the verified database (`createdb -T estatepro_verify`). The function body is restored with the reviewed code's line, or the new trigger is dropped. Then the suite is run.

| Defective rule restored | Suite | Result against defect |
|---|---|---|
| 1 invoice `created_by` changeable | 34 | FAIL "the member who entered an invoice cannot approve it by naming another entrant in the same statement" |
| 1 commission `created_by` changeable | 34 | FAIL "the member who recorded a commission cannot approve it by naming another recorder in the same statement" |
| 2 posting on request | 34 | FAIL "a payout is never requested with a posting already named" |
| 2 any posting accepted | 34 | FAIL "an unrelated completed posting cannot release a payout's reservation" |
| 2 reservation released by a posting that debits suspense (`3bf5ec3` code) | 34 | FAIL "a payout posting that does not debit the payee's ledger does not release the reservation (still 600, not 1,000)" |
| 2 payee-ledger link rule removed | 34 | FAIL "a posting with the right bank entry but the wrong party entry is not the payout's posting" |
| 3 no invoice funds check | 34 | FAIL "an invoice of 300 is not approved when 500 of Yaw's 600 is committed to an approved payout" |
| 4 reversal checked only on insert | 34 | FAIL "a draft reversal cannot be posted for another amount (1, not 600)" |
| 5 period lock only on dates | 34 | FAIL "a received invoice of a locked period keeps its amount" |
| 6 paid commission editable | 34 | FAIL "a paid commission keeps its payment date" |
| 7 session time zone | 34 | FAIL "paid at 23:30 on 31 March in Accra is in March (locked), although it is 1 April in the session's zone" |
| 8 reviewed `finance_audit` | 34 | FAIL "a failed payout's audit record keeps its failure reason" |
| 9 reviewed rollbacks (0049, 0048) | race script | Reviewed: rollback exit 0, and the table is dropped together with the row committed during the rollback. Corrected: the rollback waits, then refuses ("evidence is held in bank_opening_balances" / "in postings"), and the row is kept |
| 10 own-role rule removed | 33 | Reviewed suite: all pass (the rule is not isolated). Corrected suite: FAIL "nobody changes their own role's permissions, even one they hold" |
| 10 company-wide period-lock scope removed | 33 | Reviewed suite: all pass. Corrected suite: FAIL "locking a period needs company-wide authority (office-scoped period.lock is not enough)" |

## 0.4 Combined behaviour and concurrency

Suite 34 (59 assertions, one transaction, as the runtime role) works through one landlord's money end to end:

- a receipt; a payout reserved, posted and linked;
- an invoice refused, then a smaller one approved to exactly zero available;
- a refusal in another currency (USD);
- an advance refused for missing recovery, wrong landlord, wrong currency, a short amount, the entrant, or an agent without `payout.approve`;
- an advance recorded by a second member and audited, then terms changes refused, and approval by a third member;
- supplier and landlord payouts from client money refused while the deficit stands;
- cross-company access refused (company B sees none of the rows and cannot write them);
- `audit_logs` cannot be updated by the runtime role.

New races in suite 32 (two live sessions, now 52 assertions):

- **invoice approval vs payout approval** for the same landlord: the invoice waits for the payout's lock and is refused once the payout commits (600 − 500 < 300);
- **payout request vs invoice approval**: the request waits and is refused once the invoice commits (600 − 500 − 100 = 0);
- **rollback vs a concurrent evidence write**: shown in §0.3 for both rollbacks.

The existing races still pass: duplicate payouts, duplicate invoice payment, fee vs payout, duplicate posting, open posting, bank-line matching, isolation level, reversal, transfer, period lock vs posting.

## 0.5 Verification (local, 26 December 2026)

| Check | Result |
|---|---|
| SQL `verify.sh` (clean chain, 49 migrations) | OK, 35 files; suite 34 now 68 assertions after the 0.6 follow-up (31: 178, 32: 52, 33: 89) |
| Rollback | 0049 down = 0048 schema (0 diff lines, event types identical); 0049 re-applies; 0049 + 0048 down = 0047 schema (0 diff lines). Refuses with an advance; refuses under a concurrent evidence write |
| API | typecheck, lint; 69 files, 784 tests pass (`schema.ts` regenerated: six advance columns) |
| Web | lint, typecheck, messages, 140 unit tests, build pass |
| gitleaks | git and directory modes: no leaks |
| CI (six required checks, OSV included) | Reported on the PR with the correction commit |

## 0.6 Follow-up: re-review of 593f3b7

The automated re-review of the payout follow-up raised four further defects. All four were confirmed against the code and corrected in place in 0048 and 0049. Each has a regression test in suite 34 that fails when only its own fix is reverted.

| # | Defect | Correction | Regression test (fails against the defective code) |
|---|---|---|---|
| R1 | An advance could be approved with no amount: the CHECK evaluated to NULL, and the shortfall comparison then passed | `supplier_invoices_advance_complete` requires `advance_amount IS NOT NULL`; the shortfall check treats a missing amount as 0 | "an advance is never approved without an amount" |
| R2 | An invoice charged to the landlord was approved, unchecked and unreserved, when the property had no active agreement | Approval is refused unless an active agreement names a landlord | "an invoice charged to the landlord of a property with no active agreement is not approved" |
| R3 | A supplier payout's posting could debit an unrelated, funded landlord and still be linked | When a payout posting completes, landlord debits are limited to the payout's payee (landlord payouts) or to the landlords with an active agreement on the invoice's property (supplier payouts). The link check counts only those landlords | "a supplier payout for Kofi's invoice is never completed against Esi's funded ledger"; the posting that debits the right landlord completes and is linked |
| R4 | The balance included an open reversal's lines, but the reversed payout posting still released its reservation, so an invoice could be approved against money committed again once the reversal completed | A payout posting with any reversal (open or completed) no longer releases the reservation, so balance and commitments use the same boundary | "with the reversal entered, the 400 is back … under the payout's reservation"; the 600 invoice is refused before the reversal completes, as it is after |
| R5 (Graphify, on 4ce24ec) | A posting with no recorded preparer could have its agency advance approved by its own author: the CHECK `advance_approved_by IS DISTINCT FROM created_by` passes when `created_by` is NULL | The postings CHECK requires `created_by IS NOT NULL` and a different approver whenever an advance is approved. The suite-31 fixture now records its preparer | "no agency advance on a posting without a recorded preparer"; without the advance, the same posting cannot take the landlord below zero |
| R6 (CodeRabbit, on 2531c10) | The supplier-payout link check required the invoice landlord's agreement to be active *at link time*. If the agreement ended after the posting completed, a paid payout could never be linked to its valid posting | The link check accepts the agreement landlords whatever the agreement's status now. Posting completion still requires an active agreement, and the completed posting is immutable | "a completed payout posting is still linked after the landlord's agreement has ended" (refused when the active-only filter is restored) |

Checks for this follow-up: SQL `verify.sh` OK (49 migrations, 35 files); rollback equivalence unchanged (0 diff lines both steps; 0049 re-applies); API typecheck, lint, 784 tests; web 140 tests; gitleaks clean in both modes. No web or API source changed, so the web build and the regenerated types are unaffected.

Unchanged by this round: no posting engine (F1), no finance endpoint, no payment execution. F1–F9 remain blocked, and G5 remains mandatory. The risks in A8 are unchanged in status.

---

# Part A · Round 2 (26 December 2026)

Implemented in migration `0049_financial_controls_p9_0_r2.sql`, with SQL suite `33_financial_controls_p9_0_r2.sql`, new races in suite 32, and rollback `database/rollback/0049_financial_controls_p9_0_r2.down.sql`. The rules are recorded in ADR-010 as FC-16 to FC-23. Migration 0048 is unchanged. 0049 changes no existing row: it adds columns, `NOT VALID` checks, one table, one view, triggers and functions, and replaces four function bodies.

## A1. Status of P90-D1 to P90-D16

"Provisional" means accepted by the product owner and still subject to G5. No accountant-dependent decision is final before G5.

| ID | Product-owner decision (round 2) | What the database now does | Status |
|---|---|---|---|
| D1 | Provisionally accepted | Unchanged (statement totals by line type) | Provisional, G5 |
| D2 | Provisionally accepted | Unchanged (issue after lock allowed) | Provisional, G5 |
| D3 | Conservative client-account rule accepted, subject to accountant and jurisdiction review | Unchanged (no lease receipt or deposit in an operating account) | Accepted, G5 and jurisdiction review |
| D4 | Second-person authorisation approved for client ↔ operating transfers | Unchanged (second member with `finance.post`, company-wide since D9). Race-tested with payouts (A3) | **Approved** |
| D5 | Provisionally accepted; design controlled recovery of returned payments after payout | The recovery path is a reversal **with an agency advance approved by a second member** (`advance_approved_by`). The landlord's shortfall stays visible as a negative ledger balance. Without the approval the reversal is refused. Tested in suite 32 under concurrency (A3). Whether the shortfall is landlord debt or agency loss is for G5 | Provisional, G5 |
| D6 | Amended: verified, approved opening balance | FC-17: `bank_opening_balances` (proposed with evidence → approved or rejected by a second member with office authority; final; audited; never deleted). The first statement must start the day after it, at its balance | **Implemented** (amended) |
| D7 | Amended: differences quantified, investigated and explicitly approved; never treated as zero | FC-18: `difference_amount` and `unmatched_line_count` are computed; `outcome` is `balanced` only at zero with nothing unmatched; otherwise `difference_approved` needs an explanation, an approved amount equal to the difference, and a second approver | **Implemented** (amended) |
| D8 | Amended: lock audit names the actual actor or service | Through the app, the locker is the signed-in member. A platform or owner lock must name a service (`app.service`), and its audit row records the service, the database role and the member on whose behalf it acted (`on_behalf_of`). A lock without a service is refused | **Implemented** (amended) |
| D9 | Amended: office-level restriction where applicable, company-wide oversight kept | FC-19: scope `all` = company-wide; scope `office` covers a record only if all of its offices are assigned to the member. Triggers on payouts, supplier invoices, commissions, bank matches, reconciliations, postings, periods and statements. Postings, reversals, advances, period locks and statement issue need company-wide authority | **Implemented** (amended) |
| D10 | No-hold default rejected: independent verification and a configurable hold | FC-20: `changed_by` and `changed_at` are recorded; a change clears verification; the verifier must be another member; payouts wait for verification after the change plus `finance.payee_change_hold_hours` (default 24, 1–720; changing it needs company-wide `payout.approve` and a reason, and is audited) | **Implemented** (amended); default hold for G5 advice |
| D11 | Provisionally accepted | Unchanged (operating balances not checked) | Provisional, G5 |
| D12 | Mandatory second-person authorisation for manual journals approved | Unchanged (preparer with `finance.post`; a different approver with `finance.post`, now company-wide) | **Approved** |
| D13 | Provisionally accepted | Unchanged (landlord invoices through the active agreement) | Provisional, G5 |
| D14 | Matching model accepted, with documented compatibility rules | Rules in A2.4; new check `bank_statement_lines_one_matching_model` | **Implemented** |
| D15 | Accepted, provided reports separate unmatched from partly matched amounts | View `bank_statement_line_matching` (security invoker): `matched_amount`, `unmatched_amount`, `matching_state` = `unmatched`, `partly_matched`, `matched` or `ignored` | **Implemented** |
| D16 | Amended: reservation and priority policy; no silent invalidation of approved payouts | FC-21 (A2.5) | **Implemented** (amended); priority of fees vs payouts for G5 |

## A2. Database architecture changes (0049)

### A2.1 Identity and audit context
- `app.invoking_role()`, `app.audit_actor_type()` and `app.audit_session()` record who acted: the member, the platform staff user, or a named service (`app.service`), together with the database role and the source operation (`app.source_operation`).
- `finance_audit` (from 0048) now also writes these fields, so every finance audit row says who or what acted.

### A2.2 Office scope (D9)
`membership_has_permission(company, membership, key, offices[])` and `assert_finance_scope` check the scope rule. The `<table>_office_scope` triggers work out a record's offices (bank account, property, deal, lease) and check the acting member against them, and the approver or reviewer where one is named.

### A2.3 Payee accounts (D10), opening balances (D6), reconciliations (D7)
- `contact_payment_accounts`: new column `changed_by`, checks `independent_verification` (verifier ≠ changer) and `verified_after_change`, and a guard trigger.
- `payouts_payee_hold` refuses approval, sending or payment within the hold.
- `bank_opening_balances`: a new table with RLS, a guard, an audit trigger and an isolation trigger. `bank_statement_batches_opening` ties the first batch to it.
- `bank_reconciliations`: seven new columns, three checks and the extended guard.

### A2.4 Matching compatibility rules (D14)
1. A line imported in a statement batch is matched only through `bank_matches`. Its legacy single-target columns must stay empty (new check `bank_statement_lines_one_matching_model`, tested).
2. Such a line is `matched` only when its live match records add up to its amount exactly (0048). It is `ignored` only with no live matches.
3. Unbatched legacy lines keep the 0010 single-target rule. None exist; `batch_id` is required for new lines (0048), so the legacy form cannot be created again.
4. Reports use `bank_statement_line_matching`, never `match_status` alone (D15).

### A2.5 Reservation and priority policy (D16)
1. **Committed obligations.** These are approved, sent and paid-not-yet-posted landlord payouts, and approved or scheduled landlord-chargeable invoices, net of what has already been posted (`landlord_committed_funds`). A posting that debits the landlord ledger, such as a fee, is refused if it would leave the ledger below these commitments (`postings_obligations` trigger). The exception is an agency advance approved by a second member. So a fee never silently invalidates an approved payout.
2. **Pending requests, first come first served.** A request reserves funds against later requests. When it is made and when it is approved, it is checked against the ledger, less floats, commitments and earlier pending requests. An approved payout that is being sent or paid is checked against commitments other than itself.
3. **Fees and pending requests.** A fee may use funds reserved only by *pending* requests (not approved ones). Those requests are then re-checked and refused at approval if funds are short. This is the remaining part of round-1 D16 and is a G5 question (A7).
4. **Cancelling an approved payout** needs a reason and a member holding `payout.approve` over the payout's office. It is audited (`cancelled_by`, `cancellation_reason`).
5. **Agreement floats** are held back before any payout. Their treatment is also a G5 question.

### A2.6 Concurrency (A3)
- `assert_read_committed()`, with statement-level `<table>_isolation` triggers on all 18 financial tables: bank_matches, bank_opening_balances, bank_reconciliations, bank_statement_batches, bank_statement_lines, commissions, contact_payment_accounts, deposits, finance_transactions, financial_periods, ledger_entries, payment_allocations, payments, payouts, postings, statement_lines, statements and supplier_invoices.
- `assert_period_open` now takes a shared per-company period lock. `financial_periods_actor` takes it exclusively.

### A2.7 Permission-change control (P90-R11, A4)
- Functions: `role_permission_list`, `membership_office_list`, `access_reason_required`, `can_assign_role`.
- Guards: `access_guard` (the `*_privilege_guard` triggers on company_memberships, membership_offices, role_permissions and roles) and `company_settings_finance_guard`.
- Audit: `access_audit` (AFTER triggers on the same tables, plus platform_staff and finance settings) and `audit_logs_origin_guard`.
- Event types: `opening_balance.proposed`, `.approved` and `.rejected` are registered.

### A2.8 Grants
The new functions are revoked from PUBLIC and granted only to `estatepro_app` and `estatepro_platform` where needed. The runtime role cannot execute `access_audit`, and it holds no DELETE on `bank_opening_balances`.

## A3. Concurrency verification

### A3.1 Why the locking design is safe at READ COMMITTED
1. Every path that reduces a balance first takes a transaction-scoped advisory lock on the ledger or bank account (`app.finance_lock`), then reads the balance.
2. At READ COMMITTED, **each statement takes a new snapshot**. The balance read after the lock is granted therefore sees every row committed by the previous lock holder, which released the lock only at commit.
3. Two transactions on the same ledger are therefore serialised: the second sees the first's effect and is checked against it. Writers to different ledgers do not block each other.
4. Period locks follow the same pattern. Postings and other period-checked writes take the company's period lock in shared mode; locking a period takes it in exclusive mode. A posting in progress therefore delays a lock, and a lock in progress delays a posting, which then sees the lock and is refused.
5. Balancing is enforced at commit by a deferred constraint trigger. Duplicate postings are blocked by a unique index.

At REPEATABLE READ or SERIALIZABLE, the snapshot is taken at the transaction's first statement, which may come before the lock is granted. Point 2 then fails, which is the round-1 defect.

### A3.2 Every financial write path enforces it
- Round 1 put the check in `finance_lock`, which covers only paths that take a balance lock.
- Round 2 adds a statement-level trigger on **every** financial table (A2.6). It fires on any INSERT, UPDATE or DELETE, whether or not a balance is involved. Suite 32 checks this on seven representative write paths (ledger line, supplier invoice, payee account, period lock, opening balance, receipt, bank match) at both REPEATABLE READ and SERIALIZABLE. All are refused at the first write.

### A3.3 No bypass through supported API or worker operations
- The API and the worker use `TenantDb`, which opens transactions at the server default. The code never sets an isolation level (searched: no `setIsolationLevel`, `SET TRANSACTION` or `default_transaction_isolation` in `apps/`).
- Neither `estatepro_app` nor `estatepro_platform` can disable triggers, change `session_replication_role` or replace functions (suite 33). A session that changes its own isolation level is refused at the first financial write. A server misconfigured with a different default fails closed: financial writes are refused, never accepted unsafely.
- The checks run inside the database for every role, the owner included. Only a superuser can get around them (P90-R3).

### A3.4 Stronger designs for other isolation levels (assessed, not adopted)

| Option | What it takes | Assessment |
|---|---|---|
| A. Row locks instead of advisory locks (`SELECT … FOR UPDATE` on a per-ledger balance row) | A running-balance table maintained in the same transaction as each ledger line | Locking alone still fails at REPEATABLE READ: the balance must be read from the locked row itself, not recomputed from a snapshot. Requires every reader to use the balance row. Large change; best done with the volume work (P90-R2) |
| B. SERIALIZABLE everywhere, with retries | Every finance transaction in the API and worker retries on serialisation failure | PostgreSQL's serialisable checks can replace the locks, but only if every path retries correctly. A missed retry becomes a user error, and throughput falls under contention |
| C. Keep READ COMMITTED and enforce it (current) | Done | Simple and tested, and fails closed. No supported path needs another level |

Recommendation: keep C. Revisit A with the F1 volume test if balance sums become slow. These safeguards are not weakened to allow another isolation level.

### A3.5 Races tested (suite 32, two live sessions; 47 assertions)

| Race | Result |
|---|---|
| Two payouts, 500 + 500 from 700 | Second waits, then is refused |
| Same invoice paid twice; same source posted twice; two matches on one line | Second refused |
| Fee vs pending payout | Fee waits; the payout is re-checked and refused at approval (D16 point 3) |
| **New:** fee vs an approved payout | Fee refused: "committed to approved payouts" |
| **New:** returned-payment reversal vs payout approval | Refused without an advance; with a second member's `advance_approved_by` it succeeds and the −300 shortfall is visible |
| **New:** client → operating transfer vs payout from the same client account | Payout refused ("overdraw"); balance stays 200 |
| **New:** period lock vs a posting in progress | The lock waits for the posting |
| **New:** posting vs a period lock in progress | The posting waits, then is refused ("is locked") |
| **New:** writes at REPEATABLE READ or SERIALIZABLE on seven paths | All refused at the first write |
| One-sided posting; nothing kept from refused transactions | Confirmed |

**Performance:** the period check costs about 13 µs per call and the isolation check about 2 µs (20,000-call loop on the CI-size database). Neither changes the per-ledger serialisation already in place.

## A4. Permission-change audit (P90-R11)

### A4.1 What is audited
Every INSERT, UPDATE or DELETE on the following writes one `audit_logs` row in the same transaction:
- company_memberships (role, status, type, contact, MFA);
- membership_offices;
- role_permissions;
- roles;
- platform_staff;
- company_settings `finance.*`.

The actions are `access.membership_created/changed`, `access.office_assigned/removed`, `access.permission_granted/changed/revoked`, `access.role_*`, `access.platform_staff_*` and `finance_setting.*`.

| Required field | Where it is recorded |
|---|---|
| Actual actor or service | `actor_type` (company_member, platform_staff or system), `actor_user_id`, `actor_membership_id`; metadata `service` and `db_role` |
| Affected user or membership | `metadata.affected_user_id`, `affected_membership_ids` (for a role permission change: every membership holding that role) |
| Previous and new permissions | `metadata.permissions_before` / `permissions_after` (key:scope lists); offices before and after |
| Company and office | `company_id`; `metadata.offices_before/after`, office of the setting |
| Time | `occurred_at` (transaction time) |
| Reason | `metadata.reason`, which is **required**: without `app.access_reason` the change is refused (23514) |
| Source operation | `metadata.source_operation` (e.g. `company.provision`, `portal.invitation_accept`, `portal.access_end`) |

### A4.2 Escalation guards (runtime role)
- Nobody changes their own membership, offices or role.
- Changing a member needs `user.manage` over every office of that member.
- Giving a role, or changing a member who holds one, needs **all** of that role's permissions at the same or a wider scope. So an office admin cannot appoint an accountant, or suspend or demote the owner.
- Granting a permission needs holding it. System roles cannot be changed.
- Staff memberships are ended, never deleted. A membership's person is fixed.
- A background service with nobody signed in may only **end** a portal membership, and must name itself.

### A4.3 Integrity of the audit records
- `audit_logs` stays append-only for every role, including the owner (0012, 0026). UPDATE and DELETE are refused.
- `audit_logs_origin_guard` stops the application, platform and authentication roles from inserting rows that pose as database records (`access.*`, `finance_setting.*`, or metadata source `database`).
- The runtime role cannot disable triggers, switch replication mode, replace functions or execute `access_audit`. All tested.

### A4.4 Application changes needed for the reason requirement
- Provisioning sets the service, source operation and reason.
- Portal invitation acceptance and staff removal set the source operation and reason.
- The portal access-end job names itself (`portal-access-job`).
- Test fixtures that wrote payee accounts and period locks as the platform role now act as a member, or as a named service.

### A4.5 Tests
Suite 33 has 88 assertions. The access-control group covers:
- the reason requirement and every audit field;
- self-change, missing `user.manage`, self office and missing `role.manage`;
- an office admin trying to appoint an accountant or owner, or suspend the owner or financial staff;
- role, office and permission changes and revocation, with affected memberships;
- system roles, granting an unheld permission, and the service path (unnamed refused, anything but an end refused, end allowed and audited, restore refused);
- provisioning and platform staff audits;
- audit integrity: UPDATE and DELETE by app, platform and owner; forged rows; replication mode; disabling triggers; replacing functions.

`provisioning.test.ts` checks the two access rows created when a company is provisioned.

### A4.6 Real defects found by the new tests and fixed
1. `access_audit`: an ambiguous `role_id` variable.
2. Setting `verified_by` on a payee account alone was silently treated as withdrawing verification. It is now recorded or refused.
3. Finance settings could be changed without a reason.
4. An office admin could suspend or demote the owner. The seniority rule was added.
5. Fixtures and the portal access-end job wrote access or finance rows without an identity.

## A5. Financial integrity test results (local, 26 December 2026)

| Suite | Result |
|---|---|
| `database/scripts/verify.sh` (all 49 migrations from empty, 34 SQL files) | **OK**, 1,373 assertions; suite 31: 177, suite 32: 47, suite 33: 88 |
| Rollback 0049 → schema identical to 0048 (`pg_dump -s` diff: 0 lines; event types identical) | Pass |
| Rollback 0049 then 0048 → schema identical to 0047 | Pass |
| 0049 re-applies after rollback | Pass |
| Rollback refuses while round-2 evidence exists | Pass |
| API (`test:ci`): 69 files | **784 passed** |
| API typecheck, lint | Pass |
| Web lint (0 errors; 9 existing warnings in files not changed here), typecheck, messages, unit tests (23 files, 140 tests), build | Pass |

No existing test was weakened. Changed assertions were made stricter: the provisioning audit and the suite 01 audit isolation check. Where the fixtures had acted with no identity, they now act as a member or as a named service.

## A6. Rollback (0049)
`database/rollback/0049_financial_controls_p9_0_r2.down.sql`:
- Run by the owner after a backup. Not applied by `verify.sh`.
- Refuses while opening balances, payee changes, payout cancellations or reconciliation outcomes exist.
- Restores the four 0048 or 0008 function bodies, drops everything 0049 added, and removes the three event types. Lifting the registry's append-only rule for that deletion is scoped to the transaction.
- Audit rows written under 0049 remain.

**After rollback, access changes are no longer guarded or audited, and financial writes are again accepted at any isolation level.** The round-1 limitations (Part B §6) also apply.

## A7. Decisions that still need the independent accountant (G5)

| Item | Question for G5 |
|---|---|
| D1 | Presentation of statement adjustments |
| D2 | Statements issued after the period lock |
| D3 | Client-account rule against applicable client-money requirements (and jurisdiction) |
| D5 | Returned payment after payout: landlord debt or agency loss; the recovery entry |
| D11 | Operating account balances |
| D13 | Landlord invoices through the agreement |
| D16 point 3 | Whether earned fees may take priority over *pending* (not approved) payout requests |
| D16 point 5 | Treatment of agreement floats |
| D10 | Default hold (24 hours) and range |
| D7 | Whether `difference_approved` reconciliations need a value threshold or a suspense posting |
| D16 agency advance (round 3) | The account the advance is held in; how agency money pays the supplier; how and when the advance is recovered from the landlord; whether a cap or ageing limit applies |
| FC-1 to FC-28 | All rules in ADR-010 remain in G5 scope |

## A8. Outstanding risks

| # | Risk | Status after round 2 |
|---|---|---|
| P90-R1 | Rules not reviewed by an accountant | Open; G5 before F1 |
| P90-R2 | Locks and sums untested at volume | Open; with F1 (A3.4 option A) |
| P90-R3 | Superuser bypass | Open; operational control |
| P90-R4, R5, R6, R7 | Tax and exchange (G4); bank-detail encryption keys (#17, G6); technical error messages; dependency exception to 31 March 2027 | Open, unchanged |
| P90-R8 | Identity trusted from the API or runtime credential | **Reduced**: access changes are now guarded and audited, and audit rows cannot be forged or changed. Still open: someone holding the runtime credential can set any `app.user_id`. A signed session context is still advised before live payouts |
| P90-R9 | Overspend at non-default isolation | **Closed**: enforced on all 18 tables |
| P90-R10 | Old rows breaking `NOT VALID` rules become uneditable | Open; also applies to 0049's three new checks; procedure with F1 |
| P90-R11 | Permission changes not audited | **Closed** (A4) |
| P90-R12 | Payee bank-detail fraud | **Reduced** (D10). Out-of-band confirmation with the payee (call-back) remains an operational procedure for F-stage |
| P90-R13 | Returned payments after payout | **Reduced** (D5 path); accounting treatment open for G5 |
| P90-R14 (new) | Alerting on finance-permission grants | Grants are audited, but no alert is sent yet. Alerting belongs to the notification work, and needs approval |
| P90-R15 (new) | Reason text quality | The database requires a reason but cannot judge it. The API sets standard reasons for system operations; staff-entered reasons come with F-stage screens |


---

# Part B · Round 1 record (statuses superseded by Part A)

## 1. P90-D1 to P90-D16

The wording of each decision is quoted from P9-0 report §9. "G5" marks decisions that need the independent accountant's confirmation (§2).

### P90-D1 · Statement classification of adjustments · G5
> Statement adjustments count in total income (credit − debit); fees, expenses and payouts count as debit − credit.

| | |
|---|---|
| Implemented as | `statements_issue_guard`: totals are recomputed from the lines by line type at issue, and must equal the stored totals |
| Alternatives | (a) A separate "adjustments" total on the statement. (b) Adjustments signed by their own side, shown in whichever column they fall |
| Implications | A debit adjustment (a correction against the landlord) reduces "income" rather than appearing as an expense. The closing balance is the same under every option; only the presentation differs |
| Risk | A landlord may read lower income as lower rent collected. Some reporting standards or landlord agreements may require adjustments shown separately |

### P90-D2 · Issue after period lock · G5
> A statement may be issued after its period is locked; issuing changes no ledger line.

| | |
|---|---|
| Implemented as | The statement issue guard has no period check; ledger lines in the period are already final |
| Alternatives | (a) Statements must be issued before the lock. (b) The lock checklist refuses while draft statements exist |
| Implications | Month-end order is lock first, then statements. This guarantees nothing on a statement can still change |
| Risk | Low. A draft statement left unissued is shown on the close checklist only as information, not as a blocker |

### P90-D3 · Lease receipts never in operating accounts · G5
> Rent receipts on a lease are never recorded in an operating account.

| | |
|---|---|
| Implemented as | `payments_money_guard` and `deposits_money_guard` refuse a lease receipt or deposit held in an `operating` bank account |
| Alternatives | (a) Allow it with a transfer to client account within N days. (b) Allow it for agencies that collect only their own rent |
| Implications | Every agency must set up a client bank account before recording rent. Rent the agency collects for its own properties would also need a client account |
| Risk | It may be too strict for agencies that legitimately own the properties they let, or for jurisdictions without client-account rules. The accountant should confirm against applicable client-money requirements |

### P90-D4 · Client ↔ operating transfers need two people · G5
> A transfer between a client or deposit account and an operating account needs a second member's approval.

| | |
|---|---|
| Implemented as | `posting_money_checks`: a posting moving money between those purposes needs `approved_by` ≠ `created_by`, holding `finance.post` (company-wide since D9) |
| Alternatives | (a) Single person under a value limit. (b) Allowed only for posted fees (agency taking its earned fee) without second approval |
| Implications | Even routine fee sweeps need a second person, which is slower for small agencies |
| Risk | Single-person agencies cannot sweep fees at all. Exempting fee sweeps (alternative b) would be safe only if the fee itself was posted under its own controls |

### P90-D5 · Reversals pass the money checks · G5
> Reversals pass the same money checks as other postings (for example, a receipt cannot be reversed once the money has been paid out).

| | |
|---|---|
| Implemented as | A reversal is a posting; `posting_money_checks` applies to it unchanged |
| Alternatives | (a) Reversals bypass the landlord-ledger floor and leave the landlord in debit. (b) Bypass only with an agency-advance approval |
| Implications | A bounced or recalled rent payment that has already been paid out cannot simply be reversed. It needs an agency advance (second approval) or another recovery entry first |
| Risk | Operational friction at the moment money is lost; staff may look for workarounds. F-stage must design the "returned payment after payout" flow. The accountant should confirm the treatment (landlord debt vs agency loss) |

### P90-D6 · First bank statement sets the opening balance · G5
> The first imported bank statement of an account sets its opening balance; later statements must continue from it.

| | |
|---|---|
| Implemented as | `bank_statement_batches_guard`: the first batch per account is free; each later batch starts the day after, at the previous closing balance |
| Alternatives | (a) An opening balance entered and approved separately before any import. (b) The first batch must equal the ledger's bank balance on its start date |
| Implications | A wrong first import becomes the baseline for every later reconciliation |
| Risk | Medium. An incorrect opening balance is not caught by the database, only by the first reconciliation's difference |

### P90-D7 · Reconciliation completed with explained difference · G5
> A reconciliation with a difference can be completed if the difference is explained in notes and a second member reviews it.

| | |
|---|---|
| Implemented as | `bank_reconciliations_guard`: figures computed by the database; completion needs a reviewer ≠ preparer; if difference ≠ 0, notes are required |
| Alternatives | (a) Completion only at zero difference, with any difference first posted as an approved suspense entry. (b) Differences allowed only under a value threshold |
| Implications | Unresolved differences can be signed off and carried forward |
| Risk | Medium. An explained but unresolved difference can hide shortfalls. Alternative (a) is the stricter common practice; the accountant should decide |

### P90-D8 · Who records a period lock · Product owner (G5 advisory)
> Through the application, period locks are recorded by the signed-in member. Administrative roles may record a lock for a member who holds `period.lock`.

| | |
|---|---|
| Implemented as | `financial_periods_guard`: as the runtime role, the locker must be the signed-in member with `period.lock`. As the platform role or the owner, the named member must hold `period.lock` |
| Alternatives | (a) Bind every role, so administrative tools must also run "as" a member. (b) No administrative locking at all |
| Implications | Support staff can lock a period on a member's behalf, for example at a customer's request, with the member's name recorded |
| Risk | The recorded locker may not be the person who acted. The platform role must be restricted to audited support procedures |

### P90-D9 · Company-wide finance permissions · Product owner (G5 advisory)
> Finance permissions apply company-wide (scope is ignored).

| | |
|---|---|
| Implemented as | `app.membership_has_permission` checks the key only, not own/team/office scope |
| Alternatives | Apply office scope to finance permissions, so an office accountant approves only that office's payouts |
| Implications | Anyone holding `payout.approve` can approve any payout in the company |
| Risk | Larger multi-office agencies may need office-level separation. This is a product decision; it can be tightened later without data changes |

### P90-D10 · No cooling-off after bank-detail changes · Product owner + security (G5 advisory)
> No cooling-off period after a payee's bank details change; verification is required.

| | |
|---|---|
| Implemented as | Payout approval requires `verified_at` on the payee account. A newly added and verified account can be paid immediately |
| Alternatives | A hold of N hours or days after a payee account is added or verified, before it can receive a payout |
| Implications | A fraudulent change of bank details, once verified by one member, can be paid the same day |
| Risk | **High for payment fraud** (account takeover, email-based fraud). Recommended before live payouts (F-stage): a cooling-off period and verification by a member other than the payout approver |

### P90-D11 · Operating balances not checked · G5
> Operating account balances are not checked.

| | |
|---|---|
| Implemented as | The overdraft check covers only `client` and `deposit` purpose accounts |
| Alternatives | Also refuse overdrawing operating accounts |
| Implications | The agency's own money is its own risk. Client money stays protected either way |
| Risk | Low for client money. An agency could record payments its operating account cannot cover; bank reconciliation would show it |

### P90-D12 · Manual journals need two people · G5
> A manual journal is prepared by one member and completed by the approving member.

| | |
|---|---|
| Implemented as | `postings_guard`: source `manual` or `opening_balance` needs a preparer with `finance.post`, and completion by a different member with `finance.post` (company-wide since D9) |
| Alternatives | (a) Single person under a value limit. (b) Manual journals forbidden on client ledgers entirely |
| Implications | Every manual correction needs two people |
| Risk | Low. Single-person agencies cannot post manual journals |

### P90-D13 · Landlord invoices through the management agreement · G5
> Landlord-chargeable invoices are reserved and paid through the active management agreement for the property.

| | |
|---|---|
| Implemented as | `landlord_available_funds` reserves approved landlord-chargeable invoices only where an active agreement names the landlord for the property. A supplier payout charged to a landlord needs that agreement, or is refused |
| Alternatives | (a) Charge to the property's recorded owner without an agreement. (b) Require the landlord to be named on the invoice |
| Implications | Agencies must record agreements before paying landlord-chargeable suppliers. Without one, the payment is refused, not misallocated |
| Risk | Properties with expired or missing agreements block urgent repairs. That is deliberate; the alternative risks charging the wrong landlord |

### P90-D14 · Bank lines matched only through match records · Product owner (technical)
> Lines of imported bank statements are matched only through match records. The earlier single-target rule stays for unbatched lines.

| | |
|---|---|
| Implemented as | `bank_statement_lines_matched_target`: a line marked matched needs a single target or a batch (in which case `bank_matches` governs) |
| Alternatives | Convert all lines to match records and drop the single-target columns |
| Implications | Two matching models coexist until legacy lines are gone (none exist today) |
| Risk | Low; it is maintenance complexity only |

### P90-D15 · Meaning of "unmatched" and "ignored" · Product owner (technical)
> "Unmatched" includes partly matched lines; "ignored" lines have no matches.

| | |
|---|---|
| Implemented as | `bank_statement_lines_guard`: `ignored` with live matches is refused; `unmatched` may hold partial matches |
| Alternatives | A separate `partly_matched` status |
| Implications | Reports must compute the unmatched amount from match records, as `bank_reconciliations` already does, not from status alone |
| Risk | Low. A report counting lines by status alone would overstate the unmatched amount |

### P90-D16 · Fees may overtake requested payouts · G5
> A fee may reduce a landlord's ledger below the total of requested payouts (never below zero). Those payouts are then refused at approval, sending or payment, because funds are re-checked.

| | |
|---|---|
| Implemented as | Fee postings check the ledger floor (≥ 0), not requested payouts. Payouts re-check available funds at every step (proven in suite 32) |
| Alternatives | Reserve requested payouts against fees too, so the fee waits or is refused |
| Implications | The agency can always take its earned fee. A requested payout may then fail at approval and must be re-requested for less |
| Risk | Landlords may see a payout "disappear". Some agreements may require landlord payouts before fees. The accountant should confirm the priority |

## 2. Decisions that need the independent accountant (G5)

| Needs G5 confirmation | Product owner decides (G5 advisory only) |
|---|---|
| P90-D1, D2, D3, D4, D5, D6, D7, D11, D12, D13, D16 | P90-D8, D9, D10 (with security), D14, D15 |

In addition, all of FC-1 to FC-15 (ADR-010) remain in the G5 scope (`ACCOUNTANT-REVIEW-SCOPE.md`). A G5 finding that changes a rule changes ADR-010 and the migration before F1.

## 3. Existing operational financial records

| Question | Answer |
|---|---|
| What existed | Migration 0048 counts eleven finance tables before changing anything. In every database used in P9-0, all counts were zero. The lettings and maintenance records from Phases 7 and 8 (charges, receipts, allocations, deposits, maintenance costs) live in these and other tables, and keep their P7 and P8 rules |
| Data changed by the migration | None. No row is updated, deleted or backfilled |
| New checks on existing rows | Added as `NOT VALID`, so existing rows are not checked when the migration runs |
| Important consequence | PostgreSQL checks a `NOT VALID` constraint on any later UPDATE of an old row. An old row that breaks a new rule, for example a supplier invoice without `created_by`, cannot be edited until it is corrected. In practice it is frozen. Ledger lines are append-only anyway |
| Receipts and deposits | The new account-purpose, currency and period checks run only when an amount, date, currency, account or lease changes, or a row is added. An unchanged old receipt is never touched |
| Old ledger lines | Ledger lines without a posting stay valid and count in party balances, available funds and statements, exactly as before |
| Old finance transactions | Unchanged. Marking one reversed now requires a posted mirror transaction |
| Verification | Suites 19 to 30 (lettings, portals, maintenance) and the API suite (784 tests) pass unchanged |

If production data exists before 0048 is applied, run the pre-migration counts, then query for rows that break each `NOT VALID` rule and correct them, all before go-live. That procedure is to be written with F1 (§7, P90-R10).

## 4. Concurrency

### 4.1 How it is enforced
- Every path that reduces a balance first takes a transaction-scoped advisory lock on that ledger or bank account (`app.finance_lock`), then reads the balance. This covers payout request, approval, sending and payment; posting completion, including reversals; invoice payment; statement lines; bank matches; and statement imports.
- Balancing is checked by a deferred constraint trigger at commit, so a posting cannot be left open or one-sided.
- Duplicate postings are prevented by a unique index on (company, source type, source id, rule).

### 4.2 Evidence (suite 32, two live sessions)

| Race | Result |
|---|---|
| Two payouts for one landlord (500 + 500 from 700) | Second waits, then is refused |
| Same invoice paid twice | Second refused ("left to pay") |
| Fee racing a payout | Fee waits on the same lock; the payout is then refused at approval |
| Same source posted twice | Second refused (unique) |
| One-sided posting | Refused at commit; nothing kept |
| Two matches on one bank line | Second refused ("exceed") |
| **New:** payout at REPEATABLE READ | Refused ("financial writes run at READ COMMITTED") |
| **New:** posting completed at SERIALIZABLE | Refused when the ledgers are checked |
| **New:** nothing kept from refused transactions | Confirmed |

### 4.3 Defect found and fixed in this review
- **Defect:** at REPEATABLE READ or SERIALIZABLE, a transaction's snapshot can predate the lock. Reproduced: both 500 payouts were accepted from 700 available, at both levels.
- **Exposure:** none in practice. The API does not set an isolation level and runs at PostgreSQL's default, READ COMMITTED, where the existing tests pass. But a database control must not depend on the caller's settings.
- **Fix:** `app.finance_lock` refuses unless the transaction is at READ COMMITTED (error `invalid_transaction_state`). Every protected path goes through it, so the fix covers all of them.
- **Consequence:** if a server were ever configured with a different default isolation level, financial writes would fail closed rather than overspend.
- **Tests:** three new assertions in suite 32, which is still re-runnable. The full verify passes: 48 migrations, 33 files.

**Confirmation.** With this fix, journal balancing, client-money floors and payout limits hold under concurrent transactions, as tested above. The remaining limit is scale: the locks serialise writes per ledger, not per company, and no high-volume test has been run (P90-R2).

## 5. Approval identities

| Protection | Holds against |
|---|---|
| Approver, reviewer, requester, preparer and creator must equal `app.current_membership_id()` (`assert_finance_actor`, `assert_recorded_by_self`). Approver ≠ requester or creator; permission checked on the active staff membership | A user naming another member in a request; a client sending a forged approver id; a staff member approving their own work; a portal member acting as staff; a member of another company |
| `app.current_membership_id()` is derived from `app.user_id` and `app.company_id`, which the API sets per transaction from the authenticated web session | Any request-level spoofing, as long as the API's authentication is sound |

**What this does not protect against: the trust boundary.** The database trusts the API to set `app.user_id` correctly. Anyone holding the runtime database credential (`estatepro_app`), or code execution in the API, can set any user id. That role can also change memberships, roles and role permissions, which the application uses for administration. Such an actor could act as two people. Changes to memberships and role permissions are also not written to the finance audit.

So approval identities cannot be spoofed through the application, but they can be spoofed by someone who has compromised the API or its database credential. Required mitigations (§7, P90-R8 and R11):
1. Keep the runtime credential secret and network-restricted; this is already the posture.
2. Audit every change to memberships, roles and role permissions, and alert when finance permissions are granted. This is a P9-0 follow-up and needs approval.
3. Optionally, before live payouts: a signed session context checked by the database, so the database verifies the identity rather than trusting a setting.

## 6. Rollback limitations

1. **Refuses while P9-0 evidence exists.** Once any posting, batch, match, reconciliation or new-column value exists, the rollback stops. Withdrawing P9-0 then needs export, a recorded decision, and a new forward migration, not this script. This is deliberate: financial evidence is never dropped silently.
2. **It restores weaker controls.** The 0047 grants come back: DELETE on payouts, supplier invoices, commissions, bank lines and periods, and UPDATE on bank lines. So does the 0047 period trigger. All P9-0 protections end.
3. **Audit rows stay.** Audit records written under P9-0 remain in append-only `audit_logs`, with action codes whose register table is removed.
4. **Ordering.** It must run before any later migration that depends on 0048 is applied, or after those are rolled back first.
5. **Locks and downtime.** It is DDL in one transaction and takes exclusive locks on finance tables. Run it in a maintenance window with the API stopped.
6. **Owner only.** It needs the database owner and a full backup taken first.
7. **Tested on schema only.** It was tested against empty databases: identical catalogue to 0047, refusal with data present, and re-applying 0048 afterwards. It was re-tested after the §4.3 fix. It has not been tested on a copy of production data, because none exists yet.
8. **Superuser bypass.** A superuser can bypass every control, for example by disabling triggers. Rollback does not change that; it is an operational control.

## 7. Unresolved risks and required mitigations

| # | Risk | Required mitigation | When |
|---|---|---|---|
| P90-R1 | Rules not reviewed by an accountant | G5 review of FC-1 to FC-15 and the G5-marked decisions (§2) | Before F1 |
| P90-R2 | Locks and balance sums untested at volume | Performance test (100,000+ postings per company); running-balance table if needed | With F1 |
| P90-R3 | Superuser can bypass controls | No superuser for the application or operators; superuser sessions logged | Before production |
| P90-R4 | Tax and exchange values unreviewed (G4) | No currency conversion until #23 and G4 | F-stage |
| P90-R5 | Bank detail encryption keys (#17, G6) | No real bank details until #17 closes; no payment execution exists | Before live payouts |
| P90-R6 | Database errors are technical | Map to user messages and error codes (ADR-003) | F-stage endpoints |
| P90-R7 | Dependency exception GHSA-g3hv-75wg-m249 expires 31 March 2027 | Track in #53 | Monthly |
| P90-R8 (new) | Identity trusted from the API or runtime credential (§5) | Credential protection now; signed session context considered | Before live payouts |
| P90-R9 (new, fixed) | Overspend possible at non-default isolation (§4.3) | Fixed: READ COMMITTED enforced | Done, pending push and CI |
| P90-R10 (new) | Old rows that break `NOT VALID` rules become uneditable (§3) | Pre-go-live check query and correction procedure | With F1 |
| P90-R11 (new) | Membership and role-permission changes not audited | Audit trigger and alert on finance permission grants | P9-0 follow-up, if approved |
| P90-R12 (new) | Payee bank-detail fraud (P90-D10) | Cooling-off period, and a verifier different from the approver | Before live payouts |
| P90-R13 (new) | Returned payments after payout cannot be reversed (P90-D5) | Design the recovery flow with G5 | F-stage |

## 8. CI evidence preserved: commit `3df9dfb`

`3df9dfb` stays in the branch history unchanged. Later commits are added on top, and nothing is rewritten or force-pushed. CI on `3df9dfb` (workflow run 51823645547), all successful on 25 December 2026:

| Check | Job id | Completed (UTC) |
|---|---|---|
| Database migrations and SQL tests | 160216253950 | 17:43:09 |
| Secret scanning (gitleaks) | 160216254256 | 17:42:46 |
| Dependency scanning (OSV-Scanner) | 160216254309 | 17:42:54 |
| API lint, typecheck, build and tests | 160216254323 | 17:51:03 |
| Web lint, typecheck, messages, unit tests and build | 160216254350 | 17:45:21 |
| Web end-to-end (Playwright, axe, English and Arabic, 320 px to desktop) | 160219502154 | 18:04:59 |

Job pages: `https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/actions/runs/51823645547/job/<job id>` (GitHub keeps workflow logs for a limited period, 90 days by default).

The §4.3 fix is a new commit with its own CI run, reported with this review.

## 9. Requested decisions

1. Accept, change or reject each of P90-D1 to P90-D16 (§1). G5-marked items stay provisional until the accountant confirms them.
2. Approve the §4.3 concurrency fix as part of P9-0.
3. Decide whether P90-R11 (auditing membership and permission changes) is added to P9-0 before merge, or scheduled separately.
4. Then: final P9-0 approval and merge of the branch through the reviewed pull request process.
