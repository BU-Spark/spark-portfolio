-- Revert 008. Deliberately FAILS while any close-out row exists rather than
-- deleting them: a submitted draft is the only copy of what a PM sent, and a
-- rollback that quietly drops it loses exactly what you would need. Remove those
-- rows by hand first if you really mean it.
--
-- Deploy code without 008's columns first: lib/db.ts re-adds them lazily.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM upload_requests WHERE kind = 'closeout') THEN
    RAISE EXCEPTION 'upload_requests has close-out rows; remove them deliberately before rolling back 008';
  END IF;
END $$;

DROP INDEX IF EXISTS idx_upload_requests_kind_term;
ALTER TABLE upload_requests DROP CONSTRAINT IF EXISTS upload_requests_kind_chk;
ALTER TABLE upload_requests DROP COLUMN IF EXISTS draft;
ALTER TABLE upload_requests DROP COLUMN IF EXISTS program_lead;
ALTER TABLE upload_requests DROP COLUMN IF EXISTS term;
ALTER TABLE upload_requests DROP COLUMN IF EXISTS kind;

COMMIT;
