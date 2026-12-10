// Change who signs off a wrap-up. Both places the lead lives are written: the
// request column (what canApprove and the queues read) and the PM's draft (what a
// resubmit writes back into the column), so a pull-back → resubmit keeps the change.
// Callers have already loaded the request through loadCloseout, which ensures the
// upload_requests table exists.
import "server-only";
import { query } from "@/lib/db";

/** The request's status after the change, or null when it is not open/submitted (or not a wrap-up). */
export async function setCloseoutLead(token: string, leadEmail: string): Promise<"open" | "submitted" | null> {
  const rows = await query<{ status: "open" | "submitted" }>(
    `UPDATE upload_requests
        SET program_lead = $2,
            draft = jsonb_set(coalesce(draft, '{}'::jsonb), '{programLead}', to_jsonb($2::text))
      WHERE token = $1 AND kind = 'closeout' AND status IN ('open', 'submitted')
      RETURNING status`,
    [token, leadEmail]
  );
  return rows[0]?.status ?? null;
}
