# Phase 9 · G5 review pack · Posting rule catalogue

| | |
|---|---|
| Purpose | One entry per proposed financial event, for the independent accountant's review of the posting rules (`ACCOUNTANT-REVIEW-SCOPE.md` §3 and area A2) |
| Status | **Draft for G5. Proposed rules, not approved accounting policy.** Nothing here is implemented: there is no posting engine, no finance endpoint and no payment execution. F1 to F9 stay blocked until G5 is accepted, critical findings are resolved and the product owner approves |
| Basis | Readiness report §4 and decisions P9-D1 to P9-D20 (conditionally approved); P9-0 database controls in migrations 0048 and 0049 and ADR-010 rules FC-1 to FC-28; round-2 decisions P90-D1 to P90-D16 (`P9-0-DECISIONS-REVIEW.md` A1); P9-W decisions W9-D1 to W9-D8 and clarifications C1 to C3 (`P9-W-VERIFICATION.md` §5.0) |
| Rule | Where the specification or decisions leave a treatment undecided, this catalogue gives the options and marks the rule **Pending G5 Review**. It does not choose |

## 1. Chart of operational accounts (migration 0048, `ledger_accounts`)

The chart is fixed platform data, changed only by migration. A posting balances per currency (FC-1).

| Code | Name | Ledger type | Kind (readiness §4) | Bank purpose |
|---|---|---|---|---|
| `client_bank` | Client bank | bank | Asset | `client_money` |
| `deposit_bank` | Deposit bank | bank | Asset | `deposit_holding` |
| `operating_bank` | Operating bank | bank | Asset | `operating` |
| `landlord_ledger` | Landlord ledger | landlord | Client liability | — |
| `tenant_ledger` | Tenant ledger | tenant | Client liability or receivable | — |
| `deposit_ledger` | Deposit ledger | deposit | Client liability | — |
| `supplier_ledger` | Supplier ledger | supplier | Liability | — |
| `agency_income` | Agency income | agency | Income | — |
| `tax_payable` | Tax payable | nominal | Liability | — |
| `commission_payable` | Commission payable | nominal | Liability | — |
| `suspense` | Unallocated and suspense | nominal | Client liability | — |

Balances: bank accounts are debit − credit; party ledgers are credit − debit (`app.party_balance`). A landlord or deposit ledger below zero is refused unless the posting carries an agency advance approved by a second member (FC-6, P90-D5).

### 1.1 Accounts the rules below would need that the chart does not have

Found while writing the rules. Each is a G5 question; none has been added.

| # | Need | Where it arises | Question |
|---|---|---|---|
| N1 | Fees owed by landlords when funds are short (P9-D4 says "recorded as owed"; no record or account holds it) | PR-11 basis fixed, S10 (c) | Q-09 |
| N2 | Receivable from sellers and landlords for fee invoices | PR-13, S11 | Q-04 |
| N3 | Agency expense accounts: commission cost, bank charges, agency-charged supplier invoices | PR-16, PR-20, PR-28, S11, S13 | Q-12, Q-23 |
| N4 | Opening account for agency-side balances (P9-D19 names one) | PR-25, S17 | Q-35 |
| N5 | Holding account for agency advances, and a record of agency money in a client account | PR-22, S9 | Q-05 |
| N6 | Rent receivable and rent due to landlords, if rent charges are posted | PR-06 option B | Q-02 |
| N7 | Separate supplier ledgers for invoices paid from client money and from agency money | PR-15, PR-16 | Q-03 |
| N8 | Uncleared receipts, if receipts were posted before they clear | PR-01 alternative | Q-44 |

### 1.2 Source types (migration 0048, `postings.source_type`)

`payment`, `payment_allocation`, `payment_unwind`, `rent_charge`, `rent_charge_adjustment`, `deposit`, `deposit_return`, `deposit_deduction`, `supplier_invoice`, `payout`, `commission`, `management_fee`, `finance_transaction`, `bank_line`, `manual_journal`, `opening_balance`, `reversal`.

No source type exists yet for fee invoices (W9-S1, F2), money received from landlords (PR-27) or commission payments. No fee record table exists for `management_fee` (F2).

## 2. Controls every rule inherits

