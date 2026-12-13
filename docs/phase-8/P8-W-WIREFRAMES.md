# Phase 8 · P8-W · Wireframes: work orders, triage, quotes and approval, technician jobs, planned maintenance, portals

| | |
|---|---|
| Status | **Approved** (product owner, 13 December 2026), with W8-D1 to W8-D8. M1 to M5 build their endpoints; M6 builds these screens |
| Builds on | Phase 3 design set (`docs/phase-3-ui-ux/`): shell, tokens (work-order status colours, 01), record page pattern (07 §1), tables, forms, filters, empty and error states; information architecture (02: Maintenance section, My jobs); maintenance dashboard (06 §7); My jobs (06 §10); technician job (07 §2.6); landlord quote approval (07 §2.7); portal homes (06 §11); flow D (03). Phase 7 wireframe conventions (`docs/phase-7/P7-W-WIREFRAMES.md`). Those rules apply here and are not repeated |
| Backed by | The schema (migrations 0009, 0011, 0042) and the approved Phase 8 readiness report (workflows §5, portals §6, rules §7, decisions P8-D1 to P8-D18). The maintenance API does not exist yet: each screen names the endpoint M1 to M5 must provide (verification report §3) |

These are low-fidelity structural wireframes. They fix content, order, actions, permissions and states, not visual styling. Names, amounts, dates, references and SLA times in the drawings are illustrative placeholders. They are not data, defaults, legal values or business rules.

## How to read this document

Each screen has a drawing and a specification block: **Purpose**, **Roles** (permission and scope; roles not listed never see the screen), **Data** (planned endpoint, † when M1 to M5 must add it), **Actions** (endpoint and permission), **States** (screen-specific; every screen also has the standard states of Phase 3 03 §8), **Security**.

Role abbreviations as P7-W: Own, Adm, PM, Ag, Acc, SM, MS (maintenance staff), LL (landlord, portal), Tn (tenant, portal).

Maintenance permissions (migration 0014):

| Permission | Own | Adm | PM | Ag | Acc | MS | LL | Tn |
|---|---|---|---|---|---|---|---|---|
| `maintenance.view` | all | all | office | own | all | assigned | linked | linked |
| `maintenance.create` | all | all | office | own | — | — | linked | linked |
| `maintenance.update` | all | all | office | — | — | assigned | — | — |
| `maintenance.assign` | all | all | office | — | — | — | — | — |
| `maintenance.approve` | all | — | office | — | — | — | linked | — |
| `maintenance.close` | all | all | office | — | — | — | — | — |

Approved rules these screens show, not re-decide:

| Rule | Decision |
|---|---|
| Lifecycle §12.4; reopen on "not fixed"; Closed and Cancelled final | P8-D4, P8-0 |
| SLA due times set at triage and stored; hold does not pause | P8-D5 |
| Working hours per office; public holidays only when reviewed | P8-D6 |
| Supplier insurance on file or an audited override | P8-D7 |
| No supplier portal; technicians are Maintenance Staff members (assigned scope) | P8-D8 |
| Landlord approval above the agreement's limit; no limit: every quoted job; no agreement: no landlord step | P8-D9 |
| Portal visibility by capacity and audience; no costs or internal notes for tenants | P8-D10 |
| Phone web, no offline | P8-D11 |
| Planned maintenance: weekly, monthly or yearly with an interval | P8-D12 |
| Unit "Under maintenance" set and cleared by a person | P8-D14 |
| Emergency categories and guidance are company text | P8-D15 |
| Completion evidence: a note; photos where required; the supplier invoice | P8-D16 |
| Costs recorded; tenant recharge as a lease charge; landlord postings Phase 9 | P8-D3 |

## 1. Screen index

