// Reads for the admin project page (/admin/projects/[id]): the project's wrap-ups,
// screenshot requests and completion checks, newest first. Admin-only data:
// callers gate on isAdminActor first, and drop tokens for projects the actor
// cannot edit (a token is a capability — it grants login-free writes).
import "server-only";
import { query } from "@/lib/db";

export interface ProjectRequestRow {
  token: string;
  kind: "closeout" | "screenshots";
  term: string | null;
  status: "open" | "submitted" | "approved";
  recipient: string | null;
  emailedAt: string | null;
  emailedTo: string | null;
  createdAt: string;
  expiresAt: string;
  submittedAt: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  programLead: string | null;
  startedBy: string | null;
}

export interface CompletionCheckRow {
  at: string;
  term: string | null;
  accepted: boolean;
  findings: { severity?: string; message?: string }[];
}

// Both tables are created lazily on first use elsewhere; on a fresh database a
// read can arrive first. "relation does not exist" means "no rows yet".
const noTable = (e: unknown) => (e as { code?: string })?.code === "42P01";
// pg may hand back Date objects for timestamptz; the page passes these to a client
// component, so keep them plain ISO strings.
const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

export async function projectRequests(projectId: string): Promise<ProjectRequestRow[]> {
  try {
    const rows = await query<ProjectRequestRow>(
      `SELECT token, kind, term, status, recipient,
              last_emailed_at AS "emailedAt", last_emailed_to AS "emailedTo",
              created_at AS "createdAt", expires_at AS "expiresAt",
              submitted_at AS "submittedAt", review_note AS "reviewNote",
              reviewed_at AS "reviewedAt", program_lead AS "programLead",
              started_by AS "startedBy"
         FROM upload_requests
        WHERE project_id = $1
        ORDER BY created_at DESC
        LIMIT 50`,
      [projectId]
    );
    return rows.map((r) => ({
      ...r,
      emailedAt: iso(r.emailedAt),
      createdAt: iso(r.createdAt)!,
      expiresAt: iso(r.expiresAt)!,
      submittedAt: iso(r.submittedAt),
      reviewedAt: iso(r.reviewedAt),
    }));
  } catch (e) {
    if (noTable(e)) return [];
    throw e;
  }
}

export async function projectCompletionChecks(projectId: string): Promise<CompletionCheckRow[]> {
  try {
    const rows = await query<CompletionCheckRow>(
      `SELECT created_at AS at, term, accepted, findings
         FROM pd_completions
        WHERE project_id = $1
        ORDER BY created_at DESC
        LIMIT 20`,
      [projectId]
    );
    return rows.map((r) => ({ ...r, at: iso(r.at)!, findings: Array.isArray(r.findings) ? r.findings : [] }));
  } catch (e) {
    if (noTable(e)) return [];
    throw e;
  }
}
