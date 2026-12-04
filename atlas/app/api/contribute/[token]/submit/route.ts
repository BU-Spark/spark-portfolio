// Public, token-gated finalize step. The PM clicks "Submit for review" → moves
// the request from 'open' to 'submitted' so it enters the admin queue. Guarded
// in SQL to reject an empty set or an already-closed/expired link.
//
// Close-out links send their form here too: validated server-side, refused with
// the problems list on any blocker, otherwise stored + submitted in one write.
import { submitUploadRequest, getUploadRequest, submitCloseout } from "@/lib/db";
import { readCloseoutBody, sessionEmail } from "@/lib/closeout-server";
import { hasBlockers } from "@/lib/closeout";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;

  const row = await getUploadRequest(token);
  if (row?.kind === "closeout") {
    const r = await readCloseoutBody(req, token);
    if ("res" in r) return r.res;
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
    return Response.json({ ok: true, problems: r.problems });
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
