# REST API Proper Usage

- **Primary Reference**
  - Always consult `.agents/api.md` before implementing, modifying, debugging, or integrating with the project's REST API.
  - Treat `.agents/api.md` as the primary reference for API conventions, verification protocol, canonical lookup rules, and discrepancy reporting.
  - Do not assume undocumented API behavior.

- **Specialized Endpoints (Auth, Sessions & Custom Logic)**
  - Specialized endpoints (such as authentication, session verification, user registration, and custom non-table business logic) are intentionally not documented in markdown.
  - Agents **must inspect `api/index.js` directly** as the source of truth to trace route handlers, parameters, payload schemas, and response shapes.

- **Table CRUD Operations & Query Syntax**
  - Standard table and entity CRUD operations utilize the project's query parser (`api/queryParser.js`).
  - Consult **`.agents/api-tables.md`** for query parameters (`_where`, `_include`, `_sort`, `_order`, `_page`, `_per_page`), filtering operators, relation hydration rules, and concrete request/response examples.

- **Verification Protocol (HTTP-First Testing & Code Introspection)**
  - **Runtime & Contract Verification**: When verifying or testing API endpoints, response shapes, and query syntax, always execute HTTP requests against the live running API server (e.g., using `curl.exe` or lightweight HTTP test scripts).
  - **No Direct Database Probing**: Do not bypass the REST layer to query data directly via SQLite drivers (`better-sqlite3`, raw `.db` files). Raw database queries bypass middleware, authentication, relational hydration, default projections, and JSON serialization, producing misleading representations of what the API actually serves. *(Exception: isolated E2E test suites using `startTestEnv({ copyDb: true })` may seed deterministic fixtures into the temporary DB copy guarded by `assertNotRepoDb`, while still verifying API contracts strictly over HTTP.)*
  - **Code Introspection Permitted**: Agents are fully permitted and encouraged to read backend source code (e.g., `api/index.js`, `api/queryParser.js`, `prisma/schema.prisma`) to trace route logic, schemas, and parser rules. Code examination must serve understanding and implementation, while behavioral verification remains over HTTP.
  - **Cache Behavior**: GET/HEAD on heavy feeds (`/api/bulletins`, `/api/events`, `/api/hallOfFame`, including `/:id`) and lookup tables (`/api/degrees`, `*Statuses`, `*Categories`, `/api/accomplishmentStatuses`, `/api/accomplishmentCategories`, `/api/achievements`) return `Cache-Control`, weak `ETag` (`304 Not Modified` on matching `If-None-Match`), and `X-Cache: HIT|MISS` (`FEED_CACHE_TTL_SECONDS` 30–60s; `LOOKUP_CACHE_TTL_SECONDS` min 60s, default 300s). Admin preview requests (`?preview=true` / `?preview=1`), all `/api/admin/hall-of-fame*` endpoints, `/api/admin/accomplishments/consented`, and `/api/accomplishments/:id/attachment` bypass public caching and return `Cache-Control: private, no-store`. API mutations auto-invalidate related caches (`comment/bulletinLike → bulletin`; `userRsvp → event`; `hallOfFame → hallOfFame`; Hall of Fame achievement creation → `achievement`), whereas out-of-band DB changes will not clear the cache until TTL expiry.

