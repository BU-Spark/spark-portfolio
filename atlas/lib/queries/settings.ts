// SQL for Settings (Team and Lists tabs). Admin/server use only.
import { query } from "@/lib/db";

/** Open wrap-ups addressed to each program lead (lowercased email → count). */
export async function wrapUpsByLead(): Promise<Record<string, number>> {
  const rows = await query<{ email: string; n: number }>(
    `SELECT lower(program_lead) AS email, count(*)::int AS n
       FROM upload_requests
      WHERE kind = 'closeout' AND status IN ('open', 'submitted') AND coalesce(program_lead, '') <> ''
      GROUP BY 1`
  );
  return Object.fromEntries(rows.map((r) => [r.email, r.n]));
}

export type VocabList = "disciplines" | "clientTypes" | "topics";
export type VocabUsage = Record<VocabList, Record<string, number>>;

/** How many projects use each discipline, client type and topic (every visibility). */
export async function vocabUsage(): Promise<VocabUsage & { publicProjects: number }> {
  const [d, c, t, pub] = await Promise.all([
    query<{ v: string; n: number }>(
      `SELECT r->>'discipline' AS v, count(DISTINCT p.id)::int AS n
         FROM projects p, jsonb_array_elements(p.runs) r
        WHERE coalesce(r->>'discipline', '') <> '' GROUP BY 1`
    ),
    query<{ v: string; n: number }>(`SELECT client_type AS v, count(*)::int AS n FROM projects GROUP BY 1`),
    query<{ v: string; n: number }>(`SELECT t AS v, count(DISTINCT id)::int AS n FROM projects, unnest(topics) t GROUP BY 1`),
    query<{ n: number }>(`SELECT count(*)::int AS n FROM projects WHERE visibility = 'public'`),
  ]);
  const map = (rows: { v: string; n: number }[]) => Object.fromEntries(rows.map((r) => [r.v, r.n]));
  return { disciplines: map(d), clientTypes: map(c), topics: map(t), publicProjects: pub[0]?.n ?? 0 };
}

// One UPDATE per list. Each is idempotent (re-running finds nothing left to
// rename), so a failed batch can simply be retried.
const RENAME_SQL: Record<VocabList, string> = {
  // Discipline lives on each semester (runs[].discipline); keep the array order.
  disciplines: `UPDATE projects p
       SET runs = (SELECT jsonb_agg(CASE WHEN r->>'discipline' = $1
                                         THEN jsonb_set(r, '{discipline}', to_jsonb($2::text)) ELSE r END
                                    ORDER BY i)
                     FROM jsonb_array_elements(p.runs) WITH ORDINALITY e(r, i))
     WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(p.runs) r WHERE r->>'discipline' = $1)
     RETURNING p.id`,
  clientTypes: `UPDATE projects SET client_type = $2 WHERE client_type = $1 RETURNING id`,
  // A project that already has the new topic keeps one copy, in its first position.
  topics: `UPDATE projects
       SET topics = ARRAY(SELECT t FROM unnest(array_replace(topics, $1, $2)) WITH ORDINALITY u(t, i)
                          GROUP BY t ORDER BY min(i))
     WHERE $1 = ANY(topics)
     RETURNING id`,
};

/** Rename a vocabulary value on every project that uses it; returns how many changed. */
export async function renameVocab(list: VocabList, from: string, to: string): Promise<number> {
  return (await query<{ id: string }>(RENAME_SQL[list], [from, to])).length;
}
