# Phase 10 · Milestone report: D10-0 Document database controls

| | |
|---|---|
| Date | 2 January 2027 |
| Status | **Submitted for approval.** Not merged. EstatePro is not production-ready; this milestone is not a legal, security or operational review |
| Branch | `feat/d10-0-document-controls` (from `main` at `f16fd7f`) |
| Authorisation | Phase 10 approval (product owner): milestones D10-0 to D10-5 approved, D10-0 authorised to begin; automatic purging not to be activated |
| Scope | Retention and purge eligibility, legal-hold protection, archive and template-status integrity, company isolation of templates and checklists, database-enforced permissions, database-written audit evidence, SQL regression tests |
| Not in scope | No purge job or schedule, no retention periods, policies, templates or checklists seeded, no new endpoints or screens (D10-1 to D10-4), no PDF generation (D10-3), no market-specific legal wording, no Finance functionality (Phase 9 stays paused at G5) |

## 1. Database changes

All changes are in `database/migrations/0050_document_controls_d10_0.sql`, which runs as one transaction. The rollback script is `database/rollback/0050_document_controls_d10_0.down.sql`. No deployment step applies it (§6).

| Area | Change |
|---|---|
| Permissions | New, all sensitive: `document.retention`, `document.legal_hold`, `document.purge`. New, not sensitive: `document_rule.manage`. By default the first three go to `company_owner` only. `document_rule.manage` goes to `company_owner` and `office_admin`. A company can grant them to roles it defines |
| New table `document_retention_policies` | Owned by a company, with a code, a name and a **required legal basis**. Status: draft → approved → retired. Drafts are inserted with `created_by` forced to the signed-in member. Approval is recorded by the signed-in member, who must be **a different member from the drafter**. Approved and retired policies are frozen, and only drafts can be deleted. It has row-level security (company isolation), and portal members are denied it |
| `documents` | New columns: `archived_by`, `archive_reason`, `legal_hold_reason`, `legal_hold_set_by`, `legal_hold_set_at`, `retention_policy_id`, `retention_set_by`, `retention_set_at`. CHECKs: an archive needs a reason; a hold needs a reason and a time; a retention date needs an approved policy and a time, and each requires the others. Existing archived or held rows get a placeholder reason that states they were recorded before reasons were required. Each foreign key includes the company |
| `document_versions` | New columns: `purge_started_at`, `purge_started_by`, `purge_reason`, `purged_at`. CHECKs cover the required reason, the order of the two steps and the actor. The previous immutability trigger is replaced by `document_versions_guard` (§2) |
| `document_templates` | New columns: `legal_review_status` (`not_reviewed` by default, or `reviewed`), `legal_reviewed_by`, `legal_reviewed_at`, `activated_by`, `activated_at`, `retired_at`. The guard and CHECKs are described in §3 |
| `required_document_rules` | Writes by the application need `document_rule.manage`. Portal members are denied the table |
| `app.document_is_clean` | Now also false when a purge of the current version has started |
| Audit | `app.document_controls_audit` (SECURITY DEFINER) writes the audit records for these changes in the same transaction (§4). `audit_logs_origin_guard` now also reserves these actions, so the application cannot write or forge them |
| API | A purge requires the document to be archived, and archived documents are already hidden from the staff library and the portal (404). In addition, the staff download, the check on a document used as evidence (`assertClean`), the portal list, the portal download and the portal repair-document check now refuse any version whose purge has started. This second check matters once D10-1 lists archived documents. `schema.ts` was regenerated; its only change is the new columns and table |

## 2. Retention, legal-hold and purge safeguards

