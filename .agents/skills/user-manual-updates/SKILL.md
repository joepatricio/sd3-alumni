---
name: user-manual-updates
description: >-
  Acquire desktop UI screenshots from https://najealp.top, reconcile UI descriptions
  with live React components, and compile/verify docs/95/manual/USER_MANUAL.tex into
  USER_MANUAL.pdf without mutating live data or violating host/auth guardrails. Use
  when updating, adding figures to, or rebuilding the sd3-alumni User Manual.
---

# User Manual Update & Verification Skill (`sd3-alumni`)

## 1. Guardrails & Auth Boundaries
- **No host environment access**: Never SSH into or inspect the production host when updating the User Manual.
- **Dummy accounts only**: Only use accounts that authenticate with the dummy password `iamjoe` (`admin1` for Admin; `anne.ramos46@example.com` or other `iamjoe`-verified dummy users for Alumni). If an account fails authentication with `iamjoe`, assume it is **not** a dummy user and stop immediately.
- **Local session signing**: Sign HS256 cookies using `JWT_SECRET` from the local untracked `.env` (matching `https://najealp.top`) via `jsonwebtoken`:
  - User cookie `token`: `{ id, email }` — verify with `GET https://najealp.top/api/auth/me`.
  - Admin cookie `adminToken`: `{ id, role: 'admin', username }` — verify with `GET https://najealp.top/api/auth/admin/me`.
  - Never write `.env` secrets, JWTs, or raw passwords into repo files, logs, or handoff artifacts.
- **Avoid persistent live mutations**: Populate forms and open modals in the browser for capture without clicking Submit, Save, or Checkout.
- **Keep `docs/95/manual/` clean**: Put temporary capture scripts and rendered PDF review PNGs in `os.tmpdir()`, and delete them when finished.

## 2. Role-Aware Dummy Account Selection
Do not assume a single dummy user exposes every UI feature (for example, a `Suspended` account hides `+ Create Bulletin` and `+ Create Event`):
- **Public routes** (`/`, `/register`, `/donate`): Capture unauthenticated.
- **Standard Alumni features** (`/bulletin`, `CreateBulletinModal`, `/directory`, `/profile/connections`, `/profile/edit`): Use an `iamjoe`-verified `Regular` account (prefer one that already has an incoming `Requested` connection for `/profile/connections`).
- **Official Alumni features** (`/events`, `CreateEventModal`): Use an `iamjoe`-verified `Official` account so `+ Create Event` renders natively.
- **Admin routes** (`/admin`, `/admin/users`, `/admin/events`, `/admin/donations`): Use `admin1` (`adminToken`).

## 3. Desktop Screenshot Acquisition (`docs/95/manual/figures/fig1.png`–`fig14.png`)
1. Read the `\UIFigureBox` macro calls in `docs/95/manual/USER_MANUAL.tex` to get each figure's target filename, route, viewport, and required UI state.
2. Capture with headless Chrome/Edge via `puppeteer-core` (matching `test/helpers/browser.mjs` executable discovery).
3. **Prioritize desktop viewports** (admin pages do not support mobile viewports):
   - Full dashboards, feeds, directories, and admin tables: `1920x1080`.
   - Centered forms, modals, and single-card pages: `1280x800`–`1280x1040` or `1440x980` so the full card/modal fits without clipping headers or footers.
4. **Prevent common capture defects**:
   - **React controlled inputs/selects**: Trigger proper React input/change events and verify there are no unintended red validation borders or concatenated text values (e.g., `/register`).
   - **Leaflet / OpenStreetMap & PSGC dropdowns** (`CreateEventModal`): Perform a Nominatim location search to place a real map pin, select cascading PSGC fields (`Region` → `Province` → `City/Municipality` → `Barangay`), and wait for map tiles to finish loading before taking the screenshot.
   - **Clean moderation views**: Prefer routes with representative, non-noisy records (e.g., `/admin/events` for unified `AdminContentTable`).
5. **Mandatory visual inspection**: Open **every** captured PNG with `read_file` before compiling to confirm framing, legibility, loaded images/charts, and exact alignment with the figure's `\UIFigureBox` specification.

## 4. Reconciling `docs/95/manual/USER_MANUAL.tex`
1. Cross-check figure captions, bullet lists, and UI labels in `USER_MANUAL.tex` against both the captured PNGs and the corresponding React components in `src/app/` (`TopBar.tsx`, `Navbar.tsx`, `Register.tsx`, `Bulletin.tsx`, `CreateBulletinModal.tsx`, `Events.tsx`, `CreateEventModal.tsx`, `AlumniDirectory.tsx`, `Connections.tsx`, `EditProfile.tsx`, `Donation.tsx`, `AdminDonations.tsx`).
2. Ensure `\usepackage{graphicx}` is loaded and `\UIFigureBox` frames embedded figures cleanly:
   ```latex
   \setlength{\fboxsep}{0pt}%
   \fcolorbox{BorderGray}{white}{%
     \includegraphics[width=0.96\linewidth,height=0.72\textheight,keepaspectratio]{#3}%
   }%
   ```
3. Do **not** run project-wide builds or workspace lint sweeps (`pnpm run build`, `eslint .`).

## 5. Compilation & Verification Checklist
1. **2-pass LaTeX compile** inside `docs/95/manual/` (or `node docs/95/manual/build_manual.js`; pass `--with-cover` only when regenerating `cover.pdf`):
   ```powershell
   Push-Location "docs/95/manual"
   pdflatex -interaction=nonstopmode USER_MANUAL.tex
   pdflatex -interaction=nonstopmode USER_MANUAL.tex
   Pop-Location
   ```
2. **Log inspection** (expect zero errors, warnings, overfull/underfull boxes, or undefined references):
   ```powershell
   Select-String -Path "docs/95/manual/USER_MANUAL.log" -Pattern "Error|Warning|Overfull|Underfull|Undefined|Missing|multiply-defined"
   ```
3. **Fallback & reference check** (expect zero matches):
   ```powershell
   pdftotext "docs/95/manual/USER_MANUAL.pdf" - | Select-String -Pattern "Acquisition Specification|\?\?"
   ```
4. **Visual PDF page check**: Render `USER_MANUAL.pdf` to a temp directory via `pdftoppm -png -r 150`, inspect the cover, TOC/LOF, and all figure pages with `read_file` to verify crisp framing and zero overlap/clipping, then delete the temp directory.
