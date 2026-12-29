# Phase 9 · G5 review pack · Synthetic accounting scenarios

| | |
|---|---|
| Purpose | Worked scenarios for the independent accountant (`ACCOUNTANT-REVIEW-SCOPE.md` §6), showing the postings the proposed design would make and the resulting balances and reconciliations |
| Status | **Draft for G5. Not approved accounting policy.** Scenarios marked **Pending G5 Review** show alternatives where the treatment is undecided |
| Data | **All figures, names, companies, properties and bank accounts are synthetic test data.** No real customer, landlord, tenant or bank data is used. Currency `XTS` is the ISO 4217 code reserved for testing; `USD` appears only in S14 to show two currencies. `TAX-S` at 10% is an invented rate, not the rate of any market |
| Checked | The figures are generated from one data file by a script that refuses to produce the document if any journal does not balance, mixes currencies, moves money between client and operating accounts without a second approval, takes a landlord or deposit ledger below zero without an approved agency advance, overdraws a client or deposit account, or ends at a balance different from the one stated |
| Not implemented | No posting engine, endpoint or payment exists. Rule codes are proposals from `POSTING-RULE-CATALOGUE.md`; account codes are the chart in migration 0048 (`ledger_accounts`). Accounts marked "⚠ not in chart" do not exist and appear only in options for G5 |

## Conventions

- **Balances** are shown on their side: banks are debit balances; landlord, tenant, deposit, supplier, suspense, tax and commission accounts are credit balances. A landlord ledger shown as "Dr" is below zero.
- **Members** are synthetic roles: M1 accounts preparer, M2 finance approver (`finance.post`, `finance.reverse`, `period.lock`, `statement.issue`, `payout.approve`), M3 payments officer, M4 company owner. W9-D8 (payment steps) is provisionally approved and depends on G5 and on F3 adding the missing database records (W9-S3).
- **Bank accounts:** CB-1 client account, DB-1 deposit account, OB-1 operating account, all in XTS; CB-2 client account in USD (S14 only).
- **Rent charges** are not posted (option A of PR-06, pending G5); arrears are reported from charges, as in Phase 7.
- **Fees** are tax-exclusive; tax per line, rounded half away from zero to the minor unit (P9-D13, for G5).
- **Questions** `Q-nn` refer to the question register in `G5-REVIEW-PACKAGE.md` §6.

## Coverage

| Requested scenario | Section | Scope §6 item | Status |
|---|---|---|---|
| Rent paid in full | S1 | 1 (part) | Balanced; rent-charge treatment for G5 |
| Partial rent payment | S2 | — | Balanced |
| Late payment and arrears | S3 | — | Balanced; late charges a gap |
| Returned or bounced payment | S4 | 4 | **Pending G5** |
| Deposit receipt and refund | S5 | — | Balanced |
| Deposit deductions | S6 | 3 | Balanced |
| Supplier invoice approval and payment | S7 | — | Balanced |
| Insufficient landlord funds | S8 | — | Balanced for the path shown; landlord top-up source **Pending G5** |
| Agency-funded emergency repair | S9 | 2 | **Pending G5** |
| Management fees and taxes | S10 | — | Balanced for (a), (b); fee owed **Pending G5** |
| Sales commission | S11 | 5 | **Pending G5** |
| Landlord statement and payout | S12 | 1 (rest) | Balanced |
| Bank reconciliation differences | S13 | 6 (part) | Balanced; bank charges and suspense **Pending G5** |
| Multi-currency restrictions | S14 | 7 | Balanced |
| Financial corrections and reversals | S15 | — | Balanced |
| Month-end period locking | S16 | 6 (rest) | Balanced |
| Opening balances (scope §6 item 8, added) | S17 | 8 | Client side balanced; agency side **Pending G5** |

---


## S1. Rent paid in full

| | |
|---|---|
| Status | Balanced under the proposed design. Rent-charge treatment (PR-06) and fee timing are for G5 (A2, A4) |
| Covers | Scope §6 item 1 (part). Rules PR-01, PR-04, PR-11, PR-14 |
| Purpose | Show one month's rent received, allocated, a percent-of-collected fee with tax, and the fee moved to the operating account |

**Starting balances (synthetic test data)**

All balances zero.

**Business events**

