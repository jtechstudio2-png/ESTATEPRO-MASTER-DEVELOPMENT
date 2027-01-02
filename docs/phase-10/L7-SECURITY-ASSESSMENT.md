# L7 security assessment: temporary tables and name resolution in database controls

Status: **fixed in this branch, pending review and merge.** L7 stays open in the D10-0 report's limitations until this is merged and verified on `main`.
Scope: every function in the `app` and `public` schemas on `main` at `9b3a61e` (migrations 0001–0050), and the runtime roles' privileges.
This assessment was carried out by the developer (Claude). It is not an independent security review.

## 1. Question

PostgreSQL looks up an unqualified table name in the session's temporary schema (`pg_temp`) **first**, unless the function's `search_path` names `pg_temp` explicitly. If a session can create a temporary table with the same name as a real one, a function that reads that name reads the session's copy instead. D10-0 fixed this for the functions it added (0050). This assessment covers the older functions.

## 2. Findings

| # | Check | Result |
|---|---|---|
| 1 | Can the runtime roles create temporary tables? | **Yes.** PostgreSQL grants `TEMPORARY` on a database to `PUBLIC` by default, and no migration had revoked it. `estatepro_app`, `estatepro_web`, `estatepro_auth` and `estatepro_platform` all held it |
| 2 | Can the runtime roles create objects in any other schema? | No. None holds `CREATE` on any schema, so `pg_temp` was the only way to put a relation ahead of the real tables |
| 3 | `SECURITY DEFINER` functions that resolve unqualified tables with `pg_temp` searched first | **37** (listed in §3). The 7 added by 0050 already search `pg_temp` last |
| 4 | Invoker functions with no `search_path` of their own | 193, of which 117 are trigger functions (guards and audit writers). They run with the caller's search path, so they were exposed in the same way while the caller could create temporary tables |
| 5 | Does anything legitimately need temporary tables as a runtime role? | No. The API, web app, worker jobs and database scripts create none. Only test suites do, and those now create them as the database owner (§5) |
| 6 | RLS policies and views | Not affected. Their table references are resolved when they are created, not when they run |

### Demonstrated bypass

On a database at migration 0050, acting as `estatepro_app`:

1. A financial period for company A is locked. `app.assert_period_open(A, '2026-01-15')` refuses: "financial period containing 2026-01-15 is locked".
2. The session creates an empty temporary table `financial_periods`.
3. The same call now **succeeds**. Because the period-lock check reads the empty copy, a posting dated inside a locked period would be accepted.

The other functions were assessed by reading their code. They use the same mechanism, but each one was not reproduced separately.

## 3. Affected functions and classification

Precondition for every item: the attacker must be able to run arbitrary SQL as a runtime role, for example through a SQL-injection flaw or a compromised API host or database credential. No such path is known. The API builds its queries with parameters through kysely. However, the database controls exist precisely to hold when that precondition is met, so any bypass of them is treated as a failure of the control.

