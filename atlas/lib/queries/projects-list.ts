// SQL for the Projects list (/admin/projects). Admin/server only.
import "server-only";
import { query } from "@/lib/db";
import type { Run } from "@/lib/types";

export interface LatestWrapUpRow {
  project_id: string;
  token: string;
  status: string;
  review_note: string | null;
  expires_at: string | Date | null;
  last_emailed_at: string | Date | null;
  started_by: string | null;
  program_lead: string | null;
  term: string | null;
  owner_org: string | null;
  runs: Run[] | null;
}

/** Each project's newest wrap-up (close-out) request, any semester: the "Wrap-up"
 *  column. Screenshot requests are not wrap-ups and are left out. */
export async function latestWrapUpPerProject(): Promise<LatestWrapUpRow[]> {
  return query<LatestWrapUpRow>(
    `SELECT DISTINCT ON (u.project_id)
            u.project_id, u.token, u.status, u.review_note, u.expires_at, u.last_emailed_at,
            u.started_by, u.program_lead, u.term, p.owner_org, p.runs
       FROM upload_requests u JOIN projects p ON p.id = u.project_id
      WHERE u.kind = 'closeout'
      ORDER BY u.project_id, u.created_at DESC`
  );
}
