// SQL for Settings (Team and Lists tabs). Admin/server use only.
import { query, type VocabList } from "@/lib/db";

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