| Requirement | How it is enforced |
|---|---|
| No default retention period | No policy is seeded. A retention date can only be set against an **approved** policy of the same company. That policy is locked `FOR SHARE` while the date is set, so it cannot be retired at the same moment |
| No purge while a legal hold exists | The purge start locks the document row `FOR UPDATE` and then checks for a hold. Placing a hold is refused once a purge has started. Suite 36 tests both orders with two concurrent sessions: whichever commits second waits, then is refused with the reason |
| Purge only with a valid retention date and an approved policy | `app.document_purge_blockers` lists every reason that prevents a purge: `not_archived`, `legal_hold`, `no_retention_date`, `retention_not_ended`, `policy_not_approved`. A purge can start only when the list is empty. The check runs inside the guard under the locks, not only in the API |
| Appropriate authorisation | Starting and completing a purge needs `document.purge`, held by the signed-in member, whose id is recorded. The platform service role may also start and complete purges, for a future approved job. No other role can, including the database owner. Holds and retention dates are company decisions: the platform role is refused. Archiving needs `document.delete` and records who archived and why |
| Audit evidence preserved | The version row is **never deleted**, by any role. Only its content is purged. The file name, size, checksum, version number, uploader and scan result stay. The audit records of the purge start and completion keep the reason, the checksum (hex) and the size |
| Interrupted purge | There are two recorded steps: start, then storage deletion, then completion. A purge interrupted before the start commits leaves nothing behind, as tested. One interrupted after the start stays visible as pending (indexed by `document_versions_purge_pending_idx`) and its content is already unusable. Running it again completes it. A completed purge is final |
| Concurrent purges | Two starts on one version: the second waits, then is refused, so the first reason is never overwritten. A run that only starts unstarted purges changes nothing. Two completions: one is recorded and audited once |
| No access through links or cached copies | Once a purge has started, the API signs no new download link and the portal no longer lists the document. Links signed earlier stay valid until their time-to-live (default 900 s) or until the stored object is deleted. See limitation L3 |
| No automatic purging | There is no job, schedule or endpoint. Purges can only be performed by hand, in two steps, under these rules |

## 3. Archive and template integrity

- **Archive.** Archiving sets `archived_at` to the database time and `archived_by` to the signed-in member, and needs a reason. Archiving an already archived document again is refused. Restoring clears the fields, but is refused once a purge has started.
- **Templates.** The lifecycle is draft → active → retired (draft → retired is also allowed). Insert must be a draft marked not reviewed, with `created_by` forced to the signed-in member. Identity fields (company, type, code, locale, version) never change. The content is frozen once the template leaves draft. Only drafts can be deleted. Changing the content of a draft that was reviewed clears the review. A unique index allows only one active template per code (tested: 23505).
- **Legal review label.** `reviewed` records which company member attested a review, when, and with what note. EstatePro itself reviews no wording and claims no compliance.
- **Platform templates.** Templates with no company are limited by a CHECK to non-legal structural types (rent receipt, landlord statement, inspection report, email, SMS) and can never be marked reviewed. Tenancy and management contracts cannot be platform templates.
- **Isolation.** A company cannot change platform rows, and cannot see or change another company's templates, rules or policies. Portal members see none of them.

## 4. Audit events written by the database

Each event carries `metadata.source = 'database'`, the acting member (or `platform_staff` for the platform role) and the relevant reasons. They are written in the same transaction as the change, and `audit_logs` stays append-only.

- `document.legal_hold_placed` and `document.legal_hold_released`. The release keeps the reason the hold was placed for.
- `document.retention_set` and `document.retention_cleared`.
- `document.archived` and `document.restored`.
- `document.purge_started` and `document.purged`, recorded against the document with the version id, version number, reason, checksum and size.
- `retention_policy.drafted`, `retention_policy.approved` and `retention_policy.retired`.
- `template.drafted`, `template.review_recorded`, `template.review_withdrawn`, `template.activated` and `template.retired`.

## 5. Security verification

| Scenario | Result |
|---|---|
| Cross-company | Company B sees none of A's policies or documents. Its data-modifying statements on A's rows change 0 rows. It cannot place its documents under A's policy. A's policy, set as company B, is refused |
| Cross-office | Office scope is not enforced by the database for the new permissions. See limitation L1. The existing office-scoped record access in the API is unchanged |
| Permission failures | An agent holding only `document.view` and `document.upload` is refused for policies, retention, holds, archiving, purges, templates and rules (42501) |
| Four-eyes approval | The drafter cannot approve their own policy (23514) |
| Portal | A tenant sees a document shared with them, but changes to it touch 0 rows. They see no templates, rules or policies |
| Forgery | The application role cannot insert `document.purged` or `template.activated` audit records (42501) |
| Tampering | Purge fields cannot be undone or edited once set. Scan results stay final. File names are immutable. New versions cannot be added to a document whose purge has started. Version rows cannot be deleted by the application, platform or owner roles |
| Platform role | It cannot place holds or set retention. It can purge only an eligible version, and is then recorded as `platform_staff` |
| Mutation check | With the document `FOR UPDATE` lock removed, suite 36 fails ("a purge waits for a legal hold"). The concurrency tests depend on the lock |

