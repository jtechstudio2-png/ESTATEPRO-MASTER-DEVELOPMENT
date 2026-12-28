# Phase 9 · P9-W · Wireframes: finance dashboard, postings, reconciliation, supplier invoices, fee invoices, statements, payouts, commissions, period close, landlord portal statements

| | |
|---|---|
| Status | **Approved by the product owner on 28 December 2026** as the Phase 9 finance interface-design baseline. W9-D1 to W9-D4 approved; W9-D5 to W9-D8 provisionally approved, subject to G5 (and #23 for W9-D5, F3 database controls for W9-D8); clarifications C1 to C3 apply ([verification report](./P9-W-VERIFICATION.md) §5.0). Not independently verified |
| Authority | P9-W approved by the product owner on 25 December 2026 (readiness report, Approval) and again on 28 December 2026 after P9-0 merged. Conditions: keep the design system, accessibility, English and Arabic, and role-based financial permissions; build no finance function through the wireframes |
| Builds on | Phase 3 design set (`docs/phase-3-ui-ux/`): shell and tokens (01), Finance section of the information architecture (02), flows C and E (03), components (04), finance dashboard (06 §8), portal homes (06 §11), confirmation and step-up rules (07 §3). Phase 7 and Phase 8 wireframe conventions (`P7-W-WIREFRAMES.md`, `P8-W-WIREFRAMES.md`). Those rules apply here and are not repeated |
| Backed by | The approved readiness report (scope §2.1, capabilities §5, separation of duties §6, decisions P9-D1 to P9-D20) and the P9-0 database controls on `main` (migrations 0048 and 0049, ADR-010 FC-1 to FC-28). **No finance endpoint exists.** Each screen names the endpoint its F milestone must provide (verification report §3) |
| Not built | No screen, endpoint, posting rule or payment execution. F1 to F9 stay blocked until gate G5 (independent accountant review) and the product owner's approvals. Payments are never initiated from EstatePro: payouts are recorded and exported (readiness §2.2) |

These are low-fidelity structural wireframes. They fix content, order, actions, permissions and states, not visual styling. Names, amounts, dates, references and balances in the drawings are illustrative placeholders. They are not data, defaults, legal values, tax rates or accounting rules. **Every accounting treatment drawn here is provisional until G5.**

## How to read this document

Each screen has a drawing and a specification block: **Purpose**, **Roles** (permission and scope; roles not listed never see the screen), **Data** (planned endpoint, † when an F milestone must add it; every finance endpoint is †), **Actions** (endpoint and permission), **States** (screen-specific; every screen also has the standard states of Phase 3 07 §6), **Database rule** (the P9-0 control the screen shows; the database refuses regardless of the screen), **Security**.

Role abbreviations as P7-W and P8-W: Own (company owner), Adm (office administrator), PM (property manager), Ag (agent), Acc (accountant), SM (sales manager), LL (landlord, portal), Tn (tenant, portal).

Finance permissions (migration 0014; scope after P9-0, FC-19):

| Permission | Own | Adm | PM | Ag | SM | Acc | LL | Sensitive (step-up) |
|---|---|---|---|---|---|---|---|---|
| `finance.view` | all | all | office | — | — | all | — | |
| `finance.post` | all | — | — | — | — | all | — | |
| `finance.reverse` | all | — | — | — | — | all | — | ✓ |
| `supplier_invoice.manage` | all | — | office | — | — | all | — | |
| `supplier_invoice.approve` | all | — | — | — | — | all | — | |
| `statement.view` | all | all | office | — | — | all | linked | |
| `statement.issue` | all | — | — | — | — | all | — | |
| `payout.request` | all | — | — | — | — | all | — | |
| `payout.approve` | all | — | — | — | — | all | — | ✓ |
| `period.lock` | all | — | — | — | — | all | — | ✓ |
| `bank_account.manage` | all | — | — | — | — | all | — | ✓ |
| `bank_details.manage` | all | — | — | — | — | all | — | ✓ |
| `commission.view` | all | all | — | own | office | all | — | |
| `commission.manage` | all | — | — | — | — | all | — | |
| `commission.approve` | all | — | — | — | office | all | — | |

FC-19: an `office` scope covers a record only if all of its offices are assigned to the member. Postings, reversals, agency advances, period locks and statement issue need company-wide (`all`) authority. The product owner's decision of 28 December 2026 stands: office-scoped administrators do not create staff accounts or assign privileged roles; no finance screen offers either.

Approved rules these screens show and do not re-decide:

| Rule | Source |
|---|---|
| Every posting balances per currency; one live posting per source event | P9-D1, P9-D2, FC-1, FC-2 |
| Posted records never change; corrections are mirror reversals, never across a locked period | P9-D14, FC-3, FC-4, FC-27 |
| A locked period is final; no unlock | P9-D11, FC-5 |
| Client money is separate; no landlord or deposit ledger below zero; an agency advance is explicit and second-person | P9-D3, FC-6, FC-26 |
| Payouts never exceed verified available funds; reservations and priority | P9-D6, FC-7, FC-21, FC-25 |
| Separation of duties binds real, signed-in people | FC-8, FC-24 |
| Supplier invoice approval follows the landlord's limits | P9-D7, FC-9 |
| Statements are complete, exclusive and continuous | P9-D5, FC-10 |
| One currency per record; never summed across currencies | P9-D12, FC-11, Phase 3 06 §1.5 |
| Bank reconciliation is evidence; opening balances verified and approved; differences quantified and approved | P9-D10, FC-12, FC-17, FC-18 |
| Changed payee details verified by a second person and held | P90-D10, FC-20 |
| Every finance status change audited in the same transaction | P9-D20, FC-14, FC-23 |

## 1. Screen index

| ID | Screen | Device notes |
|---|---|---|
| **Shell** | | |
| SH-5 | Navigation: Finance section, badges, provisional notice | Desktop sidebar, tablet rail, phone menu |
| **Dashboard** | | |
| FD-1 | Finance dashboard (Phase 3 06 §8) | Page |
| **Postings and ledgers** | | |
| FP-1 | Postings list | Table |
| FP-2 | Posting record (lines, source, audit) | Record page |
| FP-3 | Reverse a posting | Dialog, step-up |
| FP-4 | Manual journal: prepare | Full-page form |
| FP-5 | Manual journal: approve or reject | Dialog |
| FP-6 | Ledger view (landlord, tenant, deposit, supplier, agency) | Table with running balance |
| **Bank** | | |
| FB-1 | Bank accounts | Table |
| FB-2 | Opening balance: propose and decide | Dialogs |
| FB-3 | Import a bank statement (CSV or OFX) | Full-page form |
| FB-4 | Reconciliation workspace: match lines | Split view |
| FB-5 | Complete a reconciliation (three-way, difference approval) | Dialog |
| **Supplier invoices** | | |
| FI-1 | Supplier invoices list | Table |
| FI-2 | Supplier invoice record and entry | Record page, form |
| FI-3 | Approve an invoice (funds check, agency advance) | Dialog |
| **Fee invoices** | | |
| FF-1 | Fee invoices list | Table |
| FF-2 | Fee invoice: draft, issue, credit note | Record page |
| **Statements** | | |
| FS-1 | Statement run (period, currency) | Page |
| FS-2 | Statement record and issue | Record page |
| **Payouts** | | |
| FO-1 | Payouts list | Table |
| FO-2 | Request a payout | Dialog |
| FO-3 | Approve, mark sent, mark paid, failed, cancel | Dialogs, step-up |
| FO-4 | Payee accounts: change, verify, hold | Panel on the contact record |
| **Commissions** | | |
| FC-1W | Commissions list | Table |
| FC-2W | Commission record: approve, hold, mark paid | Record page |
| **Period close** | | |
| FL-1 | Financial periods | Table |
| FL-2 | Period close checklist and lock | Page, step-up |
| FL-3 | Journal export (CSV) | Dialog |
| **Portal** | | |
| PL-5 | Landlord: statements list and statement | All devices |
| **Panels on existing screens** | | |
| X-* | Lease, property, contact, agreement, work order, deal records | §10 |

---

## 2. Shell

### SH-5 Finance navigation

```text
┌──────────────────────────┬──────────────────────────────────────────────────────────────┐
│ ▸ Dashboards             │ ┌ ⓘ Finance is provisional ─────────────────────────────────┐ │
│   Finance                │ │ Accounting rules await independent accountant review.     │ │
│ ...                      │ │ Tax rates and client-money rules are not reviewed for     │ │
│ Finance                  │ │ your market. Do not rely on these figures for filings.    │ │
│   Postings               │ └───────────────────────────────────────────────────────────┘ │
│   Bank reconciliation [14]│                                                              │
│   Supplier invoices   [5]│  ← received, awaiting approval, in scope                      │
│   Fee invoices           │                                                              │
│   Landlord statements    │                                                              │
│   Payouts             [4]│  ← awaiting approval that this member may approve             │
│   Commissions         [2]│  ← pending, not the member's own                             │
│   Periods                │                                                              │
└──────────────────────────┴──────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | Reach finance work by role (Phase 3 02 §Finance, keyboard `G F`) |
| Roles | Section shown with `finance.view`, `statement.view` (staff), `commission.view` or `supplier_invoice.manage`; each item by its own permission. Agents see Commissions only (their own). Sales managers see Commissions (office). Landlords use PL-5 in the portal |
| Data | Badges from scoped counts: `GET /finance/queues`† (one call: bank lines unmatched or suggested, invoices received, payouts the member may approve, commissions pending not own), capped at 99+ |
| States | Badges hidden at zero. The provisional notice shows on every finance screen until the product owner records G5 and the market review (#23) for the company (W9-D3) |
| Security | Navigation follows permissions; the API refuses direct calls outside scope; counts exclude records outside scope |

## 3. Dashboard

### FD-1 Finance dashboard

Drawn in Phase 3 06 §8 (To do; Client money by account; Agency income per currency; Period close checklist). P9-W adds:

```text
┌ Finance ──────── [All offices ▾] [Period: Mar 2026 (open) ▾] ──────── Updated 09:42 · Refresh ┐
│ ┌ To do ─────────────────────────────────────────────┐ ┌ Client money by account ──────────────┐ │
│ │ Bank lines to match                 14 →           │ │ Account       Bank    Cash book Ledgers│ │
│ │ Receipts to allocate                 3 →           │ │ Client GHS  412,300  412,300  412,300 ✓│ │
│ │ Supplier invoices to approve         5 →           │ │ Client QAR   88,000   88,000   86,500 ⚠│ │
│ │ Payouts you may approve              4 → (of 6)    │ │  Difference QAR 1,500 · not explained →│ │
│ │ Payouts sent, not yet paid           2 →           │ │ Deposit GHS  30,000   30,000   30,000 ✓│ │
│ │ Payee accounts awaiting verification 1 →           │ └────────────────────────────────────────┘ │
│ │ Commissions awaiting approval        2 →           │ ┌ Period close checklist (Mar) ──────────┐ │
│ │ Statements to issue                 21 →           │ │ ☐ Bank lines matched (14 left)          │ │
│ │ Manual journals awaiting approval    1 →           │ │ ☐ Reconciliations completed (1 of 3)    │ │
│ └────────────────────────────────────────────────────┘ │ ☐ No open postings (2)                  │ │
│ ┌ Agency income this period ─────────────────────────┐ │ ☐ Statements issued (21 to issue)       │ │
│ │ GHS  Management 18,400 · Letting 6,000 · Sales 0 → │ │ [Open checklist]                        │ │
│ │ QAR  Management  4,100 · Letting     0 · Sales 0 → │ └─────────────────────────────────────────┘ │
│ └────────────────────────────────────────────────────┘                                            │
└────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | What must be reconciled, approved, paid or issued today, and is client money in balance (Phase 3 06 §8) |
| Roles | `finance.view`: Own, Acc (all), Adm (all, read), PM (office, read: panels for their offices only, no lock button) |
| Data | `GET /dashboards/finance?officeId&periodId`† (one call per panel group, loaded per panel); three-way figures per client-money and deposit account and currency: bank (opening + imported statement lines), cash book (posted bank-account lines), sum of client ledgers |
| Actions | Every number opens its filtered list; "Open checklist" opens FL-2 |
| States | No periods yet; no bank accounts; a currency with no activity shows no line (never 0 across currencies); difference shown as an amount with "not explained" until FB-5 approves it |
| Database rule | Three-way agreement before lock (P9-D3, P9-D11); never summed across currencies (FC-11) |
| Security | Office filter limited to the member's offices; payouts the member may approve exclude those they requested (FC-8) |

## 4. Postings and ledgers

### FP-1 Postings list

```text
┌ Postings ── [Search ref, party, source] [Status ▾ open · posted · reversed] [Source ▾] [Account ▾] [Currency ▾] [Period ▾] [+ Manual journal] ┐
│ Reference     Date        Source                     Currency  Amount     Status    Prepared  Approved          │
│ PST-2026-0412 14 Mar 2026 Receipt RCP-2026-000188    GHS       4,500.00   Posted    System    —                 │
│ PST-2026-0411 13 Mar 2026 Payout PAY-2026-0031       GHS       3,900.00   Posted    Kwame A.  Efua B.           │
│ PST-2026-0409 12 Mar 2026 Manual journal             GHS         250.00   Open      Kwame A.  (awaiting)        │
│ PST-2026-0398 02 Mar 2026 Reversal of PST-2026-0390  GHS       1,000.00   Posted    Efua B.   —                 │
└──────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | Find any posting; see open ones (FIN-01, FIN-02) |
| Roles | `finance.view` (Own, Acc, Adm all; PM office: postings touching only their offices' parties) |
| Data | `GET /postings?filter[status]&filter[sourceType]&filter[accountId]&filter[currency]&filter[periodId]&q=`† |
| Actions | Open FP-2; Manual journal FP-4 (`finance.post`, company-wide) |
| States | Reversed rows show "Reversed by PST-…" in text; open rows show who must act next |
| Database rule | Amount is the posting's total debit, which equals its total credit (FC-1) |
| Security | Amounts in their currency only; a list never totals across currencies |

### FP-2 Posting record

```text
┌ PST-2026-0411 · Posted · 13 Mar 2026 · GHS ───────────────────────────── [Reverse…] ┐
│ Source: Payout PAY-2026-0031 to Akosua Boateng · rule payout.landlord                │
│ Period: Mar 2026 (open)   Prepared: Kwame Asante 13 Mar 10:02   Approved: —          │
│ ┌ Lines ───────────────────────────────────────────────────────────────────────────┐ │
│ │ Account                         Party                        Debit      Credit   │ │
│ │ Landlord ledger                 Akosua Boateng · Osu Court   3,900.00            │ │
│ │ Client bank · Client GHS ••4821                                         3,900.00 │ │
│ │                                                 Totals       3,900.00   3,900.00 │ │
│ └──────────────────────────────────────────────────────────────────────────────────┘ │
│ Audit: posted 13 Mar 10:02 by Kwame Asante · source PAY-2026-0031 [History]          │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | The evidence of one money event |
| Roles | `finance.view` in scope |
| Data | `GET /postings/{id}`† (header, lines, source link, reversal link, audit) |
| Actions | Reverse FP-3 (`finance.reverse`, company-wide); open the source record; open each party's ledger FP-6 |
| States | Open (draft): lines editable only by the preparer, through the source workflow or FP-4; Reversed: links both ways; in a locked period: read-only with "Corrections go in an open period" |
| Database rule | Totals equal per currency (FC-1); posted lines never change (FC-3) |
| Security | Bank account numbers masked to `last4` |

### FP-3 Reverse a posting

```text
┌ Reverse PST-2026-0411 ────────────────────────────────────────────────┐
│ A mirror posting will be created with every line's side swapped.      │
│ GHS 3,900.00 · Landlord ledger Akosua Boateng ⇄ Client GHS ••4821     │
│ Date [14 Mar 2026]  (on or after 13 Mar 2026, in an open period)      │
│ Reason [Payout recorded against the wrong landlord            ] *     │
│ ⓘ Reversing a payout's posting returns its funds to the ledger.       │
│                       [Cancel]  [Confirm with your second factor]     │
└───────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | Correct a posted record without changing it (FIN-08, P9-D14) |
| Roles | `finance.reverse` (Own, Acc; company-wide, FC-19) |
| Data | Original posting; open periods `GET /financial-periods?filter[status]=open`† |
| Actions | `POST /postings/{id}/reversal`† {date, reason}, step-up MFA (sensitive permission) |
| States | Already reversed; date in a locked period (refused, with the next open date); reversing would take a landlord or deposit ledger below zero (refused with the shortfall) |
| Database rule | One reversal per posting, mirror lines, never across a locked period, re-validated when posted (FC-4, FC-5, FC-27) |
| Security | Reason required and audited; the original stays visible |

### FP-4 Manual journal: prepare

```text
┌ Manual journal ─────────────────────────────────────────────────────────────────────────┐
│ Date [14 Mar 2026]  Currency [GHS ▾]  Reason [Bank charge not yet recorded       ] *    │
│ Lines                                                                                    │
│  Account [Operating bank ▾ Ops GHS ••1180]  Party [—]            Debit [     ] Credit [25.00] │
│  Account [Bank charges (agency) ▾]          Party [—]            Debit [25.00] Credit [    ] │
│  [+ Add line]                                         Totals     25.00          25.00   ✓ │
│ ⓘ Client and deposit accounts cannot be used in a manual journal without a source.      │
│ ⓘ A second person with finance.post must approve before it posts.                       │
│                                                   [Cancel]  [Save as open]  [Submit]    │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | Record what no operational record covers, with a second person (P9-D14, readiness R9; restricted accounts proposed in W9-D6) |
| Roles | `finance.post` (Own, Acc; company-wide) |
| Data | Ledger accounts `GET /ledger-accounts`†; parties by account type |
| Actions | `POST /postings` {source: manual, lines, reason}† (open); Submit sends it for approval |
| States | Unbalanced (Submit disabled, difference shown in words); one currency only; restricted accounts refused (W9-D6); would take a landlord or deposit ledger or a client or deposit bank account below zero (refused by the database) |
| Database rule | Balanced per currency (FC-1); preparer recorded as the signed-in member (FC-8) |
| Security | Reason required; audited on create and on submit |

### FP-5 Manual journal: approve or reject

| | |
|---|---|
| Purpose | Second-person approval of a manual journal (P9-D14) |
| Roles | `finance.post`, company-wide, and not the preparer |
| Data | `GET /postings/{id}`† |
| Actions | Approve and post `POST /postings/{id}/approve`†; Reject `POST /postings/{id}/reject`† {reason} |
| States | Preparer sees "Waiting for another member to approve"; date fell into a locked period since preparation (refused) |
| Database rule | A manual journal posts only with a preparer holding `finance.post` and a different approver holding `finance.post` company-wide (P90-D12, FC-8, FC-19); client ↔ operating transfers also need the second approval (P90-D4). Ledger and bank-account limits apply to manual journals as to every posting (FC-6). Restricted accounts (W9-D6) are added by F7 |
| Security | Confirmation restates the lines and totals (Phase 3 07 §3) |

### FP-6 Ledger view

```text
┌ Landlord ledger · Akosua Boateng · GHS ── [Property ▾ All] [From ▾] [To ▾] [Export CSV] ┐
│ Date        Posting        Description                         Debit     Credit   Balance │
│ 01 Mar 2026 —              Opening balance                                       5,600.00 │
│ 03 Mar 2026 PST-2026-0350  Rent received · Osu Court · Flat 1A           4,500.00 10,100.00│
│ 03 Mar 2026 PST-2026-0350  Management fee 10% + tax                630.00          9,470.00│
│ 13 Mar 2026 PST-2026-0411  Payout PAY-2026-0031                  3,900.00          5,570.00│
│ Available to pay: 4,970.00 = balance 5,570.00 − float 500.00 − committed 100.00   [Why?] │
└───────────────────────────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | One party's money, per currency (FIN-02) |
| Roles | `finance.view` in scope; landlords use PL-5 only |
| Data | `GET /ledgers/{kind}/{partyId}?currency&from&to`† (kind: landlord, tenant, deposit, supplier, agency, commission) |
| Actions | Export CSV (`report.export`); "Why?" opens the available-funds breakdown |
| States | Party with two currencies: a currency switcher, never a combined balance |
| Database rule | Available = ledger − float − committed obligations (FC-7, FC-21) |
| Security | Tenant ledger shown to staff only; the Phase 7 computed lease ledger stays on the lease (RL-1) |

## 5. Bank

### FB-1 Bank accounts

| | |
|---|---|
| Purpose | The company's client-money, deposit-holding and operating accounts |
| Roles | View: `finance.view`; add or change: `bank_account.manage` (Own, Acc), step-up |
| Data | `GET /bank-accounts`† (purpose, currency, office, `last4`, opening balance status, last reconciliation) |
| Actions | Add or edit `POST/PATCH /bank-accounts`†; opening balance FB-2; import FB-3; reconcile FB-4 |
| States | "Opening balance not approved: postings to this account are refused" until FB-2 completes |
| Database rule | One currency per account (FC-11); account opens at an approved balance (FC-17) |
| Security | Numbers encrypted (ADR-007), shown as `last4`; full number never shown on this screen |

### FB-2 Opening balance: propose and decide

| | |
|---|---|
| Purpose | Start an account from verified evidence (P9-D19, P90-D6) |
| Roles | Propose: `finance.post` in the account's office scope; decide: `finance.post`, a different member |
| Data | `GET /bank-accounts/{id}/opening-balance`† |
| Actions | Propose `POST …/opening-balance`† {date, amount, evidence reference, document}; decide `POST …/opening-balance/decision`† {approve | reject, reason} |
| States | Proposed (waiting for another member); rejected (propose again); approved (fixed) |
| Database rule | Evidence required; proposer ≠ decider (FC-17) |

### FB-3 Import a bank statement

```text
┌ Import statement · Client GHS ••4821 ──────────────────────────────────────────────┐
│ File [statement-march.ofx]  Format: OFX (detected)                                │
│ Statement period 01 Mar 2026 – 31 Mar 2026  Opening 405,000.00  Closing 412,300.00│
│ ✓ Continues from the last statement (closing 405,000.00 on 28 Feb 2026)           │
│ 212 lines · 3 already imported (skipped by fingerprint)                           │
│ Suggestions: 180 lines have one likely match · 29 have none                       │
│                                                     [Cancel]   [Import]           │
└───────────────────────────────────────────────────────────────────────────────────┘
CSV: column mapping saved per account [Date ▾][Description ▾][Amount ▾ | Debit/Credit ▾][Balance ▾]
```

| | |
|---|---|
| Purpose | Bring bank evidence in (FIN-05, P9-D10) |
| Roles | `finance.post` in the account's office scope |
| Data | Last batch per account; the saved CSV mapping (W9-S2) |
| Actions | `POST /bank-accounts/{id}/statements`† (file; batch created; lines fingerprinted) |
| States | Gap or overlap with the previous statement (refused with the dates); opening ≠ previous closing (refused); malformed or unknown file (refused with the line number); duplicate lines skipped and counted |
| Database rule | Continuous series with balances that agree (FC-12) |
| Security | File scanned before parsing; nothing is matched automatically |

### FB-4 Reconciliation workspace

```text
┌ Reconcile Client GHS ••4821 · Mar 2026 ─── [Unmatched ▾] [Search] ──────────────────────────────┐
│ Bank lines                                   │ Suggested match                                   │
│ 03 Mar  +4,500.00  TRF ADJEI Y RCP188   ▸    │ Receipt RCP-2026-000188 · Yaw Adjei · 4,500.00   │
│ 13 Mar  −3,900.00  PAY0031 BOATENG      ▸    │   same amount · date 0 days · reference matches   │
│ 15 Mar     −25.00  CHARGES              ▸    │ [Confirm match]  [Choose another]  [Ignore…]      │
│ 20 Mar  +1,200.00  CASH DEP             ▸    │ No suggestion. [Find a record]                    │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | Match each bank line to its record, by a person (FIN-05, §7.4 steps 1–2) |
| Roles | `finance.post` in the account's office scope |
| Data | `GET /bank-accounts/{id}/lines?status`†, suggestions per line (amount, date window, reference) |
| Actions | Confirm `POST /bank-lines/{id}/matches`†; unmatch `DELETE …/matches/{matchId}`† (records who and why); ignore {reason} |
| States | Line already matched elsewhere; record already matched; amount differs (refused); line in a completed reconciliation (read-only) |
| Database rule | Match safeguards: one live match per line, amounts and currency agree, matches never rewritten (FC-12, FC-13) |
| Security | Each confirmation audited with the member |

### FB-5 Complete a reconciliation

```text
┌ Complete reconciliation · Client GHS ••4821 · 31 Mar 2026 ──────────────────┐
│ Bank statement closing     412,300.00                                        │
│ Cash book (posted lines)   412,300.00   ✓ agrees                            │
│ Client ledgers (sum)       412,300.00   ✓ agrees                            │
│ Unmatched lines            0                                                 │
│ Prepared by Kwame Asante · Review by another member                          │
│                                        [Cancel]  [Complete review]           │
└──────────────────────────────────────────────────────────────────────────────┘
With a difference:  Difference QAR 1,500.00 · 2 unmatched lines
  Explanation [ … ] *   Approval by a member with finance.post other than the preparer
```

| | |
|---|---|
| Purpose | Three-way agreement per account and date (P9-D3) |
| Roles | Prepare and review: `finance.post` in scope, different members; difference approval: `finance.post`, another member |
| Data | `GET /bank-accounts/{id}/reconciliations/{date}`† |
| Actions | Prepare `POST …/reconciliations`†; review and complete `POST …/{id}/complete`†; approve difference `POST …/{id}/difference-approval`† {explanation} |
| States | Draft; completed (read-only); difference not approved (period cannot lock) |
| Database rule | Differences quantified and explicitly approved; preparer ≠ reviewer (FC-18) |

## 6. Supplier invoices

### FI-1 Supplier invoices list

| | |
|---|---|
| Purpose | Bills to approve and pay (FIN-01, P8-D3, M3-R1) |
| Roles | `supplier_invoice.manage` (Own, Acc all; PM office), `supplier_invoice.approve` (Own, Acc), `finance.view` read |
| Data | `GET /supplier-invoices?filter[status]&filter[chargeableTo]&filter[propertyId]&filter[supplierId]&filter[due]`† |
| Actions | Enter FI-2; Approve FI-3; request payout FO-2 |
| States | Status in words: Received, Approved, Scheduled, Paid, Disputed, Void; due date overdue in words |

### FI-2 Supplier invoice record and entry

```text
┌ Supplier invoice · CoolAir Ltd · INV-7781 · Received ──────────── [Approve…] [⋯ Dispute · Void] ┐
│ Work order WO-2026-0031 (closed) · Osu Court · common areas · accepted quote GHS 1,400.00        │
│ Amount 1,400.00  Tax 0.00 (no code) · Total GHS 1,400.00 · Due 30 Mar 2026                      │
│ Charge to: Landlord Akosua Boateng (agreement MGT-2026-0004, expense limit GHS 1,500.00)        │
│ Landlord approval: not required (within limit and quote)                                         │
│ Entered by Ama Owusu (PM) 14 Mar · Document: invoice-7781.pdf                                    │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | One bill, its evidence and who pays |
| Roles | View in scope; enter and edit while Received: `supplier_invoice.manage` |
| Data | `GET /supplier-invoices/{id}`†; from a closed work order its supplier invoice document and actual cost (Phase 8) |
| Actions | `POST /supplier-invoices`†, `PATCH …/{id}`† (while Received and in an open period); Dispute, Void {reason} |
| States | Duplicate number for the supplier (refused); in a locked period: financial terms frozen; landlord approval required and missing (Approve disabled with the reason) |
| Database rule | Entry identity fixed (FC-24); approval follows the landlord's limit and the quote (FC-9); locked period freezes terms (FC-27) |

### FI-3 Approve an invoice

```text
┌ Approve INV-7781 · GHS 1,400.00 ─────────────────────────────────────────────┐
│ Charged to landlord Akosua Boateng · Osu Court                               │
│ Available after commitments: GHS 1,100.00   Shortfall: GHS 300.00            │
│ ( ) Wait for funds                                                           │
│ (•) Approve with an agency advance of GHS [300.00] (provisional until G5)    │
│     The agency pays the shortfall from operating funds; recovered from the   │
│     landlord's future income. Needs a member with payout.approve.            │
│                                          [Cancel]  [Approve]                 │
└──────────────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | Approve a bill by someone other than its creator (P9-D7) |
| Roles | `supplier_invoice.approve` (Own, Acc), not the creator; an agency advance also `payout.approve`, company-wide, by another member than the preparer |
| Data | Committed funds per landlord `GET /supplier-invoices/{id}/funds-check`† |
| Actions | `POST /supplier-invoices/{id}/approve`† {advanceAmount?} |
| States | Creator sees "Another member must approve"; no active management agreement on the property (refused); advance larger than the shortfall or than the total (refused) |
| Database rule | Approver ≠ creator; committed funds checked; advance explicit, second-person and capped (FC-8, FC-26, R1 to R5 of §13 of the P9-0 report) |
| Security | Advance accounting is provisional until G5 (shown in the dialog) |

## 7. Fee invoices

### FF-1 Fee invoices list and FF-2 Fee invoice record

```text
┌ FI-2026-000014 · Draft · Seller: Kofi Owusu ──────────────── [Issue…] [Delete draft] ┐
│ Deal DL-2026-0007 · 12 Palm Close · completed 10 Mar 2026                            │
│ Line: Sales fee 2% of GHS 900,000.00          18,000.00   Tax [code ▾] (not reviewed) │
│ Total GHS 18,000.00 + tax                                                             │
│ Number allocated when issued · Legal wording for your market not reviewed (#23)       │
└───────────────────────────────────────────────────────────────────────────────────────┘
Issued: frozen · [Credit note…] (reason required)
```

| | |
|---|---|
| Purpose | Invoice sellers and landlords for agency fees (P9-D9, §7.1 step 12) |
| Roles | View: `finance.view`; draft, issue, credit note: `finance.post` (company-wide) (W9-D5) |
| Data | `GET /fee-invoices`†, `/{id}`† (tables do not exist: W9-S1) |
| Actions | Create from a completed deal or an agreement's fee `POST /fee-invoices`†; issue `POST …/{id}/issue`† (gapless number allocated in the transaction); credit note `POST …/{id}/credit-notes`† {reason, lines} |
| States | Draft; issued (frozen); credited (partly or fully); market review missing: issue refused for live companies (readiness R3) |
| Database rule | To be added in F2 (W9-S1): gapless per-company numbering under a row lock, frozen once issued |

## 8. Statements and payouts

### FS-1 Statement run

```text
┌ Statement run · Mar 2026 · [Currency GHS ▾] · [Office ▾ All] ───────────────── [Generate drafts] ┐
│ Landlord            Properties  Opening    Income     Fees    Expenses  Payouts   Closing  Status│
│ Akosua Boateng      2           5,600.00  4,500.00   630.00   1,400.00  3,900.00 4,170.00 Draft  │
│ Kwesi Mensah        1               0.00  2,000.00   280.00       0.00      0.00 1,720.00 —      │
│ 21 to issue · 4 issued · 1 void                                    [Issue selected (step-up)]    │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | Statements for every landlord with activity (FIN-03, §7.2 step 8) |
| Roles | View: `statement.view` (Own, Adm, Acc all; PM office); generate and issue: `statement.issue` (company-wide) |
| Data | `GET /statements?periodId&currency`†; generation `POST /statement-runs`† (set-based, budget 60 s for 5,000 landlords) |
| Actions | Generate drafts; open FS-2; issue selected (each statement checked; failures listed with reasons) |
| States | Run in progress (per row status); landlord with two currencies appears once per currency; opening ≠ previous closing (refused) |
| Database rule | Complete, exclusive, continuous; closing = opening + income − fees − expenses − payouts (FC-10, 0010) |

### FS-2 Statement record and issue

| | |
|---|---|
| Purpose | One landlord's statement, its lines and PDF |
| Roles | As FS-1 |
| Data | `GET /statements/{id}`† (lines from the landlord's ledger only) |
| Actions | Issue `POST /statements/{id}/issue`† (frozen; PDF generated, DOC-04); void with a superseding statement `POST …/{id}/void`† {reason} in an open period |
| States | Draft; issued (frozen, PDF link); void (reason, superseded by) |
| Security | Tenant names hidden by default (W9-D4): lines show property, unit and lease reference |

### FO-1 Payouts list and FO-2 Request a payout

```text
┌ Request a payout ─────────────────────────────────────────────────────────────────┐
│ Landlord [Akosua Boateng ▾]  Currency GHS  From account [Client GHS ••4821 ▾]     │
│ Available to pay GHS 4,970.00 (balance 5,570.00 − float 500.00 − committed 100.00)│
│ Amount [3,000.00]  Pay to [Payee account GCB ••3307 ✓ verified ▾]                 │
│ Reference [Mar 2026 statement]                                                    │
│ ⓘ Another member with payout.approve must approve. EstatePro records the payment │
│   and exports a payment file; it does not send money.                            │
│                                                  [Cancel]  [Request]             │
└───────────────────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | Pay a landlord or supplier from client money (§7.2 step 8, P9-D6) |
| Roles | List: `finance.view`; request: `payout.request` (Own, Acc) in the landlord's office scope |
| Data | `GET /payouts?filter[status]`†; available funds `GET /ledgers/landlord/{id}/available?currency&accountId`† |
| Actions | `POST /payouts`† {payee, amount, currency, account, payeeAccountId, statementId?, supplierInvoiceId?} |
| States | Amount above available (refused with the figure); currency other than the money held (refused); payee account unverified or on hold: the request is accepted but approval, sending and payment are refused until verification and the hold end, shown on the request (W9-D7) |
| Database rule | Payout ≤ verified available funds; reservation on approval (FC-7, FC-21) |

### FO-3 Payout actions

The full permission matrix, with what the database enforces today and what F3 must add, is W9-D8 in the verification report (§5.8). In short:

| Action | Permission (who may not) | Rule shown |
|---|---|---|
| Approve (step-up) | `payout.approve` in scope; not the requester (database) | Available funds, payee verification and hold re-checked (FC-7, FC-20) |
| Generate payment file (step-up) | `payout.approve` in scope; not the requester (proposed) | Approved payouts only; numbers unmasked only inside the file; audited (P9-D17) |
| Record submission to the bank (mark sent) | `payout.approve` in scope; not the requester (proposed) | Recorded, not executed; payee verification and hold re-checked (database, FC-20) |
| Confirm paid | `finance.post` with reliable supporting evidence; a manually matched bank line alone is not proof (C1); not whoever approved, generated the file or recorded submission (proposed) | The payout names its own posting only once paid (FC-25) |
| Record failure {reason} | `finance.post` in scope (proposed) | Reason required (database, 0010); funds return to available |
| Cancel an approved payout {reason} (step-up) | `payout.approve` in scope (database, 0049) | Releases its reservation |
| Reconcile | `finance.post`; reviewer not the preparer (database, FC-18) | FB-4, FB-5 |

### FO-4 Payee accounts (contact record panel)

| | |
|---|---|
| Purpose | Where money goes, protected against changed details (P90-D10) |
| Roles | View masked: `finance.view`; add, change, verify, reveal: `bank_details.manage` (step-up) |
| Data | `GET /contacts/{id}/payment-accounts`† (masked, status, hold until) |
| Actions | Add or change (enters unverified); verify (a different member, with how it was confirmed) |
| States | Unverified; verified; on hold until a time after a change (company setting `finance.payee_change_hold_hours`) |
| Database rule | Changer ≠ verifier; changes reset verification; hold enforced (FC-20) |
| Security | Every reveal audited |

## 9. Commissions and period close

### FC-1W Commissions list and FC-2W Commission record

| | |
|---|---|
| Purpose | Agents' commissions from deals to payment (FIN-04, §7.1 step 12) |
| Roles | View: `commission.view` (agents: their own); manage: `commission.manage` (Own, Acc); approve: `commission.approve` (Own, Acc all; SM office), not the agent and not the creator |
| Data | `GET /commissions?filter[status]&filter[agentId]`†, `/{id}`† (deal, plan snapshot, split, calculation) |
| Actions | Approve; hold {reason}; mark payable (once the agency fee is received, P9-D8); mark paid {payroll reference}; adjustment (clawback) |
| States | Pending; approved; payable; paid (fixed); held; cancelled; an agent sees status only and cannot act |
| Database rule | Agent ≠ approver, creator ≠ approver, paid commission fixed, period by the agency's time zone (FC-8, FC-24, FC-27) |

### FL-1 Financial periods and FL-2 Period close checklist

```text
┌ Close Mar 2026 ─────────────────────────────────────────────────────────────┐
│ ✓ All bank lines matched or ignored with a reason (3 accounts)              │
│ ✓ Reconciliations completed on 31 Mar 2026 (3 of 3); differences approved   │
│ ✗ Open postings: 2  [Show]                                                  │
│ ✓ Statements issued for every landlord with activity (25)                   │
│ Locking is final. Corrections after locking go in an open period.           │
│                                   [Cancel]  [Lock period (step-up)] (disabled) │
└─────────────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | Close the month only when it is complete (FIN-08, §7.4 step 7, P9-D11) |
| Roles | View: `finance.view`; lock: `period.lock` (Own, Acc; company-wide), step-up |
| Data | `GET /financial-periods`†; `GET /financial-periods/{id}/checklist`† (budget 10 s for the largest company) |
| Actions | Create the next period; lock `POST /financial-periods/{id}/lock`† |
| States | Any failing item disables Lock and names the records; locked (final, by whom and when) |
| Database rule | Locked period final; writes into it refused everywhere (FC-5) |

### FL-3 Journal export

| | |
|---|---|
| Purpose | Balanced CSV for the company's accounting system (FIN-07, P9-D15) |
| Roles | `finance.view` and `report.export` |
| Data | `GET /financial-periods/{id}/journal.csv`† (account, party reference, currency, debit, credit, tax code, source reference) |
| States | Open period: export marked "provisional (period open)" in the file name and first row |
| Security | No bank numbers; party names per the export's privacy rule; export audited |

## 10. Landlord portal and panels on existing screens

### PL-5 Landlord: statements

```text
┌ Statements ── [Currency ▾ GHS] ──────────────────────────────┐
│ Mar 2026  Closing GHS 4,170.00   Issued 2 Apr   [View] [PDF]│
│ Feb 2026  Closing GHS 5,600.00   Issued 3 Mar   [View] [PDF]│
└──────────────────────────────────────────────────────────────┘
View: opening, income by property and unit, fees, expenses, payouts, closing; each line's date and description
```

| | |
|---|---|
| Purpose | Landlords see their issued statements (LET-11, FIN-03, flow E) |
| Roles | LL (`statement.view`, linked; multi-factor sign-in as P7-D12) |
| Data | `GET /portal/landlord/statements`†, `/{id}`†, `/{id}/pdf`† (issued statements of the landlord's own properties only) |
| States | None issued yet; void statements shown as "Replaced by …" |
| Database rule | Portal policy: issued statements of the linked contact only (P9-0) |
| Security | Tenant names per W9-D4; no other landlord's figures; downloads audited |

### Panels

| ID | Screen | Change |
|---|---|---|
| X-L9 | Lease record (LS-3) | Ledger tab keeps the Phase 7 computed ledger; a "Posted ledger" link for `finance.view` once F1 reconciles the two |
| X-P5 | Property record | Finance tab: landlord statements and supplier invoices for the property (`finance.view` or `statement.view`) |
| X-C5 | Contact record (C-2) | Payee accounts FO-4; landlord ledger link; supplier invoices |
| X-A2 | Management agreement (MA-2) | Fee terms, float and payout terms read-only, linking to the landlord ledger |
| X-W2 | Work order (MR-10) | After close: "Supplier invoice INV-…" link and its status |
| X-D10 | Deal record | Commission and fee invoice status |
| X-PL2 | Landlord home (PL-1) | "Latest statement" card per currency (Phase 3 06 §11) |

## 11. Mobile, accessibility, localisation

| Device | Available |
|---|---|
| Phone, staff | FD-1, lists and records read-only; every approval, issue, lock, reverse and match says "Open on a larger screen" (W9-D2). Screen size never decides authorisation: the same server permissions, step-up and database controls apply on every device (C2) |
| Tablet | Everything |
| Portal | PL-5 at 320 px |

- WCAG 2.2 AA (ADR-002). Status, agreement (✓, ⚠, ✗) and differences always in words as well as icons; never colour alone.
- Every consequential action's confirmation restates the amounts, accounts and parties (Phase 3 07 §3); sensitive permissions ask for the second factor.
- Debit and credit columns have header text and row headers for screen readers; totals are announced with their currency.
- Amounts use the currency's minor unit, the currency code next to every amount, and `<bdi>` for references and names; Arabic uses Arabic-Indic digits only where the user's locale does, with debits and credits still aligned by column, not by sign.
- English and Arabic labels for every status, account kind and rule message; database refusals mapped to messages and codes (P90-R6).
- axe in English and Arabic at desktop and 320 px on every screen (F8).

## 12. States per screen (beyond the standard set)

| Screen | Extra states |
|---|---|
| FD-1, FL-2 | No periods; difference not explained; checklist failing items |
| FP-3, FP-5 | Locked period; ledger would go below zero; preparer cannot approve |
| FB-2 to FB-5 | Opening balance not approved; gap in statements; difference awaiting approval |
| FI-2, FI-3 | Landlord approval missing; no active agreement; shortfall and advance |
| FF-2 | Market wording not reviewed; issued; credited |
| FS-1, FS-2 | Two currencies; opening ≠ previous closing; void and superseded |
| FO-2, FO-3, FO-4 | Above available; payee unverified or on hold; requester cannot approve |
| FC-2W | Agent's own; fee not yet received |
| PL-5 | None issued; replaced |
