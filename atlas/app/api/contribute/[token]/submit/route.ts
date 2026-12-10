// Public, token-gated finalize step. The PM clicks "Submit for review" → moves
// the request from 'open' to 'submitted' so it enters the admin queue. Guarded
// in SQL to reject an empty set or an already-closed/expired link.
//
// Close-out links send their form here too: validated server-side, refused with
// the problems list on any blocker, otherwise stored + submitted in one write.
import { submitUploadRequest, getUploadRequest, submitCloseout, getProjectAdmin, claimLeadNotice } from "@/lib/db";
import { readCloseoutBody, sessionEmail } from "@/lib/closeout-server";
import { hasBlockers } from "@/lib/closeout";
import { emailConfigured, sendWrapUpNotice } from "@/lib/email";

function baseUrl(req: Request): string {
  const explicit = process.env.NEXT_PUBLIC_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  return new URL(req.url).origin;
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;

  const row = await getUploadRequest(token);
  if (row?.kind === "closeout") {
    const r = await readCloseoutBody(req, token);
    if ("res" in r) return r.res;
    // Never send it to a lead the PM isn't looking at: an admin changed it since.
    if (typeof r.leadChangedTo === "string") {
      return Response.json(
        { error: "Spark staff changed your program lead since you opened this form. Check it, then submit again.", lead: r.leadChangedTo, leadChanged: true, problems: r.problems },
        { status: 409 }
      );
    }
    if (hasBlockers(r.problems)) {
      return Response.json(
        { error: "Fix the highlighted problems before submitting.", problems: r.problems },
        { status: 422 }
      );
    }
    // Who submitted, when signed in (the /closeout path). A token-only submit (an
    // emailed link, no session) records nothing, as before.
    if (!(await submitCloseout(token, r.draft, r.draft.programLead, await sessionEmail()))) {
      return Response.json({ error: "This link has expired or was already submitted." }, { status: 410 });
    }
    // Tell the chosen lead it is waiting (best-effort; the submit has already landed).
    // claimLeadNotice stops a reopen → resubmit loop from emailing the lead each time.
    let leadEmailed = false;
    if (r.draft.programLead && emailConfigured() && (await claimLeadNotice(token).catch(() => false))) {
      const projectTitle = (row.projectId && (await getProjectAdmin(row.projectId).catch(() => null))?.title) || r.draft.title || "a project";
      leadEmailed = (
        await sendWrapUpNotice({
          kind: "submitted",
          to: r.draft.programLead,
          url: `${baseUrl(req)}/admin/closeout/${encodeURIComponent(token)}`,
          projectTitle,
          term: row.term,
        })
      ).sent;
    }
    // Only a yes/no: the lead's address is not for a token-only caller.
    return Response.json({ ok: true, problems: r.problems, leadEmailed });
  }

  const ok = await submitUploadRequest(token);
  if (!ok) {
    return Response.json(
      { error: "Add at least one screenshot before submitting (or the link has expired)." },
      { status: 400 }
    );
  }
  return Response.json({ ok: true });
}
