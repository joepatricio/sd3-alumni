---
name: targeted-testing
description: >-
  Run, author, and debug targeted unit, API E2E, and headless Chromium E2E tests
  in sd3-alumni without violating no-build/no-workspace-lint guardrails or
  mutating the repository dev.db. Use when verifying backend/frontend changes,
  adding regression tests, or diagnosing test failures.
---

# Targeted Testing Skill (`sd3-alumni`)

## 1. Guardrails First
- **NEVER** run `pnpm run build`, `npm run build`, `tsc`, `vite build`, `pnpm run lint`, or `eslint .` unless explicitly directed by the operator.
- **NEVER** mutate the repository database (`dev.db` or `prisma/dev.db`) during tests.
- Run **only** targeted verification commands scoped to your changes:
  - Schema syntax check: `npx prisma validate`
  - Query parser / JS unit tests: `node --test api/queryParser.test.js`
  - TypeScript unit tests (`test/unit/*.test.ts`): `npx tsx --test test/unit/<file>.test.ts`
  - Live API & headless Chromium E2E (`test/e2e/*.mjs`): `node --test test/e2e/<file>.test.mjs`
  - Targeted ESLint on explicit changed `src/` files: `npx eslint <file1> <file2> ...` *(note: `test/` is ignored by ESLint config)*

## 2. Test Architecture & Reusable Helpers (`test/helpers/`)
| Helper | Purpose | Key Exports |
|---|---|---|
| `test/helpers/server.mjs` | Spawns an ephemeral Express API (`tsx api/index.js`) + Vite dev server on free `127.0.0.1` ports against a temp copy of `dev.db` in `os.tmpdir()`, with `CLASSIFIER_INTERVAL_MINUTES=0`, `/api` + `/uploads` + `/images` proxying, and Windows `taskkill /T /F` teardown | `startTestEnv({ copyDb: true })`, `getFreePort`, `REPO_ROOT` |
| `test/helpers/auth.mjs` | Admin lookup, HS256 JWT minting, temp-DB-only password seeding, API login, and Chromium cookie + `sessionStorage` injection | `getFirstAdmin`, `mintAdminToken`, `seedTempAdminPassword`, `loginAdminApi`, `authenticateAdminPage` |
| `test/helpers/browser.mjs` | Auto-discovers local Chrome/Edge, launches headless `puppeteer-core`, and tracks `pageerror`, `console.error`, and `/api/` HTTP >= 400 responses | `findBrowserExecutable`, `launchBrowser`, `createTrackedPage` |
| `test/helpers/layout.mjs` | Viewport horizontal overflow checks and filter-container clipping/overlap checks | `checkDocumentOverflow`, `checkFilterGeometry` |
| `test/helpers/csv.mjs` | RFC-4180 CSV parser and browser blob/download capture hooks | `parseCsv`, CSV download capture helpers |

## 3. Writing Targeted Unit Tests (`test/unit/*.test.ts`)
1. Use Node's built-in `node:test` and `node:assert/strict` (the repo does not use Jest or Vitest).
2. **Vite `import.meta.env` shim**: Importing `src/app/views/api.ts` (or any file that transitively imports it) under `npx tsx --test` fails unless `registerHooks` injects `import.meta.env` **before** dynamic `await import(...)`:
   ```ts
   import { registerHooks } from 'node:module';

   registerHooks({
       load(url, context, nextLoad) {
           const res = nextLoad(url, context);
           if (res.source && url.includes('/src/app/')) {
               const src = typeof res.source === 'string'
                   ? res.source
                   : Buffer.from(res.source).toString('utf8');
               if (src.includes('import.meta.env')) {
                   return {
                       ...res,
                       source: `Object.assign(import.meta, { env: { VITE_API_BASE_URL: '/api/' } });\n${src}`,
                   };
               }
           }
           return res;
       },
   });

   const { unwrapListResponse } = await import('../../src/app/views/api.ts');
   ```
