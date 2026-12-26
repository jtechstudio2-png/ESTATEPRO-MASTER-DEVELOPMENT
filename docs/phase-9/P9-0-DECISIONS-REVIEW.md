# Phase 9 · P9-0 implementation decisions: product-owner review

| | |
|---|---|
| Date | 26 December 2026 |
| Branch | `phase-9/readiness`. **Not merged**, and not to be merged until these decisions are reviewed and approved |
| Status | P9-0 is accepted as technically complete for review (product owner, 26 December 2026). Final approval and merge are pending |
| Purpose | The product owner's nine review points: the exact wording of P90-D1 to P90-D16 with alternatives, implications and risks (§1); decisions that need the independent accountant (§2); existing records (§3); concurrency (§4); approval identities (§5); rollback limitations (§6); unresolved risks (§7); CI evidence (§8) |
| Gates | G5 (independent accountant review) is mandatory. F1 to F9 stay blocked. P9-W is authorised and is kept separate from this branch's P9-0 files |

**Correction found during this review.** Checking point 4 showed a concurrency defect in the P9-0 code as committed at `3df9dfb`. A session at REPEATABLE READ or SERIALIZABLE isolation could read a balance from a snapshot taken before it waited for the ledger lock. Two 500 payouts from 700 available were both accepted. The application's default, READ COMMITTED, was not affected. The fix refuses any financial write that is not at READ COMMITTED. It comes with three new concurrency assertions and is in the commit after `3df9dfb` (§4.3). `3df9dfb` and its CI evidence are kept unchanged (§8).

---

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
| Implemented as | `posting_money_checks`: a posting moving money between those purposes needs `approved_by` ≠ `created_by`, holding `finance.approve` |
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
| Implemented as | `postings_guard`: source `manual` or `opening_balance` needs a preparer with `finance.post`, and completion by a different member with `finance.approve` |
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
