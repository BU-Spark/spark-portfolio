// Admin: one close-out, for the sign-off view — old → new per field, contributors
// as added/removed/changed, the server's checks, and whether THIS admin may sign.
// A PM-started request for a project not in Atlas yet (no project) also carries the
// proposed project and up to 5 possible existing matches to attach it to instead.
import { loadCloseout } from "@/lib/closeout-review";
import { coerceDraft, diffCloseout, leadEditedKeys, LEAD_EDITABLE } from "@/lib/closeout";
import { pmNameFor, possibleMatches } from "@/lib/closeout-start";
import { nextWrapUpFor } from "@/lib/queries/review";
import { leadWasEmailed, unchangedNames } from "@/lib/review";
import { clientName, clientTitle } from "@/lib/project-title";
import { deleteCloseout, editSubmittedCloseout, getGallerySettings, getPeopleMap, getProjectsForList } from "@/lib/db";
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
  // Every same-team project, for the attach search picker (matches come first).
  let attachable: { id: string; title: string; terms: string[] }[] = [];
  // The project the PM said "Yes, start my wrap-up" to on "Is this it?", if any.
  let confirmed: { id: string; title: string; terms: string[] } | null = null;
  if (!project) {
    // Same org as the request only: attach refuses anything else anyway.
    const pool = (await getProjectsForList()).filter((p) => (p.ownerOrg ?? "spark") === request.org);
    const brief = (p: (typeof pool)[number]) => ({ id: p.id, title: p.title, terms: p.runs.map((r) => r.term).filter(Boolean) });
    matches = possibleMatches(pool, draft.title || request.proposed?.title || "").map(brief);
    attachable = pool.map(brief);
    const hit = request.proposed?.matchId ? pool.find((p) => p.id === request.proposed!.matchId) : undefined;
    if (hit) {
      confirmed = brief(hit);
      matches = [confirmed, ...matches.filter((m) => m.id !== hit.id)];
    }
  }
  const from = request.submittedBy ?? request.emailedTo ?? request.recipient;
  // Display names only; both reads are decoration, so a failure leaves emails showing.
  const [people, next] = await Promise.all([
    getPeopleMap().catch(() => null),
    nextWrapUpFor(c.actor.email, request.token, c.actor).catch(() => null),
  ]);
  const nameOf = (email: string | null | undefined) => pmNameFor(draft, email, people ? people.values() : []);
  return Response.json({
    request: {
      token: request.token,
      status: request.status,
      term: request.term,
      submittedAt: request.submittedAt,
      reviewNote: request.reviewNote,
      from,
      fromName: nameOf(from),
      emailedTo: request.emailedTo ?? null,
      expiresAt: request.expiresAt,
      reviewedAt: request.reviewedAt ?? null,
      startedBy: request.startedBy ?? null,
      submittedBy: request.submittedBy ?? null,
      programLead: request.programLead,
      leadEmailed: leadWasEmailed(request),
      images: request.images,
    },
    project: project ? { id: project.id, title: project.title, images: (project.images ?? []).filter(Boolean) } : null,
    proposed: project
      ? null
      : { title: clientTitle(draft.title, draft.partner), partner: clientName(draft.partner), course: draft.course, pdUrl: draft.pdUrl },
    matches,
    attachable,
    confirmed,
    leadName: c.leadName,
    // The Settings list, for "Change program lead" (any admin of this team).
    leads: c.leads,
    // Names only: contributors the PM kept as they were. Admin-only like the rest.
    unchanged: unchangedNames(draft.contributors, diff),
    next: next && { ...next, fromName: nameOf(next.from) },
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
  let body: { fields?: unknown; submittedAt?: unknown; expectedUpdatedAt?: unknown };
  try {
    body = (await req.json()) ?? {};
  } catch {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }
  const expectedUpdatedAt =
    typeof body.expectedUpdatedAt === "string" && body.expectedUpdatedAt.trim()
      ? body.expectedUpdatedAt.trim()
      : undefined;
  if (expectedUpdatedAt && !Number.isFinite(Date.parse(expectedUpdatedAt))) {
    return Response.json({ error: "Invalid expectedUpdatedAt timestamp." }, { status: 400 });
  }
  const f = body.fields && typeof body.fields === "object" ? (body.fields as Record<string, unknown>) : {};
  const patch = Object.fromEntries(LEAD_EDITABLE.filter((k) => k in f).map((k) => [k, f[k]]));
  const next = coerceDraft({ ...c.draft, ...patch });
  // Recorded so a send-back can show the PM which fields the lead changed.
  const ok = await editSubmittedCloseout(
    token,
    next,
    typeof body.submittedAt === "string" ? body.submittedAt : "",
    leadEditedKeys(c.draft, next),
    expectedUpdatedAt
  );
  if (!ok) return Response.json({ error: "This close-out changed since you opened it — reload." }, { status: 409 });
  return Response.json({ ok: true });
}

// An admin deletes a wrap-up that isn't signed off: a duplicate, the wrong project, a
// PM-started one nobody wants. Same team as the wrap-up (loadCloseout). One waiting
// on sign-off is the lead's to decide, so only they or a super admin may delete it.
// Nobody is emailed.
export async function DELETE(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const c = await loadCloseout(token);
  if ("res" in c) return c.res;
  if (c.request.status === "approved") {
    return Response.json({ error: "A signed-off wrap-up can't be deleted. Its changes are already on the project." }, { status: 409 });
  }
  if (c.request.status === "submitted" && !c.canApprove) {
    return Response.json({ error: `It's waiting on ${c.leadName ?? "the program lead"}'s sign-off. Only they or a super admin can delete it.` }, { status: 403 });
  }
  // The rule is re-applied in SQL: a PM submit between the read above and here must
  // not let a non-lead delete what is now waiting on sign-off.
  const ok = await deleteCloseout(token, c.canApprove);
  if (!ok) return Response.json({ error: "It was submitted, signed off or deleted in the meantime. Reload." }, { status: 409 });
  return Response.json({ ok: true });
}
