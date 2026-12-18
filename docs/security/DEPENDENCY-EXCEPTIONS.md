# Dependency-scan exceptions

OSV-Scanner runs in CI on `pnpm-lock.yaml` and fails the build on any known vulnerability. An exception is a **temporary risk acceptance, not evidence that a vulnerability is fixed**. Each one needs an approved decision, a single advisory and dependency, an expiry date, a remediation issue with an owner, and an entry here and in `osv-scanner.toml`. Exceptions are never extended automatically: when one expires, the scan fails CI until the dependency is fixed or a new decision is approved.

## Active exceptions

### GHSA-g3hv-75wg-m249 — `minimatch` 5.1.9 (regular-expression denial of service)

| | |
|---|---|
| Decision | M7-D9, conditionally approved 18 December 2026 (Phase 8 final approval); risk M7-R5 accepted temporarily |
| Expiry | **31 March 2027**. No automatic extension |
| Remediation issue | [#53](https://github.com/jtechstudio2-png/ESTATEPRO-MASTER-DEVELOPMENT/issues/53), owner: repository owner |
| Affected dependency | `minimatch` 5.1.9, pinned exactly by `@redocly/openapi-core` 1.x, installed by `openapi-typescript` 7.13.0, a development dependency of `apps/web` |
| Why not fixed | No patched `minimatch` 5.x release; `openapi-typescript` 7.13.0 (the latest) requires `@redocly/openapi-core` 1.x |

**Evidence (checked 17 and 18 December 2026).**
- In `@redocly/openapi-core` 1.34.22, `minimatch` is called in one place: `match()` in `lib/utils.js`, used by `readFileFromUrl()` to choose HTTP headers from `resolve.http.headers[].matches` when a specification is fetched over HTTP.
- EstatePro runs the tool only as `openapi-typescript ../api/openapi.json` (the `api:types` script of `apps/web`), a manual development command that is not run in CI or in any build. The input is a local file the API generates; the repository has no Redocly configuration file. The vulnerable call is not reached.
- `pnpm list --prod -r` lists no Redocly, `openapi-typescript` or `minimatch` 5 in any production dependency tree, and the built web (`.next`) and API (`dist`) output contain no Redocly code.

**Mitigations and conditions.**
1. The exception names this advisory only; every other package is scanned as before.
2. Production applications must not depend on `openapi-typescript` or Redocly.
3. Do not process external or untrusted OpenAPI specifications with `openapi-typescript` or Redocly, and do not add a Redocly configuration with HTTP header rules.
4. Review monthly (checklist in #53): newer `openapi-typescript` or Redocly on `minimatch` 11, or a patched `minimatch` 5.x.
5. Remove the exception, and close #53, as soon as a compatible patched release exists.
6. Worst case if the path were reached: a slow developer command; no code execution or data access.

## Removed exceptions

| Advisory | Dependency | Removed | How |
|---|---|---|---|
| GHSA-c859-jr93-m5j4 | `minimatch` 10.2.6 under ESLint 10.12.0 | 17 December 2026 (Phase 8 M7, `bb6718f`) | ESLint 10.16.0 and typescript-eslint 8.74.0 use `minimatch` 11, pinned to 11.0.10 |
| GHSA-g3hv-75wg-m249 (ESLint path) | `minimatch` 10.2.6 under ESLint 10.12.0 | 17 December 2026 (`bb6718f`) | As above; the entry now covers Redocly only |
