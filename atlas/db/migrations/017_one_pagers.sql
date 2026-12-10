-- Saved topic one-pagers (/admin/one-pager?saved=<id>): the edited wording, so a
-- reload or a teammate reopens the same page. Admin-only; owner_org is the saving
-- admin's team, and every read/write is scoped to it (supers see all).
--
--   content  { intro, projects: {id: text}, clients: {id: text} }, public-safe text
--            built from public fields, but the record itself is never public.
--
-- lib/db.ts (ensureOnePagersTable) also creates the table lazily.
BEGIN;

CREATE TABLE IF NOT EXISTS one_pagers (
  id          bigserial PRIMARY KEY,
  topic       text NOT NULL,
  project_ids text[] NOT NULL DEFAULT '{}',
  content     jsonb NOT NULL,
  owner_org   text NOT NULL,
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

COMMIT;
