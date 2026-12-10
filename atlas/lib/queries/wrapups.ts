import "server-only";
import { query } from "@/lib/db";

/**
 * Set who signs off a wrap-up. While it is with the PM the draft's programLead
 * changes too, because submit copies the draft's choice into program_lead.
 * `expected` is the status the caller checked permissions against: a row that
 * moved on since (submitted, approved) is not touched. Returns false then.
 */
export async function setCloseoutLead(token: string, lead: string, expected: "open" | "submitted"): Promise<boolean> {
  const rows = await query<{ token: string }>(
    `UPDATE upload_requests
        SET program_lead = nullif($2, ''),
            draft = CASE WHEN status = 'open'
                         THEN jsonb_set(coalesce(draft, '{}'::jsonb), '{programLead}', to_jsonb($2::text))
                         ELSE draft END
      WHERE token = $1 AND kind = 'closeout' AND status = $3
      RETURNING token`,
    [token, lead, expected]
  );
  return rows.length > 0;
}