3. For `sessionStorage` / `localStorage` helpers (e.g., `feedFilterHelpers.ts`), pass an injected fake `Storage` object (including throwing `getItem`/`setItem`/`removeItem` variants) rather than mutating globals.

## 4. Writing Live API E2E Tests (`test/e2e/*-api.test.mjs`)
1. Start an isolated test environment in `before()` via `env = await startTestEnv({ copyDb: true })` and always call `await env.close()` in `after()`.
2. **Protect repository `dev.db`**: If seeding deterministic fixture rows directly into `env.tempDbPath` via `better-sqlite3`, guard every write helper with `assertNotRepoDb(dbPath)` using case-insensitive `fs.realpathSync.native` normalization on Windows.
3. **Assert contracts over HTTP**: Test responses via `fetch(\`${env.apiUrl}/api/...\`)`—never bypass the REST layer to validate API behavior directly against SQLite.
4. **High-value security & reliability probes for public/preview endpoints**:
   - **Write guards**: Verify `POST`, `PATCH`, `PUT`, and `DELETE` return `405` (`Allow: GET, HEAD`) or `401`/`403` across guest, user, and admin tokens.
   - **Auth precedence**: Send `Authorization: Bearer <userToken>` alongside `Cookie: adminToken=<adminToken>`, plus malformed headers (`Bearer `, `Bearer`, `Bearer null`, `Basic ...`), and assert none elevate to Admin preview.
   - **Cache isolation**: Verify public `X-Cache: MISS` → `HIT`, then alternate Admin `?preview=true` and Guest `?preview=true` on identical IDs/lists to confirm `Cache-Control: private, no-store` and zero cross-role cache poisoning.
   - **Query & blind-oracle defense**: Probe `_where`, `_sort`, `_include`/`_embed`/`_expand`, flat dot-paths, `snake_case` aliases, malformed `_where=not-json`, `_where=[]`, duplicate `_where` params, and cross-table traversal (e.g., `/api/degrees?_where={...}`).

## 5. Writing Headless Chromium E2E Tests (`test/e2e/*.test.mjs`)
1. Reuse `startTestEnv({ copyDb: true })`, `launchBrowser()`, and `createTrackedPage(browser)`. Call `assertNoErrors(...)` at the end of every test; pass `allowStatuses` or `ignoreConsolePatterns` **only** when the test intentionally triggers a `401`/`404` probe.
2. **Recurring frontend edge cases to verify**:
   - **Debounced search + pagination**: Click `"Load More"`, attach a `page.on('request')` counter, type into the search input, and assert only **1** debounced filtered request fires (catching synchronous `visibleCount` reset races).
   - **`sessionStorage` persistence & reset**: Apply filters, reload the page to verify restoration, then click `"Clear all filters"` and confirm storage and results reset.
   - **Encoded route params**: Visit `/<route>/<id>%3Fpreview%3Dtrue` while an `adminToken` cookie is set to verify `encodeURIComponent(id)` prevents query-string injection.
   - **Multi-stage asset fallbacks**: Verify natural 404 fallback **and** use `page.setRequestInterception(true)` returning a 1×1 PNG to test intermediate (`/images/logos/sea.png`) and positive (`/images/logos/<abbr>.png`) asset rendering when on-disk PNGs are not present.
   - **Account status gating**: Verify active (`Regular`, `Official`) vs. all restricted (`Suspended`, `Banned`, `Pending`, `Deactivated`) accounts for both UI CTA visibility and direct route navigation.
   - **Mobile layout**: Check `375x812` with `checkDocumentOverflow(page)` and `MegaMenu` routing.

## 6. Handling Pre-Existing Test Drift
- When an unrelated pre-existing test fails (e.g., `test/unit/admin-filter-storage.test.ts` missing newly added filter keys from a prior milestone, or `test/e2e/admin-filter-persistence.e2e.test.mjs` `/api/auth/me` `401` in Profile preview), **do not** silently skip, weaken, or modify it outside your task scope.
- Confirm your changes did not introduce the failure, record the exact failing test name and assertion diff, and report it to the operator (or flag it on the PR for the dedicated QA milestone).
