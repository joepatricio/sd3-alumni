# Migration & Deployment Guide: Accomplishments & Hall of Fame System (#6)

This guide covers **non-destructive upgrading** of an existing SD3 Alumni SQLite database (such as the live server database backed up at `dev.db.bak`) and production deployment steps for the **Alumni Accomplishments & Hall of Fame** release (Milestones 1–5).

> [!IMPORTANT]
> - **Always keep `PRAGMA journal_mode = DELETE;`** — this is deliberate and required by the platform's SQLite configuration.
> - **This repository uses `prisma db push`** (there is no `prisma/migrations/` directory). Do **not** run `pnpm prisma:dev` or `pnpm prisma:deploy`.
> - **Do not wipe existing data.** `prisma/seed.ts` includes **Safe Seed Mode**: when `db.json` entity arrays (`users`, `admins`, `bulletins`, `events`, `accomplishments`, `hallOfFame`) are empty and the target database already contains users/admins, `pnpm prisma:seed` skips `deleteMany` and only upserts missing lookup rows and canonical achievements.

---

## 1. Pre-Upgrade Backup & Safety Check

Before applying any schema or data changes on the server (or locally against `dev.db`):

```bash
# 1. Stop the running API process so SQLite has no open writers
pm2 stop sd3-alumni

# 2. Take a timestamped backup of the live SQLite database
cp dev.db "dev.db.pre-accomplishments-$(date +%Y%m%d-%H%M%S).bak"
```

*(For local verification in this repository, a backup of the live database is stored at `dev.db.bak` and an untouched safety copy is kept at `docs/95/dev.db.bak`.)*

---

## 2. Non-Destructive Database Migration Steps

### Step 2.1 — Pull Latest Code & Install Dependencies

```bash
git pull origin master   # (after PR #16 is reviewed & merged)
pnpm install --frozen-lockfile
```

### Step 2.2 — Apply Additive Schema Changes (`prisma db push` + `prisma generate`)

This creates the 4 new tables (`AccomplishmentStatus`, `AccomplishmentCategory`, `Accomplishment`, `HallOfFame`) and their indexes **without altering or deleting existing rows** in `User`, `Profile`, `UserAuth`, `Bulletin`, `Event`, `Donation`, `Comment`, `Admin`, `Record`, or `UserAchievement`.

```bash
# Validate Prisma schema syntax first
npx prisma validate

# Push additive schema changes and regenerate Prisma Client
pnpm prisma:push && pnpm prisma:generate
```

*(To run against a specific database file such as `dev.db.bak`, prefix commands with `DATABASE_URL="file:./dev.db.bak"` in bash, or `$env:DATABASE_URL="file:./dev.db.bak"` in PowerShell.)*

### Step 2.3 — Upsert New Lookup Tables & Canonical Achievement (Safe Seed Mode)

Run the standard seed script. Because `db.json` ships with empty entity arrays, **Safe Seed Mode** automatically activates when existing users/admins are detected:

```bash
pnpm prisma:seed
```

Expected log output:
```text
[Safe Seed Mode] Detected <N> existing users and <M> existing admins while db.json entity arrays are empty. Skipping deleteMany and upserting missing lookup rows...
Preserved existing <N> users and <M> admins; ensured lookup tables including AccomplishmentStatus & AccomplishmentCategory.
```

This adds only the missing canonical rows:
- **`AccomplishmentStatus` (4):** `Review`, `Verified`, `Dubious`, `Archived`
- **`AccomplishmentCategory` (6):** `Board / Licensure Exam`, `Postgraduate Studies`, `Research Grant`, `Speaking Immersion`, `Award / Honor`, `Other`
- **`Achievement` (1):** `Hall of Fame` (`id: "hofAch1002"`, `achievementCategory: 10002`, `achievementTier: 1`, `achievementIcon: "Trophy"`)

### Step 2.4 — (Optional / Staging / Mock Population) Populate New Tables Without Destroying Existing Data

If you want to populate the newly created `Accomplishment` and `HallOfFame` tables with realistic mock records linked to existing active alumni (`Regular` / `Official`) **without deleting or modifying any existing production records**, run the idempotent additive seeder:

```bash
# Optional dry run first
npx tsx prisma/seed-accomplishments-mock.ts --dry-run

# Populate Accomplishment + HallOfFame + idempotent Hall of Fame UserAchievement awards
npx tsx prisma/seed-accomplishments-mock.ts
```

What this script does (atomically inside a single transaction):
1. Checks whether `Accomplishment` or `HallOfFame` already contain rows; if either is non-empty, exits cleanly with zero writes (safe to re-run).
2. Creates realistic multi-entry `Accomplishment` batches (1–5 entries per `submissionBatchId`) across all 6 categories, all 4 statuses, all 3 publication consents (`full_name`, `general_terms`, `internal_only`), and both Board Exam Topnotchers (Rank 1–10) and general passers.
3. Creates `HallOfFame` entries across all 6 Degree Programs (`BSME`, `BSCE`, `BSIE`, `BSEE`, `BSECE`, `BSCpE`) plus SEA-wide (`degreeId: null`) entries and all 5 `ContentStatus` values (`Approved`, `Pending`, `Flagged`, `Rejected`, `Archived`), linking **only** consented accomplishments (`full_name` / `general_terms`).
4. Idempotently awards the canonical `Hall of Fame` `UserAchievement` to each user linked to an `Approved` Hall of Fame entry and increments `UserStatistic.achievements` by the exact delta.
5. Re-asserts `PRAGMA journal_mode = DELETE;`.

