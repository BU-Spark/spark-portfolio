// The escalation queue: everything currently waiting on a person, plus the
// standing data-quality backlog.
//
// Scoped to the caller's team (supers see all). This is a WORKLIST, so unlike
// /api/projects — where foreign rows stay visible so a mis-filed project is
// noticeable to whoever would recognise the mistake — rows you can't act on are
// pure noise and are filtered out. Same rule listUploadRequests already follows.
import { requireAdmin, requireProject } from "@/lib/actor";
import { listOpenApprovals, backlogCounts, dismissPublishPrompt } from "@/lib/db";

export async function GET(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  // ?items=1 (the rail badge) needs only the queue, not the backlog count scans.
  const wantBacklog = !new URL(req.url).searchParams.has("items");
  const [items, backlog] = await Promise.all([
    listOpenApprovals(g.actor),
    wantBacklog ? backlogCounts(g.actor) : undefined,
  ]);
  return Response.json({ items, backlog, org: g.actor.org, isSuper: g.actor.isSuper });
}

// POST { action: "dismiss-publish", projectId } — "Not now" on a Ready-to-publish
// row. Stamps the project's latest approved close-out, so the prompt stays away
// until the next approved close-out. Same team rule as editing the project.
export async function POST(req: Request) {
  let body: { action?: unknown; projectId?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }
  if (body.action !== "dismiss-publish" || typeof body.projectId !== "string" || !body.projectId) {
    return Response.json({ error: "Unknown action" }, { status: 400 });
  }
  const g = await requireProject(body.projectId);
  if (!g.ok) return g.res;
  if (!(await dismissPublishPrompt(body.projectId))) {
    return Response.json({ error: "No approved close-out on this project." }, { status: 404 });
  }
  return Response.json({ ok: true });
}
