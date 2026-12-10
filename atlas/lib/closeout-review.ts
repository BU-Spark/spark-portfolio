// Admin-side loading for one close-out request: the request, its project, the
// coerced draft and the checks — shared by the detail, approve and send-back routes
// so all three apply the same org gate and the same lead rule.
//
// A PM-started request may have NO project yet (projectId null): then the org gate
// is the request's own org, `project` is null, and the checks require the draft's
// title/partner/course (validateCloseout's newProject mode).
import "server-only";
import { requireAdmin, requireProject, type Actor } from "@/lib/actor";
import { canEdit } from "@/lib/authz";
import {
  getUploadRequest,
  getProjectAdmin,
  getGallerySettings,
  getProgramLeads,
  listContributors,
} from "@/lib/db";
import { termsEqual } from "@/lib/semester";
import { canApprove, coerceDraft, validateCloseout, type CloseoutContributor } from "@/lib/closeout";

export async function loadCloseout(token: string) {
  const g = await requireAdmin();
  if (!g.ok) return { res: g.res } as const;
  const request = await getUploadRequest(token);
  if (!request || request.kind !== "closeout") {
    return { res: Response.json({ error: "Close-out not found" }, { status: 404 }) } as const;
  }
  // Contributor emails and the PM's draft are this org's data.
  if (request.projectId) {
    const pg = await requireProject(request.projectId);
    if (!pg.ok) return { res: pg.res } as const;
  } else if (!canEdit(g.actor, request.org ?? "")) {
    // Same 404 as an unknown token: a foreign team's new-project request is not ours to see.
    return { res: Response.json({ error: "Close-out not found" }, { status: 404 }) } as const;
  }

  const [project, settings, leads, contributors] = await Promise.all([
    request.projectId ? getProjectAdmin(request.projectId) : null,
    getGallerySettings(),
    getProgramLeads(),
    request.projectId ? listContributors(request.projectId) : [],
  ]);
  if (request.projectId && !project) return { res: Response.json({ error: "Project not found" }, { status: 404 }) } as const;

  const draft = coerceDraft(request.draft);
  // No lead check here: at sign-off the approver IS the check (canApprove), and a
  // lead later removed from Settings must not strand a submitted close-out.
  const problems = validateCloseout(draft, {
    topicVocabulary: settings.topics ?? [],
    runs: project?.runs ?? [],
    newProject: project ? undefined : { term: request.term ?? "" },
  });
  const actor: Actor = g.actor;
  const before: CloseoutContributor[] = contributors
    .filter((c) => termsEqual(c.term, request.term))
    .map((c) => ({
      firstName: c.firstName ?? "",
      lastName: c.lastName ?? "",
      githubUsername: c.githubUsername ?? "",
      email: c.email ?? "",
    }));
  const lead = leads.find((l) => l.email === (request.programLead ?? "").toLowerCase());
  return {
    actor,
    request,
    project,
    draft,
    problems,
    before,
    leadName: lead?.name ?? request.programLead ?? null,
    leads,
    canApprove: canApprove(actor, request.programLead),
  } as const;
}
