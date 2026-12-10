// Admin-only person profile API. GET → the full profile (identity, derived role
// stints + per-term project breakdown for SparkFlow, project list, stats). Staff
// PII — never exposed publicly; requires an authenticated admin session. Also
// `merges`: merges into this person that can still be undone (who and when).
//   DELETE { projectId } → take this person off every role on that project (all
//   its semesters). Needs the project's team, like editing the project's roles.
import { revalidateTag } from "next/cache";
import { requireAdmin, requireProject } from "@/lib/actor";
import { getPersonProfile, listUndoableMerges, removePersonFromProject } from "@/lib/db";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const { id } = await params;
  const profile = await getPersonProfile(id);
  if (!profile) return Response.json({ error: "Not found" }, { status: 404 });
  // Merges into this person that can still be undone: name and date only.
  return Response.json({ profile, merges: await listUndoableMerges(profile.id) });
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const personId = Number((await params).id);
  let body: { projectId?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }
  const projectId = typeof body.projectId === "string" ? body.projectId.trim() : "";
  if (!Number.isInteger(personId) || personId <= 0 || !projectId) {
    return Response.json({ error: "Missing or invalid person or project" }, { status: 400 });
  }
  const g = await requireProject(projectId);
  if (!g.ok) return g.res;

  const removed = await removePersonFromProject(personId, projectId);
  if (removed === null) return Response.json({ error: "That person no longer exists." }, { status: 404 });
  if (removed === 0) {
    return Response.json({ error: "They're no longer on this project. Reload to see their roles now." }, { status: 409 });
  }
  revalidateTag("projects", { expire: 0 });
  return Response.json({ ok: true, removed });
}