| Control | Rule | Reference |
|---|---|---|
| Balanced, single currency, single date | A posting completes only when debits equal credits; every line is in the posting's currency and date; a bank line in its bank account's currency and purpose | FC-1, FC-11 |
| Idempotent | One live posting per (company, source type, source id, rule code). After a reversal the same source can post again (re-presentation) | FC-2 |
| Immutable | Lines append-only; a completed posting changes only from posted to reversed | FC-3 |
| Reversal | Mirror lines, dated on or after the original in an open period, `finance.reverse`, a reason, once per posting; passes the same money checks | FC-4, P90-D5 |
| Period | Nothing dated in a locked period; no reopening | FC-5, P9-D11 |
| Client money | Landlord and deposit ledgers never below zero without an approved agency advance; client and deposit bank accounts never overdrawn in the ledger; a payout debits only the landlord it pays for; client ↔ operating movements need a second member's approval | FC-6, P90-D4 (approved) |
| Concurrency | Per-ledger and per-bank-account locks at READ COMMITTED | FC-16, P9-0 report A3 |
| Separation of duties | Approver ≠ preparer, recorded as the signed-in member; authority follows office scope; postings, reversals, advances, locks and statements need company-wide authority | FC-8, FC-19 |
| Audit | Status changes write an audit row in the same transaction; audit append-only | FC-14, FC-23, P9-D20 |

"Expected reconciliation evidence" in each rule names the bank line or record a reconciliation would match. Under C1, a manually matched bank line alone is never proof that a payout succeeded.

## 3. Rules

Codes are proposals (pattern `^[a-z][a-z0-9_.]{1,62}$`, 0048). Debits and credits name chart accounts; "⚠" marks an account not in the chart.

### Rent, receipts and allocation

#### PR-01 `receipt.cleared` · tenant receipt cleared