> [!NOTE]
> Skip Step 2.4 on a clean production rollout if you want `Accomplishment` and `HallOfFame` to start empty for live alumni submissions.

### Step 2.5 — Automatic SQLite FTS5 Virtual Table Initialization

No manual SQL is required for full-text search. On startup (and on demand for Admin Hall of Fame requests), `api/index.js` automatically runs `ensureHallOfFameFtsReady()` to:
1. Maintain `PRAGMA journal_mode = DELETE;` and `PRAGMA busy_timeout = 10000;`.
2. Create `HallOfFameFts` (`USING fts5(id UNINDEXED, title, content, content='HallOfFame', content_rowid='rowid')`).
3. Create sync triggers (`halloffame_fts_ai`, `halloffame_fts_ad`, `halloffame_fts_au`).
4. Rebuild the FTS5 index so all pre-existing or seeded `HallOfFame` rows are immediately searchable via BM25.

---

## 3. Production Deployment Steps (Linux VPS)

### Step 3.1 — Private Attachment Directory & Permissions

Accomplishment proof attachments (PDF/JPG/PNG/WEBP, up to 10 MB each, max 5 per submission) are stored under `uploads/accomplishments/<userId>/` and must never be publicly served.

```bash
cd /home/alumni/sd3-alumni
mkdir -p uploads/accomplishments
chown -R alumni:alumni uploads/accomplishments
chmod 750 uploads/accomplishments
```

*(Per-user subdirectories `uploads/accomplishments/<userId>/` are created automatically by the backend upon a user's first submission, even if the submission has zero attachments.)*

### Step 3.2 — Department & SEA Logo Assets (`images/logos/`)

The Hall of Fame Headline cards and Detail View use `DepartmentLogo` (`src/app/components/user/DepartmentLogo.tsx`) with a 3-stage automatic fallback:
1. `/images/logos/<degreeAbbr-lowercase>.png` (`bsme.png`, `bsce.png`, `bsie.png`, `bsee.png`, `bsece.png`, `bscpe.png`)
2. `/images/logos/sea.png` (SEA-wide emblem)
3. Bundled `src/assets/usjr-logo.png` (guaranteed fallback)

```bash
mkdir -p /home/alumni/sd3-alumni/images/logos
```

> [!NOTE]
> **Department logos are intentionally empty while official department PNG assets are being requested.** Leaving `images/logos/` empty is supported and expected — the UI automatically falls back to the bundled USJ-R logo with no layout breakage. Once assets arrive, simply drop the PNGs into `/home/alumni/sd3-alumni/images/logos/` (no rebuild or server restart required).

### Step 3.3 — Update Nginx Configuration (`nginx/alumni.conf`)

Two critical directives were added to `nginx/alumni.conf` and **must** be deployed to the live Nginx site config (e.g., `/etc/nginx/sites-available/alumni`):

1. **Increase upload body limit** to support up to 5 × 10 MB attachments plus multipart overhead:
   ```nginx
   client_max_body_size 55m;
   ```
2. **Block direct static access to `/uploads/accomplishments/`** — place this block **above** `location ^~ /uploads/`:
   ```nginx
   location ^~ /uploads/accomplishments/ {
       return 403;
   }

   location ^~ /uploads/ {
       root /home/alumni/sd3-alumni;
       try_files $uri @alumni_backend;
       expires 7d;
       add_header Cache-Control "public, max-age=604800";
   }
   ```

Deploy, test, and reload Nginx:

```bash
sudo cp /home/alumni/sd3-alumni/nginx/alumni.conf /etc/nginx/sites-available/alumni
sudo nginx -t
sudo systemctl reload nginx
```

### Step 3.4 — Build Frontend & Start / Reload PM2

```bash
cd /home/alumni/sd3-alumni
pnpm run build
pm2 reload sd3-alumni || pnpm start
pm2 save
```

---

## 4. Post-Deployment Verification Checklist (HTTP-First)

Run these live HTTP checks against `https://<your-domain>` (or `http://127.0.0.1:3000`):

```bash
# 1. Public lookup tables populated
curl -fsS http://127.0.0.1:3000/api/accomplishmentStatuses
curl -fsS http://127.0.0.1:3000/api/accomplishmentCategories

# 2. Canonical Hall of Fame achievement present (category 10002, tier 1, icon Trophy)
curl -fsS 'http://127.0.0.1:3000/api/achievements?_where={"achievementCategory":10002}'

# 3. Public read-only Hall of Fame returns Approved entries only & blocks writes (405)
curl -fsS http://127.0.0.1:3000/api/hallOfFame
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://127.0.0.1:3000/api/hallOfFame   # Expect: 405

# 4. Private accomplishment endpoints require authentication (401) & block generic CRUD (404)
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000/api/accomplishments/me   # Expect: 401
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000/api/accomplishments      # Expect: 404

# 5. Direct static access to private attachments is blocked by BOTH Express and Nginx (403)
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000/uploads/accomplishments/test/file.pdf   # Expect: 403
curl -s -o /dev/null -w "%{http_code}\n" https://najealp.top/uploads/accomplishments/test/file.pdf     # Expect: 403
```

---

## 5. Rollback Procedure

If an unexpected issue occurs during upgrade:

```bash
pm2 stop sd3-alumni
cp dev.db.pre-accomplishments-<timestamp>.bak dev.db
# (Local workspace safety backup: copy docs/95/dev.db.bak -> dev.db.bak)
pm2 start sd3-alumni
```
