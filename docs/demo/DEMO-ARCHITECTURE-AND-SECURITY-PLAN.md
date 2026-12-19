# EstatePro Demo Architecture and Security Plan

| | |
|---|---|
| Date | 19 December 2026 |
| Purpose | A professional commercial demonstration of EstatePro for WiCareStore, using only fictional data, on infrastructure separate from production |
| Status | **Plan for approval.** No demo code has been written and nothing has been deployed |
| Application version demonstrated | `main` after Phase 8 (`06fb486`): Phases 1 to 8. Phase 9 Finance is not built and is not shown |
| Relationship to Phase 9 | None. This plan changes nothing in the Phase 9 financial architecture or decisions, and lives on its own branch (`demo/plan`) |

## 1. Summary and recommendation

**Recommended first version: a guided private demo**, presented live by EstatePro staff to invited WiCareStore attendees. It can be followed by **time-limited read-only evaluator accounts** for the same attendees. A fully interactive sandbox should wait until the production launch blockers it depends on are resolved: the penetration test (#21), the identity provider (#6) and the infrastructure and observability (#28).

Reasons:

- **No new application code.** EstatePro already supports a company in `read_only` status: the API refuses every write (`auth.guard.ts`) and the web app shows a read-only banner with no Create menu.
- **Smaller attack surface.** Strangers cannot write, upload files or store text, so most abuse paths are closed by design.
- **Best for a commercial presentation.** The presenter controls the story and the data stays pristine for every meeting.

## 2. Demo options compared

| | Guided private demo | Read-only interactive demo | Fully interactive sandbox |
|---|---|---|---|
| Who uses it | Presenter, watched by invited attendees | Invited evaluators, on their own | Anyone given an account, on their own |
| Writes | Presenter only (demo company `active`) | None (company `read_only`, enforced by the API) | Every visitor writes in their own company |
| Uploads and free text | Presenter only | None | Yes: malware scan, quotas, moderation risk |
| Application changes needed | None | None | Per-visitor provisioning and reset at scale; likely application work (self-service sign-up is not built) |
| Abuse exposure | Very low | Low | High |
| Dependency on launch blockers | Low | Medium (exposed to the internet for days) | High (#6, #21, #28) |
| Recommended | **Yes, first** | **Yes, as a follow-up for attendees** | Later, after launch blockers |

## 3. Separation from production

| Concern | Rule |
|---|---|
| Cloud account | A separate cloud account or project for the demo. No shared credentials, networks, buckets, databases, keys or DNS records with production |
| Database | A dedicated database instance holding only demo companies. Never restored from, replicated from or connected to production |
| Object storage | A dedicated bucket. Only fictional images and documents |
| Identity provider | A dedicated demo identity tenant or instance (§6), never production's |
| Domain | A separate hostname (for example `demo.` on a domain chosen by the product owner), separate certificates |
| Secrets | Separate values in the demo's own secret store; no production secret ever copied |
| Application build | The **same unmodified application images** built from a tagged `main` release; only configuration differs |
| Demo implementation | A separate repository (recommended name `estatepro-demo`) holding infrastructure as code, the fictional-data generator, the reset job, edge rules, presenter scripts and demo tests. **No demo code, flags or data in the application repository** |
| People | Production operators and demo operators use separate accounts; production access is never needed to run the demo |

If the demo ever appears to need an application change, that change goes through the normal phase process as a general feature (with tests, review and approval), never as demo-only code.

## 4. Fictional demonstration data

### 4.1 Rules

1. **Entirely fictional.** No production, customer, prospect (including WiCareStore) or personal data is copied into the demo, now or later.
2. **Generated, not copied.** A generator in the demo repository creates the data through EstatePro's own public API, so every record passes the same business rules and database controls as real use.
3. **Names:** invented people and companies. Before first use the product owner checks that the company and brand names do not match a real business in the target markets.
4. **Contact details:** e-mail addresses only under domains reserved for documentation (`example.com`, `example.org`, RFC 2606). Phone numbers only from ranges reserved for fiction or testing where the market has one (for example the UK's 07700 900000–900999); elsewhere an obviously invalid placeholder.
5. **Addresses:** invented street and building names in real cities, placed at neighbourhood level on the map, never on a real private home.
6. **Images:** photographs of buildings and rooms with a recorded licence (stock with a commercial licence, or images created for the purpose), with no identifiable people. Licences listed in the demo repository.
7. **Protected fields are never populated.** The demo runs with field encryption set to `none` (it fails closed), so dates of birth, tax numbers, identity document numbers and bank or wallet numbers **cannot be saved at all**. KYC screens show checks and documents without numbers.
8. **Dates move with today.** The generator takes an anchor date, so leases, renewals, arrears, viewings and SLA clocks look current at every reset.
9. **Money is fictional and non-financial:** rent amounts and fees appear as recorded in Phases 7 and 8 (charges, receipts, arrears). No finance postings exist (Phase 9 is not built).

### 4.2 Content (proposed)

One fictional demonstration company with two offices (for example, one in Accra and one in Doha, to show multi-currency display and Arabic and English), and:

| Area | Approximate content |
|---|---|
| Properties and units | 40 properties, 150 units, mixed residential and commercial, with photos and floor plans |
| Listings | 30 sale and rental listings in different states |
| Contacts and CRM | 200 contacts (owners, buyers, tenants, suppliers), leads from several sources, activities and follow-ups |
| Sales | Deals across pipeline stages, viewings with feedback, offers and one completed sale |
| Leasing | 60 leases (active, ending, renewed), rent schedules, receipts, arrears examples, deposits, inspections |
| Maintenance | Open and closed work orders across priorities, including breached and at-risk SLAs, quotes, landlord approvals and planned maintenance |
| Portals | Two landlords and two tenants with portal access to their own records |

## 5. Demonstration workflows

Each workflow is scripted for the presenter, uses only built functionality, and is covered by a demo acceptance test (§13).

| Module | Workflow |
|---|---|
| Property management | Open the property register and map; a property record with units, photos, ownership, keys and notes; the unit's availability |
| Listings | Filter listings; open a listing with gallery and floor plan; show the landlord's read-only preview |
| CRM | Lead inbox and assignment; a contact's timeline; a follow-up due today on My day; duplicate detection |
| Sales | Pipeline board; book a viewing and record feedback; record an offer; the accepted offer moves the deal; forecast |
| Leasing | Lease register and a lease record; rent schedule and ledger; record and allocate a receipt; arrears ageing; renewal window; deposit and inspection with photos; the rent dashboard |
| Maintenance | A tenant reports a repair in the portal; triage with SLA; assign a supplier; quote and landlord approval; the technician's My jobs on a phone; complete and close; the maintenance dashboard |
| Landlord portal | Properties, tenancies, rent received, repairs without tenant names, approval of a quote above the limit |
| Tenant portal | Lease details, rent statement and receipts, report a repair and follow it |
| Accessibility and languages | Switch to Arabic (right to left) and show a screen at phone width |

**Excluded:** Phase 9 Finance (statements, payouts, supplier invoices, commissions, bank reconciliation, period close, the finance dashboard), which is not built. Screens that mention finance say "comes with Finance". The presenter does not describe unbuilt features as available. Notifications (Phase 12), reports (Phase 11) and subscriptions (Phase 14) are also not shown.

## 6. Demo accounts and role permissions

| Account | Role in EstatePro | Used by | Access |
|---|---|---|---|
| Presenter | Company Owner of the demo company | EstatePro presenter | Guided demo; multi-factor sign-in required |
| Property manager, agent, maintenance staff, accountant (lettings only) | Seeded staff roles | Presenter, switching role to show permission differences | Guided demo |
| Landlord (×2), tenant (×2) | Portal contacts | Presenter | Guided demo |
| Evaluator (one per named attendee) | A read-only staff role in a **separate read-only copy** of the demo company | WiCareStore attendees after the meeting | Read-only, expires after an agreed period (proposed 14 days) |

Rules:

- **Identity:** a demo-only identity provider tenant or self-hosted instance (OIDC, as ADR-001 requires). It must not pre-empt the production vendor decision (#6); a self-hosted open-source provider inside the demo account is the neutral choice.
- **No self sign-up.** Accounts are created by the demo operator only. Each evaluator account is named for one person, with no shared logins. Credentials are delivered out of band and the password is changed at first sign-in.
- **Multi-factor authentication** for presenter and operator accounts. It is strongly recommended for evaluators too, unless the product owner accepts password-only for read-only accounts.
- **Expiry and removal:** evaluator accounts are disabled automatically at expiry. Attendee names and e-mail addresses (the only real personal data in the demo, held in the identity provider only) are deleted when the evaluation ends.
- **Platform staff** accounts are never used in a demo session.

## 7. Isolation between demo companies

- EstatePro's row-level security isolates companies in the database. It is enforced on every tenant table, checked by the catalogue test in CI, and tested with two companies in every milestone's API tests. The demo relies on this unchanged.
- The **guided company** and the **read-only evaluator copy** are separate EstatePro companies. Evaluators are members of the read-only copy only, so they can never reach the presenter's company.
- The demo database holds nothing but fictional demo companies. Even a failure of isolation could expose only fictional data, and nothing from production.
- **Acceptance test:** an evaluator account calls the API with another company's identifier in the company header and in record IDs, and receives only refusals (§13).

## 8. Payments, notifications and external actions disabled

| Capability | State in EstatePro today | Demo control |
|---|---|---|
| Payments and payouts | No payment provider is integrated; Phase 9 not built | Nothing to disable now; when Phase 9 arrives, payment files stay disabled in the demo (§12) |
| E-mail, SMS, push | Not built (Phase 12); events are written to the outbox only | No outbox relay is deployed in the demo; outbound mail ports blocked |
| Webhooks | Not built (Phase 12) | Blocked by egress rules |
| Geocoding (Mapbox) | Optional provider | Provider set to off; map tiles served from the demo's own basemap file |
| External links (video tours) | Links open in the visitor's browser | Seed data uses no third-party links, or only the presenter's own hosted media |
| Outbound network | — | **Egress allow-list:** demo servers may reach only the demo identity provider, the demo bucket and the malware-signature mirror. Everything else is refused and logged |

## 9. Automatic demo-data restoration

| Item | Design |
|---|---|
| Golden snapshot | Each demo release builds a golden database dump and a manifest of storage objects by running the fictional-data generator against a fresh install, then a verification run of the demo acceptance tests |
| Reset | A scheduled job in the demo repository (proposed nightly, and on demand after every guided session): stop the application → restore the database from the golden dump → delete storage objects not in the manifest and restore the manifest's objects → re-anchor dates to today → clear sessions → start the application → run smoke tests |
| Duration target | Under 10 minutes for the proposed data size |
| Failure | If the smoke tests fail after a reset, the demo stays offline and the operator is alerted; it never serves a half-restored state |
| Evaluator copy | Reset nightly as well, so evaluators always see the same pristine data |

## 10. Rate limiting, monitoring and abuse prevention

| Control | Design |
|---|---|
| Edge | A web application firewall and CDN in front of the demo, with managed rules, bot protection on the sign-in route, TLS only and security headers (the application already sets a Content Security Policy) |
| Rate limits | Per IP and per session at the edge, for example sign-in 10 per minute per IP, API 300 per minute per session, with temporary blocks on repeated breaches. Final numbers are tuned in a load rehearsal. EstatePro's own map and geocoding limiter remains |
| Request limits | Maximum body size; uploads refused for read-only companies (already enforced by the API) |
| Access restriction | For the guided and evaluator demo, optionally restrict access to an allow-list of attendee networks or to the identity provider's sign-in only |
| Monitoring | Uptime checks every minute; alerts on 5xx error rate, sign-in failures, rate-limit blocks, egress refusals and unusual traffic; logs kept 30 days in the demo account; EstatePro's audit log of the demo companies reviewed after each evaluation period |
| Cost protection | Budget alerts on the demo cloud account |
| Kill switch | The operator can set any demo company to `suspended`, disable all evaluator accounts in the identity provider, or take the demo offline at the edge, each in under five minutes, using documented steps |

## 11. Hosting requirements and estimated costs

### 11.1 Requirements

| Component | Requirement |
|---|---|
| Application | Web (Next.js), API and worker (Node.js) containers from the tagged release |
| Database | PostgreSQL with the PostGIS and `btree_gist` extensions, as in CI |
| Object storage | S3-compatible bucket (Cloudflare R2 is the production primary in ADR-005) |
| Malware scanning | ClamAV for the worker (about 2 GB of memory) |
| Identity | OIDC provider instance for the demo |
| Edge | WAF and CDN with rate limiting; TLS certificates |
| Basemap | The self-hosted PMTiles file and glyphs (no third-party tiles) |
| Operations | Secret store, scheduled reset job, uptime monitoring, log retention, budget alerts |
| Region | Chosen by the product owner. Not a data-residency decision, because only fictional data is held |

### 11.2 Indicative monthly costs

These are **planning estimates only**, based on typical public list prices for small cloud resources in late 2026. They are not quotes, and must be confirmed with the chosen provider before approval of spending.

| Option | Shape | Indicative range per month |
|---|---|---|
| Guided private demo | One virtual machine (4 vCPU, 8 GB) running all containers and PostgreSQL, a small bucket, self-hosted identity provider, free or low tier of an edge service, free uptime monitoring | About US$30–90 |
| Plus read-only evaluator copy | Same machine, paid edge tier for WAF and rate-limiting rules, log retention | About US$60–150 |
| Fully interactive sandbox | Separate managed database, two or more application instances, larger storage, paid monitoring, more operator time for moderation | About US$200–500, plus operator time |

There is also a domain (if a new one is needed) and **operator time**: setup, rehearsals, resets and reviewing evaluator activity. Operator time is likely to cost more than the hosting.

## 12. Keeping the demo current as phases progress

1. The demo runs **only approved, merged releases** of `main`, identified by tag (for example `phase-8-complete`). Branches or unfinished milestones are never deployed to the demo.
2. After each phase merge, the demo repository is updated in this order: the generator is extended with fictional data for the new features; the golden snapshot is rebuilt; the demo acceptance tests are extended and run; then presenter scripts are updated. Only then is the demo upgraded.
3. **Phase 9 Finance** enters the demo only after its close-out is approved and the independent accountant review (G5) is accepted. The demo keeps payment files, payouts and exports to external systems disabled, and uses fictional money only.
4. **Phase 12 notifications**: the demo keeps every outbound channel disabled, or routes it to a captured test inbox inside the demo account.
5. Each demo upgrade has a short record in the demo repository: release tag, data generator version, tests passed and what the presenter may and may not claim.

## 13. Security risks and acceptance criteria

### 13.1 Risks

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| DR1 | Real personal or customer data enters the demo | High | Generator-only data; rules §4; review of the generated data before first use; no production connectivity |
| DR2 | Demo credentials or infrastructure give a path into production | High | Separate account, network, secrets, identity and domain (§3) |
| DR3 | An evaluator reaches another company's data | Medium | Row-level security; separate read-only copy; isolation acceptance test |
| DR4 | Abuse of an internet-facing system (credential stuffing, scraping, denial of service) | Medium | Invited accounts only, MFA, edge rate limits and WAF, kill switch, monitoring |
| DR5 | Uploaded malicious files or offensive content | Low (guided and read-only) / High (sandbox) | No uploads for evaluators; ClamAV for the presenter; sandbox deferred |
| DR6 | The demo implies features or compliance that do not exist (Finance, notifications, legal review) | Medium | Scripts limited to built features; finance excluded; no compliance claims; a "demonstration with fictional data" banner at the edge or in the identity provider's sign-in page |
| DR7 | Launch blockers unresolved (#6, #21, #28) while exposed to the internet | Medium | Guided and read-only first; access limited to invited attendees; short evaluation periods |
| DR8 | Stale or broken demo after an application change | Low | Releases only from tags; acceptance tests before every upgrade and after every reset |
| DR9 | Attendee personal data (names and e-mails in the identity provider) kept too long | Low | Deleted at the end of the evaluation; recorded in the demo repository |

### 13.2 Acceptance criteria (before the demo is first used)

1. The demo runs in an account separate from production; a review confirms there are no shared credentials, networks, buckets, databases, keys or DNS records.
2. A scan of the demo database and bucket finds only generator-produced data; protected fields are empty (field encryption `none`).
3. Every workflow in §5 passes its demo acceptance test against the demo environment, in English and Arabic.
4. Isolation test: evaluator accounts receive only refusals for the other demo company's records and for writes.
5. Egress test: outbound connections other than the allow-list are refused and logged; no e-mail, SMS, webhook or payment request can leave.
6. Reset test: a full reset completes within the target, the smoke tests pass, and a failed reset leaves the demo offline.
7. Rate-limit and WAF test: sign-in and API limits trigger as configured; the kill switch is rehearsed.
8. Monitoring: alerts for errors, sign-in failures, rate-limit blocks and egress refusals reach the operator.
9. No Finance screen or claim is present; the presenter script is reviewed by the product owner.
10. The product owner approves the plan's decisions (§14) and the cost estimate.

## 14. Decisions for approval

| ID | Decision | Recommendation |
|---|---|---|
| DM-D1 | First version | Guided private demo, then time-limited read-only evaluator accounts; sandbox deferred until #6, #21 and #28 |
| DM-D2 | Separation | Separate cloud account, database, bucket, identity provider, secrets and domain; same unmodified application images |
| DM-D3 | Demo code location | A separate repository `estatepro-demo`; nothing demo-specific in the application repository |
| DM-D4 | Data | Generated fictional data through the public API, following §4; protected fields never populated |
| DM-D5 | Accounts | Named, invited accounts only; MFA for presenter and operators; evaluator expiry 14 days; attendee data deleted afterwards |
| DM-D6 | Identity provider | Self-hosted open-source OIDC provider inside the demo account, independent of the production choice (#6) |
| DM-D7 | External actions | No outbox relay, no geocoder, egress allow-list, mail ports blocked |
| DM-D8 | Reset | Nightly and after each guided session, from a golden snapshot, with smoke tests and fail-closed behaviour |
| DM-D9 | Edge and monitoring | WAF and CDN with rate limits, uptime and alerting, budget alerts, documented kill switch |
| DM-D10 | Updates | Demo follows tagged, approved releases only; Finance only after Phase 9 close-out and accountant review |

## 15. What happens after approval

1. The product owner chooses the hosting provider, region and domain, and approves the spending.
2. The `estatepro-demo` repository is created, with infrastructure as code, generator, reset job and tests.
3. Rehearsal on the demo environment against the acceptance criteria (§13.2), with a report for approval.
4. First guided session with WiCareStore.

Nothing in this sequence changes the EstatePro application or the Phase 9 plan.
