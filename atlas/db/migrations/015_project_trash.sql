-- Recently deleted + undo merge.
--
--   project_trash  one row per deleted project (kind 'delete') or merge (kind
--                  'merge'), holding a jsonb snapshot of everything needed to put
--                  it back: the project row and every row that pointed at it, and
--                  for a merge the survivor's row before and what the merge moved.
--                  Kept 30 days; older rows are purged lazily by lib/db.ts.
--
-- ADMIN-ONLY: snapshots hold students, contributor emails and Team IDs. No API
-- returns `snapshot`. lib/db.ts (ensureTrashTables) also creates this lazily.
BEGIN;

CREATE TABLE IF NOT EXISTS project_trash (
  id            bigserial PRIMARY KEY,
  kind          text NOT NULL CHECK (kind IN ('delete', 'merge')),
  project_id    text NOT NULL,
  title         text NOT NULL,
  owner_org     text NOT NULL,
  survivor_id   text,
  survivor_hash text,
  deleted_by    text,
  deleted_at    timestamptz NOT NULL DEFAULT now(),
  snapshot      jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_project_trash_kind ON project_trash (kind, deleted_at);
CREATE INDEX IF NOT EXISTS idx_project_trash_survivor ON project_trash (survivor_id);

COMMIT;
