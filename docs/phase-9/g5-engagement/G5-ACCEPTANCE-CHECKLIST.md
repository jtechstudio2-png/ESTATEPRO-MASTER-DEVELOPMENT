# Phase 9 · Gate G5 acceptance checklist

**Status:** not started. The independent accountant has not been appointed. **Gate G5 is open.**

This is the checklist the product owner completes to close gate G5 formally. It does not restate the review criteria: those are the six criteria of `docs/phase-9/ACCOUNTANT-REVIEW-SCOPE.md` §8, and the completeness checks are items 7 to 14 of `docs/phase-9/g5-review-pack/G5-REVIEW-PACKAGE.md` §7. This checklist adds the steps needed to record the decision and keeps the order in which they must happen.

## 1. Before the gate can be considered

| # | Check | Evidence | Done |
|---|---|---|---|
| 1 | Engagement checklist (`HANDOVER.md` §2) complete, including the reviewer's independence declaration | Engagement record | ☐ |
| 2 | Signed and dated final report received (after stage 4 if any area was not accepted) | Report, kept outside the repository with the engagement record | ☐ |
| 3 | Question log complete: Q-01 to Q-45 answered or referred to #23; reviewer questions answered | `QUESTION-LOG.md` | ☐ |
| 4 | Findings register complete; every area has an outcome | `FINDINGS-REGISTER.md` §4, §5 | ☐ |

## 2. Review criteria

| # | Check | Evidence | Done |
|---|---|---|---|
| 5 | Scope §8 criteria 1 to 5 met, as recorded in package §7 part A items 1 to 5 | Package §7 | ☐ |
| 6 | Package §7 part B items 7 to 14 met | Package §7 | ☐ |
| 7 | No **Before F1** finding open: each is "Confirmed by reviewer" and closed | Findings register | ☐ |
| 8 | Every **Before first live company** finding is recorded with its milestone | Findings register | ☐ |
| 9 | Every item marked **Pending G5 Review** in the catalogue and scenarios has a chosen treatment or a reviewer-agreed deferral, and the documents are updated to show it | Merged pull request | ☐ |

## 3. Recording the decision

| # | Step | Evidence | Done |
|---|---|---|---|
| 10 | Product owner records acceptance of the review (scope §8 criterion 6): readiness report gate G5 row and P9-D18 row updated, with date, report reference and reviewer's professional body (no personal details beyond what the product owner chooses to publish) | Merged pull request | ☐ |
| 11 | Provisional decisions confirmed or changed by the review are updated in their records (P9-D1 to P9-D20, P90 decisions, W9-D5 to W9-D8, agency advance treatment) | Merged pull request | ☐ |

## 4. What acceptance does and does not do

- **Accepting G5 does not by itself unblock F1.** F1 to F9 start only when the product owner separately approves F1, after G5 is recorded as accepted and every finding that blocks F1 is resolved.
- **G5 is an accounting design review.** It is not legal compliance for any market (#23, gate G4), not a security review, not an audit opinion and not certification. Production encryption keys (#17, gate G6) and the independent security, operational and legal reviews remain required before any production-readiness claim.
- **Until every item above is done, G5 stays open** and no document may describe the financial design as independently reviewed or approved.
