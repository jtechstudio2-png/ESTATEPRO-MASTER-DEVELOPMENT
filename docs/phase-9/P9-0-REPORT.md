# Phase 9 · Milestone report: P9-0 Financial database controls

| | |
|---|---|
| Date | 25 December 2026; round 2 added 26 December 2026 (§11); round 3 26 December 2026 (§12); merged 28 December 2026 (§13) |
| Status | **Merged to `main`** in pull request #59, merge commit `6e561fa`, with the product owner's conditional approval after every merge condition was verified (§13). Merging is not financial certification and EstatePro is not production-ready |
| Branch | `phase-9/readiness` (from `main` at `178a19f`), merged to `main` as `6e561fa`; commits listed in §8 |
| Approvals | P9-D1 to P9-D20 conditionally approved; R1 to R13 accepted for tracking; P9-0 and P9-W approved; G5 independent accountant review mandatory; F1 to F9 not authorised (product owner, 25 December 2026; recorded in the readiness report) |
| Scope | The twelve database controls of the P9-0 authorisation: balanced journals, immutable postings, reversals and corrections, period locking, client-money separation, payout limits, supplier invoice approval separation, statement integrity, multi-currency controls, bank reconciliation safeguards, permissions and tenant isolation, audit trail |
| Not in scope | No posting engine or posting rules (F1), no finance endpoint, no screen, no payment execution, no wireframes (P9-W is reported separately). No API code writes to the finance tables |
| Round 2 | Merged with the rest of P9-0 (§13). Migration 0049 implements the amended decisions (P90-D6, D7, D8, D9, D10, D14, D15, D16), READ COMMITTED on every financial table, and the permission-change audit (P90-R11). See §11 and the decisions review, Part A. Some statements below are superseded by §11 (marked) |
| Result (round 1) | **Submitted for approval.** All twelve controls are enforced in the database and tested (197 assertions in two new SQL suites). Existing suites, API checks and CI are reported in §5. Choices that the authorisation left open are listed for approval in §9 (P90-D1 to P90-D16). **Every rule remains subject to the independent accountant review (G5)**; EstatePro is not production-ready |

## 1. Implemented controls

All controls are in migration `0048_financial_controls_p9_0.sql`. The rules are recorded as FC-1 to FC-15 in `docs/decisions/ADR-010-financial-database-controls.md`.

