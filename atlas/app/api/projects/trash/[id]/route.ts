// One Recently deleted record.
//   POST   → Restore a deleted project (its team), or Undo a merge (whoever may
//            merge the two). 409 when its address or import name is taken again,
//            or the survivor of a merge was changed since.
//   DELETE → Delete forever (deleted projects only; its team). Unused images go too.
// Nobody is emailed by either.
import { revalidateTag } from "next/cache";
import { requireAdmin } from "@/lib/actor";
import { deleteTrashForever, restoreFromTrash, type TrashFailure } from "@/lib/db";

const parseId = async (params: Promise<{ id: string }>) => {
  const { id } = await params;
  return /^\d{1,15}$/.test(id) ? Number(id) : null;
};

const FAIL: Record<TrashFailure, [number, string]> = {
  missing: [404, "It is no longer in Recently deleted: it was restored, deleted forever, or is older than 30 days."],
  forbidden: [403, "Another team owns this project. Ask one of their admins."],
  taken: [409, "It can't come back as it was"],
  "survivor-gone": [409, "The project it was merged into has been deleted or merged again. Restore or undo that first."],
  edited: [409, "The project it was merged into has been changed since the merge, so undoing would lose those changes. Make the change by hand instead."],
};

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const id = await parseId(params);
  if (id === null) return Response.json({ error: "Bad id" }, { status: 400 });
  const r = await restoreFromTrash(id, g.actor);
  if (!r.ok) {
    const [status, error] = FAIL[r.reason];
    return Response.json({ error: r.detail ? `${error}: ${r.detail}.` : error }, { status });
  }
  revalidateTag("projects", { expire: 0 });
  return Response.json({ ok: true, kind: r.kind, projectId: r.projectId, title: r.title, survivorId: r.survivorId });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const id = await parseId(params);
  if (id === null) return Response.json({ error: "Bad id" }, { status: 400 });
  const r = await deleteTrashForever(id, g.actor);
  if (r !== "ok") {
    const [status, error] = FAIL[r];
    return Response.json({ error }, { status });
  }
  return Response.json({ ok: true });
}
