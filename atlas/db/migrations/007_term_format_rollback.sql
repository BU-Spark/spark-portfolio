-- Revert 007: drop the semester-format CHECKs. Non-destructive (no data touched).
BEGIN;

ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_run_term_chk;
ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_blurb_term_chk;

COMMIT;
