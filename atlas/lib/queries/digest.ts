// Reads for the Monday Slack digest (app/api/digest/weekly). One team at a time,
// scoped like every wrap-up query: coalesce(p.owner_org, u.org), LEFT JOIN projects
// so a PM-started wrap-up with no project yet still counts.
//
// The digest route runs listOpenApprovals first, which ensures upload_requests and
// the other lazily created tables exist before these run.
import "server-only";
import { query } from "@/lib/db";

/** Wrap-ups waiting for sign-off, per chosen lead (EMAIL: the caller maps it to a name). */
export async function waitingByLead(org: string): Promise<{ lead: string | null; count: number; oldest: string }[]> {
  return query<{ lead: string | null; count: number; oldest: string }>(
    `SELECT lower(nullif(btrim(u.program_lead), '')) AS lead, count(*)::int AS count,
            min(coalesce(u.submitted_at, u.created_at)) AS oldest
       FROM upload_requests u LEFT JOIN projects p ON p.id = u.project_id
      WHERE u.kind = 'closeout' AND u.status = 'submitted' AND coalesce(p.owner_org, u.org) = $1
      GROUP BY 1`,
    [org]
  );
}

/**
 * This wrap-up season (the term of the team's newest wrap-up): how many are with
 * PMs, how many of those links have expired, and how many are signed off.
 * "With a PM" is wrapUpState's with_pm (lib/labels.ts): open AND (emailed, started
 * by the PM, or sent back). A minted-but-unsent link is Not started, not counted.
 */
export async function wrapUpSeason(
  org: string
): Promise<{ term: string | null; withPms: number; expired: number; signedOff: number }> {
  const rows = await query<{ term: string | null; with_pms: number; expired: number; signed_off: number }>(
    `WITH season AS (
       SELECT u.term FROM upload_requests u LEFT JOIN projects p ON p.id = u.project_id
        WHERE u.kind = 'closeout' AND coalesce(p.owner_org, u.org) = $1 AND coalesce(btrim(u.term), '') <> ''
        ORDER BY u.created_at DESC LIMIT 1)
     SELECT (SELECT term FROM season) AS term,
            count(*) FILTER (WHERE u.status = 'open' AND with_pm)::int AS with_pms,
            count(*) FILTER (WHERE u.status = 'open' AND with_pm AND u.expires_at <= now())::int AS expired,
            count(*) FILTER (WHERE u.status = 'approved')::int AS signed_off
       FROM upload_requests u
       LEFT JOIN projects p ON p.id = u.project_id
       CROSS JOIN LATERAL (SELECT (u.last_emailed_at IS NOT NULL OR u.started_by IS NOT NULL
                                   OR u.review_note IS NOT NULL) AS with_pm) w
      WHERE u.kind = 'closeout' AND coalesce(p.owner_org, u.org) = $1
        AND u.term = (SELECT term FROM season)`,
    [org]
  );
  const r = rows[0];
  return { term: r?.term ?? null, withPms: r?.with_pms ?? 0, expired: r?.expired ?? 0, signedOff: r?.signed_off ?? 0 };
}
