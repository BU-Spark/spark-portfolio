// Public, token-gated: save a PM's close-out DRAFT. Writes only this request's
// `draft` column — never project data. Blockers don't stop a save (it's a draft);
// they come back as `problems` so the form can show them inline.
import { saveCloseoutDraft } from "@/lib/db";
import { readCloseoutBody } from "@/lib/closeout-server";

export async function PUT(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await readCloseoutBody(req, token);
  if ("res" in r) return r.res;
  if (!(await saveCloseoutDraft(token, r.draft))) {
    return Response.json({ error: "This link has expired or was already submitted." }, { status: 410 });
  }
  return Response.json({ ok: true, problems: r.problems, lead: r.draft.programLead, leadChanged: typeof r.leadChangedTo === "string" });
}