| Area (user's categories) | Functions | What a look-alike table could do | Severity |
|---|---|---|---|
| Financial permissions and client-money controls | `assert_period_open`, `assert_finance_actor`, `assert_finance_scope`, `assert_recorded_by_self`, `postings_mark_reversed`, `property_office`, `bank_account_office`, `payee_hold_hours` | Post into a locked period (demonstrated). Pass the actor, office-scope and self-recording checks with invented memberships or permissions. Shorten or skip the hold on changed payee details. Leave a reversed posting unmarked | **Critical**: release-blocking |
| Tenant isolation (portal visibility) | `portal_viewer`, `portal_contact_ids`, `portal_leases`, `portal_landlord_units`, `portal_document_ids`, `portal_bank_account_ids`, `portal_maintenance`, `portal_access_ended_on`, `portal_may_report`, `portal_decide_approval`, `portal_maintenance_assignees`, `portal_quote_suppliers`, `contact_display_name` | Widen the sets of contacts, leases, documents and bank accounts that the RLS policies admit for a portal user, or treat ended access as current | **Critical**: release-blocking |
| Access and permissions | `current_membership_id`, `role_permission_list`, `membership_office_list`, `can_assign_role` | Act as another membership. Invent permissions or office scope. Pass the privileged-role assignment guard | **Critical** |
| Company integrity | `enforce_shared_reference`, `inherit_company_id` | Link a row to another company's record, or take the wrong company id | **High** |
| Audit integrity | `finance_audit`, `access_audit`, `audit_actor_type`, `deals_record_stage`, `deals_record_owner`, `maintenance_requests_history`, and the invoker audit triggers | Divert audit and history records into the session's own table, so they never reach the real log | **High** |
| Document access | `portal_document_ids` (above), and the invoker document guards from before 0050 | Widen the documents a portal user can list | **Critical** (via tenant isolation) |
| Privacy operations | `erase_contact`, `redact_property_note` | Make an erasure or redaction act on, or report, the wrong rows | **High** |
| Records | `deals_sync_stage_class`, `maintenance_request_open` | Make a wrong stage or "open request" decision | **Medium** |

Exploitability: **low**, because it needs arbitrary SQL as a runtime role. Impact: **critical**, because it defeats the financial and tenant-isolation controls the database is meant to guarantee. Under the approval's rule, L7 is therefore release-blocking and has been fixed before D10-1.

## 4. Fix: migration 0051

1. **`TEMPORARY` on the database is revoked from `PUBLIC` and from every runtime role.** No runtime session can then create anything in `pg_temp`, and none can create in any other schema. So no relation can be put ahead of the real tables, for definer or invoker functions alike. This closes the whole class, including the 193 invoker functions, without changing any function body.
2. **Second layer:** the 37 older `SECURITY DEFINER` functions now search `pg_temp` last (`SET search_path = …, pg_temp`). Their schemas and order are otherwise unchanged.

No table, data, policy, permission grant or function body changes. Nothing is weakened. Rollback: `database/rollback/0051_temp_schema_hardening_l7.down.sql`. It is tested: a database built to 0051 and rolled back has the same schema dump and the same runtime-role privileges as one built to 0050.

Not changed: the invoker functions keep the caller's search path. Giving all 193 their own path would touch every guard for no gain once `TEMPORARY` is revoked. The new suite checks that both conditions the fix relies on stay true (§5).

## 5. Tests

| Check | Result |
|---|---|
| New suite `37_temp_schema_hardening_l7.sql` | **10 assertions passed.** No runtime role, and not `PUBLIC`, holds `TEMPORARY`. Each of the four runtime roles is refused `CREATE TEMP TABLE` (42501). No runtime role can create in any schema. Every `SECURITY DEFINER` function in `app` and `public` searches `pg_temp` last. Second layer: even an empty look-alike table made by the owner and handed to the application role does not open a locked period, and does not hide a member's real membership |
| Existing suites 25–35 | Their own scratch tables and helper functions, which they used to create as `estatepro_app`, are now created as the database owner and granted to the application role. No assertion was removed or changed. Suite 35's look-alike document tables are created the same way and owned by the application role, so those checks still test the search path |
| All SQL suites 00–37 (local Postgres 16 with PostGIS) | All pass, except 32 and 34, which stop at the same point and the same count (43 each) as on `main`. This is the known local dblink timing issue; CI runs them |
| Rollback | Schema dump identical to 0050, and runtime-role `TEMPORARY` restored |
| API tests | Run in CI. No API code path creates temporary tables; the performance tests that do connect as the database owner |

## 6. Residual risk

- The fix relies on no one later granting `TEMPORARY` or `CREATE` to a runtime role. Suite 37 fails if that happens.
- Managed database services sometimes grant extra privileges to `PUBLIC` when a database is provisioned. Migration 0051 revokes `TEMPORARY` at migration time; a deployment check should confirm it in each environment.
- Production readiness still depends on the independent security review. This assessment does not replace it.