| # | Control | How the database enforces it |
|---|---|---|
| 1 | Balanced operational journals | New `postings` header. Every new ledger line names its posting and an account from `ledger_accounts` (11 operational accounts, read-only). A posting completes only with two or more lines in its own currency and date, and debits equal to credits (> 0). A deferred constraint trigger refuses, at commit, any posting left open or unbalanced. Bank lines must use a bank account of the matching purpose and currency |
| 2 | Immutable posted transactions | Ledger lines stay append-only (0010). A completed posting can only move from posted to reversed, set by its reversal. Postings are never deleted, by any role including the database owner. A unique index allows one live posting per (company, source type, source id, rule), which makes posting idempotent |
| 3 | Controlled reversals and corrections | A reversal mirrors the original line for line with the sides swapped (checked with multiset difference), is dated on or after it, needs `finance.reverse`, and is allowed once. A reversal cannot itself be reversed. Once reversed, the source can be posted again. Manual journals and opening balances need a preparer with `finance.post` and a different approver. Finance transactions are marked reversed only once a posted mirror transaction exists; that status change is the only edit allowed in a locked period |
| 4 | Complete financial period locking | `financial_periods_guard`: a locked period is never reopened, changed or deleted, by the runtime role, the platform role or the database owner. Locking needs `period.lock`, recorded by the signed-in member. Period checks on postings, receipts (insert, delete, term changes), deposits (received and returned dates in the lease's time zone), supplier invoices, payouts (paid date), commissions (paid date) and bank matches and unmatches. `app.period_close_checklist` lists open items before a lock |
| 5 | Client-money separation and protection | Checked under a lock on each affected ledger when a posting completes: landlord and deposit ledgers never below zero (landlord only with a second member's agency-advance approval); tenant and supplier ledgers never below zero when money leaves a client or deposit bank; client and deposit bank accounts never overdrawn; a client or deposit ↔ operating transfer needs a second member's approval. Lease receipts and deposits are refused in operating accounts |
| 6 | Payout limits from verified available funds | `app.landlord_available_funds` = landlord ledger − agreement float − approved unpaid landlord-chargeable invoices − payouts requested and not yet posted. It is checked under the landlord's lock at request, approval, sending and payment. Payee account: same contact, not archived, same currency, verified before approval. Source account by payee type. Requester ≠ approver; terms frozen once requested; paid needs a bank reference and an open period. Tenant refunds are limited by `app.tenant_refundable_funds`. A supplier is paid no more than what remains on the invoice |
| 7 | Supplier invoice approval separation | An invoice is entered as received, by the signed-in member, and approved afterwards by a different member with `supplier_invoice.approve`. Above the management agreement's expense limit or the accepted quote, approval needs the landlord's recorded approval of at least the total, in the same currency. Approved terms are frozen; transitions are fixed; a void invoice is final; the runtime role cannot delete invoices. Commissions follow the same pattern (the agent never approves their own) |
| 8 | Statement-line integrity | Lines come only from the landlord's own ledger, in the statement's currency and period. A ledger line is on at most one live statement (lock plus check), and live statements do not overlap (exclusion constraint). At issue: totals equal the lines, every ledger line of the period is included, the opening equals the previous closing (or the ledger balance before the first period), there are no gaps, statements are issued in order, and issuing needs `statement.issue`. Issued statements stay final (0035) |
| 9 | Multi-currency controls | Amounts are never added across currencies. Postings, statements, payouts, receipts and deposits each have one currency, which must match the bank or payee account used. Available funds are per currency |
| 10 | Bank reconciliation safeguards | New `bank_statement_batches`: continuous dates and balances per account; closes only when its lines sum to closing − opening. Lines immutable except match state, never deleted. New `bank_matches`: amounts, split matches that sum exactly, never over-matched (line or target), sign and account checks; never deleted; unmatching records who, when and why, in an open period and outside a completed reconciliation. New `bank_reconciliations`: statement balance, ledger balance and unmatched total computed by the database; a different reviewer completes it; any difference must be explained; completed is final |
| 11 | Financial permissions and tenant isolation | Row-level security and company isolation on every new table. Approvals bind the signed-in member and their permission (`app.assert_finance_actor`). Requesters, preparers and creators are also bound to the signed-in member, so a person cannot record work in another member's name and then approve it. The runtime role has no DELETE on payouts, supplier invoices, commissions, bank lines, bank matches, reconciliations or periods, and column-level UPDATE only where a status may change. The platform role only reads the new tables. Portal: landlords see only their own issued statements and those lines; tenants and other landlords see none; no portal member sees postings, payouts, invoices, transactions, commissions or bank records |
| 12 | Immutable financial audit trail | `app.finance_audit` writes an `audit_logs` row in the same transaction for every status change of postings, payouts, supplier invoices, commissions, statements, periods, bank imports, matches and reconciliations, with the acting member. Actions come from the read-only register `finance_audit_event_types` (30 codes). `audit_logs` stays append-only for the runtime, platform and owner roles (0012, 0013) |

## 2. Migration details

| Item | Detail |
|---|---|
| File | `database/migrations/0048_financial_controls_p9_0.sql` (one transaction: it applies completely or not at all) |
| New tables | `postings`, `ledger_accounts`, `bank_statement_batches`, `bank_matches`, `bank_reconciliations`, `finance_audit_event_types` |
| New columns (nullable) | `ledger_entries.posting_id`, `account_code`, `bank_account_id`; `payouts.posting_id`; `commissions.created_by`; `bank_statement_lines.batch_id` |
| Replaced checks | `ledger_entries_ledger_type_check` (adds `bank`, `nominal`), `ledger_entries_check1` (contact required except agency, bank and nominal lines), `bank_statement_lines_check` (kept for unbatched lines as `bank_statement_lines_matched_target`) |
| Replaced trigger | `finance_transactions_open_period` now runs `app.finance_transactions_reversal_guard`, which includes the period check |
| Evidence before change | The migration reports row counts of the eleven finance tables before it changes anything. On every database it was applied to in P9-0, all counts were 0 |
| Historical records | No row is updated, deleted or rewritten. New checks are `NOT VALID`: they apply to new rows, and any earlier row stays as it was as evidence. Rent charges, receipts, allocations, deposits and maintenance costs keep their P7 and P8 rules. The new receipt and deposit checks (account purpose and currency, period dates) apply to new writes. Suites 19 to 30 (lettings, portals, maintenance) pass unchanged |
| API types | `apps/api/src/database/schema.ts` regenerated (types only; no API behaviour change) |

## 3. Integrity verification

| Check | Result |
|---|---|
| Fresh build from 0001 to 0048 and all SQL suites (`database/scripts/verify.sh`) | ✅ `OK: 48 migrations applied, 33 test files passed` |
| Rollback returns the schema to 0047 | ✅ A database built from 0001 to 0048 and then rolled back has the same catalogue as one built from 0001 to 0047: tables, columns, defaults, constraints, indexes, triggers, function bodies, policies, table and column grants, and comments (compared line by line, no difference) |
| Rollback refuses while evidence exists | ✅ With one posting present, the rollback stops with "P9-0 rollback refused: financial evidence is held in postings" and changes nothing |
| Re-applying 0048 after a rollback | ✅ Applies cleanly |
| Concurrency suite re-runnable | ✅ Suite 32 commits real rows, then removes them; run twice in a row on the same database |

## 4. Rollback and recovery

**A failed migration.** The file runs as one transaction. On any error nothing is applied; fix the cause and re-run.

**Withdrawing P9-0 after it is applied.** This is a product owner decision, recorded with its reason. Steps:

1. Take a full backup (`pg_dump -Fc`) and keep it with the decision record.
2. If any P9-0 table or column holds rows, export them first. These are `postings`, the new `ledger_entries` columns and the lines that use them, `bank_statement_batches`, `bank_matches`, `bank_reconciliations`, `payouts.posting_id`, `commissions.created_by` and `bank_statement_lines.batch_id`. Use `\copy (SELECT ...) TO` CSV, one file per table, with checksums. These rows are financial evidence. The rollback refuses to run while they exist, and P9-0 provides no way to delete them through the application.
3. Run `database/rollback/0048_financial_controls_p9_0.down.sql` as the database owner. It runs in one transaction and restores the 0047 checks, trigger and grants.
4. Run `database/scripts/verify.sh` against a copy, or the catalogue comparison, to confirm the 0047 state.

Audit records written under P9-0 stay in `audit_logs`, which is append-only.

**Recovery of data.** Restore from the backup (`pg_restore`) to a new database, then compare row counts of the finance tables with the counts from step 2.

**Known bypass.** A database superuser can disable triggers (`session_replication_role = replica`), as the clean-up in suite 32 does. Production must not give the application or operators superuser access. Superuser sessions should be logged. This is an operational control (launch blocker list, readiness §9), not a database one.

## 5. Security and regression test results

### 5.1 New suites

| Suite | Assertions | Covers (authorisation §6) |
|---|---|---|
| `31_financial_controls_p9_0.sql` | 177 | Balanced and unbalanced postings; duplicate events; client-money isolation between two landlords, agency separation, advance and transfer approval; multi-currency restrictions; payout limits, payee verification, separation of duties; supplier invoice separation, expense-limit and quote gaps, landlord approval; commissions; locked periods (including the platform role and database owner); reversal integrity, manual journals, opening balances; statement totals, completeness, continuity, order, exclusivity, overlap; bank import continuity, split matches, over-matching, unmatching, reconciliation computed figures and review; least-privilege grants; cross-company access (company B); portal visibility (two landlords and a tenant, fail closed without a contact); audit rows written, audit records immutable for the runtime and platform roles, read-only registers |
| `32_financial_concurrency_p9_0.sql` | 20 | Two live sessions: concurrent payouts for one landlord (second waits, then is refused: no overspend); the same invoice paid twice at once; a fee racing a payout request (waits on the same lock; the payout is then refused at approval); the same source posted twice at once (idempotent); a one-sided posting refused at commit with nothing kept; two matches racing for one bank line; financial writes refused unless at READ COMMITTED isolation (added in review, see `P9-0-DECISIONS-REVIEW.md` §4.3) |

### 5.2 Existing suites

Suites 00 to 30 pass. Two fixtures were changed and no assertion was removed or weakened:

- **Suite 02** — its ledger lines are now created through two balanced postings, and its reversed finance transaction gains the mirror reversal the new rule requires. The "both sides" check now runs on an open posting, so it still tests the debit-xor-credit constraint.
- **Suite 17** — its statement lines come from balanced postings. The fee is now a ledger line on the statement, so issue-time totals equal the lines. The "late credit" is posted after the statement is issued, which is the scenario the test describes.

### 5.3 API, web and CI

| Check | Result |
|---|---|
| API lint, typecheck, build (local) | ✅ |
| API `test:ci` (local, with SeaweedFS, ClamAV, Poppler), including the database catalogue test (row-level security and policies on every company table, contact references, runtime role owns no table) | ✅ 69 files, 784 tests |
| Web lint, typecheck, messages (5,018 keys × 2 languages), unit tests, build (local) | ✅ 23 files, 140 tests |
| Secret scan (gitleaks, directory and history) | ✅ no leaks |
| CI on the first P9-0 commit `1687463` | Secret scanning ✅. Dependency scanning ❌: three advisories published after the last green run (19 December), in development and build dependencies; no P9-0 file touches dependencies. Fixed in the next commit (below) |
| Dependency fix | Smallest patched versions as pnpm overrides, as for earlier advisories: `es-toolkit` 1.53.1 (GHSA-mc5p-3gj7-h877, via `@nestjs/swagger`), `parse5` 8.1.1 (GHSA-wp8c-jm64-5g84, via jsdom and Vitest), `postcss-selector-parser` 7.1.8 (GHSA-67xj-gfww-g738, via Stylelint). No exception added. API and web checks above were re-run after the change |
| CI on the final commit | Reported in the reply that accompanies this report |

## 6. Outstanding risks

Risks P90-R8 to P90-R13, found in the product-owner review, are in `P9-0-DECISIONS-REVIEW.md` §7.


| # | Risk | Mitigation or next step |
|---|---|---|
| P90-R1 | Accounting rules not yet reviewed by an accountant (G5) | G5 is mandatory before F1. Every FC rule and P90 decision is in the review scope; findings change ADR-010 first |
| P90-R2 | Performance at scale untested: available funds and money checks sum ledger lines per party on every completed posting | Indexed by company, ledger and contact. F1 must add a performance test (100,000+ postings per company) and, if needed, a running-balance table maintained by the same triggers |
| P90-R3 | Superuser bypass (§4) | Operational: no superuser for the application or operators; superuser sessions logged |
| P90-R4 | Exchange rates and tax values not reviewed (G4) | P9-0 adds no conversion: each record has one currency. F-stage conversion waits for #23 |
| P90-R5 | Bank details encryption key management (#17, G6) | Payouts must not use real bank details before #17 closes; no payment execution exists |
| P90-R6 | Database error messages are technical | F-stage endpoints map them to user messages and error codes (ADR-003) |
| P90-R7 | Dependency-scan exception GHSA-g3hv-75wg-m249 expires 31 March 2027 (G8) | Unchanged by P9-0; tracked in #53 |

## 7. Known limitations

- No posting rules exist yet. Receipts, fees and deposits do not create postings automatically; that is F1, after G5.
- An approved landlord-chargeable invoice is reserved against, and payable from, a landlord's client money only when an active management agreement names that landlord for the property (P90-D13). Without one, the payment is refused.
- Operating (agency) bank balances are not checked; only client and deposit accounts are (P90-D11).
- Payee accounts must be verified, but no cooling-off period after a change of bank details is enforced (P90-D10).
- ~~Permission scope (own, team, office) is not applied to finance permissions; they are company-wide (P90-D9).~~ Superseded in round 2: office scope applies (§11).
- Rows written before P9-0 are not checked retroactively (checks are `NOT VALID`); all such counts were zero in every database used.
- Legacy unbatched bank lines keep the earlier single-target match rule.

## 8. GitHub references

| Item | Reference |
|---|---|
| Repository | `jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT` |
| Branch | `phase-9/readiness` (merged) |
| Earlier Phase 9 commit | `c34d05a` (readiness report and accountant review scope) |
| P9-0 commits | `1687463` (migration, suites, rollback, ADR-010, report, readiness approvals); the dependency fix that follows it; see `git log c34d05a..phase-9/readiness` |
| Pull request | #59, "Phase 9: P9-0 financial database controls", merged 28 December 2026 |
| Merge commit | `6e561fa` on `main` (parents `178a19f` and `ec98187`) |
| Review follow-ups | `593f3b7`, `4ce24ec`, `2531c10`, `ec98187` (§13) |

## 9. Decisions for approval (P90-D1 to P90-D16)

Round-1 wording, kept for the record. Current statuses are in the decisions review, Part A, §A1.

These are choices that the readiness decisions left open. Each one is in the accountant review scope.

| ID | Decision |
|---|---|
| P90-D1 | Statement adjustments count in total income (credit − debit); fees, expenses and payouts count as debit − credit |
| P90-D2 | A statement may be issued after its period is locked; issuing changes no ledger line |
| P90-D3 | Rent receipts on a lease are never recorded in an operating account |
| P90-D4 | A transfer between a client or deposit account and an operating account needs a second member's approval |
| P90-D5 | Reversals pass the same money checks as other postings (for example, a receipt cannot be reversed once the money has been paid out) |
| P90-D6 | The first imported bank statement of an account sets its opening balance; later statements must continue from it |
| P90-D7 | A reconciliation with a difference can be completed if the difference is explained in notes and a second member reviews it |
| P90-D8 | Through the application, period locks are recorded by the signed-in member. Administrative roles may record a lock for a member who holds `period.lock` |
| P90-D9 | Finance permissions apply company-wide (scope is ignored) |
| P90-D10 | No cooling-off period after a payee's bank details change; verification is required |
| P90-D11 | Operating account balances are not checked |
| P90-D12 | A manual journal is prepared by one member and completed by the approving member |
| P90-D13 | Landlord-chargeable invoices are reserved and paid through the active management agreement for the property |
| P90-D14 | Lines of imported bank statements are matched only through match records. The earlier single-target rule stays for unbatched lines |
| P90-D15 | "Unmatched" includes partly matched lines; "ignored" lines have no matches |
| P90-D16 | A fee may reduce a landlord's ledger below the total of requested payouts (never below zero). Those payouts are then refused at approval, sending or payment, because funds are re-checked |

## 10. Recommendation for the next milestone

1. **Approve P9-0** (this report, ADR-010, P90-D1 to P90-D16), or return it with changes.
2. **Appoint the independent accountant (G5)** and send `ACCOUNTANT-REVIEW-SCOPE.md` with this report, ADR-010 and the two test suites. F1 to F9 stay unauthorised until the review is complete and each stage is approved.
3. **Continue P9-W** (already approved): wireframes for the finance screens, with design system, accessibility, translation and role permissions, using the refusals of §1 as the error states. No finance function is built through them.
4. After G5: F1 (posting rules) on top of these controls, with the performance test of P90-R2.

## 11. Round 2 (26 December 2026)

Full detail: `P9-0-DECISIONS-REVIEW.md`, Part A. ADR-010 is amended with FC-16 to FC-23.

| Item | Result |
|---|---|
| Migration | `0049_financial_controls_p9_0_r2.sql`: non-destructive (no row changed; new checks `NOT VALID`; one transaction) |
| Rollback | `database/rollback/0049_financial_controls_p9_0_r2.down.sql`. After applying it, the schema dump is identical to 0048's (0 lines of difference). Applying it and then the 0048 rollback gives a schema identical to 0047's. 0049 re-applies afterwards. The rollback refuses while round-2 evidence exists |
| Amended decisions | D6 approved opening balance; D7 quantified and approved differences; D8 actor or service on period locks; D9 office scope with company-wide oversight; D10 independent verification and a configurable hold; D14 compatibility rule; D15 partly matched reported separately; D16 reservation and priority policy |
| Approved without change | D4 and D12 (second person). D3 is accepted subject to G5 and jurisdiction review |
| Concurrency | READ COMMITTED is enforced on all 18 financial tables; period locks are serialised with postings. New races: fee vs approved payout, returned-payment reversal, client→operating transfer vs payout, period lock vs posting (both orders), and seven write paths at REPEATABLE READ and SERIALIZABLE |
| Permission-change audit | Memberships, offices, role permissions, roles, platform staff and finance settings are guarded and audited with actor or service, affected user and memberships, permissions before and after, offices, time, a required reason and the source operation. Audit rows cannot be changed, deleted or forged |
| SQL (`verify.sh`) | OK: 49 migrations and 34 files; 1,373 assertions (suite 33: 88; suite 32: 47; suite 31: 177) |
| API | 69 files, 784 tests passed; typecheck and lint pass |
| Web | Lint (0 errors), typecheck, messages, 140 unit tests and build: all pass |
| CI | Reported with the round-2 commit |
| Not introduced | No posting engine (F1), no finance endpoint, no payment execution. F1 to F9 remain blocked; G5 remains mandatory |

---

## 12. Round 3: review corrections (26 December 2026)

Full detail: `P9-0-DECISIONS-REVIEW.md`, Part 0. ADR-010 is amended with FC-24 to FC-28.

| Item | Result |
|---|---|
| Findings corrected | 10 of 10, plus the D16 invoice safeguard: (1) `created_by` fixed; (2) a payout names only its own posted posting, in its currency, paying its amount from its account and from the payee's ledger, and its reservation is released only by its own postings' debits to the landlord's ledger; (3) invoice approval checks committed landlord funds, with an authorised agency advance as the only exception; (4) reversals re-validated on every draft change and when posted; (5) a locked period freezes an invoice's financial terms; (6) a paid commission is fixed; (7) the commission period follows the agency's time zone; (8) audit keeps the failure reason; (9) rollbacks lock before the evidence check; (10) two tests now isolate their rule |
| Migrations | 0048 and 0049 corrected in place (never merged or applied to a shared database); no new migration |
| Regression evidence | Every corrected rule has a test that fails against the reviewed code and passes after the correction (decisions review §0.3) |
| SQL (`verify.sh`) | OK: 49 migrations and 35 files; 1,439 assertions (suite 34, new: 59; suite 33: 89; suite 32: 52; suite 31: 178) |
| Rollback | Schema identical to 0048 after the 0049 rollback, and to 0047 after both; 0049 re-applies. Refuses with an agency advance, and refuses when evidence is committed while it waits |
| API | 69 files, 784 tests; typecheck and lint pass. The contact-merge catalogue test found the new advance column, now registered as `block` |
| Web | Lint, typecheck, messages, 140 unit tests, build: all pass |
| Provisional until G5 | Accounting treatment of the agency advance: holding account, payment from operating funds, recovery |
| Not introduced | No posting engine, finance endpoint or payment execution. F1 to F9 remain blocked; G5 remains mandatory |

## 13. Merge and post-merge verification (28 December 2026)

### 13.1 Follow-ups after round 3

Automated review of the round-3 corrections found six further issues. Each was fixed on the branch with a regression test that fails against the earlier code (decisions review §0.6, rows R1 to R6):

| # | Correction | Commit |
|---|---|---|
| R1 | An agency advance cannot be approved without an amount | `4ce24ec` |
| R2 | An invoice charged to the landlord cannot be approved without an active management agreement on its property | `4ce24ec` |
| R3 | A payout's posting debits only the landlord it pays for: the payee, or the landlord of the invoice's property | `4ce24ec` |
| R4 | A payout under an open (not yet posted) reversal stays committed, the same boundary as the balance, so its funds cannot be committed twice | `4ce24ec` |
| R5 | An agency advance on a posting needs a recorded preparer and a different approver | `2531c10` |
| R6 | A paid supplier payout can still be linked to its completed posting after the landlord's agreement ends | `ec98187` |

### 13.2 Product-owner decision: office-scoped administrators

Recorded on the review thread of pull request #59. An Office Administrator whose permissions are limited to one office does not create staff accounts. Creating staff accounts and assigning privileged roles stays with Company Owners and suitably authorised company-wide administrators. The current fail-closed behaviour is intended. If office-level staff provisioning is needed later, it is a separate, explicitly authorised workflow with its own permission boundaries, approval controls and audit trail.

### 13.3 Merge conditions (verified before merging)

| Condition | Result |
|---|---|
| Head of the pull request | `ec98187` (the merge was pinned to it) |
| Six required checks | All passed on `ec98187`: database migrations and SQL tests; API; web; web end-to-end; secret scanning; dependency scanning |
| Up to date with `main` | Yes: 0 commits behind `178a19f` |
| Ten confirmed defects and the D16 safeguard | Corrected with regression tests (§12), plus follow-ups R1 to R6 (§13.1) |
| CodeRabbit and Graphify findings | All review threads answered with the fix and test evidence, and resolved; the last open thread (office-scoped administrators) was resolved by the product-owner decision (§13.2) |
| Unresolved critical or high financial or security issue | None known |
| Branch protection | Satisfied without bypass: pull request, required checks, resolved threads; GitHub reported the pull request as mergeable (`clean`). No administrator bypass was used |

### 13.4 Post-merge verification

| Check | Result |
|---|---|
| Required checks on `main` at `6e561fa` | All six passed: database migrations and SQL tests; API; web; web end-to-end; secret scanning; dependency scanning |
| Migrations on `main` | `0048_financial_controls_p9_0.sql` and `0049_financial_controls_p9_0_r2.sql` present |
| SQL suites on `main` | 31 (controls), 32 (concurrency), 33 (round 2), 34 (review corrections) present and run by the database check |

### 13.5 Still open

Merging changes none of the risks in §6, the decisions review §7, or the accountant-dependent decisions. These stay tracked and are not resolved without evidence: G5 (independent accountant review; the reviewer must not be the product owner, Claude or another AI); runtime database identity impersonation; alerting on permission changes; performance at high volume; accounting for returned payments; market-specific financial and tax requirements; production encryption keys. The accounting treatment of the agency advance remains provisional until G5. F1 to F9 remain blocked. Next milestone: P9-W (finance wireframes).

