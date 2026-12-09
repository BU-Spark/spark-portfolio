// Admin: one close-out, for the sign-off view — old → new per field, contributors
// as added/removed/changed, the server's checks, and whether THIS admin may sign.
// A PM-started request for a project not in Atlas yet (no project) also carries the
// proposed project and up to 5 possible existing matches to attach it to instead.
import { loadCloseout } from "@/lib/closeout-review";
import { coerceDraft, diffCloseout, LEAD_EDITABLE } from "@/lib/closeout";
import { possibleMatches } from "@/lib/closeout-start";
import { clientTitle, cleanPartner } from "@/lib/project-title";
import { editSubmittedCloseout, getGallerySettings, getProjectsForList } from "@/lib/db";
import { termsEqual } from "@/lib/semester";

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const c = await loadCloseout(token);
  if ("res" in c) return c.res;
  const { request, project, draft, problems, before } = c;
  // Final presentation / report are per semester: compare against this term's run.
  const termRun = project?.runs.find((r) => termsEqual(r.term, request.term));
  const diff = diffCloseout(
    {
      blurb: project?.blurb ?? "",
      tech: project?.tech ?? [],
      topics: project?.topics ?? [],
      repoUrl: project?.repoUrl ?? "",
      prodUrl: project?.prodUrl ?? "",
      contacts: project?.contacts ?? [],
      clientUrl: project?.clientUrl ?? "",
      clientDesc: project?.clientDesc ?? "",
      codePrivate: project?.codePrivate ?? false,
      presentationUrl: termRun?.presentationUrl ?? "",
      reportUrl: termRun?.reportUrl ?? "",
      pdUrl: termRun?.pdUrl ?? "",
    },
    before,
    draft
  );
  let matches: { id: string; title: string; terms: string[] }[] = [];
  if (!project) {
    // Same org as the request only: attach refuses anything else anyway.
    const pool = (await getProjectsForList()).filter((p) => (p.ownerOrg ?? "spark") === request.org);
    matches = possibleMatches(pool, draft.title || request.proposed?.title || "").map((p) => ({
      id: p.id,
      title: p.title,
      terms: p.runs.map((r) => r.term).filter(Boolean),
    }));
  }
  return Response.json({
    request: {
      token: request.token,
      status: request.status,
      term: request.term,
      submittedAt: request.submittedAt,
      reviewNote: request.reviewNote,
      from: request.submittedBy ?? request.emailedTo ?? request.recipient,
      startedBy: request.startedBy ?? null,
      submittedBy: request.submittedBy ?? null,
      programLead: request.programLead,
      images: request.images,
    },
    project: project ? { id: project.id, title: project.title, images: (project.images ?? []).filter(Boolean) } : null,
    proposed: project
      ? null
      : { title: clientTitle(draft.title, draft.partner), partner: cleanPartner(draft.partner), course: draft.course, pdUrl: draft.pdUrl },
    matches,
    leadName: c.leadName,
    canApprove: c.canApprove,
    diff,
    problems,
    // For the lead's inline edit: the current values of the editable fields.
    editable: Object.fromEntries(LEAD_EDITABLE.map((k) => [k, draft[k]])),
    topicVocabulary: (await getGallerySettings()).topics ?? [],
  });
}

// The signing lead edits the submitted draft in place. Only LEAD_EDITABLE keys are
// taken; the result is coerced like any PM save, and the checks rerun on reload
// (approve re-checks too). Contributors, contacts and screenshots are not edited here.
export async function PATCH(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const c = await loadCloseout(token);
  if ("res" in c) return c.res;
  if (!c.canApprove) {
    return Response.json({ error: `Only ${c.leadName ?? "the chosen program lead"} or a super admin can edit this.` }, { status: 403 });
  }
  if (c.request.status !== "submitted") {
    return Response.json({ error: "This close-out is not waiting on sign-off." }, { status: 409 });
  }
  let body: { fields?: unknown; submittedAt?: unknown };
  try {
    body = (await req.json()) ?? {};
  } catch {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }
  const f = body.fields && typeof body.fields === "object" ? (body.fields as Record<string, unknown>) : {};
  const patch = Object.fromEntries(LEAD_EDITABLE.filter((k) => k in f).map((k) => [k, f[k]]));
  const next = coerceDraft({ ...c.draft, ...patch });
  const ok = await editSubmittedCloseout(token, next, typeof body.submittedAt === "string" ? body.submittedAt : "");
  if (!ok) return Response.json({ error: "The PM changed this close-out since you opened it — reload." }, { status: 409 });
  return Response.json({ ok: true });
}
