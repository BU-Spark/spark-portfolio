// An admin cancels a screenshot request still with the PM: a wrong project, a
// duplicate, a PM who left. The link stops working and anything uploaded to it is
// deleted. Same team as the project (requireProject). A submitted one is approved or
// sent back from the review page; an approved one is already on the project.
// Nobody is emailed.
import { requireAdmin, requireProject } from "@/lib/actor";
import { deleteUploadRequest, getUploadRequest } from "@/lib/db";

export async function DELETE(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const { token } = await params;
  const r = await getUploadRequest(token);
  // Wrap-ups have their own DELETE (/api/closeout/[token]) with the lead check.
  if (!r || r.kind !== "screenshots" || !r.projectId) {
    return Response.json({ error: "Screenshot request not found." }, { status: 404 });
  }
  const pg = await requireProject(r.projectId);
  if (!pg.ok) return pg.res;
  if (r.status === "approved") {
    return Response.json({ error: "These screenshots are approved and already on the project." }, { status: 409 });
  }
  if (r.status !== "open") {
    return Response.json({ error: "The PM already sent their screenshots. Approve them or send them back instead." }, { status: 409 });
  }
  const ok = await deleteUploadRequest(token);
  if (!ok) return Response.json({ error: "The PM sent their screenshots or it was cancelled in the meantime. Reload." }, { status: 409 });
  return Response.json({ ok: true });
}
