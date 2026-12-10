// Home's queue: GET → { needsYou, needsTeam, waiting, missingInfo, failed }
// (lib/queries/home.ts). ?count=1 → { count } for the rail badge (Needs you +
// Needs your team), skipping the missing-info scan.
//
// Scoped to the caller's team (supers see all). This is a WORKLIST, so unlike
// /api/projects rows you can't act on are filtered out.
import { requireAdmin, requireProject } from "@/lib/actor";
import { dismissPublishPrompt } from "@/lib/db";
import { loadHome } from "@/lib/queries/home";
import { badgeCount } from "@/lib/home";

export async function GET(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const countOnly = new URL(req.url).searchParams.has("count");
  try {
    const data = await loadHome(g.actor, { withMissingInfo: !countOnly });
    return Response.json(countOnly ? { count: badgeCount(data) } : data);
  } catch (e) {
    console.error("home: load failed", e instanceof Error ? e.message : e);
    return Response.json({ error: "Home didn't load." }, { status: 500 });
  }
}

// POST { action: "dismiss-publish", projectId } — "Not now" on a "Decide who sees"
// row. Stamps the project's latest approved wrap-up (publish_dismissed_at), so the
// row stays away until the next one is signed off. Same team rule as editing it.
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
    return Response.json({ error: "This project has no signed-off wrap-up." }, { status: 404 });
  }
  return Response.json({ ok: true });
}
