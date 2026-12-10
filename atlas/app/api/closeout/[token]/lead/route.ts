// Admin: hand a submitted wrap-up to another program lead ("Change program lead" on
// the review page). Any admin of the wrap-up's team (loadCloseout's org gate), not
// only the current lead: a lead who is away or was named by mistake must not strand
// it. The new lead must be on the Settings list. They are emailed "You're now the
// program lead" (who made them lead, whose wrap-up waits), claimed first so a
// double click emails once.
import { loadCloseout } from "@/lib/closeout-review";
import { claimLeadNotice } from "@/lib/db";
import { setWrapUpLead } from "@/lib/queries/review";
import { emailConfigured, sendWrapUpNotice } from "@/lib/email";

function baseUrl(req: Request): string {
  const explicit = process.env.NEXT_PUBLIC_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  return new URL(req.url).origin;
}

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const c = await loadCloseout(token);
  if ("res" in c) return c.res;

  let email = "";
  try {
    const body = await req.json();
    if (typeof body?.lead === "string") email = body.lead.trim().toLowerCase();
  } catch {
    /* handled below */
  }
  const lead = c.leads.find((l) => l.email === email);
  if (!lead) return Response.json({ error: "Pick a program lead from the list." }, { status: 400 });
  if (lead.email === (c.request.programLead ?? "").trim().toLowerCase()) {
    return Response.json({ error: `${lead.name} is already the program lead.` }, { status: 400 });
  }
  if (!(await setWrapUpLead(token, lead.email))) {
    return Response.json({ error: "This wrap-up is no longer waiting on sign-off. Reload to see where it is." }, { status: 409 });
  }

  const url = `${baseUrl(req)}/admin/closeout/${encodeURIComponent(token)}`;
  let emailed = false;
  if (emailConfigured() && (await claimLeadNotice(token).catch(() => false))) {
    emailed = (
      await sendWrapUpNotice({
        kind: "lead",
        to: lead.email,
        by: c.leads.find((l) => l.email === c.actor.email.toLowerCase())?.name ?? c.actor.email,
        pm: c.request.submittedBy ?? c.request.emailedTo ?? c.request.recipient ?? null,
        url,
        projectTitle: c.project?.title || c.draft.title || "a project",
        term: c.request.term,
      })
    ).sent;
  }
  return Response.json({ ok: true, lead, emailed, url });
}
