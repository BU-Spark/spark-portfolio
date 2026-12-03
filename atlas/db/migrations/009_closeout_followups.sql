-- Close-out follow-ups, two nullable timestamps on upload_requests:
--
--   reminded_at           when the "your close-out link expires soon" reminder went
--                         to the PM. Claimed BEFORE the send so two overlapping runs
--                         can't both mail; cleared again if the send fails.
--   publish_dismissed_at  an admin clicked "Not now" on the Ready-to-publish prompt
--                         for this (approved) close-out. Per request row, so the next
--                         approved close-out — a new row — prompts again.
--
-- Nullable, no default: metadata-only in PG, no rewrite. lib/db.ts
-- ensureUploadRequestsTable() adds the same columns lazily; both are idempotent,
-- so either may run first.
--
-- Apply with: psql "$DATABASE_URL" -f atlas/db/migrations/009_closeout_followups.sql
BEGIN;

ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS reminded_at timestamptz;
ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS publish_dismissed_at timestamptz;

COMMIT;