## 6. Tests

| Check | Result |
|---|---|
| New SQL suite `35_document_controls_d10_0.sql` | **88 assertions passed.** It covers policies, retention, archive, hold, purge eligibility and steps, immutability, forgery, superuser and platform refusals, company B, the portal, the template lifecycle and rules |
| New SQL suite `36_document_concurrency_d10_0.sql` (dblink, two sessions) | **16 assertions passed.** It covers concurrent purges, hold against purge in both orders, purges interrupted before and after the start, and concurrent completion. The committed rows are removed and dblink is dropped afterwards |
| SQL regression (suites 00–34, local Postgres 16 with PostGIS) | All pass except 32 and 34, exactly as on `main` before this change. Suite 32 hits a local dblink timing issue ("another command is already in progress"), and 34 fails as a knock-on. Both pass in CI on `main` and are re-checked by CI on this branch |
| Rollback | A database built to 0050 and rolled back has a schema dump and permission catalogue identical to one built to 0049. The rollback is refused once a purge has started (tested) |
| API lint and typecheck | Pass |
| API tests | A new test in `lettings.e2e.test.ts` archives a document, sets retention and starts a purge through the runtime role, with the policy approved by a second owner. The download is then refused (404, the document is archived), the version record is kept with its purge recorded, and the audit records exist. `m2-dispatch.e2e.test.ts` now gives its test archive a reason, as the database now requires. The API end-to-end suite needs storage and ClamAV, which are not available in this workspace, so it runs in CI |
| CI (six required checks) | First run: all passed except the API job. 784 of 785 API tests passed, and the one failure was the new test, which expected 422 where the API correctly returns 404 for an archived document. The test was corrected; later runs are reported on the pull request |

## 7. Known limitations

| # | Limitation | Proposed handling |
|---|---|---|
| L1 | The database checks who holds the new permissions, but not their office scope (`membership_has_permission` ignores scope) | D10-1 applies office record access before any retention, hold, archive or purge action, with a test for each. Until then, only company-wide owners hold these permissions by default |
| L2 | Approving a policy needs two members who hold `document.retention`. By default only company owners do | A company with a single owner cannot approve a policy until it grants the permission to a second role. This is intended (four-eyes); D10-1 explains it on screen |
| L3 | Links signed before a purge starts stay valid until their time-to-live (900 s) or until the object is deleted. `signDownload` sets no `Cache-Control: no-store` header | D10-5, the purge step, deletes the storage object before completing the purge, and D10-1 adds `no-store` to document downloads. The purge job stays off until separately approved |
| L4 | Placing a legal hold is refused while a purge is in progress | This is intended: once the content deletion has begun it cannot be guaranteed to be preserved. The refusal says so. To be confirmed with legal review |
| L5 | Archives and holds recorded before this migration carry a placeholder reason and have no recorded actor | Stated in the placeholder text. There were no such rows in the fixtures |
| L6 | Retention periods, legal bases and hold procedures have not been legally reviewed | None is seeded. Companies record their own, and the product claims no compliance |

## 8. Branch and commits

- Branch `feat/d10-0-document-controls`, from `main` at `f16fd7f`. The commit is listed on the pull request.

## 9. Recommendation for D10-1

Proceed with D10-1 (library API and versioning) once D10-0 is approved and merged. Priorities:

1. Endpoints for retention policies (draft, approve, retire), retention dates, legal holds and archiving. Each checks the permission and office record access (L1), returns the database's refusal reasons, and has cross-company and cross-office tests.
2. The purge eligibility view (`document_purge_blockers`) in the API. No endpoint that purges, and no job.
3. `Cache-Control: no-store` on document downloads (L3).
4. Version history read endpoints that show purged versions as records without content.
