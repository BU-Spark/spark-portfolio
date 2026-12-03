// Admin: one close-out, for the sign-off view — old → new per field, contributors
// as added/removed/changed, the server's checks, and whether THIS admin may sign.
import { loadCloseout } from "@/lib/closeout-review";
import { diffCloseout } from "@/lib/closeout";

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const c = await loadCloseout(token);
  if ("res" in c) return c.res;
  const { request, project, draft, problems, before } = c;
  const diff = diffCloseout(
    {
      blurb: project.blurb ?? "",
      tech: project.tech ?? [],
      topics: project.topics ?? [],
      repoUrl: project.repoUrl ?? "",
      prodUrl: project.prodUrl ?? "",
    },
    before,
    draft
  );
  return Response.json({
    request: {
      token: request.token,
      status: request.status,
      term: request.term,
      submittedAt: request.submittedAt,
      reviewNote: request.reviewNote,
      from: request.emailedTo ?? request.recipient,
      programLead: request.programLead,
      images: request.images,
    },
    project: { id: project.id, title: project.title, images: (project.images ?? []).filter(Boolean) },
    leadName: c.leadName,
    canApprove: c.canApprove,
    diff,
    problems,
  });
}
