-- Drop projects.presentation_url and projects.report_url (added by 011).
--
-- A project often runs several semesters, and each semester has its own final
-- presentation and report, so they now live on each run: runs[].presentationUrl /
-- runs[].reportUrl in the existing `runs` jsonb. No new columns, no DDL for that.
--
-- No data to move: both columns were empty on every row when this was written.
-- Check before applying anyway — this aborts if any row still has a value:
--
--   SELECT id, presentation_url, report_url FROM projects
--    WHERE presentation_url IS NOT NULL OR report_url IS NOT NULL;
--
-- ORDERING: deploy the code FIRST, then apply 012. The previous code selects these
-- columns on every project read (and re-added them lazily via
-- ensureProjectLinkColumns), so dropping them under it breaks every page — or, with
-- the lazy DDL, silently brings them back empty. The new code never names them, so
-- it runs fine both before and after 012.
--
-- Apply with: psql "$DATABASE_URL" -f atlas/db/migrations/012_drop_project_final_links.sql
BEGIN;

DO $$
DECLARE n int := 0;
BEGIN
  -- Dynamic so a re-run (columns already gone) does not fail to plan.
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = current_schema() AND table_name = 'projects'
                AND column_name = 'presentation_url') THEN
    EXECUTE 'SELECT count(*) FROM projects WHERE presentation_url IS NOT NULL OR report_url IS NOT NULL' INTO n;
  END IF;
  IF n > 0 THEN
    RAISE EXCEPTION '012: % project(s) still have final presentation/report links - move them onto runs first', n;
  END IF;
END $$;

ALTER TABLE projects DROP COLUMN IF EXISTS report_url;
ALTER TABLE projects DROP COLUMN IF EXISTS presentation_url;

COMMIT;
