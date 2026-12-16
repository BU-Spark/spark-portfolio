-- Scoping Engine: Airtable scoping card -> Atlas project.
--
-- Airtable's Project Scoping base is the source of truth for projects still being
-- scoped. Once a scoped project exists in Atlas, this row says which Airtable card
-- it came from. project_id is nullable so a card can be recorded before its Atlas
-- project exists. Admin-only. lib/scoping.ts (ensureScopingLinks) also creates
-- this lazily.
BEGIN;

CREATE TABLE IF NOT EXISTS scoping_links (
  airtable_record_id text PRIMARY KEY,
  project_id         text,
  linked_by          text,
  linked_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_scoping_links_project ON scoping_links (project_id);

COMMIT;
