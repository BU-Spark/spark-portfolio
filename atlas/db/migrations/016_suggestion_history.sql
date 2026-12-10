-- Suggested-edit history and withdraw.
--
--   applied   on an accepted suggestion: { field: the project's value before the
--             write }. The value written is payload->field. NULL on rows accepted
--             before this, so history says "not recorded" for those.
--
-- New status values, no CHECK (the column never had one): 'dismissed' (declined as
-- spam, nobody emailed; was stored as 'rejected' before) and 'withdrawn' (taken back
-- by the person who suggested it).
--
-- project_suggestions is created lazily by lib/db.ts, which also adds `applied`;
-- the CREATE here only makes this file runnable on a DB that never saw a suggestion.
BEGIN;

CREATE TABLE IF NOT EXISTS project_suggestions (
  id           bigserial PRIMARY KEY,
  project_id   text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  submitted_by text NOT NULL,
  payload      jsonb NOT NULL,
  status       text NOT NULL DEFAULT 'pending',
  created_at   timestamptz NOT NULL DEFAULT now(),
  reviewed_at  timestamptz,
  reviewed_by  text,
  review_note  text
);
ALTER TABLE project_suggestions ADD COLUMN IF NOT EXISTS applied jsonb;

COMMIT;
