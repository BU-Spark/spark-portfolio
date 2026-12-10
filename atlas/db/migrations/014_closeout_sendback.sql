-- Send-back follow-ups for the PM wrap-up form.
--
--   first_submitted_at  when the PM first submitted. Never cleared, so a row that was
--                       sent back or pulled back is not a "draft you haven't
--                       submitted" and can't be discarded from /wrap-up.
--   lead_edited         draft keys the lead changed inline since the PM last
--                       submitted; the sent-back form flags those fields. Reset on submit.
--
-- lib/db.ts also adds both columns lazily; the backfill lives only here.
BEGIN;

ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS first_submitted_at timestamptz;
ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS lead_edited text[] NOT NULL DEFAULT '{}';

UPDATE upload_requests SET first_submitted_at = coalesce(submitted_at, reviewed_at)
 WHERE kind = 'closeout' AND first_submitted_at IS NULL
   AND (submitted_at IS NOT NULL OR reviewed_at IS NOT NULL);

COMMIT;
