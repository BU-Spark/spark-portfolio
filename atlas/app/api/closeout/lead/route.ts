// Admin: change who signs off a wrap-up (the board's Program lead select).
//   POST { token, lead }             → an existing wrap-up
//   POST { term, projectId, lead }   → a project not started yet: its link is
//                                      created (nobody is emailed) and the lead set
// `lead` is an email from the Settings program-lead list, or "" for none.
// Once submitted only the named lead (or a super) may hand it on — canChangeLead —
// and the new lead gets the same "waiting for your sign-off" email submit sends.
import { requireAdmin, requireProject } from "@/lib/actor";
import { canEdit } from "@/lib/authz";
import {
  claimLeadNotice,
  createCloseoutRequest,
  getProgramLeads,
  getProjectAdmin,
  getUploadRequest,
  listCloseoutRequests,
} from "@/lib/db";
import { emailConfigured, sendWrapUpNotice } from "@/lib/email";
import { canonicalTerm, termsEqual } from "@/lib/semester";
import { setCloseoutLead } from "@/lib/queries/wrapups";
import { canChangeLead } from "@/lib/wrapups";

function baseUrl(req: Request): string {
  const explicit = process.env.NEXT_PUBLIC_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  return new URL(req.url).origin;
}

export async function POST(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  let body: { token?: unknown; term?: unknown; projectId?: unknown; lead?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }
  const lead = typeof body.lead === "string" ? body.lead.trim().toLowerCase() : "";
  const leads = await getProgramLeads();
  const named = leads.find((l) => l.email === lead);
  if (lead && !named) {
    return Response.json({ error: "Pick a program lead from the list in Settings." }, { status: 400 });
  }

  let token = typeof body.token === "string" ? body.token.trim() : "";
  if (!token) {
    const projectId = typeof body.projectId === "string" ? body.projectId : "";
    const term = canonicalTerm(typeof body.term === "string" ? body.term : "");
    if (!projectId || !term) return Response.json({ error: "Missing project or semester" }, { status: 400 });
    const pg = await requireProject(projectId);
    if (!pg.ok) return pg.res;
    const project = await getProjectAdmin(projectId);
    if (!project?.runs.some((r) => termsEqual(r.term, term))) {
      return Response.json({ error: `This project has no ${term} semester.` }, { status: 400 });
    }
    // Reuse the project's current link for the semester (a double click must not mint two).
    const existing = (await listCloseoutRequests(term, g.actor)).find((r) => r.projectId === projectId);
    token = existing?.token ?? (await createCloseoutRequest(projectId, null, term)).token;
  }

  const request = await getUploadRequest(token);
  if (!request || request.kind !== "closeout") return Response.json({ error: "Wrap-up not found" }, { status: 404 });
  if (request.projectId) {
    const pg = await requireProject(request.projectId);
    if (!pg.ok) return pg.res;
  } else if (!canEdit(g.actor, request.org ?? "")) {
    return Response.json({ error: "Wrap-up not found" }, { status: 404 });
  }
  if (request.status === "approved") {
    return Response.json({ error: "Already signed off, so the lead can't change." }, { status: 409 });
  }
  if (!canChangeLead(g.actor, request)) {
    const current = leads.find((l) => l.email === (request.programLead ?? "").toLowerCase())?.name ?? request.programLead;
    return Response.json({ error: `Only ${current} or a super admin can hand this wrap-up to another lead.` }, { status: 403 });
  }
  if (request.status === "submitted" && !lead) {
    return Response.json({ error: "A wrap-up waiting for sign-off needs a program lead." }, { status: 400 });
  }
  if (!(await setCloseoutLead(token, lead, request.status))) {
    return Response.json({ error: "This wrap-up changed since the page loaded. Reload and try again." }, { status: 409 });
  }

  // Submitted: the new lead is told it is waiting, as on submit. claimLeadNotice
  // re-arms when program_lead changes, so this emails once per new lead.
  let leadEmailed = false;
  if (request.status === "submitted" && emailConfigured() && (await claimLeadNotice(token).catch(() => false))) {
    leadEmailed = (
      await sendWrapUpNotice({
        kind: "submitted",
        to: lead,
        url: `${baseUrl(req)}/admin/closeout/${encodeURIComponent(token)}`,
        projectTitle:
          (request.projectId && (await getProjectAdmin(request.projectId).catch(() => null))?.title) ||
          request.proposed?.title ||
          "a project",
        term: request.term,
      })
    ).sent;
  }
  return Response.json({ ok: true, token, status: request.status, lead, leadName: named?.name ?? null, leadEmailed });
}
