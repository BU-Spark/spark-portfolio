// SQL for the wrap-up review page: the next wrap-up waiting on this lead, and
// changing who signs one off. Same table and org rule as the close-out queries in
// lib/db.ts (LEFT JOIN projects, scope on coalesce(p.owner_org, u.org)).
import "server-only";
import { query } from "@/lib/db";

export interface NextWrapUp {
  token: string;
  title: string;
  from: string | null;
  since: string;
  /** How many are waiting on this lead, not counting the one on screen. */
  left: number;
}

/** The oldest submitted wrap-up naming `lead`, other than `exceptToken`. */
export async function nextWrapUpFor(
  lead: string,
  exceptToken: string,
  scope: { org: string; isSuper: boolean }
): Promise<NextWrapUp | null> {
  const rows = await query<{ token: string; title: string; from_email: string | null; since: string; left: number }>(
    `SELECT u.token,
            coalesce(p.title, coalesce(u.proposed->>'title', 'Untitled') || ' (new project)') AS title,
            coalesce(u.submitted_by, u.last_emailed_to, u.started_by, u.recipient) AS from_email,
            coalesce(u.submitted_at, u.created_at) AS since,
            (count(*) OVER ())::int AS left
       FROM upload_requests u LEFT JOIN projects p ON p.id = u.project_id
      WHERE u.kind = 'closeout' AND u.status = 'submitted'
        AND lower(u.program_lead) = lower($1) AND u.token <> $2
        AND ($3 OR coalesce(p.owner_org, u.org) = $4)
      ORDER BY since ASC
      LIMIT 1`,
    [lead, exceptToken, scope.isSuper, scope.org]
  );
  const r = rows[0];
  return r ? { token: r.token, title: r.title, from: r.from_email, since: String(r.since), left: r.left } : null;
}

/** Hand a submitted wrap-up to another program lead. False when it is no longer
 *  waiting on sign-off (approved, sent back or pulled back in the meantime). */
export async function setWrapUpLead(token: string, leadEmail: string): Promise<boolean> {
  const rows = await query<{ token: string }>(
    `UPDATE upload_requests SET program_lead = $2
      WHERE token = $1 AND kind = 'closeout' AND status = 'submitted'
      RETURNING token`,
    [token, leadEmail]
  );
  return rows.length > 0;
}
