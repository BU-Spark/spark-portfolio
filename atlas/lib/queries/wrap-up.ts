// PM-side wrap-up reads ("Your projects this semester"). Server-only.
//
// Same rows as listMyCloseouts (lib/db.ts): close-outs this account started, or was
// sent. This one also carries what the PM home shows per row: the lead, the
// sent-back note, when it was sent and signed off, and how many screenshots a
// discard would delete. The lead's email never reaches the page; the caller maps
// it to a name.
import "server-only";
import { query, ensureUploadRequestsTable } from "@/lib/db";
import { clientTitle } from "@/lib/project-title";
import type { WrapUpRowLike } from "@/lib/labels";

export interface MyWrapUp extends WrapUpRowLike {
  token: string;
  title: string;
  /** The name "Start again" posts to /api/closeout/start: the project's title, or
   *  what the PM typed when they started it (so an expired one is revived, not duplicated). */
  startName: string;
  term: string | null;
  status: string;
  expiresAt: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  imageCount: number;
  newProject: boolean;
  discardable: boolean;
}

const iso = (v: string | Date | null) => (v ? new Date(v).toISOString() : null);

export async function listMyWrapUps(email: string): Promise<MyWrapUp[]> {
  await ensureUploadRequestsTable();
  const rows = await query<{
    token: string;
    project_title: string | null;
    proposed_title: string | null;
    d_title: string | null;
    d_partner: string | null;
    term: string | null;
    status: string;
    expires_at: string;
    submitted_at: string | null;
    reviewed_at: string | null;
    review_note: string | null;
    program_lead: string | null;
    last_emailed_at: string | null;
    last_emailed_to: string | null;
    started_by: string | null;
    recipient: string | null;
    image_count: number;
    new_project: boolean;
    discardable: boolean;
  }>(
    `SELECT u.token, p.title AS project_title, u.proposed->>'title' AS proposed_title,
            u.draft->>'title' AS d_title, u.draft->>'partner' AS d_partner,
            u.term, u.status, u.expires_at, u.submitted_at, u.reviewed_at, u.review_note,
            u.program_lead, u.last_emailed_at, u.last_emailed_to, u.started_by, u.recipient,
            cardinality(u.images)::int AS image_count,
            (u.project_id IS NULL) AS new_project,
            (u.status = 'open' AND u.submitted_at IS NULL AND u.started_by = $1) AS discardable
       FROM upload_requests u LEFT JOIN projects p ON p.id = u.project_id
      WHERE u.kind = 'closeout'
        AND (u.started_by = $1 OR lower(u.recipient) = $1 OR lower(u.last_emailed_to) = $1)
      ORDER BY u.created_at DESC LIMIT 50`,
    [email]
  );
  return rows.map((r) => ({
    token: r.token,
    // A new project is named from the draft once the PM has typed it ("Client: Project").
    title:
      r.project_title ||
      (r.d_title ? clientTitle(r.d_title, r.d_partner ?? "") : "") ||
      r.proposed_title ||
      "Untitled project",
    startName: r.project_title || r.proposed_title || "",
    term: r.term,
    status: r.status,
    expiresAt: new Date(r.expires_at).toISOString(),
    submittedAt: iso(r.submitted_at),
    reviewedAt: iso(r.reviewed_at),
    reviewNote: r.review_note,
    programLead: r.program_lead,
    emailedAt: iso(r.last_emailed_at),
    emailedTo: r.last_emailed_to,
    startedBy: r.started_by,
    recipient: r.recipient,
    imageCount: r.image_count ?? 0,
    newProject: r.new_project,
    discardable: r.discardable,
  }));
}
