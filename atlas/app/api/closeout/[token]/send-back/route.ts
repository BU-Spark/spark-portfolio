// Admin: send a submitted close-out back to the PM with a note. Same people as
// approve (the chosen lead or a super). The link reopens (draft kept) and the PM is
// emailed it with the note; a failed email still leaves the link reopened, and the
// response says so, so the admin can copy the link instead.
import { loadCloseout } from "@/lib/closeout-review";
import { rejectUploadRequest, getUploadRequest, markUploadRequestEmailed } from "@/lib/db";
import { sendUploadInvites, recordSends, emailConfigured } from "@/lib/email";

const MAX_NOTE = 2000;

function baseUrl(req: Request): string {
  const explicit = process.env.NEXT_PUBLIC_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  return new URL(req.url).origin;
}

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const c = await loadCloseout(token);
  if ("res" in c) return c.res;
  if (!c.canApprove) {
    return Response.json({ error: `Only ${c.leadName ?? "the chosen program lead"} or a super admin can send this back.` }, { status: 403 });
  }

  let note = "";
  try {
    const body = await req.json();
    if (typeof body?.note === "string") note = body.note.trim();
  } catch {
    /* handled below */
  }
  if (!note) return Response.json({ error: "Say what needs changing." }, { status: 400 });
  if (note.length > MAX_NOTE) return Response.json({ error: `Keep the note under ${MAX_NOTE} characters.` }, { status: 400 });

  if (!(await rejectUploadRequest(token, c.actor, note, "closeout"))) {
    return Response.json({ error: "This close-out is not waiting on sign-off." }, { status: 409 });
  }

  const url = `${baseUrl(req)}/contribute/${token}`;
  const to = c.request.emailedTo ?? c.request.recipient;
  if (!to || !emailConfigured()) {
    return Response.json({ ok: true, emailed: false, url, reason: to ? "email is not configured" : "no PM email on file" });
  }
  const fresh = await getUploadRequest(token); // send-back can extend the expiry
  const invite = {
    to,
    url,
    projectTitle: c.project?.title ?? (c.draft.title || "your project"),
    expiresAt: fresh?.expiresAt ?? c.request.expiresAt,
    kind: "closeout" as const,
    term: c.request.term,
    note,
    // A name, never an address (leadName falls back to the lead's email).
    fromName: c.leadName && !c.leadName.includes("@") ? c.leadName : null,
  };
  const sends = await sendUploadInvites([invite]);
  const [row] = await recordSends([{ id: c.project?.id ?? token, title: c.project?.title ?? (c.draft.title || "your project"), to, token }], sends, markUploadRequestEmailed);
  return Response.json({ ok: true, emailed: row.sent, to, url, reason: row.reason });
}