1. 1 Feb: rent charge of 1,200.00 for February on lease LSE-S1 (Ada's property, tenant Cleo). Under option A of PR-06 the charge is not posted.
2. 3 Feb: Cleo's bank transfer of 1,200.00 arrives in CB-1 and is recorded as cleared.
3. 3 Feb: the receipt is allocated in full to the February charge.
4. 3 Feb: the agreement's fee basis is percent of rent collected, 10%: fee 120.00, synthetic tax TAX-S 10% = 12.00.
5. 5 Feb: earned fee and tax (132.00) moved from CB-1 to OB-1.

**Expected journal entries**

*J1 · 3 Feb · rule `receipt.cleared` · source payment RC-S1-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `client_bank` | CB-1 client account | 1,200.00 |  |
| `tenant_ledger` | Tenant Cleo Sample (T-01) |  | 1,200.00 |
| **Total** | | **1,200.00** | **1,200.00** |

*J2 · 3 Feb · rule `allocation.rent` · source payment_allocation AL-S1-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `tenant_ledger` | Tenant Cleo Sample (T-01) | 1,200.00 |  |
| `landlord_ledger` | Landlord Ada Fictus (L-01) |  | 1,200.00 |
| **Total** | | **1,200.00** | **1,200.00** |

*J3 · 3 Feb · rule `fee.management.collected` · source management_fee MF-S1-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Ada Fictus (L-01) | 132.00 |  |
| `agency_income` | Agency |  | 120.00 |
| `tax_payable` | TAX-S |  | 12.00 |
| **Total** | | **132.00** | **132.00** |

*J4 · 5 Feb · rule `transfer.fees_to_operating` · source finance_transaction FT-S1-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `operating_bank` | OB-1 operating account | 132.00 |  |
| `client_bank` | CB-1 client account |  | 132.00 |
| **Total** | | **132.00** | **132.00** |

Prepared by m1 (accounts preparer); approved by m2 (finance approver).

**Expected ending balances**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 1,068.00 Dr |
| `operating_bank` | OB-1 operating account | XTS | 132.00 Dr |
| `landlord_ledger` | Landlord Ada Fictus (L-01) | XTS | 1,068.00 Cr |
| `tenant_ledger` | Tenant Cleo Sample (T-01) | XTS | 0.00 |
| `agency_income` | Agency | XTS | 120.00 Cr |
| `tax_payable` | TAX-S | XTS | 12.00 Cr |

**Approval steps**

- Receipt and allocation: recorded by the member handling receipts (L3 permissions); posting rules run in the same transaction.
- Fee: no approval; the rule applies the agreement terms in force (P9-D4).
- Transfer to operating: prepared by M1, approved by M2 with `finance.post` (P90-D4, approved).

**Reconciliation expectations**

- CB-1 bank statement for February: +1,200.00 (3 Feb), −132.00 (5 Feb); closing 1,068.00.
- Cash book (CB-1 ledger) 1,068.00 = sum of client ledgers 1,068.00 (Ada).
- OB-1 statement shows +132.00 matched to J4.

*Cash book against client ledgers at the end (computed):*

| Account group | Cash book | Sum of client ledgers | Difference |
|---|---:|---:|---:|
| Client account(s), XTS | 1,068.00 | 1,068.00 | 0.00 |

Client ledgers here are landlord, tenant and suspense balances, plus supplier balances for invoices charged to landlords; deposit ledgers for deposit accounts. A difference must be explained in the scenario; the bank statement side is stated in the reconciliation expectations above.

**Financial integrity**

| Requirement | How this scenario shows it |
|---|---|
| Balanced entries | Every journal above balances (checked by the generator; the database refuses an unbalanced posting, FC-1) |
| Client-money separation | Client money stays in client or deposit accounts; any movement to or from the operating account carries a second approval (P90-D4, approved) |
| No cross-client use | No landlord or deposit ledger goes below zero (FC-6); each posting debits only the party it concerns |
| Payout reservations | No payout in this scenario |
| Immutable posted records | Postings are only added; none is edited or deleted (FC-3) |
| Controlled reversals | No reversal in this scenario |
| Separation of duties | Approvals listed above; no member approves their own entry (FC-8) |
| Currency consistency | Every line is in the posting's currency and every bank line in its account's currency (FC-11) |
| Auditability | Each journal names its rule and source record; status changes write audit events in the same transaction (FC-14, P9-D20) |

**Relevant financial risks**

- Fee taken before the money is moved: until J4, CB-1 holds 132.00 of agency money (difference between cash book and client ledgers). The transfer frequency is a control question.
- Rent charge not on the journal under option A: arrears are reported from charges, not from the journal (PR-06).

**Questions for the accountant**

- Q-02 (rent charges on the journal or not).
- Q-08 (how soon earned fees must leave the client account).
- Q-07 (fee recognised on allocation).

---

## S2. Partial rent payment

| | |
|---|---|
| Status | Balanced under the proposed design. Fee on part-payment is for G5 (A4) |
| Covers | Rules PR-01, PR-04, PR-11, PR-14 |
| Purpose | Show a part-payment, a fee only on what was collected, and the balance left owing outside the journal |

**Starting balances (synthetic test data)**

All balances zero.

**Business events**

1. 1 Mar: rent charge 1,200.00 (lease LSE-S2, Ada, tenant Cleo); not posted (PR-06 option A).
2. 4 Mar: Cleo pays 700.00 by bank transfer, cleared.
3. 4 Mar: 700.00 allocated to the March charge; 500.00 remains owing on the charge (computed by the L3 arrears function, not a ledger balance).
4. 4 Mar: fee 10% of collected = 70.00, tax 7.00.
5. 6 Mar: fee and tax moved to OB-1.

**Expected journal entries**

*J1 · 4 Mar · rule `receipt.cleared` · source payment RC-S2-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `client_bank` | CB-1 client account | 700.00 |  |
| `tenant_ledger` | Tenant Cleo Sample (T-01) |  | 700.00 |
| **Total** | | **700.00** | **700.00** |

*J2 · 4 Mar · rule `allocation.rent` · source payment_allocation AL-S2-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `tenant_ledger` | Tenant Cleo Sample (T-01) | 700.00 |  |
| `landlord_ledger` | Landlord Ada Fictus (L-01) |  | 700.00 |
| **Total** | | **700.00** | **700.00** |

*J3 · 4 Mar · rule `fee.management.collected` · source management_fee MF-S2-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Ada Fictus (L-01) | 77.00 |  |
| `agency_income` | Agency |  | 70.00 |
| `tax_payable` | TAX-S |  | 7.00 |
| **Total** | | **77.00** | **77.00** |

*J4 · 6 Mar · rule `transfer.fees_to_operating` · source finance_transaction FT-S2-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `operating_bank` | OB-1 operating account | 77.00 |  |
| `client_bank` | CB-1 client account |  | 77.00 |
| **Total** | | **77.00** | **77.00** |

Prepared by m1 (accounts preparer); approved by m2 (finance approver).

**Expected ending balances**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 623.00 Dr |
| `operating_bank` | OB-1 operating account | XTS | 77.00 Dr |
| `landlord_ledger` | Landlord Ada Fictus (L-01) | XTS | 623.00 Cr |
| `tenant_ledger` | Tenant Cleo Sample (T-01) | XTS | 0.00 |
| `agency_income` | Agency | XTS | 70.00 Cr |
| `tax_payable` | TAX-S | XTS | 7.00 Cr |

**Approval steps**

- Transfer to operating: M1 prepares, M2 approves (P90-D4).

**Reconciliation expectations**

- CB-1 statement: +700.00, −77.00; cash book 623.00 = client ledgers 623.00.
- The 500.00 still owed does not appear in any reconciliation under option A; it appears on the arrears report and the tenant's computed ledger (Phase 7).

*Cash book against client ledgers at the end (computed):*

| Account group | Cash book | Sum of client ledgers | Difference |
|---|---:|---:|---:|
| Client account(s), XTS | 623.00 | 623.00 | 0.00 |

Client ledgers here are landlord, tenant and suspense balances, plus supplier balances for invoices charged to landlords; deposit ledgers for deposit accounts. A difference must be explained in the scenario; the bank statement side is stated in the reconciliation expectations above.

**Financial integrity**

| Requirement | How this scenario shows it |
|---|---|
| Balanced entries | Every journal above balances (checked by the generator; the database refuses an unbalanced posting, FC-1) |
| Client-money separation | Client money stays in client or deposit accounts; any movement to or from the operating account carries a second approval (P90-D4, approved) |
| No cross-client use | No landlord or deposit ledger goes below zero (FC-6); each posting debits only the party it concerns |
| Payout reservations | No payout in this scenario |
| Immutable posted records | Postings are only added; none is edited or deleted (FC-3) |
| Controlled reversals | No reversal in this scenario |
| Separation of duties | Approvals listed above; no member approves their own entry (FC-8) |
| Currency consistency | Every line is in the posting's currency and every bank line in its account's currency (FC-11) |
| Auditability | Each journal names its rule and source record; status changes write audit events in the same transaction (FC-14, P9-D20) |

**Relevant financial risks**

- Under option A the journal cannot show what tenants owe; landlords see arrears from the operational ledger. If the accountant requires receivables on the journal, PR-06 option B and new accounts are needed.

**Questions for the accountant**

- Q-02 (tenant receivables on the journal).
- Q-07 (fee only on collected amounts for this basis).

---

## S3. Late payment and arrears

| | |
|---|---|
| Status | Balanced under the proposed design. Late-payment charges are not in the design (gap, Q-11) |
| Covers | Rules PR-01, PR-04, PR-11, PR-14 |
| Purpose | Show two months unpaid, a cheque held until it clears, oldest-first allocation, and arrears afterwards |

**Starting balances (synthetic test data)**

All balances zero.

**Business events**

1. 1 Apr and 1 May: rent charges 1,000.00 each (lease LSE-S3, Bram's property, tenant Dev); not posted.
2. 20 May: Dev hands over a cheque for 1,500.00. Recorded as a pending payment: **no posting** (only cleared money enters the journal, P9-D6; allocation of a pending payment is refused, Phase 2 §9.2).
3. 22 May: the cheque clears.
4. 22 May: allocated oldest first: 1,000.00 to April, 500.00 to May.
5. 22 May: fee basis percent of collected, 8%: 120.00; tax 12.00.
6. 24 May: fee and tax moved to OB-1.
7. 31 May: arrears report shows 500.00 owing on the May charge (0 to 30 days).

**Expected journal entries**

*J1 · 22 May · rule `receipt.cleared` · source payment RC-S3-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `client_bank` | CB-1 client account | 1,500.00 |  |
| `tenant_ledger` | Tenant Dev Placeholder (T-02) |  | 1,500.00 |
| **Total** | | **1,500.00** | **1,500.00** |

*J2 · 22 May · rule `allocation.rent` · source payment_allocation AL-S3-1 (April) · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `tenant_ledger` | Tenant Dev Placeholder (T-02) | 1,000.00 |  |
| `landlord_ledger` | Landlord Bram Testor (L-02) |  | 1,000.00 |
| **Total** | | **1,000.00** | **1,000.00** |

*J3 · 22 May · rule `allocation.rent` · source payment_allocation AL-S3-2 (May) · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `tenant_ledger` | Tenant Dev Placeholder (T-02) | 500.00 |  |
| `landlord_ledger` | Landlord Bram Testor (L-02) |  | 500.00 |
| **Total** | | **500.00** | **500.00** |

*J4 · 22 May · rule `fee.management.collected` · source management_fee MF-S3-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Bram Testor (L-02) | 132.00 |  |
| `agency_income` | Agency |  | 120.00 |
| `tax_payable` | TAX-S |  | 12.00 |
| **Total** | | **132.00** | **132.00** |

*J5 · 24 May · rule `transfer.fees_to_operating` · source finance_transaction FT-S3-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `operating_bank` | OB-1 operating account | 132.00 |  |
| `client_bank` | CB-1 client account |  | 132.00 |
| **Total** | | **132.00** | **132.00** |

Prepared by m1 (accounts preparer); approved by m2 (finance approver).

**Expected ending balances**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 1,368.00 Dr |
| `operating_bank` | OB-1 operating account | XTS | 132.00 Dr |
| `landlord_ledger` | Landlord Bram Testor (L-02) | XTS | 1,368.00 Cr |
| `tenant_ledger` | Tenant Dev Placeholder (T-02) | XTS | 0.00 |
| `agency_income` | Agency | XTS | 120.00 Cr |
| `tax_payable` | TAX-S | XTS | 12.00 Cr |

**Approval steps**

- Transfer to operating: M1 prepares, M2 approves (P90-D4).

**Reconciliation expectations**

- CB-1 statement shows the cheque credited on 22 May (value date), not 20 May; the journal follows the clearance date.
- Cash book 1,368.00 = client ledgers 1,368.00.

*Cash book against client ledgers at the end (computed):*

| Account group | Cash book | Sum of client ledgers | Difference |
|---|---:|---:|---:|
| Client account(s), XTS | 1,368.00 | 1,368.00 | 0.00 |

Client ledgers here are landlord, tenant and suspense balances, plus supplier balances for invoices charged to landlords; deposit ledgers for deposit accounts. A difference must be explained in the scenario; the bank statement side is stated in the reconciliation expectations above.

**Financial integrity**

| Requirement | How this scenario shows it |
|---|---|
| Balanced entries | Every journal above balances (checked by the generator; the database refuses an unbalanced posting, FC-1) |
| Client-money separation | Client money stays in client or deposit accounts; any movement to or from the operating account carries a second approval (P90-D4, approved) |
| No cross-client use | No landlord or deposit ledger goes below zero (FC-6); each posting debits only the party it concerns |
| Payout reservations | No payout in this scenario |
| Immutable posted records | Postings are only added; none is edited or deleted (FC-3) |
| Controlled reversals | No reversal in this scenario |
| Separation of duties | Approvals listed above; no member approves their own entry (FC-8) |
| Currency consistency | Every line is in the posting's currency and every bank line in its account's currency (FC-11) |
| Auditability | Each journal names its rule and source record; status changes write audit events in the same transaction (FC-14, P9-D20) |

**Relevant financial risks**

- A landlord could ask to be paid when the cheque is handed over; available funds exclude pending cheques (FC-7), so a payout request before 22 May is refused.
- Arrears depend on the operational allocation order (oldest first); the journal does not hold them under option A.

**Questions for the accountant**

- Q-02.
- Q-11 (late-payment charges or interest: whether EstatePro should post them and to whom they belong).

---

## S4. Returned (bounced) payment after the landlord was paid

| | |
|---|---|
| Status | **Pending G5 Review** (P90-D5: landlord debt or agency loss; treatment of the fee already taken) |
| Covers | Scope §6 item 4. Rules PR-01, PR-04, PR-11, PR-14, PR-18, PR-07, PR-24 |
| Purpose | Show the recovery path the database already enforces: reversals that take the landlord below zero only with a second member's agency-advance approval, and agency money put into the client account first |

**Starting balances (synthetic test data)**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `operating_bank` | OB-1 operating account | XTS | 5,000.00 Dr |

**Business events**

1. 2 Jun: Dev's cheque for 900.00 clears; allocated to June rent on Bram's property; fee 10% = 90.00 + tax 9.00; fee moved to OB-1.
2. 10 Jun: payout of 801.00 to Bram (requested M1, approved M2, file generated and submitted M3, paid confirmed by M4 on bank evidence).
3. 12 Jun: the bank returns the cheque unpaid: CB-1 statement −900.00. CB-1 would be overdrawn in the ledger if the receipt were reversed now, and the database refuses that (FC-6).
4. 12 Jun: the agency puts 900.00 of its own money into CB-1 (second approval).
5. 12 Jun: the allocation is reversed (mirror posting, `finance.reverse`, reason). Bram's ledger goes to −900.00; the database accepts this only with an agency advance approved by a second member (`advance_approved_by`, P90-D5).
6. 12 Jun: the receipt is reversed (mirror posting).
7. Option A leaves the fee in place; option B (below) also reverses it.

**Expected journal entries**

*J1 · 2 Jun · rule `receipt.cleared` · source payment RC-S4-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `client_bank` | CB-1 client account | 900.00 |  |
| `tenant_ledger` | Tenant Dev Placeholder (T-02) |  | 900.00 |
| **Total** | | **900.00** | **900.00** |

*J2 · 2 Jun · rule `allocation.rent` · source payment_allocation AL-S4-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `tenant_ledger` | Tenant Dev Placeholder (T-02) | 900.00 |  |
| `landlord_ledger` | Landlord Bram Testor (L-02) |  | 900.00 |
| **Total** | | **900.00** | **900.00** |

*J3 · 2 Jun · rule `fee.management.collected` · source management_fee MF-S4-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Bram Testor (L-02) | 99.00 |  |
| `agency_income` | Agency |  | 90.00 |
| `tax_payable` | TAX-S |  | 9.00 |
| **Total** | | **99.00** | **99.00** |

*J4 · 3 Jun · rule `transfer.fees_to_operating` · source finance_transaction FT-S4-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `operating_bank` | OB-1 operating account | 99.00 |  |
| `client_bank` | CB-1 client account |  | 99.00 |
| **Total** | | **99.00** | **99.00** |

Prepared by m1 (accounts preparer); approved by m2 (finance approver).

*J5 · 10 Jun · rule `payout.landlord.paid` · source payout PO-S4-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Bram Testor (L-02) | 801.00 |  |
| `client_bank` | CB-1 client account |  | 801.00 |
| **Total** | | **801.00** | **801.00** |

*J6 · 12 Jun · rule `transfer.operating_to_client` · source finance_transaction FT-S4-2 · XTS* · agency money into the client account

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `client_bank` | CB-1 client account | 900.00 |  |
| `operating_bank` | OB-1 operating account |  | 900.00 |
| **Total** | | **900.00** | **900.00** |

Prepared by m1 (accounts preparer); approved by m2 (finance approver).

*J7 · 12 Jun · rule `reversal` · source reversal of J2 · XTS* · mirror of J2

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Bram Testor (L-02) | 900.00 |  |
| `tenant_ledger` | Tenant Dev Placeholder (T-02) |  | 900.00 |
| **Total** | | **900.00** | **900.00** |

Prepared by m2 (finance approver); agency advance approved by m4 (company owner).

*J8 · 12 Jun · rule `reversal` · source reversal of J1 · XTS* · mirror of J1

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `tenant_ledger` | Tenant Dev Placeholder (T-02) | 900.00 |  |
| `client_bank` | CB-1 client account |  | 900.00 |
| **Total** | | **900.00** | **900.00** |

Prepared by m2 (finance approver).

**Notes and alternative treatments (not applied to the balances below)**

- **Option A (shown above):** Bram owes the agency 900.00, shown as a debit balance on his client ledger; recovered from his next rents. Fee stands.
- **Option B:** as A, and the fee is reversed (Bram then owes 801.00). Journal below.
- **Option C:** the agency writes off the loss (agency expense). Needs an expense account that is not in the chart.
- Under every option the cheque can be re-presented: a new receipt is a new posting; the reversed one stays visible (FC-2 allows a new posting for a source whose posting was reversed).

*Option B: the fee is reversed as well, because the rent was never collected; the agency would also return 99.00 to CB-1 (second approval)* · 12 Jun · XTS

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `agency_income` | Agency | 90.00 |  |
| `tax_payable` | TAX-S | 9.00 |  |
| `landlord_ledger` | Landlord Bram Testor (L-02) |  | 99.00 |

**Attempts the database refuses (existing P9-0 controls)**

- Reversing the receipt before the agency funds CB-1: refused, CB-1 would be overdrawn in the ledger.
- Reversing the allocation without `advance_approved_by`, or with the preparer as approver: refused (FC-6, FC-8).
- Editing or deleting J1 or J2 instead of reversing: refused (FC-3).

**Expected ending balances**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 0.00 |
| `operating_bank` | OB-1 operating account | XTS | 4,199.00 Dr |
| `landlord_ledger` | Landlord Bram Testor (L-02) | XTS | 900.00 Dr |
| `tenant_ledger` | Tenant Dev Placeholder (T-02) | XTS | 0.00 |
| `agency_income` | Agency | XTS | 90.00 Cr |
| `tax_payable` | TAX-S | XTS | 9.00 Cr |

**Approval steps**

- Payout (J5): request M1; approve M2; payment file and submission M3; paid confirmed by M4 on bank evidence (W9-D8, provisional; actor records are gap W9-S3).
- Agency funding (J6): M1 prepares, M2 approves (P90-D4).
- Reversals (J7, J8): M2 with `finance.reverse` and a reason; agency advance on J7 approved by M4 (`payout.approve`, company-wide; not the preparer).

**Reconciliation expectations**

- CB-1 statement: +900.00 (2 Jun), −99.00, −801.00, −900.00 returned cheque (12 Jun), +900.00 agency funding: closing 0.00.
- Cash book 0.00. Sum of client ledgers −900.00: the difference of 900.00 is the agency's money funding Bram's debit balance. The reconciliation must show it as an explained item, never as zero (FC-18).
- OB-1: −900.00 matched to J6.

*Cash book against client ledgers at the end (computed):*

| Account group | Cash book | Sum of client ledgers | Difference |
|---|---:|---:|---:|
| Client account(s), XTS | 0.00 | -900.00 | 900.00 |

Client ledgers here are landlord, tenant and suspense balances, plus supplier balances for invoices charged to landlords; deposit ledgers for deposit accounts. A difference must be explained in the scenario; the bank statement side is stated in the reconciliation expectations above.

**Financial integrity**

| Requirement | How this scenario shows it |
|---|---|
| Balanced entries | Every journal above balances (checked by the generator; the database refuses an unbalanced posting, FC-1) |
| Client-money separation | Client money stays in client or deposit accounts; any movement to or from the operating account carries a second approval (P90-D4, approved) |
| No cross-client use | Bram's ledger goes below zero only with a second member's agency advance (J7); the deficit is funded by agency money (J6), never by another client's money |
| Payout reservations | J5 was within available funds when paid; after the return, Bram's available funds are −900.00 and every further payout to him is refused until rents cover it (FC-7, FC-21) |
| Immutable posted records | Postings are only added; none is edited or deleted (FC-3) |
| Controlled reversals | J7 and J8 are mirror postings with `finance.reverse`, a reason and the originals kept and marked reversed (FC-4) |
| Separation of duties | Approvals listed above; no member approves their own entry (FC-8) |
| Currency consistency | Every line is in the posting's currency and every bank line in its account's currency (FC-11) |
| Auditability | Each journal names its rule and source record; status changes write audit events in the same transaction (FC-14, P9-D20) |

**Relevant financial risks**

- Client money shortfall between the bank's debit and the agency funding: the reconciliation for that day shows it.
- Recovery from the landlord may fail; then the agency bears the loss (option C).

**Questions for the accountant**

- Q-14 (returned payment after payout: landlord debt or agency loss).
- Q-15 (reverse the fee on a returned payment?).
- Q-16 (is a debit client ledger funded by agency money acceptable, and how it is shown on the landlord statement).
- Q-12 (bank charges for returned cheques).

---

## S5. Deposit received and refunded in full

| | |
|---|---|
| Status | Balanced under the proposed design. Deposit-protection law is out of scope (#23) |
| Covers | Rules PR-08, PR-10, PR-19 |
| Purpose | Show a deposit held in the deposit account and refunded to the tenant through an approved payout |

**Starting balances (synthetic test data)**

All balances zero.

**Business events**

1. 1 Jan: Cleo pays a deposit of 2,000.00 into DB-1 for lease LSE-S5.
2. 15 Dec: the lease ends; inspection shows no deductions; the full refund is agreed.
3. 16 Dec: refund payout requested by M1, approved by M2 (payee account verified, FC-20); payment file and submission M3.
4. 17 Dec: paid confirmed by M4 on the bank's confirmation and the DB-1 statement line.

**Expected journal entries**

*J1 · 1 Jan · rule `deposit.received` · source deposit DP-S5-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `deposit_bank` | DB-1 deposit account | 2,000.00 |  |
| `deposit_ledger` | Tenant Cleo Sample (T-01) |  | 2,000.00 |
| **Total** | | **2,000.00** | **2,000.00** |

*J2 · 17 Dec · rule `payout.tenant_refund.paid` · source payout PO-S5-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `deposit_ledger` | Tenant Cleo Sample (T-01) | 2,000.00 |  |
| `deposit_bank` | DB-1 deposit account |  | 2,000.00 |
| **Total** | | **2,000.00** | **2,000.00** |

**Expected ending balances**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `deposit_bank` | DB-1 deposit account | XTS | 0.00 |
| `deposit_ledger` | Tenant Cleo Sample (T-01) | XTS | 0.00 |

**Approval steps**

- Refund payout: request M1; approve M2; file and submission M3; paid M4 (W9-D8, provisional).

**Reconciliation expectations**

- DB-1 statement: +2,000.00 (1 Jan), −2,000.00 (17 Dec); deposit ledgers equal the DB-1 cash book every month in between.

**Financial integrity**

| Requirement | How this scenario shows it |
|---|---|
| Balanced entries | Every journal above balances (checked by the generator; the database refuses an unbalanced posting, FC-1) |
| Client-money separation | Client money stays in client or deposit accounts; any movement to or from the operating account carries a second approval (P90-D4, approved) |
| No cross-client use | No landlord or deposit ledger goes below zero (FC-6); each posting debits only the party it concerns |
| Payout reservations | Refund limited to what is held for the tenant (`app.tenant_refundable_funds`) |
| Immutable posted records | Postings are only added; none is edited or deleted (FC-3) |
| Controlled reversals | No reversal in this scenario |
| Separation of duties | Approvals listed above; no member approves their own entry (FC-8) |
| Currency consistency | Every line is in the posting's currency and every bank line in its account's currency (FC-11) |
| Auditability | Each journal names its rule and source record; status changes write audit events in the same transaction (FC-14, P9-D20) |

**Relevant financial risks**

- Markets where a deposit must be lodged with a protection scheme: the money would not be in DB-1 at all (#23).

**Questions for the accountant**

- Q-17 (deposit ledger per tenant or per lease).

---

## S6. Deposit deductions, one disputed

| | |
|---|---|
| Status | Balanced under the proposed design; fee on deductions and dispute holding are for G5 |
| Covers | Scope §6 item 3. Rules PR-09, PR-10 |
| Purpose | Show agreed deductions moved to the landlord, the disputed part kept, and the rest refunded |

**Starting balances (synthetic test data)**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `deposit_bank` | DB-1 deposit account | XTS | 2,000.00 Dr |
| `deposit_ledger` | Tenant Cleo Sample (T-01) | XTS | 2,000.00 Cr |

**Business events**

1. 10 Dec: end-of-tenancy inspection. Deductions proposed: cleaning 350.00 (agreed by Cleo), damage 200.00 (disputed).
2. 12 Dec: the agreed 350.00 is released to Ada: deposit ledger to landlord ledger, and the money moves from DB-1 to CB-1 in the same posting.
3. 14 Dec: undisputed balance refunded to Cleo: 2,000.00 − 350.00 − 200.00 = 1,450.00.
4. The disputed 200.00 stays on Cleo's deposit ledger until agreed or adjudicated.

**Expected journal entries**

*J1 · 12 Dec · rule `deposit.deduction` · source deposit_deduction DD-S6-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `deposit_ledger` | Tenant Cleo Sample (T-01) | 350.00 |  |
| `landlord_ledger` | Landlord Ada Fictus (L-01) |  | 350.00 |
| `client_bank` | CB-1 client account | 350.00 |  |
| `deposit_bank` | DB-1 deposit account |  | 350.00 |
| **Total** | | **700.00** | **700.00** |

*J2 · 14 Dec · rule `payout.tenant_refund.paid` · source payout PO-S6-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `deposit_ledger` | Tenant Cleo Sample (T-01) | 1,450.00 |  |
| `deposit_bank` | DB-1 deposit account |  | 1,450.00 |
| **Total** | | **1,450.00** | **1,450.00** |

**Expected ending balances**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 350.00 Dr |
| `deposit_bank` | DB-1 deposit account | XTS | 200.00 Dr |
| `landlord_ledger` | Landlord Ada Fictus (L-01) | XTS | 350.00 Cr |
| `deposit_ledger` | Tenant Cleo Sample (T-01) | XTS | 200.00 Cr |

**Approval steps**

- Deduction: agreed status recorded on the deduction (L4); the rule posts it.
- Refund: request M1; approve M2; file and submission M3; paid M4.

**Reconciliation expectations**

- DB-1: −350.00 (transfer to CB-1), −1,450.00 refund; closing 200.00 = Cleo's deposit ledger.
- CB-1: +350.00 transfer; cash book 350.00 = Ada's ledger.
- Both sides of the DB-1 → CB-1 transfer are matched to J1.

*Cash book against client ledgers at the end (computed):*

| Account group | Cash book | Sum of client ledgers | Difference |
|---|---:|---:|---:|
| Client account(s), XTS | 350.00 | 350.00 | 0.00 |
| Deposit account(s), XTS | 200.00 | 200.00 | 0.00 |

Client ledgers here are landlord, tenant and suspense balances, plus supplier balances for invoices charged to landlords; deposit ledgers for deposit accounts. A difference must be explained in the scenario; the bank statement side is stated in the reconciliation expectations above.

**Financial integrity**

| Requirement | How this scenario shows it |
|---|---|
| Balanced entries | Every journal above balances (checked by the generator; the database refuses an unbalanced posting, FC-1) |
| Client-money separation | The deduction moves between two client-side accounts (deposit and client); no operating account is involved, so no second approval is needed under P90-D4 |
| No cross-client use | No landlord or deposit ledger goes below zero (FC-6); each posting debits only the party it concerns |
| Payout reservations | Each payout is within the payee's available funds at request, approval and payment, checked by the database with a per-ledger lock (FC-7, FC-21) |
| Immutable posted records | Postings are only added; none is edited or deleted (FC-3) |
| Controlled reversals | No reversal in this scenario |
| Separation of duties | Approvals listed above; no member approves their own entry (FC-8) |
| Currency consistency | Every line is in the posting's currency and every bank line in its account's currency (FC-11) |
| Auditability | Each journal names its rule and source record; status changes write audit events in the same transaction (FC-14, P9-D20) |

**Relevant financial risks**

- If the bank transfer from DB-1 to CB-1 is made on a different day from J1, CB-1 and DB-1 each show a timing difference until it arrives.

**Questions for the accountant**

- Q-18 (one posting moving both ledger and bank, or two postings).
- Q-19 (management fee on deposit deductions).
- Q-17.

---

## S7. Supplier invoice approval and payment

| | |
|---|---|
| Status | Balanced under the proposed design. Posting at approval (not only at payment) is for G5 |
| Covers | Rules PR-15, PR-17 |
| Purpose | Show an invoice entered by one member, approved by another, a payout under the separated payment steps, and the posting only once paid |

**Starting balances (synthetic test data)**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 1,500.00 Dr |
| `landlord_ledger` | Landlord Ada Fictus (L-01) | XTS | 1,500.00 Cr |

**Business events**

1. 8 Jul: Fixit Repairs Synthetic invoices 400.00 + supplier tax 40.00 = 440.00 for a repair at Ada's property; chargeable to the landlord. Entered by M1 from the closed work order.
2. The agreement's expense approval limit is 500.00, so the landlord's approval is not needed (FC-9).
3. 9 Jul: M2 approves the invoice. Ada's funds (1,500.00, nothing committed) cover it (FC-26).
4. 10 Jul: supplier payout requested by M1, approved by M2; payment file generated and submitted by M3.
5. 11 Jul: M4 confirms paid on the bank's confirmation reference and the imported CB-1 line.

**Expected journal entries**

*J1 · 9 Jul · rule `supplier_invoice.approved.landlord` · source supplier_invoice SI-S7-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Ada Fictus (L-01) | 440.00 |  |
| `supplier_ledger` | Fixit Repairs Synthetic (landlord-charged) |  | 440.00 |
| **Total** | | **440.00** | **440.00** |

*J2 · 11 Jul · rule `payout.supplier.paid` · source payout PO-S7-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `supplier_ledger` | Fixit Repairs Synthetic (landlord-charged) | 440.00 |  |
| `client_bank` | CB-1 client account |  | 440.00 |
| **Total** | | **440.00** | **440.00** |

**Expected ending balances**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 1,060.00 Dr |
| `landlord_ledger` | Landlord Ada Fictus (L-01) | XTS | 1,060.00 Cr |
| `supplier_ledger` | Fixit Repairs Synthetic (landlord-charged) | XTS | 0.00 |

**Approval steps**

- Invoice: entered M1, approved M2 (entrant cannot approve, FC-8/FC-24).
- Payout: request M1; approve M2; payment file and submission M3; paid M4 on bank evidence (C1). Under W9-D8 (provisional) the requester cannot approve, generate the file or record submission, and whoever did any of those cannot confirm paid. The actor records for file and submission do not exist yet (W9-S3, F3).

**Reconciliation expectations**

- CB-1: −440.00 on 11 Jul matched to J2. Cash book 1,060.00 = client ledgers 1,060.00 (between J1 and J2 the supplier balance of 440.00 is part of the client side).

*Cash book against client ledgers at the end (computed):*

| Account group | Cash book | Sum of client ledgers | Difference |
|---|---:|---:|---:|
| Client account(s), XTS | 1,060.00 | 1,060.00 | 0.00 |

Client ledgers here are landlord, tenant and suspense balances, plus supplier balances for invoices charged to landlords; deposit ledgers for deposit accounts. A difference must be explained in the scenario; the bank statement side is stated in the reconciliation expectations above.

**Financial integrity**

| Requirement | How this scenario shows it |
|---|---|
| Balanced entries | Every journal above balances (checked by the generator; the database refuses an unbalanced posting, FC-1) |
| Client-money separation | Client money stays in client or deposit accounts; any movement to or from the operating account carries a second approval (P90-D4, approved) |
| No cross-client use | No landlord or deposit ledger goes below zero (FC-6); each posting debits only the party it concerns |
| Payout reservations | Between approval and payment the invoice is a committed obligation and reduces Ada's available funds (FC-21) |
| Immutable posted records | Postings are only added; none is edited or deleted (FC-3) |
| Controlled reversals | No reversal in this scenario |
| Separation of duties | Four people for one supplier payment; the database already enforces entrant ≠ approver and requester ≠ approver (FC-8) |
| Currency consistency | Every line is in the posting's currency and every bank line in its account's currency (FC-11) |
| Auditability | Each journal names its rule and source record; status changes write audit events in the same transaction (FC-14, P9-D20) |

**Relevant financial risks**

- Supplier ledger mixes invoices paid from client money and from operating money (Q-03).

**Questions for the accountant**

- Q-03 (split the supplier ledger by client and agency).
- Q-20 (post at approval, or only at payment).
- Q-21 (supplier tax recoverability is outside EstatePro: tax shown as cost to the landlord).

---

## S8. Insufficient landlord funds for a repair

| | |
|---|---|
| Status | Balanced for the path shown. **Pending G5 Review** for the landlord top-up rule (no source record exists, Q-22) |
| Covers | Rules PR-15, PR-17, PR-27 |
| Purpose | Show the database refusing an invoice the landlord's funds do not cover, and the landlord sending money to cover it |

**Starting balances (synthetic test data)**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 400.00 Dr |
| `landlord_ledger` | Landlord Bram Testor (L-02) | XTS | 400.00 Cr |

**Business events**

1. 3 Aug: invoice 600.00 (no supplier tax) for Bram's property; the landlord's recorded approval exists (above his 500.00 limit).
2. 4 Aug: M2 tries to approve. The database refuses: Bram's funds less committed obligations (400.00) do not cover 600.00, short by 200.00 (FC-26).
3. Options: Bram sends money (shown); the agency advances (S9); or the repair waits.
4. 6 Aug: Bram transfers 200.00 into CB-1.
5. 6 Aug: M2 approves the invoice; 7 Aug paid (separated steps as S7).

**Expected journal entries**

*J1 · 6 Aug · rule `landlord.funds_received` · source finance_transaction FT-S8-1 ⚠ source not designed · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `client_bank` | CB-1 client account | 200.00 |  |
| `landlord_ledger` | Landlord Bram Testor (L-02) |  | 200.00 |
| **Total** | | **200.00** | **200.00** |

*J2 · 6 Aug · rule `supplier_invoice.approved.landlord` · source supplier_invoice SI-S8-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Bram Testor (L-02) | 600.00 |  |
| `supplier_ledger` | Fixit Repairs Synthetic (landlord-charged) |  | 600.00 |
| **Total** | | **600.00** | **600.00** |

*J3 · 7 Aug · rule `payout.supplier.paid` · source payout PO-S8-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `supplier_ledger` | Fixit Repairs Synthetic (landlord-charged) | 600.00 |  |
| `client_bank` | CB-1 client account |  | 600.00 |
| **Total** | | **600.00** | **600.00** |

**Attempts the database refuses (existing P9-0 controls)**

- Approving the 600.00 invoice on 4 Aug: refused with the shortfall (FC-26).
- Paying it from another landlord's funds: refused (a payout's posting debits only the landlord it pays for, 0048).

**Expected ending balances**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 0.00 |
| `landlord_ledger` | Landlord Bram Testor (L-02) | XTS | 0.00 |
| `supplier_ledger` | Fixit Repairs Synthetic (landlord-charged) | XTS | 0.00 |

**Approval steps**

- Invoice: entered M1, approved M2. Payout: M1, M2, M3, M4 as in S7.

**Reconciliation expectations**

- CB-1: +200.00 (6 Aug) matched to J1; −600.00 (7 Aug) matched to J3. Cash book 0.00 = client ledgers 0.00.

**Financial integrity**

| Requirement | How this scenario shows it |
|---|---|
| Balanced entries | Every journal above balances (checked by the generator; the database refuses an unbalanced posting, FC-1) |
| Client-money separation | Client money stays in client or deposit accounts; any movement to or from the operating account carries a second approval (P90-D4, approved) |
| No cross-client use | The shortfall is refused rather than met from another client's money |
| Payout reservations | Each payout is within the payee's available funds at request, approval and payment, checked by the database with a per-ledger lock (FC-7, FC-21) |
| Immutable posted records | Postings are only added; none is edited or deleted (FC-3) |
| Controlled reversals | No reversal in this scenario |
| Separation of duties | Approvals listed above; no member approves their own entry (FC-8) |
| Currency consistency | Every line is in the posting's currency and every bank line in its account's currency (FC-11) |
| Auditability | Each journal names its rule and source record; status changes write audit events in the same transaction (FC-14, P9-D20) |

**Relevant financial risks**

- Money received from a landlord has no operational source record today (`payments` are lease receipts). Without a designed source the posting could not be made idempotent (Q-22).

**Questions for the accountant**

- Q-22 (money received from landlords).
- Q-05 (agency advance path, see S9).

---

## S9. Agency-funded emergency repair

| | |
|---|---|
| Status | **Pending G5 Review** (P90-D16 agency advance: holding account, payment route, recovery) |
| Covers | Scope §6 item 2. Rules PR-15, PR-22, PR-23, PR-14, PR-04, PR-11 |
| Purpose | Show the advance the database already records on the invoice, one possible way to pay and recover it with existing accounts, and the alternatives |

**Starting balances (synthetic test data)**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 300.00 Dr |
| `landlord_ledger` | Landlord Bram Testor (L-02) | XTS | 300.00 Cr |
| `operating_bank` | OB-1 operating account | XTS | 5,000.00 Dr |

**Business events**

1. 14 Sep: burst pipe. Emergency invoice 900.00 + supplier tax 100.00 = 1,000.00, chargeable to Bram; his recorded approval exists.
2. Bram's funds are 300.00: short by 700.00.
3. 14 Sep: an agency advance of 700.00 is recorded on the invoice: reason, recovery obligation ('from the next rents'), beneficiary Bram, approved by M4. M4 holds `payout.approve` and is neither the entrant (M1) nor the invoice approver (M2) (0049).
4. 14 Sep: M2 approves the invoice. Bram's ledger goes to −700.00, accepted only because the posting carries the approved advance.
5. 15 Sep: option A: the agency moves 700.00 from OB-1 to CB-1 (second approval); the supplier is paid 1,000.00 from CB-1.
6. 3 Oct: Bram's tenant pays 1,200.00; allocated; fee 10% = 120.00 + 12.00.
7. 5 Oct: the agency takes back its 700.00 and the fee from CB-1 (second approval).

**Expected journal entries**

*J1 · 14 Sep · rule `supplier_invoice.approved.landlord` · source supplier_invoice SI-S9-1 · XTS* · carries the approved agency advance

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Bram Testor (L-02) | 1,000.00 |  |
| `supplier_ledger` | Fixit Repairs Synthetic (landlord-charged) |  | 1,000.00 |
| **Total** | | **1,000.00** | **1,000.00** |

Prepared by m2 (finance approver); agency advance approved by m4 (company owner).

*J2 · 15 Sep · rule `advance.fund_client_account` · source finance_transaction FT-S9-1 ⚠ rule pending G5 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `client_bank` | CB-1 client account | 700.00 |  |
| `operating_bank` | OB-1 operating account |  | 700.00 |
| **Total** | | **700.00** | **700.00** |

Prepared by m1 (accounts preparer); approved by m2 (finance approver).

*J3 · 15 Sep · rule `payout.supplier.paid` · source payout PO-S9-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `supplier_ledger` | Fixit Repairs Synthetic (landlord-charged) | 1,000.00 |  |
| `client_bank` | CB-1 client account |  | 1,000.00 |
| **Total** | | **1,000.00** | **1,000.00** |

*J4 · 3 Oct · rule `receipt.cleared` · source payment RC-S9-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `client_bank` | CB-1 client account | 1,200.00 |  |
| `tenant_ledger` | Tenant Dev Placeholder (T-02) |  | 1,200.00 |
| **Total** | | **1,200.00** | **1,200.00** |

*J5 · 3 Oct · rule `allocation.rent` · source payment_allocation AL-S9-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `tenant_ledger` | Tenant Dev Placeholder (T-02) | 1,200.00 |  |
| `landlord_ledger` | Landlord Bram Testor (L-02) |  | 1,200.00 |
| **Total** | | **1,200.00** | **1,200.00** |

*J6 · 3 Oct · rule `fee.management.collected` · source management_fee MF-S9-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Bram Testor (L-02) | 132.00 |  |
| `agency_income` | Agency |  | 120.00 |
| `tax_payable` | TAX-S |  | 12.00 |
| **Total** | | **132.00** | **132.00** |

*J7 · 5 Oct · rule `advance.recovery` · source finance_transaction FT-S9-2 ⚠ rule pending G5 · XTS* · 700.00 advance recovered and 132.00 fee

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `operating_bank` | OB-1 operating account | 832.00 |  |
| `client_bank` | CB-1 client account |  | 832.00 |
| **Total** | | **832.00** | **832.00** |

Prepared by m1 (accounts preparer); approved by m2 (finance approver).

**Notes and alternative treatments (not applied to the balances below)**

- **Option A (shown):** no new account. While the advance is outstanding, CB-1 holds 700.00 of agency money and Bram's ledger is −700.00; the reconciliation must show the agency funding as an explained item. Recovery is automatic as rents arrive, and the agency withdraws its money when Bram's ledger is back above zero.
- **Option B:** a dedicated agency asset account (for example 'advances to landlords') and a record of agency money held in the client account, so the advance is visible outside the client ledger. Not in the chart.
- **Option C:** the supplier is paid 300.00 from CB-1 and 700.00 directly from OB-1 (two payouts). The database today requires an invoice charged to a landlord to be paid from a client account, so this would need a design change.
- Open in every option: a cap or ageing limit on advances; whether the landlord's agreement must allow advances; how the advance appears on the statement.

**Expected ending balances**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 368.00 Dr |
| `operating_bank` | OB-1 operating account | XTS | 5,132.00 Dr |
| `landlord_ledger` | Landlord Bram Testor (L-02) | XTS | 368.00 Cr |
| `tenant_ledger` | Tenant Dev Placeholder (T-02) | XTS | 0.00 |
| `supplier_ledger` | Fixit Repairs Synthetic (landlord-charged) | XTS | 0.00 |
| `agency_income` | Agency | XTS | 120.00 Cr |
| `tax_payable` | TAX-S | XTS | 12.00 Cr |

**Approval steps**

- Advance: approved by M4 (`payout.approve` over the property's office; not entrant, not approver; 0049).
- Invoice: entered M1, approved M2. Agency funding and recovery: M1 prepares, M2 approves (P90-D4).
- Supplier payout: M1 request, M2 approve, M3 file and submission, M4 paid. Under W9-D8 M4 could not confirm paid if they also approved the payout; here M4 approved the advance, not the payout.

**Reconciliation expectations**

- 30 Sep, CB-1: cash book 0.00; client ledgers −700.00 (Bram); difference 700.00 = agency money funding the advance. Recorded in the reconciliation with its explanation and approval (FC-18).
- 31 Oct, CB-1: cash book 368.00 = client ledgers 368.00.

*Cash book against client ledgers at the end (computed):*

| Account group | Cash book | Sum of client ledgers | Difference |
|---|---:|---:|---:|
| Client account(s), XTS | 368.00 | 368.00 | 0.00 |

Client ledgers here are landlord, tenant and suspense balances, plus supplier balances for invoices charged to landlords; deposit ledgers for deposit accounts. A difference must be explained in the scenario; the bank statement side is stated in the reconciliation expectations above.

**Financial integrity**

| Requirement | How this scenario shows it |
|---|---|
| Balanced entries | Every journal above balances (checked by the generator; the database refuses an unbalanced posting, FC-1) |
| Client-money separation | Client money stays in client or deposit accounts; any movement to or from the operating account carries a second approval (P90-D4, approved) |
| No cross-client use | Bram's deficit is funded by agency money (J2), never by another landlord's balance; every later payout to Bram is refused until his ledger covers it |
| Payout reservations | While Bram is negative his available funds are negative; no landlord payout or client-money supplier payout for him passes (0049) |
| Immutable posted records | Postings are only added; none is edited or deleted (FC-3) |
| Controlled reversals | No reversal in this scenario |
| Separation of duties | Approvals listed above; no member approves their own entry (FC-8) |
| Currency consistency | Every line is in the posting's currency and every bank line in its account's currency (FC-11) |
| Auditability | Each journal names its rule and source record; status changes write audit events in the same transaction (FC-14, P9-D20) |

**Relevant financial risks**

- The advance may not be recovered (landlord leaves).
- Agency money sitting in a client account may be restricted in some markets (#23).

**Questions for the accountant**

- Q-05 (advance holding account and payment route).
- Q-06 (recovery order: does the advance rank before fees and payouts?).
- Q-16.

---

## S10. Management fees and taxes on each agreement basis

| | |
|---|---|
| Status | Balanced for bases (a), (b), (d). Basis (c) when funds are short: **Pending G5 Review** |
| Covers | Rules PR-11, PR-12, PR-14. P9-D4, P9-D13 |
| Purpose | Show when each fee basis arises, synthetic tax, per-line rounding half away from zero, and a fee the landlord's funds do not cover |

**Starting balances (synthetic test data)**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 1,000.00 Dr |
| `landlord_ledger` | Landlord Ada Fictus (L-01) | XTS | 1,000.00 Cr |

**Business events**

(a) 1 Jul, percent of rent **due** 7.5% (Ada): the fee arises on the 1,033.33 charge, whether or not paid. 1,033.33 × 7.5% = 77.499975 → **77.50**; tax 10% = 7.75 → **7.75** (each line rounded half away from zero, P9-D13).
(b) 2 Jul, one-off letting fee on lease activation (Ada): 600.00 + tax 60.00.
(c) 1 Jul, **fixed per period** 150.00 + tax 15.00 (Bram). Bram's ledger is 0.00; posting the fee would take it below zero and the database refuses it unless it carries an agency advance (FC-6, FC-21). P9-D4 says the fee is 'recorded as owed and taken when funds arrive', but no record or account holds a fee owed. Not posted here.
(d) 4 Jul: fees and tax for (a) and (b) moved to OB-1.

**Expected journal entries**

*J1 · 1 Jul · rule `fee.management.due` · source management_fee MF-S10-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Ada Fictus (L-01) | 85.25 |  |
| `agency_income` | Agency |  | 77.50 |
| `tax_payable` | TAX-S |  | 7.75 |
| **Total** | | **85.25** | **85.25** |

*J2 · 2 Jul · rule `fee.letting` · source management_fee MF-S10-2 (letting) · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Ada Fictus (L-01) | 660.00 |  |
| `agency_income` | Agency |  | 600.00 |
| `tax_payable` | TAX-S |  | 60.00 |
| **Total** | | **660.00** | **660.00** |

*J3 · 4 Jul · rule `transfer.fees_to_operating` · source finance_transaction FT-S10-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `operating_bank` | OB-1 operating account | 745.25 |  |
| `client_bank` | CB-1 client account |  | 745.25 |
| **Total** | | **745.25** | **745.25** |

Prepared by m1 (accounts preparer); approved by m2 (finance approver).

**Notes and alternative treatments (not applied to the balances below)**

- (c) **Option A (current proposal):** not posted; held as an owed fee and posted when funds arrive. Needs a record of fees owed (not designed).
- (c) Options B and C below.

*(c) Option B: posted with an agency advance; Bram's ledger −165.00 until rent arrives* · 1 Jul · XTS

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Bram Testor (L-02) | 165.00 |  |
| `agency_income` | Agency |  | 150.00 |
| `tax_payable` | TAX-S |  | 15.00 |

*(c) Option C: a fees-receivable account (agency asset, not in the chart); cleared against Bram's ledger when funds arrive* · 1 Jul · XTS

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `fees_receivable` ⚠ not in chart | Landlord Bram Testor (L-02) | 165.00 |  |
| `agency_income` | Agency |  | 150.00 |
| `tax_payable` | TAX-S |  | 15.00 |

**Expected ending balances**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 254.75 Dr |
| `operating_bank` | OB-1 operating account | XTS | 745.25 Dr |
| `landlord_ledger` | Landlord Ada Fictus (L-01) | XTS | 254.75 Cr |
| `agency_income` | Agency | XTS | 677.50 Cr |
| `tax_payable` | TAX-S | XTS | 67.75 Cr |

**Approval steps**

- Fees: no approval; terms come from the agreement version in force (L1). Transfer: M1 prepares, M2 approves.

**Reconciliation expectations**

- CB-1: −745.25 on 4 Jul matched to J3; cash book 254.75 = Ada's ledger 254.75.

*Cash book against client ledgers at the end (computed):*

| Account group | Cash book | Sum of client ledgers | Difference |
|---|---:|---:|---:|
| Client account(s), XTS | 254.75 | 254.75 | 0.00 |

Client ledgers here are landlord, tenant and suspense balances, plus supplier balances for invoices charged to landlords; deposit ledgers for deposit accounts. A difference must be explained in the scenario; the bank statement side is stated in the reconciliation expectations above.

**Financial integrity**

| Requirement | How this scenario shows it |
|---|---|
| Balanced entries | Every journal above balances (checked by the generator; the database refuses an unbalanced posting, FC-1) |
| Client-money separation | Client money stays in client or deposit accounts; any movement to or from the operating account carries a second approval (P90-D4, approved) |
| No cross-client use | No landlord or deposit ledger goes below zero (FC-6); each posting debits only the party it concerns |
| Payout reservations | No payout in this scenario |
| Immutable posted records | Postings are only added; none is edited or deleted (FC-3) |
| Controlled reversals | No reversal in this scenario |
| Separation of duties | Approvals listed above; no member approves their own entry (FC-8) |
| Currency consistency | Every line is in the posting's currency and every bank line in its account's currency (FC-11) |
| Auditability | Each journal names its rule and source record; status changes write audit events in the same transaction (FC-14, P9-D20) |

**Relevant financial risks**

- Basis (a) takes a fee from the landlord before the rent is collected; if the rent is never collected, whether the fee is reversed is undecided.
- Tax rates are synthetic; real rates and tax points need #23 (G4).

**Questions for the accountant**

- Q-07 (fee timing per basis).
- Q-09 (fees owed when funds are short).
- Q-10 (rounding per line half away from zero).
- Q-13 (tax point for fees on rent due).

---

## S11. Sale completed: agency fee, two agents' commissions, one clawback

| | |
|---|---|
| Status | **Pending G5 Review** (fee invoice in EstatePro or the accounting system, P9-D9 and W9-S1; commission expense account) |
| Covers | Scope §6 item 5. Rules PR-13, PR-20, PR-21 |
| Purpose | Show a sales fee paid to the agency, commissions payable once the fee is received, and a clawback |

**Starting balances (synthetic test data)**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `operating_bank` | OB-1 operating account | XTS | 5,000.00 Dr |

**Business events**

1. 30 Sep: sale of a synthetic property completes at 250,000.00. Agency fee 2% = 5,000.00 + tax 500.00, owed by the seller (Seller Gil Example, S-01).
2. 30 Sep: fee invoice issued (option A) or issued in the company's accounting system (option B). The fee invoice tables do not exist yet (W9-S1).
3. 10 Oct: the seller pays 5,500.00 into OB-1 (agency money; not client money).
4. 11 Oct: commissions created on completion from the plan in force: 20% of the net fee = 1,000.00, split Agent Eve 60% (600.00), Agent Finn 40% (400.00). Recorded by M1, approved by M2 (not the agents, not the recorder). Payable because the fee has been received (P9-D8).
5. 11 Oct: clawback of 150.00 on an earlier commission of Finn's (a letting that failed), recorded as a negative adjustment.
6. 31 Oct: commissions paid through payroll outside EstatePro: 600.00 and 250.00.

**Expected journal entries**

*J1 · 10 Oct · rule `fee.sales.received` · source payment of fee invoice FI-S11-1 (option B) · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `operating_bank` | OB-1 operating account | 5,500.00 |  |
| `agency_income` | Agency |  | 5,000.00 |
| `tax_payable` | TAX-S |  | 500.00 |
| **Total** | | **5,500.00** | **5,500.00** |

*J2 · 11 Oct · rule `commission.approved` · source commission CM-S11-1 (Eve) · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `commission_expense` ⚠ not in chart | Agent Eve (A-01) | 600.00 |  |
| `commission_payable` | Agent Eve (A-01) |  | 600.00 |
| **Total** | | **600.00** | **600.00** |

Prepared by m1 (accounts preparer); approved by m2 (finance approver).

*J3 · 11 Oct · rule `commission.approved` · source commission CM-S11-2 (Finn) · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `commission_expense` ⚠ not in chart | Agent Finn (A-02) | 400.00 |  |
| `commission_payable` | Agent Finn (A-02) |  | 400.00 |
| **Total** | | **400.00** | **400.00** |

Prepared by m1 (accounts preparer); approved by m2 (finance approver).

*J4 · 11 Oct · rule `commission.adjustment` · source commission CM-S11-3 (clawback) · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `commission_payable` | Agent Finn (A-02) | 150.00 |  |
| `commission_expense` ⚠ not in chart | Agent Finn (A-02) |  | 150.00 |
| **Total** | | **150.00** | **150.00** |

Prepared by m1 (accounts preparer); approved by m2 (finance approver).

*J5 · 31 Oct · rule `commission.paid` · source commission payments (payroll refs) · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `commission_payable` | Agent Eve (A-01) | 600.00 |  |
| `commission_payable` | Agent Finn (A-02) | 250.00 |  |
| `operating_bank` | OB-1 operating account |  | 850.00 |
| **Total** | | **850.00** | **850.00** |

**Notes and alternative treatments (not applied to the balances below)**

- **Fee, option A:** fee invoice and receivable in EstatePro (P9-D9); needs W9-S1 tables and a receivable account.
- **Fee, option B (shown):** invoice in the accounting system; EstatePro records the receipt only.
- **Commissions:** the chart has `commission_payable` but no expense account. Shown with a placeholder `commission_expense`. Alternative: EstatePro records commissions (the `commissions` table) but posts nothing, leaving commission cost to payroll and the accounting system.

*Option A, at invoice: receivable in EstatePro (account not in the chart); on 10 Oct Dr operating_bank / Cr fees_receivable 5,500.00* · 30 Sep · XTS

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `fees_receivable` ⚠ not in chart | Seller Gil Example (S-01) | 5,500.00 |  |
| `agency_income` | Agency |  | 5,000.00 |
| `tax_payable` | TAX-S |  | 500.00 |

**Expected ending balances**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `operating_bank` | OB-1 operating account | XTS | 9,650.00 Dr |
| `agency_income` | Agency | XTS | 5,000.00 Cr |
| `tax_payable` | TAX-S | XTS | 500.00 Cr |
| `commission_payable` | Agent Eve (A-01) | XTS | 0.00 |
| `commission_payable` | Agent Finn (A-02) | XTS | 0.00 |
| `commission_expense` ⚠ not in chart | Agent Eve (A-01) | XTS | 600.00 Dr |
| `commission_expense` ⚠ not in chart | Agent Finn (A-02) | XTS | 250.00 Dr |

**Approval steps**

- Commissions: recorded M1, approved M2; an agent cannot approve their own and the recorder cannot approve (FC-8, FC-24).
- Clawback: same approval as a commission (negative only as an adjustment, 0010).

**Reconciliation expectations**

- OB-1 is an operating account: reconciled for completeness, not part of the client-money three-way check (operating balances are not checked, P90-D11, provisional).

**Financial integrity**

| Requirement | How this scenario shows it |
|---|---|
| Balanced entries | Every journal above balances (checked by the generator; the database refuses an unbalanced posting, FC-1) |
| Client-money separation | The seller's fee is paid to the operating account; no client account is involved |
| No cross-client use | Not applicable: agency money only |
| Payout reservations | No payout in this scenario |
| Immutable posted records | Postings are only added; none is edited or deleted (FC-3) |
| Controlled reversals | No reversal in this scenario |
| Separation of duties | Approvals listed above; no member approves their own entry (FC-8) |
| Currency consistency | Every line is in the posting's currency and every bank line in its account's currency (FC-11) |
| Auditability | Each journal names its rule and source record; status changes write audit events in the same transaction (FC-14, P9-D20) |

**Relevant financial risks**

- Where a market requires sale deposits or proceeds to be held as client money, a different flow applies (#23).
- Commission paid before the fee is received: prevented by the 'payable once the fee is received' rule (P9-D8).

**Questions for the accountant**

- Q-04 (fee invoices in EstatePro or the accounting system).
- Q-23 (commission cost on the journal or not).
- Q-24 (clawback against unpaid versus paid commission).

---

## S12. Landlord statement and payout leaving the float

| | |
|---|---|
| Status | Balanced under the proposed design. Payment-confirmation evidence follows C1; actor records are gap W9-S3 |
| Covers | Scope §6 item 1 (rest). Rules PR-04, PR-11, PR-14, PR-15, PR-17, PR-18 |
| Purpose | Show a monthly statement, available funds after float and commitments, and a payout through separated steps |

**Starting balances (synthetic test data)**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 400.00 Dr |
| `landlord_ledger` | Landlord Ada Fictus (L-01) | XTS | 400.00 Cr |

**Business events**

1. Opening balance 1 Aug: 400.00 (closing of the issued July statement). Agreement float 250.00, payout monthly.
2. 5 Aug: rent 1,200.00 received and allocated; fee 120.00 + 12.00; fee moved to OB-1 on 6 Aug.
3. 12 Aug: supplier invoice 200.00 (no tax) approved; paid 20 Aug.
4. 1 Sep: August statement issued by M2 (`statement.issue`): opening 400.00, income 1,200.00, fees 132.00, expenses 200.00, payouts 0.00, closing 1,268.00. Statement totals equal its lines; opening continues from July (FC-10).
5. 2 Sep: available funds = 1,268.00 − float 250.00 − committed 0.00 − earlier pending requests 0.00 = 1,018.00. M1 requests 1,018.00 to Ada's verified account.
6. 2 Sep: M2 approves (funds checked again at approval). M3 generates the payment file and records submission to the bank.
7. 3 Sep: the bank confirms; the CB-1 statement is imported with the 1,018.00 debit. M4 confirms paid with the bank reference. Under C1 a manually matched bank line alone is not proof: the confirmation comes from the bank's reference and the imported statement, by a member who did not request, approve, generate or submit.
8. The payout is posted when paid (FC-25); it appears on the September statement.

**Expected journal entries**

*J1 · 5 Aug · rule `receipt.cleared` · source payment RC-S12-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `client_bank` | CB-1 client account | 1,200.00 |  |
| `tenant_ledger` | Tenant Cleo Sample (T-01) |  | 1,200.00 |
| **Total** | | **1,200.00** | **1,200.00** |

*J2 · 5 Aug · rule `allocation.rent` · source payment_allocation AL-S12-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `tenant_ledger` | Tenant Cleo Sample (T-01) | 1,200.00 |  |
| `landlord_ledger` | Landlord Ada Fictus (L-01) |  | 1,200.00 |
| **Total** | | **1,200.00** | **1,200.00** |

*J3 · 5 Aug · rule `fee.management.collected` · source management_fee MF-S12-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Ada Fictus (L-01) | 132.00 |  |
| `agency_income` | Agency |  | 120.00 |
| `tax_payable` | TAX-S |  | 12.00 |
| **Total** | | **132.00** | **132.00** |

*J4 · 6 Aug · rule `transfer.fees_to_operating` · source finance_transaction FT-S12-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `operating_bank` | OB-1 operating account | 132.00 |  |
| `client_bank` | CB-1 client account |  | 132.00 |
| **Total** | | **132.00** | **132.00** |

Prepared by m1 (accounts preparer); approved by m2 (finance approver).

*J5 · 12 Aug · rule `supplier_invoice.approved.landlord` · source supplier_invoice SI-S12-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Ada Fictus (L-01) | 200.00 |  |
| `supplier_ledger` | Fixit Repairs Synthetic (landlord-charged) |  | 200.00 |
| **Total** | | **200.00** | **200.00** |

*J6 · 20 Aug · rule `payout.supplier.paid` · source payout PO-S12-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `supplier_ledger` | Fixit Repairs Synthetic (landlord-charged) | 200.00 |  |
| `client_bank` | CB-1 client account |  | 200.00 |
| **Total** | | **200.00** | **200.00** |

*J7 · 3 Sep · rule `payout.landlord.paid` · source payout PO-S12-2 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Ada Fictus (L-01) | 1,018.00 |  |
| `client_bank` | CB-1 client account |  | 1,018.00 |
| **Total** | | **1,018.00** | **1,018.00** |

**Attempts the database refuses (existing P9-0 controls)**

- A request above 1,018.00 (for example the full 1,268.00): refused with the available amount (FC-7, FC-21).
- M1 approving their own request: refused (0010 check, FC-8).
- Paying to an account changed within the hold period or not independently verified: refused (FC-20).

**Expected ending balances**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 250.00 Dr |
| `operating_bank` | OB-1 operating account | XTS | 132.00 Dr |
| `landlord_ledger` | Landlord Ada Fictus (L-01) | XTS | 250.00 Cr |
| `tenant_ledger` | Tenant Cleo Sample (T-01) | XTS | 0.00 |
| `supplier_ledger` | Fixit Repairs Synthetic (landlord-charged) | XTS | 0.00 |
| `agency_income` | Agency | XTS | 120.00 Cr |
| `tax_payable` | TAX-S | XTS | 12.00 Cr |

**Approval steps**

- Statement issue: M2 with `statement.issue` (company-wide, FC-19).
- Payout: request M1; approve M2; file and submission M3; paid M4 (W9-D8 matrix, provisional; C1 evidence).

**Reconciliation expectations**

- 31 Aug, CB-1: statement 1,268.00 = cash book 1,268.00 = Ada's ledger 1,268.00. Reconciliation prepared by M1, reviewed by M2 (preparer ≠ reviewer, 0048).
- 30 Sep: the 1,018.00 debit matched to J7 by M2 (the matcher is a separate check, not the proof of payment).

*Cash book against client ledgers at the end (computed):*

| Account group | Cash book | Sum of client ledgers | Difference |
|---|---:|---:|---:|
| Client account(s), XTS | 250.00 | 250.00 | 0.00 |

Client ledgers here are landlord, tenant and suspense balances, plus supplier balances for invoices charged to landlords; deposit ledgers for deposit accounts. A difference must be explained in the scenario; the bank statement side is stated in the reconciliation expectations above.

**Financial integrity**

| Requirement | How this scenario shows it |
|---|---|
| Balanced entries | Every journal above balances (checked by the generator; the database refuses an unbalanced posting, FC-1) |
| Client-money separation | Client money stays in client or deposit accounts; any movement to or from the operating account carries a second approval (P90-D4, approved) |
| No cross-client use | No landlord or deposit ledger goes below zero (FC-6); each posting debits only the party it concerns |
| Payout reservations | Available funds keep the 250.00 float; between request and paid the request reserves the funds against later requests (FC-21) |
| Immutable posted records | Postings are only added; none is edited or deleted (FC-3) |
| Controlled reversals | No reversal in this scenario |
| Separation of duties | Four people across statement, request, approval, file, submission and confirmation; no one confirms a payment they set up |
| Currency consistency | Every line is in the posting's currency and every bank line in its account's currency (FC-11) |
| Auditability | Each journal names its rule and source record; status changes write audit events in the same transaction (FC-14, P9-D20) |

**Relevant financial risks**

- Paid status recorded without real bank evidence (P9 risk R10); C1 and W9-S3 address it in F3 and F6.
- The payment file holds full account numbers: generated on demand, not stored, audited (P9-D17); production keys (#17) not in place.

**Questions for the accountant**

- Q-25 (statement contents and float presentation).
- Q-26 (evidence required before 'paid').

---

## S13. Bank reconciliation with differences

| | |
|---|---|
| Status | Balanced for the postings shown. **Pending G5 Review** for bank charges in client accounts and suspense postings from bank lines |
| Covers | Scope §6 item 6 (part). Rules PR-01, PR-02, PR-18, PR-28. FC-12, FC-17, FC-18 |
| Purpose | Show a month-end reconciliation with a deposit in transit, an unidentified credit and an unposted bank charge |

**Starting balances (synthetic test data)**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 4,000.00 Dr |
| `landlord_ledger` | Landlord Ada Fictus (L-01) | XTS | 2,500.00 Cr |
| `landlord_ledger` | Landlord Bram Testor (L-02) | XTS | 1,500.00 Cr |

**Business events**

1. 1 Oct: CB-1 bank and cash book both 4,000.00 (previous reconciliation completed).
2. 25 Oct: an unidentified credit of 250.00 appears on the bank statement; posted to suspense from the bank line.
3. 30 Oct: payout of 500.00 to Bram paid (bank debit 30 Oct).
4. 31 Oct: cash rent of 1,000.00 for Ada's property received at the office, recorded and allocated; banked on 1 Nov (deposit in transit).
5. 31 Oct: the bank deducts a charge of 15.00 from CB-1. No posting rule exists for bank charges.
6. 3 Nov: October statement imported (continuous with September, FC-12): opening 4,000.00, closing 3,735.00.

**Expected journal entries**

*J1 · 25 Oct · rule `bank_line.unidentified` · source bank_line BL-S13-1 ⚠ rule pending G5 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `client_bank` | CB-1 client account | 250.00 |  |
| `suspense` | Unidentified receipts |  | 250.00 |
| **Total** | | **250.00** | **250.00** |

*J2 · 30 Oct · rule `payout.landlord.paid` · source payout PO-S13-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Bram Testor (L-02) | 500.00 |  |
| `client_bank` | CB-1 client account |  | 500.00 |
| **Total** | | **500.00** | **500.00** |

*J3 · 31 Oct · rule `receipt.cleared` · source payment RC-S13-1 (cash) · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `client_bank` | CB-1 client account | 1,000.00 |  |
| `tenant_ledger` | Tenant Cleo Sample (T-01) |  | 1,000.00 |
| **Total** | | **1,000.00** | **1,000.00** |

*J4 · 31 Oct · rule `allocation.rent` · source payment_allocation AL-S13-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `tenant_ledger` | Tenant Cleo Sample (T-01) | 1,000.00 |  |
| `landlord_ledger` | Landlord Ada Fictus (L-01) |  | 1,000.00 |
| **Total** | | **1,000.00** | **1,000.00** |

**Notes and alternative treatments (not applied to the balances below)**

**Reconciliation at 31 October (synthetic):**

| Item | Amount |
|---|---:|
| Bank statement closing | 3,735.00 |
| Add: cash deposited 1 Nov (in transit) | 1,000.00 |
| Add: bank charge not in the cash book | 15.00 |
| = Cash book (CB-1 ledger) | 4,750.00 |
| Sum of client ledgers (Ada 3,500.00, Bram 1,000.00, suspense 250.00) | 4,750.00 |

The database computes the difference and the unmatched lines; the reconciliation completes as `difference_approved` only with an explanation, an approved amount equal to the difference, and a second approver (FC-18). The 15.00 charge is a shortage of client money until the agency replaces it.

- **Bank charge, option A:** the agency pays the charge into CB-1 the same day (operating to client, second approval) and the charge is posted to an agency expense account (not in the chart).
- **Option B:** ask the bank to take charges from the operating account; the charge is then never in the client account.
- **Unidentified credit:** suspense (shown) or left unposted and unmatched until identified. Ageing and the action on old suspense items are undecided.

**Expected ending balances**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 4,750.00 Dr |
| `landlord_ledger` | Landlord Ada Fictus (L-01) | XTS | 3,500.00 Cr |
| `landlord_ledger` | Landlord Bram Testor (L-02) | XTS | 1,000.00 Cr |
| `tenant_ledger` | Tenant Cleo Sample (T-01) | XTS | 0.00 |
| `suspense` | Unidentified receipts | XTS | 250.00 Cr |

**Approval steps**

- Reconciliation: prepared by M1, reviewed and completed by M2 (preparer ≠ reviewer); difference approved by M2 with the explanation (FC-18).
- Payout as in S12.

**Reconciliation expectations**

- Three-way at 31 Oct: bank 3,735.00, cash book 4,750.00, client ledgers 4,750.00. Cash book = client ledgers; bank differs by 1,015.00 (1,000.00 timing, 15.00 charge).
- 1 Nov: the 1,000.00 credit matched to J3; the timing item clears.
- The period cannot lock until the reconciliation is completed (P9-D11).

*Cash book against client ledgers at the end (computed):*

| Account group | Cash book | Sum of client ledgers | Difference |
|---|---:|---:|---:|
| Client account(s), XTS | 4,750.00 | 4,750.00 | 0.00 |

Client ledgers here are landlord, tenant and suspense balances, plus supplier balances for invoices charged to landlords; deposit ledgers for deposit accounts. A difference must be explained in the scenario; the bank statement side is stated in the reconciliation expectations above.

**Financial integrity**

| Requirement | How this scenario shows it |
|---|---|
| Balanced entries | Every journal above balances (checked by the generator; the database refuses an unbalanced posting, FC-1) |
| Client-money separation | The bank charge leaves the client account short by 15.00; the reconciliation exposes it instead of absorbing it |
| No cross-client use | No landlord or deposit ledger goes below zero (FC-6); each posting debits only the party it concerns |
| Payout reservations | Each payout is within the payee's available funds at request, approval and payment, checked by the database with a per-ledger lock (FC-7, FC-21) |
| Immutable posted records | Postings are only added; none is edited or deleted (FC-3) |
| Controlled reversals | No reversal in this scenario |
| Separation of duties | Approvals listed above; no member approves their own entry (FC-8) |
| Currency consistency | Every line is in the posting's currency and every bank line in its account's currency (FC-11) |
| Auditability | Each match and the reconciliation record who prepared and who reviewed it; matches are never deleted, only unmatched with a reason (FC-12) |

**Relevant financial risks**

- A difference approved without investigation (FC-18 requires an explanation, but cannot judge it; P90-R15).
- Suspense items left unidentified for long periods.

**Questions for the accountant**

- Q-12 (bank charges and interest on client accounts).
- Q-27 (value threshold or suspense posting for approved differences, P90-D7).
- Q-28 (suspense posting from unidentified bank lines and ageing).

---

## S14. Landlord with rent in two currencies

| | |
|---|---|
| Status | Balanced under the proposed design (P9-D12). No conversion in Phase 9 |
| Covers | Scope §6 item 7. FC-11 |
| Purpose | Show separate ledgers, statements and payouts per currency, and the refusals that stop value moving between currencies |

**Starting balances (synthetic test data)**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 2,000.00 Dr |
| `landlord_ledger` | Landlord Bram Testor (L-02) | XTS | 2,000.00 Cr |

**Business events**

1. Bram owns two properties: one let in XTS (held in CB-1), one in USD (held in CB-2). Start: 2,000.00 XTS; 0.00 USD.
2. 4 Nov: USD tenant pays 900.00 USD into CB-2; allocated; fee 10% 90.00 + 9.00 USD; the company has no USD operating account, so the fee stays in CB-2 until one is opened (shown as a difference).
3. 1 Dec: two statements for Bram, one per currency (the unique index allows one live statement per landlord, currency and period).
4. 2 Dec: payout of 700.00 XTS from CB-1 and 700.00 USD from CB-2, each to an account of Bram's in the same currency.

**Expected journal entries**

*J1 · 4 Nov · rule `receipt.cleared` · source payment RC-S14-1 · USD*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `client_bank` | CB-2 client account (USD) | 900.00 |  |
| `tenant_ledger` | Tenant Hana Mock (T-03) |  | 900.00 |
| **Total** | | **900.00** | **900.00** |

*J2 · 4 Nov · rule `allocation.rent` · source payment_allocation AL-S14-1 · USD*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `tenant_ledger` | Tenant Hana Mock (T-03) | 900.00 |  |
| `landlord_ledger` | Landlord Bram Testor (L-02) |  | 900.00 |
| **Total** | | **900.00** | **900.00** |

*J3 · 4 Nov · rule `fee.management.collected` · source management_fee MF-S14-1 · USD*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Bram Testor (L-02) | 99.00 |  |
| `agency_income` | Agency |  | 90.00 |
| `tax_payable` | TAX-S |  | 9.00 |
| **Total** | | **99.00** | **99.00** |

*J4 · 2 Dec · rule `payout.landlord.paid` · source payout PO-S14-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Bram Testor (L-02) | 700.00 |  |
| `client_bank` | CB-1 client account |  | 700.00 |
| **Total** | | **700.00** | **700.00** |

*J5 · 2 Dec · rule `payout.landlord.paid` · source payout PO-S14-2 · USD*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Bram Testor (L-02) | 700.00 |  |
| `client_bank` | CB-2 client account (USD) |  | 700.00 |
| **Total** | | **700.00** | **700.00** |

**Attempts the database refuses (existing P9-0 controls)**

- Recording the USD receipt in CB-1 (XTS): refused (0048 payments guard).
- A posting with lines in two currencies: refused (FC-1, FC-11).
- Paying Bram 1,000.00 USD (more than the 801.00 USD held) because his XTS balance is large: refused; balances are never added across currencies.
- A USD payout to an XTS bank account of Bram's: refused (payout currency = ledger = bank account = payee account).

**Expected ending balances**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 1,300.00 Dr |
| `client_bank` | CB-2 client account (USD) | USD | 200.00 Dr |
| `landlord_ledger` | Landlord Bram Testor (L-02) | USD | 101.00 Cr |
| `landlord_ledger` | Landlord Bram Testor (L-02) | XTS | 1,300.00 Cr |
| `tenant_ledger` | Tenant Hana Mock (T-03) | USD | 0.00 |
| `agency_income` | Agency | USD | 90.00 Cr |
| `tax_payable` | TAX-S | USD | 9.00 Cr |

**Approval steps**

- Each payout: M1, M2, M3, M4 as in S12.

**Reconciliation expectations**

- CB-1 (XTS) and CB-2 (USD) reconciled separately. CB-2 cash book 200.00 USD vs client ledgers 101.00 USD: the 99.00 USD difference is the agency's fee not yet moved, because the company has no USD operating account. It must be shown, not netted.

*Cash book against client ledgers at the end (computed):*

| Account group | Cash book | Sum of client ledgers | Difference |
|---|---:|---:|---:|
| Client account(s), USD | 200.00 | 101.00 | 99.00 |
| Client account(s), XTS | 1,300.00 | 1,300.00 | 0.00 |

Client ledgers here are landlord, tenant and suspense balances, plus supplier balances for invoices charged to landlords; deposit ledgers for deposit accounts. A difference must be explained in the scenario; the bank statement side is stated in the reconciliation expectations above.

**Financial integrity**

| Requirement | How this scenario shows it |
|---|---|
| Balanced entries | Every journal above balances (checked by the generator; the database refuses an unbalanced posting, FC-1) |
| Client-money separation | The USD fee remains in CB-2 because no USD operating account exists; the reconciliation shows it as agency money awaiting transfer |
| No cross-client use | No landlord or deposit ledger goes below zero (FC-6); each posting debits only the party it concerns |
| Payout reservations | Each payout is within the payee's available funds at request, approval and payment, checked by the database with a per-ledger lock (FC-7, FC-21) |
| Immutable posted records | Postings are only added; none is edited or deleted (FC-3) |
| Controlled reversals | No reversal in this scenario |
| Separation of duties | Approvals listed above; no member approves their own entry (FC-8) |
| Currency consistency | Two ledgers for Bram, one per currency; no conversion, no transfer between currencies (P9-D12) |
| Auditability | Each journal names its rule and source record; status changes write audit events in the same transaction (FC-14, P9-D20) |

**Relevant financial risks**

- Rent agreed in one currency and paid in another must be handled outside EstatePro until a later phase (P9-D12).
- Agency money left in a client account when no operating account in that currency exists.

**Questions for the accountant**

- Q-29 (single-currency posting acceptable for Phase 9).
- Q-08.

---

## S15. Correction of a receipt posted to the wrong lease

| | |
|---|---|
| Status | Balanced under the proposed design (P9-D14, FC-4) |
| Covers | Rules PR-24, PR-01, PR-04, PR-11, PR-14 |
| Purpose | Show that a mistake is corrected by mirror reversals and new postings, with the originals kept |

**Starting balances (synthetic test data)**

All balances zero.

**Business events**

1. 6 Jun: a 950.00 transfer from Dev is recorded against Cleo's lease by mistake: receipt, allocation to Ada's landlord ledger, fee 95.00 + 9.50.
2. 9 Jun (same open period): the error is found before any payout or transfer. M2 reverses the three postings (newest first), each with `finance.reverse` and the reason 'receipt recorded against the wrong lease'.
3. 9 Jun: the receipt is recorded against Dev's lease; allocation to Bram; fee 10% (Bram's agreement) 95.00 + 9.50.
4. 10 Jun: Bram's fee moved to OB-1.

**Expected journal entries**

*J1 · 6 Jun · rule `receipt.cleared` · source payment RC-S15-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `client_bank` | CB-1 client account | 950.00 |  |
| `tenant_ledger` | Tenant Cleo Sample (T-01) |  | 950.00 |
| **Total** | | **950.00** | **950.00** |

*J2 · 6 Jun · rule `allocation.rent` · source payment_allocation AL-S15-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `tenant_ledger` | Tenant Cleo Sample (T-01) | 950.00 |  |
| `landlord_ledger` | Landlord Ada Fictus (L-01) |  | 950.00 |
| **Total** | | **950.00** | **950.00** |

*J3 · 6 Jun · rule `fee.management.collected` · source management_fee MF-S15-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Ada Fictus (L-01) | 104.50 |  |
| `agency_income` | Agency |  | 95.00 |
| `tax_payable` | TAX-S |  | 9.50 |
| **Total** | | **104.50** | **104.50** |

*J4 · 9 Jun · rule `reversal` · source reversal of J3 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `agency_income` | Agency | 95.00 |  |
| `tax_payable` | TAX-S | 9.50 |  |
| `landlord_ledger` | Landlord Ada Fictus (L-01) |  | 104.50 |
| **Total** | | **104.50** | **104.50** |

Prepared by m2 (finance approver).

*J5 · 9 Jun · rule `reversal` · source reversal of J2 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Ada Fictus (L-01) | 950.00 |  |
| `tenant_ledger` | Tenant Cleo Sample (T-01) |  | 950.00 |
| **Total** | | **950.00** | **950.00** |

Prepared by m2 (finance approver).

*J6 · 9 Jun · rule `reversal` · source reversal of J1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `tenant_ledger` | Tenant Cleo Sample (T-01) | 950.00 |  |
| `client_bank` | CB-1 client account |  | 950.00 |
| **Total** | | **950.00** | **950.00** |

Prepared by m2 (finance approver).

*J7 · 9 Jun · rule `receipt.cleared` · source payment RC-S15-2 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `client_bank` | CB-1 client account | 950.00 |  |
| `tenant_ledger` | Tenant Dev Placeholder (T-02) |  | 950.00 |
| **Total** | | **950.00** | **950.00** |

*J8 · 9 Jun · rule `allocation.rent` · source payment_allocation AL-S15-2 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `tenant_ledger` | Tenant Dev Placeholder (T-02) | 950.00 |  |
| `landlord_ledger` | Landlord Bram Testor (L-02) |  | 950.00 |
| **Total** | | **950.00** | **950.00** |

*J9 · 9 Jun · rule `fee.management.collected` · source management_fee MF-S15-2 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Bram Testor (L-02) | 104.50 |  |
| `agency_income` | Agency |  | 95.00 |
| `tax_payable` | TAX-S |  | 9.50 |
| **Total** | | **104.50** | **104.50** |

*J10 · 10 Jun · rule `transfer.fees_to_operating` · source finance_transaction FT-S15-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `operating_bank` | OB-1 operating account | 104.50 |  |
| `client_bank` | CB-1 client account |  | 104.50 |
| **Total** | | **104.50** | **104.50** |

Prepared by m1 (accounts preparer); approved by m2 (finance approver).

**Attempts the database refuses (existing P9-0 controls)**

- Editing J2 to change the landlord: refused (FC-3).
- Reversing J2 twice: refused (one reversal per posting, FC-4).
- Reversing J2 if Ada had already been paid the 855.00: refused unless it carries an agency advance approved by a second member (P90-D5); see S4.
- Dating a reversal in a locked period or before the original: refused (FC-4, FC-5).

**Expected ending balances**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 845.50 Dr |
| `operating_bank` | OB-1 operating account | XTS | 104.50 Dr |
| `landlord_ledger` | Landlord Ada Fictus (L-01) | XTS | 0.00 |
| `landlord_ledger` | Landlord Bram Testor (L-02) | XTS | 845.50 Cr |
| `tenant_ledger` | Tenant Cleo Sample (T-01) | XTS | 0.00 |
| `tenant_ledger` | Tenant Dev Placeholder (T-02) | XTS | 0.00 |
| `agency_income` | Agency | XTS | 95.00 Cr |
| `tax_payable` | TAX-S | XTS | 9.50 Cr |

**Approval steps**

- Reversals: M2 with `finance.reverse` and a reason. Transfer: M1 prepares, M2 approves.
- Whether a reversal itself needs a second person is not decided: today one member with `finance.reverse` suffices (Q-30).

**Reconciliation expectations**

- CB-1 shows one credit of 950.00 (6 Jun) and one debit of 104.50 (10 Jun). J1, J6 and J7 net to the single 950.00; the bank line is matched to J7, the reversed pair J1/J6 has no bank movement (Q-31).

*Cash book against client ledgers at the end (computed):*

| Account group | Cash book | Sum of client ledgers | Difference |
|---|---:|---:|---:|
| Client account(s), XTS | 845.50 | 845.50 | 0.00 |

Client ledgers here are landlord, tenant and suspense balances, plus supplier balances for invoices charged to landlords; deposit ledgers for deposit accounts. A difference must be explained in the scenario; the bank statement side is stated in the reconciliation expectations above.

**Financial integrity**

| Requirement | How this scenario shows it |
|---|---|
| Balanced entries | Every journal above balances (checked by the generator; the database refuses an unbalanced posting, FC-1) |
| Client-money separation | Client money stays in client or deposit accounts; any movement to or from the operating account carries a second approval (P90-D4, approved) |
| No cross-client use | No landlord or deposit ledger goes below zero (FC-6); each posting debits only the party it concerns |
| Payout reservations | No payout in this scenario |
| Immutable posted records | No posting is edited; the correction is three reversals and three new postings (P9-D14) |
| Controlled reversals | Three mirror reversals, each linked to its original, with `finance.reverse` and a reason; originals remain and show as reversed |
| Separation of duties | Approvals listed above; no member approves their own entry (FC-8) |
| Currency consistency | Every line is in the posting's currency and every bank line in its account's currency (FC-11) |
| Auditability | Each journal names its rule and source record; status changes write audit events in the same transaction (FC-14, P9-D20) |

**Relevant financial risks**

- Reversal by one person: a single member with `finance.reverse` can undo a posting (with audit).

**Questions for the accountant**

- Q-30 (second person for reversals).
- Q-31 (matching a bank line when the original posting was reversed and re-posted).

---

## S16. Month-end close, period lock and a correction in the next period

| | |
|---|---|
| Status | Balanced under the proposed design (P9-D11, FC-5). Tax-period effect of the correction for G5 |
| Covers | Scope §6 item 6 (rest). Rules PR-04, PR-11, PR-14, PR-24 |
| Purpose | Show the lock checklist, the refusal after lock, and a fee error corrected in December |

**Starting balances (synthetic test data)**

All balances zero.

**Business events**

1. November: Ada's rent 1,000.00 received and allocated; fee charged at 10% (110.00 with tax) instead of the agreed 8% (88.00); 110.00 moved to OB-1.
2. 30 Nov: CB-1 reconciled (balanced), November statement issued to Ada (closing 890.00), no open postings, no unexplained bank lines.
3. 5 Dec: M2 locks November (`period.lock`, company-wide; actor recorded, FC-19, P90-D8).
4. 6 Dec: the fee error is found. A posting dated in November is refused. M2 reverses the November fee with a December date; the correct fee is posted in December; the agency returns 22.00 to CB-1.
5. The December statement shows the reversal and the corrected fee (adjustment presentation P90-D1, provisional).

**Expected journal entries**

*J1 · 3 Nov · rule `receipt.cleared` · source payment RC-S16-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `client_bank` | CB-1 client account | 1,000.00 |  |
| `tenant_ledger` | Tenant Cleo Sample (T-01) |  | 1,000.00 |
| **Total** | | **1,000.00** | **1,000.00** |

*J2 · 3 Nov · rule `allocation.rent` · source payment_allocation AL-S16-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `tenant_ledger` | Tenant Cleo Sample (T-01) | 1,000.00 |  |
| `landlord_ledger` | Landlord Ada Fictus (L-01) |  | 1,000.00 |
| **Total** | | **1,000.00** | **1,000.00** |

*J3 · 3 Nov · rule `fee.management.collected` · source management_fee MF-S16-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Ada Fictus (L-01) | 110.00 |  |
| `agency_income` | Agency |  | 100.00 |
| `tax_payable` | TAX-S |  | 10.00 |
| **Total** | | **110.00** | **110.00** |

*J4 · 4 Nov · rule `transfer.fees_to_operating` · source finance_transaction FT-S16-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `operating_bank` | OB-1 operating account | 110.00 |  |
| `client_bank` | CB-1 client account |  | 110.00 |
| **Total** | | **110.00** | **110.00** |

Prepared by m1 (accounts preparer); approved by m2 (finance approver).

*J5 · 6 Dec · rule `reversal` · source reversal of J3 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `agency_income` | Agency | 100.00 |  |
| `tax_payable` | TAX-S | 10.00 |  |
| `landlord_ledger` | Landlord Ada Fictus (L-01) |  | 110.00 |
| **Total** | | **110.00** | **110.00** |

Prepared by m2 (finance approver).

*J6 · 6 Dec · rule `fee.management.collected` · source management_fee MF-S16-2 (corrected) · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `landlord_ledger` | Landlord Ada Fictus (L-01) | 88.00 |  |
| `agency_income` | Agency |  | 80.00 |
| `tax_payable` | TAX-S |  | 8.00 |
| **Total** | | **88.00** | **88.00** |

*J7 · 6 Dec · rule `transfer.operating_to_client` · source finance_transaction FT-S16-2 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `client_bank` | CB-1 client account | 22.00 |  |
| `operating_bank` | OB-1 operating account |  | 22.00 |
| **Total** | | **22.00** | **22.00** |

Prepared by m1 (accounts preparer); approved by m2 (finance approver).

**Attempts the database refuses (existing P9-0 controls)**

- Locking November before the CB-1 reconciliation is completed: refused by the checklist (P9-D11).
- Any posting, receipt, payout or match dated in November after 5 Dec: refused (FC-5).
- Reopening November: no path exists, for any role (FC-5).

**Expected ending balances**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 912.00 Dr |
| `operating_bank` | OB-1 operating account | XTS | 88.00 Dr |
| `landlord_ledger` | Landlord Ada Fictus (L-01) | XTS | 912.00 Cr |
| `tenant_ledger` | Tenant Cleo Sample (T-01) | XTS | 0.00 |
| `agency_income` | Agency | XTS | 80.00 Cr |
| `tax_payable` | TAX-S | XTS | 8.00 Cr |

**Approval steps**

- Period lock: M2 with `period.lock` (company-wide).
- Reversal: M2 with `finance.reverse`. Transfer back: M1 prepares, M2 approves.

**Reconciliation expectations**

- November: CB-1 statement 890.00 = cash book 890.00 = Ada 890.00.
- December: +22.00 from OB-1 matched to J7; cash book 912.00 = Ada 912.00.

*Cash book against client ledgers at the end (computed):*

| Account group | Cash book | Sum of client ledgers | Difference |
|---|---:|---:|---:|
| Client account(s), XTS | 912.00 | 912.00 | 0.00 |

Client ledgers here are landlord, tenant and suspense balances, plus supplier balances for invoices charged to landlords; deposit ledgers for deposit accounts. A difference must be explained in the scenario; the bank statement side is stated in the reconciliation expectations above.

**Financial integrity**

| Requirement | How this scenario shows it |
|---|---|
| Balanced entries | Every journal above balances (checked by the generator; the database refuses an unbalanced posting, FC-1) |
| Client-money separation | Client money stays in client or deposit accounts; any movement to or from the operating account carries a second approval (P90-D4, approved) |
| No cross-client use | No landlord or deposit ledger goes below zero (FC-6); each posting debits only the party it concerns |
| Payout reservations | No payout in this scenario |
| Immutable posted records | November postings, statement and reconciliation are unchanged after the lock |
| Controlled reversals | The locked November stays as reported; the correction is a December reversal and a new fee |
| Separation of duties | Approvals listed above; no member approves their own entry (FC-8) |
| Currency consistency | Every line is in the posting's currency and every bank line in its account's currency (FC-11) |
| Auditability | Each journal names its rule and source record; status changes write audit events in the same transaction (FC-14, P9-D20) |

**Relevant financial risks**

- The tax return for November may already include the wrong 10.00 tax; whether the December correction is acceptable for tax depends on the market (#23).

**Questions for the accountant**

- Q-32 (no reopening of locked periods: workable?).
- Q-33 (tax period of corrections).
- Q-34 (statements issued after the lock, P90-D2).

---

## S17. Opening balances for a company already trading

| | |
|---|---|
| Status | Balanced for the client side. **Pending G5 Review** for the agency side (no opening account in the chart) |
| Covers | Scope §6 item 8. Rule PR-25. P9-D19, FC-17 |
| Purpose | Show client-side opening postings that balance bank against client ledgers, and the gap for agency balances |

**Starting balances (synthetic test data)**

All balances zero.

**Business events**

1. The company starts using EstatePro on 1 Jan. Its previous records at 31 Dec show: CB-1 bank statement 7,400.00 = Ada 4,000.00 + Bram 2,600.00 + Cleo's prepaid rent 300.00 + unallocated 500.00. DB-1 bank statement 3,000.00 = Cleo's deposit 2,000.00 + Dev's deposit 1,000.00.
2. 2 Jan: M1 proposes the opening balance of each bank account with the bank statement as evidence; M3 approves (FC-17; a different member with office authority). The first imported statements must start on 1 Jan at those balances.
3. 2 Jan: M1 prepares the opening postings; M2 approves (opening balances need a preparer and a different approver, both with `finance.post`, 0048).
4. OB-1 (operating) opening balance 10,000.00: posting it needs a balancing account for the agency's own funds, which the chart does not have. Not posted here.

**Expected journal entries**

*J1 · 31 Dec · rule `opening.client` · source opening_balance OB-S17-1 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `client_bank` | CB-1 client account | 7,400.00 |  |
| `landlord_ledger` | Landlord Ada Fictus (L-01) |  | 4,000.00 |
| `landlord_ledger` | Landlord Bram Testor (L-02) |  | 2,600.00 |
| `tenant_ledger` | Tenant Cleo Sample (T-01) |  | 300.00 |
| `suspense` | Unallocated at go-live |  | 500.00 |
| **Total** | | **7,400.00** | **7,400.00** |

Prepared by m1 (accounts preparer); approved by m2 (finance approver).

*J2 · 31 Dec · rule `opening.deposit` · source opening_balance OB-S17-2 · XTS*

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `deposit_bank` | DB-1 deposit account | 3,000.00 |  |
| `deposit_ledger` | Tenant Cleo Sample (T-01) |  | 2,000.00 |
| `deposit_ledger` | Tenant Dev Placeholder (T-02) |  | 1,000.00 |
| **Total** | | **3,000.00** | **3,000.00** |

Prepared by m1 (accounts preparer); approved by m2 (finance approver).

**Notes and alternative treatments (not applied to the balances below)**

- P9-D19 proposes 'one posting per party and bank account, balanced against a single opening account'. On the client side no opening account is needed: the bank balance equals the client ledgers. Using one would let a client-money difference at go-live be absorbed silently.
- Proposed for G5: client-side opening postings must balance between bank and client ledgers; a difference is a reconciliation item to resolve before go-live, not an opening-account balance.

*Agency side: needs an opening account (P9-D19 names one; it is not in the chart)* · 31 Dec · XTS

| Account | Party | Debit | Credit |
|---|---|---:|---:|
| `operating_bank` | OB-1 operating account | 10,000.00 |  |
| `opening_equity` ⚠ not in chart | Agency |  | 10,000.00 |

**Attempts the database refuses (existing P9-0 controls)**

- A client-side opening posting where the bank balance differs from the client ledgers would be unbalanced and is refused (FC-1).
- Prepared and approved by the same member: refused (0048).
- A first bank statement that does not start the day after the approved opening balance: refused (FC-17).

**Expected ending balances**

| Account | Party | Currency | Balance |
|---|---|---|---:|
| `client_bank` | CB-1 client account | XTS | 7,400.00 Dr |
| `deposit_bank` | DB-1 deposit account | XTS | 3,000.00 Dr |
| `landlord_ledger` | Landlord Ada Fictus (L-01) | XTS | 4,000.00 Cr |
| `landlord_ledger` | Landlord Bram Testor (L-02) | XTS | 2,600.00 Cr |
| `tenant_ledger` | Tenant Cleo Sample (T-01) | XTS | 300.00 Cr |
| `deposit_ledger` | Tenant Cleo Sample (T-01) | XTS | 2,000.00 Cr |
| `deposit_ledger` | Tenant Dev Placeholder (T-02) | XTS | 1,000.00 Cr |
| `suspense` | Unallocated at go-live | XTS | 500.00 Cr |

**Approval steps**

- Bank opening balances: proposed M1, approved M3 (FC-17).
- Opening postings: prepared M1, approved M2 (both `finance.post`).

**Reconciliation expectations**

- January reconciliations start from 7,400.00 (CB-1) and 3,000.00 (DB-1).
- The 500.00 unallocated at go-live must be identified and allocated, or explained, in the first reconciliations.

*Cash book against client ledgers at the end (computed):*

| Account group | Cash book | Sum of client ledgers | Difference |
|---|---:|---:|---:|
| Client account(s), XTS | 7,400.00 | 7,400.00 | 0.00 |
| Deposit account(s), XTS | 3,000.00 | 3,000.00 | 0.00 |

Client ledgers here are landlord, tenant and suspense balances, plus supplier balances for invoices charged to landlords; deposit ledgers for deposit accounts. A difference must be explained in the scenario; the bank statement side is stated in the reconciliation expectations above.

**Financial integrity**

| Requirement | How this scenario shows it |
|---|---|
| Balanced entries | Every journal above balances (checked by the generator; the database refuses an unbalanced posting, FC-1) |
| Client-money separation | Client money stays in client or deposit accounts; any movement to or from the operating account carries a second approval (P90-D4, approved) |
| No cross-client use | No landlord or deposit ledger goes below zero (FC-6); each posting debits only the party it concerns |
| Payout reservations | No payout in this scenario |
| Immutable posted records | Postings are only added; none is edited or deleted (FC-3) |
| Controlled reversals | No reversal in this scenario |
| Separation of duties | Approvals listed above; no member approves their own entry (FC-8) |
| Currency consistency | Every line is in the posting's currency and every bank line in its account's currency (FC-11) |
| Auditability | Opening balances carry the bank statements as evidence and two approvals; they cannot be edited, only reversed (P9-D19) |

**Relevant financial risks**

- Wrong opening figures (R11): mitigated by the bank evidence and the second approval; client ledgers from the old system cannot be verified by EstatePro.

**Questions for the accountant**

- Q-35 (opening method: client side balanced without an opening account; agency side account).
- Q-36 (level of detail: per landlord only, or per property and lease).

---