- **Accomplishments, Board Profiling & Hall of Fame Specialized Endpoints (`api/index.js`)**
  - **Alumni Accomplishments (User Auth Required):**
    - `POST /api/accomplishments` (`authenticateToken`, `contentLimiter`, active account status required — `Suspended`, `Banned`, `Pending`, `Deactivated` return `403`): multipart/form-data accepting `entries` JSON (1–5 entries), `publicationConsent` (`full_name` | `general_terms` | `internal_only`), `educationStatus` (+ `educationStatusOther` when `5`/Others), `contactPhone`, `updateProfilePhone` (opt-in sync to `Profile.phone`), and optional 1-to-1 files `attachment_0`..`attachment_4` (<= 10 MB each; PDF/JPG/PNG/WEBP verified by both extension/MIME and file magic bytes). Creates `uploads/accomplishments/<userId>/` even when zero files are attached, runs atomically in `prisma.$transaction`, and unlinks all uploaded files on validation/DB error.
    - `GET /api/accomplishments/me` (`authenticateToken`): lists authenticated user's submissions ordered `submittedAt desc`.
    - `DELETE /api/accomplishments/:id` (`authenticateToken`): owner-only withdrawal restricted strictly to `Review` status (`400` for `Verified`/`Dubious`/`Archived`, `403` for non-owners); deletes the disk attachment when present.
    - `GET /api/accomplishments/:id/attachment` (owner user or Admin; strict `Authorization`-over-cookie precedence — malformed `Authorization` headers return `401` and never fall back to cookies): streams attachment with `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`. Direct static access to `/uploads/accomplishments/*` returns `403` in both Express and Nginx (`nginx/alumni.conf` with `client_max_body_size 55m;`).
  - **Admin Accomplishments & Board Exam Profiling (`authenticateAdminToken`):**
    - `GET /api/admin/accomplishments`: paginated/filtered/sorted review queue hydrating `status`, `category`, `admin`, and `user.profile` (+ `degree`).
    - `PATCH`/`POST`/`PUT /api/admin/accomplishments/:id/status`: updates `accomplishmentStatusId`, `adminId`, `reviewDate`, `adminNotes`, sends a `System` notification, and invalidates `adminDashboardStatsCache`.
    - `GET /api/admin/accomplishments/consented`: returns only `publicationConsent IN ('full_name', 'general_terms')` with optional `search`/`q` and pagination (`Cache-Control: private, no-store`).
    - `GET /api/admin/users`: supports `_boardFilter`/`boardFilter` (`board_passers`, `topnotchers` [rank <= 10], `verified_accomplishments`) and `_examKeyword`/`examKeyword` — strictly scoped to `Verified` accomplishments only.
  - **Hall of Fame — Public Read-Only & Admin Management:**
    - `GET /api/hallOfFame` & `GET /api/hallOfFame/:id`: strictly read-only (`POST`/`PATCH`/`PUT`/`DELETE` return `405` with `Allow: GET, HEAD`). Guests/users see `Approved` entries only; verified Admins with `?preview=true`/`?preview=1` see all non-`Archived` entries + `adminNotes` (`Cache-Control: private, no-store`). Never exposes `accomplishment`, `accomplishmentId`, `admin`, or `adminId`.
    - `GET /api/admin/hall-of-fame` (`authenticateAdminToken`, `Cache-Control: private, no-store`): supports `_page`, `_per_page`, `_limit`, `_where`, `_sort`/`_order`, and **`searchContent`** (SQLite FTS5 `HallOfFameFts` BM25 content-column ranking via `sanitizeFts5Query`/`buildFts5ColumnQuery`, stripping FTS5 operators, capping at 150 chars / 8 tokens, preserving BM25 relevance order unless overridden by `_sort`).
    - `POST /api/admin/hall-of-fame` (`contentLimiter`), `PATCH`/`PUT /api/admin/hall-of-fame/:id`, `PATCH`/`POST`/`PUT /api/admin/hall-of-fame/:id/status` (`authenticateAdminToken`): rejects `internal_only` `accomplishmentId` with `400`; atomically and idempotently awards the canonical `Hall of Fame` in-platform `Achievement` (`category: 10002`, `tier: 1`, `icon: "Trophy"`) + increments `UserStatistic.achievements` + emits a `System` notification when a consented linked entry is `Approved`; invalidates `hallOfFame` feed cache immediately.  
  - **Cache Behavior**: GET/HEAD on heavy feeds (`/api/bulletins`, `/api/events`, `/api/hallOfFame`, including `/:id`) and lookup tables (`/api/degrees`, `*Statuses`, `*Categories`, `/api/achievements`) return `Cache-Control`, weak `ETag` (`304 Not Modified` on matching `If-None-Match`), and `X-Cache: HIT|MISS` (`FEED_CACHE_TTL_SECONDS` 30–60s; `LOOKUP_CACHE_TTL_SECONDS` min 60s, default 300s). Admin preview requests (`?preview=true` / `?preview=1`) bypass the public feed cache and return `Cache-Control: private, no-store`. API mutations auto-invalidate related caches (`comment/bulletinLike → bulletin`; `userRsvp → event`; `hallOfFame → hallOfFame`), whereas out-of-band DB changes will not clear the cache until TTL expiry.
  - **Image Upload & Rate Limiting (`api/index.js`):**
    - **Rate Limiting**: Enabled by default (`authLimiter`: 5 failed attempts / 15 min per IP; `contentLimiter`: 10 requests / hr keyed by authenticated user/admin ID with IP fallback). Set `RATE_LIMIT_DISABLED=true` in the environment only during load testing.
    - `POST /api/upload` (`contentLimiter`): `multipart/form-data` single file in field `image` (max 15 MB, `multer.memoryStorage()`). Validates image binary via `sharp` (`jpeg`, `png`, `webp`, `gif` only — rejects SVG, corrupt/spoofed files, and undecodable raw HEIC/HEIF with `400` JSON), auto-rotates and strips EXIF metadata, caps dimensions at `2048px` (`fit: 'inside'`, `withoutEnlargement: true`; animated GIFs preserved), writes to `uploads/upload-<uuid>.<ext>`, and returns `{ url: "/uploads/upload-<uuid>.<ext>" }`.

