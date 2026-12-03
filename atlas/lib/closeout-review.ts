// Admin-side loading for one close-out request: the request, its project, the
// coerced draft and the checks — shared by the detail, approve and send-back routes
// so all three apply the same org gate and the same lead rule.
import "server-only";
import { requireAdmin, requireProject, type Actor } from "@/lib/actor";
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
  const pg = await requireProject(request.projectId);
  if (!pg.ok) return { res: pg.res } as const;

  const [project, settings, leads, contributors] = await Promise.all([
    getProjectAdmin(request.projectId),
    getGallerySettings(),
    getProgramLeads(),
    listContributors(request.projectId),
  ]);
  if (!project) return { res: Response.json({ error: "Project not found" }, { status: 404 }) } as const;

  const draft = coerceDraft(request.draft);
  // No lead check here: at sign-off the approver IS the check (canApprove), and a
  // lead later removed from Settings must not strand a submitted close-out.
  const problems = validateCloseout(draft, { topicVocabulary: settings.topics ?? [], runs: project.runs });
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
    canApprove: canApprove(actor, request.programLead),
  } as const;
}