| Field | Content |
|---|---|
| 1. Business trigger | A lease receipt (L3) reaches status `cleared`. Pending receipts (post-dated cheques) do not post |
| 2. Source record | `payments` row (source type `payment`) |
| 3. Debit / credit | Dr `client_bank` (the receipt's bank account) / Cr `tenant_ledger` (the payer) |
| 4. Currency | Receipt currency = bank account currency (0048 payments guard) |
| 5. Tax | None |
| 6. Approval | None beyond the L3 receipt permissions |
| 7. Client money | Lease receipts are client money and never go to an operating account (P90-D3, accepted subject to G5 and jurisdiction review) |
| 8. Idempotency | (`payment`, payment id, `receipt.cleared`) |
| 9. Reversal | Returned payment: PR-07 |
| 10. Reconciliation evidence | Credit line on the client account statement; cash receipts match the banking line (deposit in transit until then, S13) |
| 11. Decisions and controls | P9-D2, P9-D3, P9-D6 (cleared only), P90-D3; FC-1, FC-6, FC-11 |
| 12. Questions | Q-44 (post on clearance, or on receipt into an uncleared account, N8) |

#### PR-02 `bank_line.unidentified` · unidentified credit · **Pending G5 Review**

| Field | Content |
|---|---|
| 1. Business trigger | A credit on a client account statement that matches no receipt |
| 2. Source record | `bank_statement_lines` (source type `bank_line`) |
| 3. Debit / credit | Option A: Dr `client_bank` / Cr `suspense`. Option B: no posting; the line stays unmatched and explained in the reconciliation until identified |
| 4. Currency | Bank account currency |
| 5. Tax | None |
| 6. Approval | Option A: who may post to suspense is undecided |
| 7. Client money | Presumed client money until identified |
| 8. Idempotency | (`bank_line`, line id, rule) |
| 9. Reversal | Cleared by PR-03; a wrong suspense posting is reversed (PR-24) |
| 10. Reconciliation evidence | The bank line itself |
| 11. Decisions and controls | P9-D10; FC-12, FC-18 |
| 12. Questions | Q-28 (suspense posting and ageing) |

#### PR-03 `suspense.identified` · suspense item identified · **Pending G5 Review**

| Field | Content |
|---|---|
| 1. Business trigger | A suspense item is identified as a tenant's receipt |
| 2. Source record | Not designed. The operational receipt is recorded (L3) and PR-01 cannot then also debit the bank a second time |
| 3. Debit / credit | Dr `suspense` / Cr `tenant_ledger` |
| 4–7 | As PR-01 |
| 8. Idempotency | Needs a source record linking the suspense posting and the receipt |
| 9. Reversal | PR-24 |
| 10. Reconciliation evidence | The original bank line stays matched to the PR-02 posting |
| 11. Decisions and controls | P9-D2 |
| 12. Questions | Q-28 |

#### PR-04 `allocation.rent` · receipt allocated to a charge

| Field | Content |
|---|---|
| 1. Business trigger | A cleared receipt is allocated to a rent charge (L3; only cleared payments can be allocated, 0008) |
| 2. Source record | `payment_allocations` row (source type `payment_allocation`) |
| 3. Debit / credit | Dr `tenant_ledger` (payer) / Cr `landlord_ledger` (landlord of the lease's active management agreement) |
| 4. Currency | Allocation only within one currency (Phase 2 §9.1) |
| 5. Tax | None on rent in this design; rent tax is market-specific (#23) |
| 6. Approval | None beyond L3 |
| 7. Client money | Moves money held for the tenant to the landlord's ledger; the cash stays in the client account |
| 8. Idempotency | (`payment_allocation`, allocation id, `allocation.rent`) |
| 9. Reversal | PR-05 (L3 unwinds an allocation with a negative allocation row) |
| 10. Reconciliation evidence | None directly (no bank movement) |
| 11. Decisions and controls | P9-D2, P9-D3; FC-1, FC-6 |
| 12. Questions | Q-02 (interaction with posted charges) |

#### PR-05 `allocation.unwind` · allocation reversed operationally

| Field | Content |
|---|---|
| 1. Business trigger | L3 records a negative allocation pointing to the original (mistaken allocation) |
| 2. Source record | Negative `payment_allocations` row (source type `payment_unwind`) |
| 3. Debit / credit | Dr `landlord_ledger` / Cr `tenant_ledger` |
| 4–5 | As PR-04 |
| 6. Approval | None beyond L3 |
| 7. Client money | Refused if it would take the landlord below zero (already paid out) unless it carries an approved agency advance (FC-6, P90-D5) |
| 8. Idempotency | (`payment_unwind`, row id, rule) |
| 9. Reversal | Not reversed; a new allocation is made |
| 10. Reconciliation evidence | None |
| 11. Decisions and controls | P9-D2, P90-D5 |
| 12. Questions | Q-14, Q-16 |

#### PR-06 `rent_charge` · rent charge raised · **Pending G5 Review**

| Field | Content |
|---|---|
| 1. Business trigger | A rent charge is posted (L2 daily job or adjustment) |
| 2. Source record | `rent_charges`, `rent_charge_adjustments` (source types exist) |
| 3. Debit / credit | **Option A (used in the scenarios):** no posting; arrears and the tenant's statement come from charges and allocations, as in Phase 7. **Option B:** Dr `tenant_ledger` (receivable) / Cr a rent-due account ⚠ N6; on allocation, Dr rent-due / Cr `landlord_ledger`. Crediting the landlord ledger directly on the charge is **not** proposed: the landlord would appear to hold money not received, and available funds are built on that ledger (FC-7) |
| 4. Currency | Lease currency |
| 5. Tax | Market-specific (#23) |
| 6. Approval | None |
| 7. Client money | Option B adds receivables to the client side; the three-way check would need to exclude them |
| 8. Idempotency | (`rent_charge`, charge id, rule) |
| 9. Reversal | Waived or cancelled charges: reversal (option B) |
| 10. Reconciliation evidence | None |
| 11. Decisions and controls | Readiness §4 (tenant ledger "client liability or receivable"), P9-D2 lists "charge" |
| 12. Questions | Q-02 |

#### PR-07 `receipt.returned` · returned (bounced) payment · **Pending G5 Review**

| Field | Content |
|---|---|
| 1. Business trigger | The bank returns a cleared receipt; the L3 receipt becomes `bounced` |
| 2. Source record | Reversals (source type `reversal`) of the PR-04 and PR-01 postings, newest first |
| 3. Debit / credit | Mirror of PR-04 (Dr `landlord_ledger` / Cr `tenant_ledger`), then mirror of PR-01 (Dr `tenant_ledger` / Cr `client_bank`). If the landlord has been paid out: the agency first moves its own money into the client account (Dr `client_bank` / Cr `operating_bank`, second approval) and the allocation reversal carries an agency advance approved by a second member (S4) |
| 4. Currency | Original currency |
| 5. Tax | Fee already taken: undecided (Q-15) |
| 6. Approval | `finance.reverse` and a reason; agency advance by a second member with `payout.approve`; agency funding by a second member with `finance.post` |
| 7. Client money | The bank debit leaves the client account short until the agency funds it; never covered from another client's money |
| 8. Idempotency | One reversal per posting (FC-4); re-presentation posts a new receipt |
| 9. Reversal | Not reversible (a reversal is not itself reversed) |
| 10. Reconciliation evidence | The returned-item debit on the bank statement; the agency funding on both bank statements |
| 11. Decisions and controls | P90-D5 (provisional), P90-R13; FC-4, FC-6 |
| 12. Questions | Q-12, Q-14, Q-15, Q-16 |

### Deposits

#### PR-08 `deposit.received` · deposit received

| Field | Content |
|---|---|
| 1. Business trigger | A deposit is received (L4 deposit `held`) |
| 2. Source record | `deposits` (source type `deposit`) |
| 3. Debit / credit | Dr `deposit_bank` / Cr `deposit_ledger` (tenant) |
| 4. Currency | Deposit currency = bank account currency (0048 deposits guard) |
| 5. Tax | None |
| 6. Approval | None beyond L4 |
| 7. Client money | Deposits are client money, never in an operating account (P90-D3). Where a market requires a protection scheme to hold the deposit, it is not in EstatePro's bank accounts at all (#23) |
| 8. Idempotency | (`deposit`, deposit id, rule) |
| 9. Reversal | PR-24 |
| 10. Reconciliation evidence | Credit on the deposit account statement |
| 11. Decisions and controls | P9-D3, P90-D3; FC-6 |
| 12. Questions | Q-17 (deposit ledger per tenant or per lease) |

#### PR-09 `deposit.deduction` · agreed deduction released

| Field | Content |
|---|---|
| 1. Business trigger | A deposit deduction becomes `agreed` or `adjudicated` (L4) |
| 2. Source record | `deposit_deductions` (source type `deposit_deduction`) |
| 3. Debit / credit | Dr `deposit_ledger` (tenant) / Cr `landlord_ledger`, and in the same posting Dr `client_bank` / Cr `deposit_bank` (money moves to the account the landlord's funds are held in) |
| 4. Currency | Deposit currency |
| 5. Tax | None proposed; whether a deduction for work done carries tax is market-specific |
| 6. Approval | The agreement or adjudication recorded in L4 |
| 7. Client money | Both bank accounts are client-side; no second approval under P90-D4. Disputed amounts stay on the deposit ledger |
| 8. Idempotency | (`deposit_deduction`, id, rule) |
| 9. Reversal | PR-24 |
| 10. Reconciliation evidence | Transfer debit on the deposit account and credit on the client account |
| 11. Decisions and controls | P9-D3; FC-6 |
| 12. Questions | Q-18 (one posting or two), Q-19 (fee on deductions) |

#### PR-10 `deposit.return` · deposit returned to the tenant

| Field | Content |
|---|---|
| 1. Business trigger | Refund payout of a deposit is paid (PR-19 with the deposit ledger) |
| 2. Source record | `payouts` with payee type `tenant_refund` (source type `payout`; `deposit_return` exists as a source type and may be used instead, Q-17) |
| 3. Debit / credit | Dr `deposit_ledger` / Cr `deposit_bank` |
| 4–12 | As PR-19 |

### Fees

#### PR-11 `fee.management.*` · management fee · partly **Pending G5 Review**

| Field | Content |
|---|---|
| 1. Business trigger | Per the agreement's `fee_basis` (P9-D4): `percent_of_rent_collected` on allocation (`fee.management.collected`); `percent_of_rent_due` on the charge (`fee.management.due`); fixed per period once per statement period (`fee.management.fixed`); one-off once |
| 2. Source record | A fee record (source type `management_fee`; the table does not exist yet, F2). Alternative: key collected fees on the allocation and due fees on the charge with this rule code |
| 3. Debit / credit | Dr `landlord_ledger` (fee + tax) / Cr `agency_income` (fee) / Cr `tax_payable` (tax) |
| 4. Currency | Agreement and ledger currency |
| 5. Tax | Agreement's `fee_tax_code_id`, code in force on the fee date; tax-exclusive; per line, half away from zero; rate and amount snapshotted (P9-D13). No reviewed rate for any market (#23) |
| 6. Approval | None; terms from the agreement version in force |
| 7. Client money | The fee is agency money still in the client account until PR-14 moves it. Refused if it would take the landlord below committed obligations or zero, unless it carries an agency advance (FC-21). **When funds are short:** option A defer and record as owed (no record exists, N1); option B post with an agency advance; option C fees receivable ⚠ N1 (S10) |
| 8. Idempotency | (source, id, rule code per basis); fixed fees once per agreement and period |
| 9. Reversal | PR-24; wrong fee corrected by reversal and new fee (S16) |
| 10. Reconciliation evidence | None directly; PR-14 moves the money |
| 11. Decisions and controls | P9-D4, P9-D13, P90-D16 point 3; FC-6, FC-21 |
| 12. Questions | Q-07, Q-08, Q-09, Q-10, Q-13, Q-40 |

#### PR-12 `fee.letting` · letting fee

| Field | Content |
|---|---|
| 1. Business trigger | Lease activation (P9-D4) |
| 2. Source record | Fee record (as PR-11) or the lease activation event; not designed |
| 3. Debit / credit | Dr `landlord_ledger` / Cr `agency_income`, `tax_payable` when taken from rent held. If invoiced instead: PR-13 |
| 4–6 | As PR-11 |
| 7. Client money | As PR-11 |
| 8. Idempotency | Once per lease |
| 9–10 | As PR-11 |
| 11. Decisions and controls | P9-D4, P9-D9 |
| 12. Questions | Q-04, Q-07 |

#### PR-13 `fee.sales.*` · sales fee · **Pending G5 Review**

| Field | Content |
|---|---|
| 1. Business trigger | Sale completion (§7.1 step 12); fee invoiced to the seller |
| 2. Source record | Fee invoice (W9-S1 tables, F2; no source type yet) |
| 3. Debit / credit | Option A (fee invoices in EstatePro, P9-D9): at issue Dr fees receivable ⚠ N2 / Cr `agency_income`, `tax_payable`; on payment Dr `operating_bank` / Cr fees receivable. Option B (invoice in the accounting system): on payment Dr `operating_bank` / Cr `agency_income`, `tax_payable` |
| 4. Currency | Invoice currency |
| 5. Tax | As PR-11; invoice wording and tax point per market (#23, W9-D5) |
| 6. Approval | Issue and credit notes with the fee-invoice permission (W9-D5, provisional) |
| 7. Client money | Paid by the seller to the agency; not client money in this design. Markets where sale deposits are client money: #23 |
| 8. Idempotency | Invoice number allocated gaplessly at issue (P9-D9) |
| 9. Reversal | Credit note, never an edit |
| 10. Reconciliation evidence | Credit on the operating account |
| 11. Decisions and controls | P9-D9, W9-D5 (provisional), W9-S1 |
| 12. Questions | Q-04 |

#### PR-14 `transfer.*` · client ↔ operating transfer

| Field | Content |
|---|---|
| 1. Business trigger | Earned fees and tax moved out of the client account (`transfer.fees_to_operating`); agency money moved in (`transfer.operating_to_client`: funding a shortfall, returning an overcharged fee) |
| 2. Source record | `finance_transactions` (source type `finance_transaction`) |
| 3. Debit / credit | Out: Dr `operating_bank` / Cr `client_bank`. In: Dr `client_bank` / Cr `operating_bank` |
| 4. Currency | Both accounts in the posting's currency; without an operating account in that currency the money stays in the client account (S14) |
| 5. Tax | None |
| 6. Approval | Second member with `finance.post`, company-wide (P90-D4, **approved**) |
| 7. Client money | Outbound transfers may not exceed agency money held in the client account; today the database enforces this indirectly (no client ledger below zero, no client account overdrawn), not as an explicit "agency money held" figure (Q-08) |
| 8. Idempotency | (`finance_transaction`, id, rule) |
| 9. Reversal | PR-24 or a transfer back |
| 10. Reconciliation evidence | Matching lines on both bank statements |
| 11. Decisions and controls | P90-D4; FC-6 |
| 12. Questions | Q-08 |

### Supplier invoices and payouts

#### PR-15 `supplier_invoice.approved.landlord` · invoice charged to a landlord approved

| Field | Content |
|---|---|
| 1. Business trigger | A supplier invoice charged to a landlord is approved |
| 2. Source record | `supplier_invoices` (source type `supplier_invoice`) |
| 3. Debit / credit | Dr `landlord_ledger` (landlord with the active agreement on the property, P90-D13) / Cr `supplier_ledger` |
| 4. Currency | Invoice currency |
| 5. Tax | The supplier's tax is part of the cost charged to the landlord; recoverability is outside EstatePro |
| 6. Approval | Entrant ≠ approver (FC-8, FC-24); landlord's recorded approval above the agreement limit or the accepted quote (FC-9) |
| 7. Client money | Approval refused when the landlord's ledger less committed obligations does not cover it, unless an agency advance is recorded (FC-26, PR-22) |
| 8. Idempotency | (`supplier_invoice`, id, rule) |
| 9. Reversal | Voided invoice: PR-24 |
| 10. Reconciliation evidence | None until paid (PR-17) |
| 11. Decisions and controls | P9-D7, P90-D13 (provisional), P90-D16; FC-9, FC-21, FC-26 |
| 12. Questions | Q-03, Q-20, Q-21, Q-39 |

#### PR-16 `supplier_invoice.approved.agency` · invoice charged to the agency, tenant or development · **Pending G5 Review**

| Field | Content |
|---|---|
| 1. Business trigger | Approval of an invoice with `chargeable_to` = agency, tenant or development |
| 2. Source record | `supplier_invoices` |
| 3. Debit / credit | Agency: Dr agency expense ⚠ N3 / Cr `supplier_ledger`, or not posted (cost recorded in the accounting system). Tenant (recharge, W8-S3): Dr `tenant_ledger` / Cr `supplier_ledger`, or a rent-style charge (PR-06). Development: not designed |
| 4–5 | As PR-15 |
| 6. Approval | As PR-15 |
| 7. Client money | Agency invoices are paid from an operating account (0048) |
| 8–10 | As PR-15 |
| 11. Decisions and controls | P9-D7 |
| 12. Questions | Q-03, Q-23 |

#### PR-17 `payout.supplier.paid` · supplier paid

| Field | Content |
|---|---|
| 1. Business trigger | A supplier payout is confirmed paid |
| 2. Source record | `payouts` with payee type `supplier` (source type `payout`) |
| 3. Debit / credit | Dr `supplier_ledger` / Cr `client_bank` (landlord-charged) or `operating_bank` (agency-charged) |
| 4. Currency | Payout = invoice = bank account = payee account currency (0048) |
| 5. Tax | None |
| 6. Approval | Requester ≠ approver (0010). W9-D8 matrix (provisional): requester cannot approve, generate the payment file or record submission; whoever did any of those cannot confirm paid. File, submission and confirmation actors are not recorded yet (W9-S3, F3) |
| 7. Client money | A client-account payout debits only the landlord the invoice is charged to; refused if that landlord's funds do not cover it (0048) |
| 8. Idempotency | A payout names its own posting once, after it is paid (FC-25) |
| 9. Reversal | Failed after posting: PR-24; failed before: status `failed`, no posting |
| 10. Reconciliation evidence | Debit on the bank statement. Under C1, "paid" needs the bank's confirmation; a manually matched line alone is not proof; generation, submission, confirmation and reconciliation stay separate steps with their own records and actors (F3, F6) |
| 11. Decisions and controls | P9-D6, P9-D7, W9-D7, W9-D8 (provisional), C1; FC-7, FC-20, FC-25 |
| 12. Questions | Q-26 |

#### PR-18 `payout.landlord.paid` · landlord paid

| Field | Content |
|---|---|
| 1. Business trigger | A landlord payout is confirmed paid |
| 2. Source record | `payouts` with payee type `landlord` |
| 3. Debit / credit | Dr `landlord_ledger` (the payee only) / Cr `client_bank` |
| 4. Currency | As PR-17 |
| 5. Tax | None |
| 6. Approval | As PR-17; payee account verified by a second member and outside the change hold (FC-20; default 24 hours for G5, P90-D10) |
| 7. Client money | Available funds = landlord ledger − agreement float − committed obligations − earlier pending requests (FC-7, FC-21), checked at request, approval and payment |
| 8. Idempotency | As PR-17 |
| 9. Reversal | As PR-17 |
| 10. Reconciliation evidence | As PR-17 (C1) |
| 11. Decisions and controls | P9-D6, P90-D16, W9-D7, W9-D8, C1; FC-7, FC-20, FC-21, FC-25 |
| 12. Questions | Q-26, Q-40, Q-41, Q-42 |

#### PR-19 `payout.tenant_refund.paid` · refund to a tenant

| Field | Content |
|---|---|
| 1. Business trigger | A refund payout to a tenant is confirmed paid (overpayment or deposit) |
| 2. Source record | `payouts` with payee type `tenant_refund` |
| 3. Debit / credit | Overpayment: Dr `tenant_ledger` / Cr `client_bank`. Deposit: Dr `deposit_ledger` / Cr `deposit_bank` (PR-10) |
| 4. Currency | As PR-17 |
| 5. Tax | None |
| 6. Approval | As PR-17 |
| 7. Client money | Limited to credit held for the tenant on tenant and deposit ledgers (`app.tenant_refundable_funds`); paid from a client or deposit account |
| 8–10 | As PR-17 |
| 11. Decisions and controls | P9-D6; FC-6, FC-25 |
| 12. Questions | Q-17 |

### Commissions

#### PR-20 `commission.approved` · commission approved · **Pending G5 Review**

| Field | Content |
|---|---|
| 1. Business trigger | A commission is approved (created on sale completion or lease activation from the plan in force, with its calculation snapshot and split) |
| 2. Source record | `commissions` (source type `commission`); clawback as a negative adjustment (`commission.adjustment`) |
| 3. Debit / credit | Option A: Dr commission cost ⚠ N3 / Cr `commission_payable`. Option B: no posting; commissions are recorded in EstatePro and costed in payroll and the accounting system |
| 4. Currency | Deal currency |
| 5. Tax | Payroll taxes are outside EstatePro |
| 6. Approval | Approver ≠ agent and ≠ recorder (FC-8, FC-24); amount = snapshot calculation (P9-D8) |
| 7. Client money | Agency money only; payable once the related agency fee is received (P9-D8) |
| 8. Idempotency | One live commission per agent and deal (0010); (`commission`, id, rule) |
| 9. Reversal | Clawback adjustment; approved commissions are not edited (0048) |
| 10. Reconciliation evidence | None until paid |
| 11. Decisions and controls | P9-D8; FC-8, FC-24 |
| 12. Questions | Q-23, Q-24 |

#### PR-21 `commission.paid` · commission paid · **Pending G5 Review**

| Field | Content |
|---|---|
| 1. Business trigger | Payment recorded with payroll reference and date |
| 2. Source record | `commissions` (no separate payment source type) |
| 3. Debit / credit | Option A: Dr `commission_payable` / Cr `operating_bank`. Option B: not posted (paid outside EstatePro) |
| 4–6 | As PR-20; a paid commission keeps its date and reference (0048) |
| 7. Client money | Never from a client account |
| 8. Idempotency | Once per commission |
| 9. Reversal | Adjustment |
| 10. Reconciliation evidence | Payroll records, outside EstatePro |
| 11–12 | As PR-20 |

### Agency advances

#### PR-22 `advance.*` · agency advance for a landlord · **Pending G5 Review**

| Field | Content |
|---|---|
| 1. Business trigger | A landlord-chargeable invoice exceeds the landlord's funds and the agency agrees to advance its own money (recorded on the invoice, 0049) |
| 2. Source record | `supplier_invoices` advance fields (amount, reason, recovery obligation, beneficiary landlord, approver, time); funding as a `finance_transaction` |
| 3. Debit / credit | Invoice approval as PR-15, carrying `advance_approved_by` (landlord ledger may go below zero). Then option A: Dr `client_bank` / Cr `operating_bank` (agency money into the client account) and the supplier paid from the client account (S9). Option B: an advances account ⚠ N5. Option C: part-payment from the operating account (needs a design change) |
| 4. Currency | Invoice currency |
| 5. Tax | None |
| 6. Approval | Advance approver holds `payout.approve` over the property's office and is neither the entrant nor the invoice approver (0049); funding by a second member (P90-D4) |
| 7. Client money | While outstanding, the landlord's available funds are negative and every payout for that landlord is refused (0049); the deficit is funded only by agency money |
| 8. Idempotency | One advance per invoice, fixed once recorded |
| 9. Reversal | Advance fields cannot change; the 0049 rollback refuses while any advance exists |
| 10. Reconciliation evidence | Agency funding on both bank statements; the reconciliation shows the agency money funding the landlord's deficit |
| 11. Decisions and controls | P90-D16 agency advance (provisional), FC-26 |
| 12. Questions | Q-05, Q-06, Q-16 |

#### PR-23 `advance.recovery` · advance recovered · **Pending G5 Review**

| Field | Content |
|---|---|
| 1. Business trigger | Later receipts bring the landlord's ledger back above zero |
| 2. Source record | Not designed |
| 3. Debit / credit | Option A: recovery is automatic on the landlord ledger as rents are allocated; the agency withdraws its money with Dr `operating_bank` / Cr `client_bank` (second approval). Option B: Dr `landlord_ledger` / Cr advances account ⚠ N5 |
| 4–5 | Ledger currency; no tax |
| 6. Approval | Second member (P90-D4) |
| 7. Client money | Recovery order against fees and payouts undecided (Q-06) |
| 8–10 | Not designed |
| 11. Decisions and controls | P90-D16 |
| 12. Questions | Q-05, Q-06 |

### Reversals, opening balances and month-end

#### PR-24 `reversal` · reversal or correction

| Field | Content |
|---|---|
| 1. Business trigger | An error in a completed posting, or an operational event undone after posting |
| 2. Source record | The original posting (source type `reversal`, source id = original) |
| 3. Debit / credit | Mirror of the original, line for line, sides swapped |
| 4. Currency | Original currency |
| 5. Tax | Mirror of the original tax lines; tax period effect is market-specific (Q-33) |
| 6. Approval | `finance.reverse`, company-wide, with a reason; a reversal that takes a landlord below zero needs an agency advance by a second member (P90-D5). A second person for every reversal is not required today (Q-30) |
| 7. Client money | Passes the same money checks as any posting |
| 8. Idempotency | One reversal per posting (FC-4) |
| 9. Reversal | A reversal is not reversed; a correction is a reversal plus a new posting |
| 10. Reconciliation evidence | The bank line stays matched to the posting that represents it (Q-31) |
| 11. Decisions and controls | P9-D14, P90-D5; FC-3, FC-4, FC-5, FC-27 |
| 12. Questions | Q-30, Q-31, Q-32, Q-33 |

#### PR-25 `opening.*` · opening balances · partly **Pending G5 Review**

| Field | Content |
|---|---|
| 1. Business trigger | A company already trading starts using EstatePro (P9-D19) |
| 2. Source record | `opening_balance` source; bank opening balances in `bank_opening_balances` (FC-17) |
| 3. Debit / credit | Client side: Dr `client_bank` / Cr each `landlord_ledger`, `tenant_ledger`, `suspense`; deposit side: Dr `deposit_bank` / Cr each `deposit_ledger`. Both balance without an opening account (S17). Agency side (operating bank, tax payable, commission payable): needs an opening account ⚠ N4 |
| 4. Currency | One posting per currency |
| 5. Tax | Opening tax payable: agency side, N4 |
| 6. Approval | Preparer and a different approver, both with `finance.post` (0048); bank opening balance proposed with evidence and approved by a second member with office authority (FC-17) |
| 7. Client money | A client-side difference between bank and client ledgers is a pre-go-live reconciliation item, not an opening-account balance (proposal for G5) |
| 8. Idempotency | Once per party and bank account (P9-D19) |
| 9. Reversal | PR-24 only |
| 10. Reconciliation evidence | Bank statements at the go-live date; first imported statement starts the day after (FC-17) |
| 11. Decisions and controls | P9-D19, P90-D6; FC-17 |
| 12. Questions | Q-35, Q-36 |

#### PR-26 `manual_journal` · month-end adjustment · **Pending G5 Review**

| Field | Content |
|---|---|
| 1. Business trigger | An adjustment no operational rule covers |
| 2. Source record | `manual_journal` source |
| 3. Debit / credit | Only from an allowed list of account pairs (P9-D14); the list is not defined. Under W9-D6 (provisional) client-money and deposit ledgers change only through source postings and reversals, so manual journals cover agency-side entries (for example accruals or corrections to agency accounts) |
| 4. Currency | One currency |
| 5. Tax | Not proposed |
| 6. Approval | Preparer with `finance.post` and a different approver with `finance.post`, company-wide (P90-D12, **approved**); a reason |
| 7. Client money | Same money checks as every posting (FC-1, FC-6); a client-side error is corrected by reversal and re-entry, not by a manual journal (W9-D6) |
| 8. Idempotency | Each journal its own source |
| 9. Reversal | PR-24 |
| 10. Reconciliation evidence | As the accounts touched |
| 11. Decisions and controls | P9-D14, P90-D12, W9-D6 |
| 12. Questions | Q-45 (allowed account pairs) |

#### PR-27 `landlord.funds_received` · money received from a landlord · **Pending G5 Review**

| Field | Content |
|---|---|
| 1. Business trigger | A landlord sends money to cover costs (S8) |
| 2. Source record | None: `payments` are lease receipts. Possibly `finance_transaction` |
| 3. Debit / credit | Dr `client_bank` / Cr `landlord_ledger` |
| 4–5 | Bank currency; no tax |
| 6. Approval | Not designed |
| 7. Client money | Client money |
| 8. Idempotency | Needs a source record |
| 9–10 | PR-24; bank credit line |
| 11. Decisions and controls | Gap found while writing S8 |
| 12. Questions | Q-22 |

#### PR-28 `bank.charges_interest` · bank charges and interest on client accounts · **Pending G5 Review**

| Field | Content |
|---|---|
| 1. Business trigger | The bank deducts a charge from, or pays interest into, a client or deposit account |
| 2. Source record | `bank_line` |
| 3. Debit / credit | Charge, option A: agency expense ⚠ N3 / Cr `client_bank`, with the agency replacing the money (PR-14). Option B: charges taken from the operating account by arrangement with the bank. W9-D6 lists bank charges among the uses of manual journals; whether that holds for a client account depends on the restricted account list. Interest: to whom it belongs is market- and agreement-specific |
| 4–5 | Bank currency; no tax |
| 6. Approval | Not designed |
| 7. Client money | A charge in a client account is a shortfall until replaced (S13) |
| 8–10 | Not designed; the bank line itself |
| 11. Decisions and controls | Gap |
| 12. Questions | Q-12 |

## 4. Events that do not post

| Event | What it does instead | Reference |
|---|---|---|
| Payout requested, approved, file generated, submitted | Reserves funds (FC-21); no posting until paid (FC-25) | P9-D6, W9-D8 |
| Statement issued | Freezes the statement and its lines; totals and continuity checked | P9-D5, FC-10 |
| Bank statement imported, line matched or unmatched | Evidence; no posting | P9-D10, FC-12 |
| Reconciliation completed | Records the difference and its approval | FC-18 |
| Period locked | Refuses later writes dated in the period | P9-D11, FC-5 |
| Rent charge (option A) | Operational record only | PR-06 |
| Commission recorded (pending) | Operational record only until approved | PR-20 |

## 5. Rule index

| Requested event | Rules |
|---|---|
| Rent charges and receipts | PR-01, PR-02, PR-03, PR-06 |
| Payment allocation | PR-04, PR-05 |
| Deposits received and returned | PR-08, PR-09, PR-10 |
| Management fees | PR-11, PR-14 |
| Letting and sales fees | PR-12, PR-13 |
| Supplier invoices | PR-15, PR-16, PR-17 |
| Landlord payouts | PR-18 |
| Agent commissions | PR-20, PR-21 |
| Agency advances | PR-22, PR-23 |
| Refunds and returned payments | PR-19, PR-07 |
| Reversals and corrections | PR-24 |
| Opening balances | PR-25 |
| Month-end adjustments | PR-26, PR-28; non-posting events §4 |
| Found while writing (not requested) | PR-27 |
