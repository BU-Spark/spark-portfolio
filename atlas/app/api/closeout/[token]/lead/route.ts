// Admin: change a wrap-up's program lead, and tell the new lead.
//
//   POST /api/closeout/[token]/lead   { lead: "<email from Settings → Team program leads>" }
//   → { ok, programLead, leadName, emailed, to, reason? }
//
// For the review page's "Change program lead" (shown to an admin who is not the
// named lead, beside "Only {lead} can approve"). Who may: any admin who can open the
// wrap-up (loadCloseout: same team, or super). The new lead must be on the Settings
// program-lead list, so the change cannot point sign-off at an arbitrary address.
// Allowed while the wrap-up is with the PM or waiting for sign-off; never after.
//
// The email is best-effort: the change has landed, so a failed send only changes
// what the response says. A wrap-up already waiting claims the lead notice
// (claimLeadNotice), so a later resubmit doesn't email the same lead again; one
// still with the PM is claimed at submit, as usual.
import { auth } from "@/auth";
import { loadCloseout } from "@/lib/closeout-review";
import { claimLeadNotice, getProgramLeads } from "@/lib/db";
import { setCloseoutLead } from "@/lib/queries/closeout-lead";
import { pmNameFor } from "@/lib/closeout-start";
import { termsEqual } from "@/lib/semester";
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

  let lead = "";
  try {
    const body = await req.json();
    if (typeof body?.lead === "string") lead = body.lead.trim().toLowerCase();
  } catch {
    /* handled below */
  }
  if (!lead) return Response.json({ error: "Pick a program lead." }, { status: 400 });

  const leads = await getProgramLeads();
  const picked = leads.find((l) => l.email === lead);
  if (!picked) {
    return Response.json({ error: "That person is not a program lead. Add them in Settings → Team first." }, { status: 400 });
  }
  if ((c.request.programLead ?? "").trim().toLowerCase() === lead) {
    return Response.json({ ok: true, unchanged: true, programLead: lead, leadName: picked.name, emailed: false, to: null });
  }

  const status = await setCloseoutLead(token, lead);
  if (!status) {
    return Response.json({ error: "This wrap-up is already signed off; its program lead can't change." }, { status: 409 });
  }

  const done = { ok: true, programLead: lead, leadName: picked.name };
  if (!emailConfigured()) return Response.json({ ...done, emailed: false, to: null, reason: "email is not configured" });

  const waiting = status === "submitted";
  // A wrap-up already waiting: claim the notice so a resubmit doesn't repeat it.
  if (waiting && !(await claimLeadNotice(token).catch(() => false))) {
    return Response.json({ ...done, emailed: false, to: null, reason: "already told" });
  }
  const session = await auth().catch(() => null);
  const byName = leads.find((l) => l.email === c.actor.email.toLowerCase())?.name ?? session?.user?.name ?? null;
  const run = c.project?.runs.find((r) => termsEqual(r.term, c.request.term));
  const pmEmail = c.request.submittedBy ?? c.request.emailedTo ?? c.request.recipient;
  const sent = await sendWrapUpNotice({
    kind: "leadChanged",
    to: lead,
    url: `${baseUrl(req)}/admin/closeout/${encodeURIComponent(token)}`,
    projectTitle: c.project?.title || c.draft.title || "a project",
    term: c.request.term,
    toName: picked.name,
    fromName: byName,
    pmName: pmNameFor(c.draft, pmEmail) ?? (run?.pm?.trim() || null),
    waiting,
  });
  return Response.json({ ...done, emailed: sent.sent, to: sent.sent ? lead : null, reason: sent.sent ? undefined : sent.error || "send failed" });
}
