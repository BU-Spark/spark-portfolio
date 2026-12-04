-- Revert 011: drop projects.presentation_url and projects.report_url.
--
-- DESTRUCTIVE: every final presentation / report link is lost. Export first:
--
--   \copy (SELECT id, presentation_url, report_url FROM projects WHERE presentation_url IS NOT NULL OR report_url IS NOT NULL) TO 'final-links-backup.csv' CSV HEADER
--
-- Revert the code FIRST: lib/db.ts selects these columns on every project read and
-- re-adds them lazily, so dropping them under the new code just brings them back
-- (empty).
BEGIN;

ALTER TABLE projects DROP COLUMN IF EXISTS report_url;
ALTER TABLE projects DROP COLUMN IF EXISTS presentation_url;

COMMIT;
