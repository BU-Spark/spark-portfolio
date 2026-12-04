-- Revert 012: re-add projects.presentation_url and projects.report_url (empty).
--
-- Only needed to roll the CODE back to a build before per-semester deliverables
-- (that build selects these columns on every project read). Apply this BEFORE
-- deploying the old code. Per-run links in runs[] are untouched and are not copied
-- back — the old code ignores them.
--
-- Nullable, no default: metadata-only in PG, no rewrite.
BEGIN;

ALTER TABLE projects ADD COLUMN IF NOT EXISTS presentation_url text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS report_url text;

COMMIT;
