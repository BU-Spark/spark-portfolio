-- Semester spellings: every run term and blurb_term is "Spring|Summer|Fall YYYY" or
-- empty. Matching, sorting and "latest run" all parse these strings; a stray
-- "spring 26" or "FA25" silently sorts as no semester and hides a run's roles.
--
-- The app writes only this shape (lib/db.ts cleanRuns + updateProject canonicalise
-- every term), so this is a backstop for scripts and hand-run SQL. Topics are NOT
-- constrained here: the list is admin-editable in Settings, so the API checks them.
--
-- ORDERING: deploy the code first, then apply. Live data already conforms (checked
-- 2026-12-03: 0 violations), so ADD CONSTRAINT validates without changes.
--
-- Apply with: psql "$DATABASE_URL" -f atlas/db/migrations/007_term_format.sql
BEGIN;

ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_run_term_chk;
ALTER TABLE projects ADD CONSTRAINT projects_run_term_chk CHECK (
  NOT jsonb_path_exists(runs, '$[*].term ? (@ != "" && !(@ like_regex "^(Spring|Summer|Fall) [0-9]{4}$"))')
);

ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_blurb_term_chk;
ALTER TABLE projects ADD CONSTRAINT projects_blurb_term_chk CHECK (
  blurb_term IS NULL OR blurb_term = '' OR blurb_term ~ '^(Spring|Summer|Fall) [0-9]{4}$'
);

COMMIT;
