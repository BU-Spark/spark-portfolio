// Admin: one close-out, for the sign-off view — old → new per field, contributors
// as added/removed/changed, the server's checks, and whether THIS admin may sign.
// A PM-started request for a project not in Atlas yet (no project) also carries the
// proposed project and up to 5 possible existing matches to attach it to instead.
import { loadCloseout } from "@/lib/closeout-review";
import { diffCloseout } from "@/lib/closeout";
import { possibleMatches } from "@/lib/closeout-start";
import { getProjectsForList } from "@/lib/db";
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
      : { title: draft.title, partner: draft.partner, course: draft.course, pdUrl: draft.pdUrl },
    matches,
    // "" = a close-out submitted before the form asked.
    galleryOk: draft.galleryOk,
    leadName: c.leadName,
    canApprove: c.canApprove,
    diff,
    problems,
  });
}
