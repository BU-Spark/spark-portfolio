// Admin-gated: reject a submitted upload request. This RE-OPENS the link (status
// back to 'open') and records an optional note shown to the PM on the contribute
// page, so the same link lets them fix and resubmit within the 14-day window.
//
// The PM is emailed the link (and the note) when email is configured and an
// address is on file. The send is best-effort: the link is reopened either way,
// and `{ emailed, to, url, reason }` lets the admin copy the link when it wasn't.
import { requireAdmin } from "@/lib/actor";
import { rejectUploadRequest, getUploadRequest, getProjectAdmin, markUploadRequestEmailed } from "@/lib/db";
import { sendUploadInvites, recordSends, emailConfigured } from "@/lib/email";

function baseUrl(req: Request): string {
  const explicit = process.env.NEXT_PUBLIC_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  return new URL(req.url).origin;
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const { token } = await params;

  let note: string | null = null;
  try {
    const body = await req.json();
    if (typeof body?.note === "string") note = body.note.trim() || null;
  } catch {
    // note is optional
  }

  const ok = await rejectUploadRequest(token, g.actor, note);
  if (!ok) return Response.json({ error: "Request not found or not awaiting review." }, { status: 400 });

  const url = `${baseUrl(req)}/contribute/${token}`;
  // The link is already reopened: a failed lookup only means no email, never a 500.
  const r = await getUploadRequest(token).catch(() => null); // reject can extend the expiry
  const to = r?.emailedTo ?? r?.recipient ?? null;
  if (!r || !to || !emailConfigured()) {
    return Response.json({ ok: true, emailed: false, url, reason: to ? "email is not configured" : "no PM email on file" });
  }
  const projectTitle = (r.projectId && (await getProjectAdmin(r.projectId).catch(() => null))?.title) || "your project";
  const sends = await sendUploadInvites([{ to, url, projectTitle, expiresAt: r.expiresAt, note, sentBack: true }]);
  const [row] = await recordSends([{ id: r.projectId ?? token, title: projectTitle, to, token }], sends, markUploadRequestEmailed);
  return Response.json({ ok: true, emailed: row.sent, to, url, reason: row.reason });
}
