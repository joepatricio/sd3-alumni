# Project Agent Instructions

## General Rules

- **'PRAGMA journal_mode = DELETE;' IS DELIBERATE, DO NOT MODIFY.**
- **Do not modify any documents in the .agents directory.** Require the operator to make manual changes to the documentation provided in the .agents directory. You may propose changes to the documentation provided in the .agents directory but you are not allowed to write to the documentation directly.
- **No Unsolicited Builds or Repository-Wide Linting**:
  - NEVER run full project builds (`npm run build`, `pnpm run build`, `tsc`, `vite build`) or workspace lint sweeps (`npm run lint`, `eslint .`) unless explicitly directed to do so by the operator.
  - Rely on targeted code inspection, language server feedback, and the active development server (HMR). Do not run whole-codebase verification steps after routine file edits.
  - Targeted verification scoped to changed files is permitted: `npx prisma validate`, `node --test <file>`, `npx tsx --test <file>`, and explicit-file `npx eslint <changed-src-files>` (never `eslint .` or workspace-wide sweeps).
- Follow existing project conventions and architecture.
- Do not introduce unnecessary dependencies.
- Preserve backward compatibility unless explicitly authorized.
- The repo uses `prisma db push` (there is no `prisma/migrations/` directory). Apply schema changes with `pnpm prisma:push && pnpm prisma:generate` rather than `pnpm prisma:deploy` or `pnpm prisma:dev` in `package.json`.
- When interacting with Cloudflare, use the cf CLI unless the project has a Wrangler configuration file.

## Specialized Instructions

Before executing any request, perform a **Domain Assessment**:
1. Identify all applicable domains involved in the task:
    - Client sourcing, alumni research, directory tracking →  `.agents/clients.md`
    - Python operations/scripts → `.agents/python.md`
    - General REST API usage, conventions, verification protocol → `.agents/api.md`
    - REST API table CRUD operations, query filters, and relations → `.agents/api-tables.md`
    - Specialized endpoints (user auth, sessions, custom workflows) → Inspect `api/index.js`
    - UI, styling, layout, or frontend components → `.agents/design.md`
    - Targeted unit, API E2E, and Chromium E2E testing → `.agents/skills/targeted-testing/SKILL.md` (or `.agents/tests.md`)
2. **Cross-Domain Requirement**: If more than one domain is touched (e.g., frontend code that calls REST endpoints, or Python scripts consuming APIs), you **MUST** read and consult all corresponding references before writing code.
3. Apply each document's rules strictly to its respective subsystem (do not bleed frontend rules into backend or vice versa).
4. Specialized instructions supplement these general rules but do not automatically override them. If an actual conflict exists within the applicable scope, stop and report the conflict rather than arbitrarily choosing one.