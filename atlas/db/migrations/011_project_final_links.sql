-- Final presentation + final report links on a project (public, shown on the
-- project page next to "View project"). Filled by the PM close-out on sign-off and
-- editable in the admin project editor's Links section.
--
-- Two columns rather than entries in `datasets`: datasets are "data the project
-- used", rendered as dataset chips, and the close-out needs to replace exactly
-- these two links without touching the admin's dataset list.
--
-- Nullable, no default: metadata-only in PG, no rewrite. lib/db.ts
-- ensureProjectLinkColumns() adds the same columns lazily before any read that
-- selects them; both are idempotent, so either may run first.
--
-- Apply with: psql "$DATABASE_URL" -f atlas/db/migrations/011_project_final_links.sql
BEGIN;

ALTER TABLE projects ADD COLUMN IF NOT EXISTS presentation_url text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS report_url text;

COMMIT;