- **Canonical Lookup & Status Verification**
  - **No Inferred Statuses**: Never assume, extrapolate, or invent status names, category values, or enum-like literals (e.g., `userStatus`, `contentStatus`, `profileStatus`, `eventStatus`) from UI strings, variable names, or legacy code comments.
  - **Ground Truth for Lookups**: Statuses and category names are relational database entities. When constructing queries with relational filters (such as `_where={"userStatus":{"statusName":{"notIn":[...]}}}`), agents must verify exact values against the live lookup endpoints (e.g., `GET /api/userStatuses`, `GET /api/contentStatuses`).
  - **Strict Filter Fidelity**: When the operator or specification supplies an explicit set of filter conditions (e.g., `"Not Banned, Deactivated, or Pending"`), agents must restrict their query payloads strictly to those specified values without embellishing or re-introducing deprecated/stale statuses found elsewhere in legacy code.
  - **Differentiating Active Contracts from Legacy Residue**: If an identifier or status string appears in frontend/backend code (e.g., `disabledUsers`) but is absent from the database lookup table or Prisma schema, treat it as obsolete legacy code—do not propagate it to API requests, query parameters, or documentation.

- **Documentation Synchronization**
  - Whenever an implementation changes the REST API's behavior, `.agents/api.md` and/or `.agents/api-tables.md` must be updated to reflect the changes. Coordinate these changes with your operator.
  - Ensure documentation accurately describes the implemented API, including affected endpoints, request parameters, response structures, status codes, and error handling.
  - Do not consider API-related implementation work complete until the corresponding documentation has been reviewed and updated.

- **Discrepancy Reporting**
  - Compare the documented API behavior against the actual implementation whenever working on relevant API functionality.
  - Report any inconsistencies between documentation and the implemented REST API.
  - Clearly identify:
    1. The affected endpoint or functionality.
    2. The documented behavior.
    3. The observed implementation behavior.
    4. The potential implications of the discrepancy.
  - Do not independently decide whether the implementation or documentation should take precedence when they conflict.
  - Require the operator to make an explicit judgement call on how the discrepancy should be resolved.
  - Do not silently modify documentation to legitimize unexpected implementation behavior, or modify implementation to match potentially outdated documentation, without operator direction.