| ID | Screen | Device notes |
|---|---|---|
| **Shell** | | |
| SH-4 | Navigation: Maintenance section, My jobs, badges | Desktop sidebar, tablet rail, phone menu and bottom bar |
| **Work orders** | | |
| MR-1 | Work orders list | Table; cards on phone |
| MR-2 | Report a problem (staff) | Full-page form; dialog from a lease, unit or inspection item |
| MR-3 | Work order record | Record page with tabs |
| MR-4 | Triage: priority, duplicate check, unit availability | Dialog |
| MR-5 | Assign and schedule | Dialog |
| MR-6 | Quotes: add, accept; send for landlord approval | Tab in MR-3, dialogs |
| MR-7 | Record a landlord's written decision (staff) | Dialog |
| MR-8 | Hold, resume, cancel | Dialogs |
| MR-9 | Complete with evidence | Dialog (phone: TJ-3) |
| MR-10 | Close: cost, who pays, recharge, unit availability | Dialog |
| **Planned maintenance** | | |
| PM-1 | Planned maintenance list | Table |
| PM-2 | Schedule: new or edit | Dialog |
| **Suppliers** | | |
| SU-1 | Suppliers list with insurance status | Table |
| **Dashboard, jobs and settings** | | |
| MD-1 | Maintenance dashboard | Page (Phase 3 06 §7) |
| TJ-1 | My jobs (#10) | Phone first (Phase 3 06 §10) |
| TJ-2 | Job detail | Phone first (Phase 3 07 §2.6) |
| TJ-3 | Record work, add photos, complete | Phone sheets |
| ST-3 | Maintenance settings | Settings page |
| **Portals** | | |
| PT-5 | Tenant: report a problem | All devices |
| PT-6 | Tenant: my repairs and a repair | All devices |
| PL-3 | Landlord: approvals (Phase 3 07 §2.7) | All devices |
| PL-4 | Landlord: maintenance on my properties | All devices |
| **Panels on existing screens** | | |
| X-P4 | Property record: Maintenance tab | |
| X-U2 | Unit: "Under maintenance" with its work order | |
| X-L8 | Lease record: Maintenance tab | |
| X-I4 | Inspection item: "Create work order" | IN-2 |
| X-C4 | Contact record (supplier): insurance and jobs | C-2 |

---

## 2. Shell

### SH-4 Maintenance navigation

```text
┌──────────────────────┬──────────────────────────────────────────────┐
│ Home                 │                                              │
│ ▸ Dashboards         │                                              │
│   Maintenance        │                                              │
│ ...                  │                                              │
│ Maintenance          │                                              │
│   Work orders   [7]  │  ← open and unassigned, in scope             │
│   Approvals     [2]  │  ← awaiting landlord approval                │
│   Planned            │                                              │
│   Suppliers          │                                              │
│ Settings             │                                              │
│   Maintenance        │                                              │
└──────────────────────┴──────────────────────────────────────────────┘
Phone, Maintenance Staff:  [ My jobs ] [ Search ] [ Account ]
```

| | |
|---|---|
| Purpose | Reach work orders and queues by role (Phase 3 02) |
| Roles | Maintenance section: `maintenance.view` except MS and portal roles. My jobs: MS (landing page for MS). Settings → Maintenance: `settings.manage` |
| Data | Badges: `GET /work-orders?filter[queue]=unassigned&limit=100`†, `?filter[queue]=awaiting_approval`†, counted in scope (as L6-D1: 99+) |
| States | Badges hidden at zero; MS sees only My jobs and the job detail |
| Security | Navigation follows permissions; the API refuses direct calls outside scope |

## 3. Work orders

### MR-1 Work orders list

```text
┌ Work orders ─── [Search ref, unit, title] [Status ▾] [Priority ▾] [Queue ▾ Unassigned · Breaching · Awaiting approval · On hold · To close] [Office ▾] [+ Report a problem] ┐
│ Reference      Priority   Unit / place               Category     Status          Due              Assigned       │
│ WO-2026-0044   Emergency  Flat 1A, Osu Court         Plumbing     Reported        ⚠ −0 h 40 (resp.) —   [Triage]   │
│ WO-2026-0039   Urgent     Shop 3, Ring Road          Electrical   In progress     5 h (resol.)     Yaw Mensah     │
│ WO-2026-0031   Routine    Osu Court · common areas   Lighting     Awaiting appr.  2 d              CoolAir Ltd    │
│ WO-2026-0020   Routine    Villa, Labone              Plumbing     Completed       —                Yaw Mensah  [Close] │
└──────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | Find work; work the queues (MNT-01) |
| Roles | `maintenance.view`: Own, Adm, Acc (all), PM (office), Ag (own: reported by them) |
| Data | `GET /work-orders?filter[status]&filter[priority]&filter[queue]&filter[officeId]&filter[propertyId]&filter[unitId]&filter[leaseId]&q=&sort=due`† |
| Actions | Open MR-3; Report a problem (`maintenance.create`); row actions Triage (`maintenance.assign`), Close (`maintenance.close`) |
| States | Due shows the response clock until first response, then resolution; breached is ⚠ with words ("overdue by 40 min"), not colour only; Cancelled and Closed hidden by default |
| Security | Scope by the property's office; search matches in-scope work orders only |

### MR-2 Report a problem (staff)

```text
┌ Report a problem ─────────────────────────────────────────────────────────────────────────┐
│ Where      Property [Osu Court ▾]  Unit [Flat 1A ▾ | Common areas]                       │
│            Current lease LSE-2026-000031 · Abena Darko (found automatically)            │
│ Reported by ( ) Tenant of the lease  (•) Someone else [Contact ▾]  ( ) Me                │
│            Channel [Phone ▾]  (phone, email, walk-in, inspection)                        │
│ What       Category [Plumbing ▾]   Title [Kitchen tap leaking                     ]      │
│            Description [ … ]  ⓘ No ID numbers or medical details (#35)                   │
│            Photos [+ Add] (scanned before they are kept)                                 │
│ ⚠ Gas is an emergency category: "Turn off the supply at the meter…" (your company text)  │
│ Access     Instructions [Key with the caretaker]  Availability [Weekday mornings]        │
│            ☑ Permission to enter if no one is in                                         │
│ Open work on this unit: WO-2026-0040 Plumbing · Reported 2 d ago  [Open]                 │
│                                               [Cancel]   [Report]   [Report and triage]  │
└───────────────────────────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | Record a problem from any channel (MNT-02, §7.3 step 1) |
| Roles | `maintenance.create`: Own, Adm (all), PM (office), Ag (own) |
| Data | Properties and units in scope (existing); live lease of the unit `GET /leases?filter[unitId]&filter[status]=live` (existing); open work on the unit `GET /work-orders?filter[unitId]&filter[open]=true`†; emergency categories and guidance from ST-3 `GET /settings/maintenance`† |
| Actions | `POST /work-orders`† (status Reported; reference WO-…); photos through the documents upload (W7-A1) and the photo link (W8-S1); "Report and triage" opens MR-4 |
| States | Emergency category shows the company's guidance (none set: no guidance shown, P8-D15); open work on the same unit and category listed as possible duplicates; photo still scanning |
| Security | Reporter chosen from contacts in scope; access instructions shown later only to staff and the active assignee (P8-D10) |

### MR-3 Work order record

```text
┌ WO-2026-0044 · Emergency · Reported ──── [Triage] [Assign] [⋯ Hold · Cancel] ─────────────────────────┐
│ Flat 1A, Osu Court · Lease LSE-2026-000031 · Reported by Abena Darko (tenant portal) 09:32         │
│ Response due 11:32 (in 40 min)   Resolution due tomorrow 09:32   Policy: Emergency (on the clock)  │
│ ┌ Overview ┬ Updates (3) ┬ Quotes (0) ┬ Work (0) ┬ Photos (2) ┬ History ┐                         │
│ │ Plumbing · Kitchen tap leaking                                                                   │
│ │ "The kitchen tap drips all night."                                                               │
│ │ Access: Key with the caretaker · Weekday mornings · Permission to enter ✓                       │
│ │ Assigned: —                       Scheduled: —                                                   │
│ │ Cost: estimate —  actual —  who pays —     Approval: not required (limit GH₵1,500, MGT-…-0004)  │
│ │ Unit availability: Available  [Mark under maintenance]                                           │
│ └──────────────────────────────────────────────────────────────────────────────────────────────────┘
└────────────────────────────────────────────────────────────────────────────────────────────────────────┘
Updates tab:  [Add update]  audience [Internal ▾ | Tenant | Landlord | All parties]
  09:40 Internal · Ama (PM): Called the plumber
  09:45 Tenant · Ama (PM): A plumber will call you today
  10:02 Tenant · Abena Darko: Still dripping
```

| | |
|---|---|
| Purpose | Everything about one job (MNT-01 to MNT-07) |
| Roles | `maintenance.view` in scope; buttons per permission and status |
| Data | `GET /work-orders/{id}`†; `/updates`†, `/quotes`†, `/work-logs`†, `/photos`†, `/history`† (status history and audit) |
| Actions | Triage MR-4, Assign MR-5, Quotes MR-6, MR-7, Hold/resume/cancel MR-8, Complete MR-9, Close MR-10; Add update `POST /work-orders/{id}/updates`† (`maintenance.update`; agents may add only to their own); unit availability (P8-D14) `POST /units/{id}/availability`† (`property.update`) |
| States | Closed and Cancelled read-only ("Report a new problem" links back); awaiting approval shows who must decide and since when; completed shows the tenant's confirmation or "not fixed" |
| Security | Every update names its audience before it is posted; internal is the default |

### MR-4 Triage

```text
┌ Triage WO-2026-0044 ────────────────────────────────────────────────┐
│ Priority (•) Emergency  ( ) Urgent  ( ) Routine  ( ) Planned         │
│   Emergency: response 2 h, resolution 24 h, on the clock             │
│   → response due 11:32 today, resolution due 09:32 tomorrow          │
│ Possible duplicates: WO-2026-0040 Plumbing, Flat 1A, Reported 2 d    │
│   ( ) Not a duplicate  ( ) Duplicate of WO-2026-0040 (cancel this)   │
│ Unit: ☐ Mark Flat 1A "Under maintenance" (blocks viewings and lets)  │
│                                       [Cancel]  [Save]  [Save and assign] │
└──────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | Set priority (starts the SLA, §7.3 step 2), handle duplicates, set unit availability |
| Roles | `maintenance.assign`: Own, Adm (all), PM (office) |
| Data | Priorities and targets `GET /sla-policies`†; office working hours (ST-3) |
| Actions | `POST /work-orders/{id}/triage`† {priorityCode, duplicateOf?, unitUnderMaintenance?} |
| States | Business-hours priority with no working hours set: "Runs on the clock: no working hours set for the Osu office" (P8-D6); public holidays not applied until reviewed (#23) |
| Security | Due times computed and stored by the server (P8-D5) |

### MR-5 Assign and schedule

```text
┌ Assign WO-2026-0044 ────────────────────────────────────────────────┐
│ ( ) Staff member [Yaw Mensah (Maintenance Staff) ▾]                  │
│ (•) Supplier     [CoolAir Ltd ▾]  Insurance: valid to 31 Mar 2027 ✓  │
│ Visit  [14/12/2026] [10:00]–[12:00]  (Africa/Accra, property time)   │
│ ☐ Tell the tenant the visit time (update to tenant)                  │
│                                              [Cancel]  [Assign]      │
└──────────────────────────────────────────────────────────────────────┘
Insurance missing or expired:
│ ⚠ CoolAir Ltd has no valid insurance on file (expired 1 Nov 2026).   │
│   Override with a reason [ … ]   (needs maintenance.approve; audited) │
```

| | |
|---|---|
| Purpose | Choose who does the work and when (MNT-04, §7.3 step 3) |
| Roles | `maintenance.assign` |
| Data | Members with Maintenance Staff role or `maintenance.update` `GET /members?filter[permission]=maintenance.update`† ; suppliers `GET /suppliers`† (SU-1) with insurance status |
| Actions | `POST /work-orders/{id}/assignments`† {membershipId | supplierContactId, scheduledStart, scheduledEnd, insuranceOverrideReason?}; reassign ends the previous assignment |
| States | Insurance missing or expired (P8-D7); member without access to the property's office; time in the past |
| Security | The assignee sees the job, its access instructions and the reporter's name and phone only while assigned (P8-D8, P8-D10) |

### MR-6 Quotes and approval

```text
Quotes tab
│ Supplier       Amount       Tax     Valid to     Document      Status                       │
│ CoolAir Ltd    GH₵2,400.00  —       20 Dec 2026  quote.pdf ✓   Submitted  [Accept] [Reject] │
│ ColdFix        GH₵2,900.00  —       18 Dec 2026  quote.pdf ✓   Rejected                     │
│ [+ Add quote]                                                                                │
│ Landlord approval: needed — GH₵2,400.00 is above the limit GH₵1,500.00 (MGT-2026-0004)       │
│ [Send to Kofi Owusu for approval]  or  [Record a written decision] (MR-7)                     │
```

| | |
|---|---|
| Purpose | Record quotes, accept one, get the landlord's approval when above the limit (MNT-05, P8-D9) |
| Roles | Add, accept, reject quotes: `maintenance.assign`; send for approval: `maintenance.assign` |
| Data | `GET /work-orders/{id}/quotes`†; the management agreement and its limit (existing) |
| Actions | `POST /work-orders/{id}/quotes`†; `POST /quotes/{id}/accept`†, `/reject`†; `POST /work-orders/{id}/approval-requests`† (status Awaiting approval, approval Pending; landlord notified through the outbox) |
| States | No agreement: "No landlord approval route: the agency decides" (P8-D9); agreement without a limit: approval needed for every quoted job; accepted quote is read-only (P8-0) |
| Security | Amounts per currency; an accepted quote cannot be edited (database) |

### MR-7 Record a landlord's written decision

```text
┌ Landlord decision ──────────────────────────────────────────┐
│ Kofi Owusu · Quote CoolAir Ltd GH₵2,400.00                   │
│ (•) Approved  ( ) Rejected   Reason [ … ] (required to reject)│
│ Evidence [email.pdf ✓]                                        │
│                                         [Cancel]  [Record]    │
└───────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | When the landlord answered outside the portal |
| Roles | `maintenance.approve`: Own (all), PM (office) |
| Actions | `POST /work-orders/{id}/approval`† {decision, reason?, documentId} — records the landlord contact as the approver with the evidence |
| States | Decision already recorded: read-only; a new quote starts a new round (P8-0) |

### MR-8 Hold, resume, cancel

| | |
|---|---|
| Purpose | Waiting for parts or access; duplicate or invalid requests |
| Roles | Hold, resume: `maintenance.update` (assignee or office staff); Cancel: `maintenance.close` |
| Actions | `POST /work-orders/{id}/hold`† {reason}; `/resume`†; `/cancel`† {reason, duplicateOf?} |
| States | Hold reason shown on MR-1 and to the tenant as "On hold: waiting for parts" only if the update audience includes the tenant; the SLA clock keeps running (P8-D5) |

### MR-9 Complete with evidence

```text
┌ Complete WO-2026-0044 ──────────────────────────────────────┐
│ What was done [ Replaced the tap cartridge ]   (required)    │
│ Photos (after) [+ Add]  required for Plumbing (ST-3)         │
│ Time [45] min  Materials [Cartridge × 1 · GH₵60.00] [+]      │
│ Supplier invoice [invoice.pdf ✓]  (supplier jobs)            │
│                                    [Cancel]  [Mark complete] │
└──────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | Completion evidence (MNT-06, P8-D16) |
| Roles | `maintenance.update`: assignee (MS assigned), office staff |
| Actions | `POST /work-orders/{id}/complete`† {note, photoIds, workLog, invoiceDocumentId?} |
| States | Missing required photo or invoice; work still on hold |

### MR-10 Close

```text
┌ Close WO-2026-0044 ──────────────────────────────────────────────┐
│ Actual cost [GH₵ 2,460.00]  (from the accepted quote and work)   │
│ Who pays (•) Landlord ( ) Tenant ( ) Agency ( ) Insurance         │
│          ( ) Warranty ( ) No cost (nil)                           │
│ Tenant pays: [☑ Add a repair recharge of GH₵ … to LSE-…-0031]     │
│ Landlord pays: posted to the landlord's statement with Finance    │
│ Unit Flat 1A is "Under maintenance": [☑ Make it available]        │
│ Tenant confirmation: confirmed fixed 15 Dec 2026                  │
│                                         [Cancel]   [Close]        │
└───────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | Confirm cost and responsibility and close (MNT-07, §7.3 step 7) |
| Roles | `maintenance.close`; the recharge also needs `rent.manage` |
| Actions | `POST /work-orders/{id}/close`† {actualCost, costResponsibility, recharge?: {leaseId, amount}, makeUnitAvailable?} |
| States | Cost required (0 for nil, database rule); landlord posting is Phase 9 and the screen says so (P8-D3); recharge only to the lease the job is on |
| Security | Closed is final; a recharge is a normal posted charge, corrected by adjustment (ADR-009) |

## 4. Planned maintenance

### PM-1 Planned maintenance list

```text
┌ Planned maintenance ── [Property ▾] [+ New schedule] ───────────────────────────────┐
│ Title                     Where                Repeats           Next due    Supplier │
│ Generator service         Osu Court            Every 6 months    1 Feb 2027  PowerCo  │
│ Fire extinguisher check   Ring Road shops      Every year        3 Mar 2027  —        │
└───────────────────────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | Recurring work (MNT-08) |
| Roles | View `maintenance.view` (not MS); manage `maintenance.assign` |
| Data | `GET /planned-maintenance`† |
| States | Inactive schedules hidden by default |

### PM-2 Schedule

| | |
|---|---|
| Fields | Title, property and unit, category, repeats every [n] [weeks / months / years] (P8-D12), first due date, lead time (days, default 14), supplier, priority |
| Actions | `POST /planned-maintenance`†, `PATCH /planned-maintenance/{id}`†, deactivate |
| States | "Next three due dates: …" preview in the property's time zone; work order created lead-time days before each (M4) |

## 5. Suppliers

### SU-1 Suppliers list

```text
┌ Suppliers ── [Search] [Insurance ▾ Valid · Expiring in 30 d · Missing] ──────────────┐
│ Supplier        Trades              Insurance              Open jobs   Last job         │
│ CoolAir Ltd     Air conditioning    Valid to 31 Mar 2027   2           12 Dec 2026      │
│ ColdFix         Air conditioning    ⚠ Expired 1 Nov 2026   0           3 Oct 2026       │
└───────────────────────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | Choose and keep suppliers compliant (P8-D7) |
| Roles | `maintenance.view` staff (not MS); insurance upload `document.upload` |
| Data | Contacts with the supplier relationship `GET /suppliers`† (insurance from their latest `insurance` document's `expires_on`) |
| Actions | Open the contact (X-C4); upload insurance (documents, type Insurance, expiry date required) |

## 6. Dashboard, technician jobs and settings

### MD-1 Maintenance dashboard

Drawn in Phase 3 06 §7 (SLA risk; Unassigned; Awaiting landlord approval; On hold; Completed, not closed; SLA performance last 90 days).

| | |
|---|---|
| Roles | PM (office) landing page addition; Own, Adm (all) |
| Data | `GET /dashboards/maintenance?filter[officeId]&filter[priority]`† — every figure links to MR-1 with the same filter, as RD-1 |
| States | SLA performance shows response and resolution met per priority for closed jobs of the last 90 days; the full report is Phase 11 |

### TJ-1 My jobs (#10)

```text
┌─────────────────────────────┐
│ My jobs          Mon 14 Dec │
│ ┌─────────────────────────┐ │
│ │ 10:00–12:00             │ │
│ │ Emergency · Plumbing    │ │
│ │ Flat 1A, Osu Court      │ │
│ │ Due 11:32 (in 40 min) ⚠ │ │
│ │ Assigned › Start        │ │
│ └─────────────────────────┘ │
│ ┌─────────────────────────┐ │
│ │ Not scheduled           │ │
│ │ Urgent · Electrical     │ │
│ │ Shop 3, Ring Road       │ │
│ │ In progress › Continue  │ │
│ └─────────────────────────┘ │
│ Done today (2) ›            │
├─────────────────────────────┤
│ [My jobs] [Search] [Account]│
└─────────────────────────────┘
```

| | |
|---|---|
| Purpose | The technician's day (Phase 3 06 §10, issue #10) |
| Roles | MS (assigned); any member with an active assignment |
| Data | `GET /me/jobs`† (active assignments, ordered by scheduled time then SLA due time) |
| States | No jobs: "Nothing assigned to you"; offline: "You're offline. Changes will not be saved until you reconnect." (Phase 3 07; P8-D11) |
| Security | Only assigned work; finished jobs disappear from the list when the assignment ends |

### TJ-2 Job detail

Drawn in Phase 3 07 §2.6: priority, category, place, due time, [Call] (the reporter's phone, only while assigned), [Directions] (property address), description, access and entry permission, photos, one primary button following the lifecycle (Start job → Mark complete), Add update · Add photo · Record time and materials.

| | |
|---|---|
| Data | `GET /me/jobs/{id}`† (the job, access details, tenant-audience and internal updates; no costs of other suppliers' quotes) |
| Actions | Start `POST /work-orders/{id}/start`†; hold, update, photo, work log, complete (TJ-3) |

### TJ-3 Record work and complete (phone)

Bottom sheets: Add update (audience Internal or Tenant), Add photo (camera through the browser, before/after), Record time and materials, Mark complete (MR-9 fields).

### ST-3 Maintenance settings

```text
┌ Maintenance settings ───────────────────────────────────────────────────────────────┐
│ Priorities and SLA targets                                                           │
│   Emergency  response [2] h  resolution [24] h  ☐ business hours only               │
│   Urgent     response [24] h resolution [72] h  ☐                                   │
│   Routine    response [72] h resolution [14] d  ☑                                   │
│   Planned    response [7] d  resolution [30] d  ☑    (operational defaults; P8-D5)   │
│ Working hours  Osu office  Mon–Fri [08:00]–[17:00]  Sat [09:00]–[13:00]  Sun closed │
│   ⓘ Public holidays are not applied: no reviewed calendar for Ghana yet (#23)       │
│ Emergency categories  ☑ Gas  ☑ Water supply  ☐ Electrical …                          │
│   Guidance shown to reporters [ … your text … ]                                      │
│ Photos required at completion for  ☑ Plumbing ☑ Structural …                         │
│                                                              [Save]                  │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

| | |
|---|---|
| Roles | `settings.manage` |
| Data | `GET/PUT /settings/maintenance`†; `GET/PUT /sla-policies`† (company overrides of the platform defaults) |
| States | Changes apply to new triage only (P8-D5); no guidance text: none shown |

## 7. Portals

### PT-5 Tenant: report a problem

```text
┌ Report a problem ────────────────────────┐
│ Flat 1A, Osu Court                       │
│ What is it about? [Plumbing ▾]           │
│ ⚠ Gas leak? Leave the flat and call …    │
│   (your landlord's guidance)             │
│ Short title [ ]                          │
│ What's wrong? [ ]                        │
│ Photos [+ Add]                           │
│ How do we get in? [ ]                    │
│ When are you in? [ ]                     │
│ ☐ You may enter if I'm not in            │
│ [ Send ]                                 │
└──────────────────────────────────────────┘
```

| | |
|---|---|
| Purpose | LET-10 repair requests (§7.3 step 1) |
| Roles | Tn with a running lease (P8-0: not a read-only ended lease) |
| Actions | `POST /portal/tenant/repairs`† (source tenant portal, reporter = the contact; database policy P8-0) |
| States | Reference and "We'll be in touch" after sending; ended lease: "Your tenancy has ended; contact the agency" |
| Security | Free-text hint "No ID or bank numbers" (#35) |

### PT-6 Tenant: my repairs and a repair

```text
┌ Repairs ──────────────────────────────── [Report a problem] ┐
│ WO-2026-0044  Kitchen tap leaking   In progress  Visit Mon 10:00 │
│ WO-2026-0012  Socket sparks         Closed 3 Nov                  │
└──────────────────────────────────────────────────────────────────┘
Repair WO-2026-0044 — status timeline, visit time, updates for tenants, [Add a message]
Completed: [ It's fixed ] [ Not fixed ]
```

| | |
|---|---|
| Data | `GET /portal/tenant/repairs`†, `/{id}`† (no costs, quotes, internal notes or other suppliers; supplier shown by name for access, P8-D10) |
| Actions | Message `POST /portal/tenant/repairs/{id}/messages`† (audience tenant); confirm `POST …/confirm`† {fixed: true | false} (not fixed reopens, P8-D4) |

### PL-3 Landlord: approvals

Drawn in Phase 3 07 §2.7: unit and category, quote amount, approval limit, supplier, quote PDF, manager's reason; [Approve] [Reject…] (reason required).

| | |
|---|---|
| Roles | LL (multi-factor sign-in, P7-D12) |
| Data | `GET /portal/landlord/approvals`† |
| Actions | `POST /portal/landlord/approvals/{workOrderId}`† {decision, reason?} |
| States | Already decided; quote superseded (new round) |

### PL-4 Landlord: maintenance on my properties

| | |
|---|---|
| Data | `GET /portal/landlord/repairs`† (requests on their units and common areas; landlord-audience updates; cost once closed) |
| Actions | Report a problem on a unit or common area they own or manage `POST /portal/landlord/repairs`† (source landlord portal; same form as PT-5 without the lease); message `POST …/{id}/messages`† (audience landlord) |
| States | Tenant names hidden (W8-D5) |

## 8. Panels on existing screens

| ID | Screen | Change |
|---|---|---|
| X-P4 | Property record | Maintenance tab: open and past work orders, planned schedules |
| X-U2 | Unit (property record, occupancy) | "Under maintenance · WO-2026-0044" with the link; set and cleared by a person (P8-D14) |
| X-L8 | Lease record (LS-3) | Maintenance tab: work orders on this lease; recharges show on the ledger (RL-1) |
| X-I4 | Inspection item (IN-2) | "Create work order" from a poor or damaged item (source inspection, photos carried) |
| X-C4 | Contact record (C-2), suppliers | Insurance (expiry) and jobs panel |
| X-PT | Tenant home (PT-1) | "Open repairs" card (Phase 3 06 §11) |
| X-PL | Landlord home (PL-1) | "Approvals waiting" and "Open maintenance" cards |

## 9. Mobile and tablet

| Device | Available |
|---|---|
| Phone, Maintenance Staff | TJ-1 to TJ-3: everything they do |
| Phone, other staff | MR-1, MR-3 read, MR-2, updates, MR-8; quotes, approval and close: "Open on a larger screen" (as W7-D3) |
| Tablet | Everything |
| Portals | Every portal screen at 320 px |

## 10. Accessibility (WCAG 2.2 AA, ADR-002)

- SLA state in words and an icon, never colour only ("Overdue by 40 min", "Due in 5 h").
- Lifecycle buttons name the action ("Mark complete"), and the confirm dialogs state the effect ("Closing is final").
- The audience of every update is chosen with a labelled radio group before posting; the posted update shows its audience in text.
- Photo buttons name the job and stage ("Add after photo for WO-2026-0044"); photos have the caption as alt text, or "Photo n of job …".
- Phone targets at least 44 px; the primary lifecycle button is the first focusable control after the job summary.
- axe in English and Arabic at desktop and 320 px on every screen (M6).

## 11. Localisation and right-to-left

- All labels in English and Arabic; categories and priorities from picklists in both languages.
- Times in the property's time zone with the zone named on SLA times; durations localised ("خلال ٤٠ دقيقة").
- Amounts per currency (ADR-003); references, names and addresses in `<bdi>`.

## 12. States per screen (beyond the standard set)

| Screen | Extra states |
|---|---|
| MR-2, PT-5 | Emergency guidance; possible duplicate; photo scanning; ended lease |
| MR-4 | Business hours with no working hours set; holidays not reviewed |
| MR-5 | Insurance missing or expired; override |
| MR-6, PL-3 | No agreement; no limit; decision recorded; new round |
| MR-9 | Required photo or invoice missing |
| MR-10 | Nil cost; tenant recharge; landlord posting with Finance; unit still under maintenance |
| TJ-1 | No jobs; offline |
| PT-6 | Completed awaiting confirmation; reopened |
