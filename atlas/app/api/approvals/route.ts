// Home's queue: GET → { needsYou, needsTeam, waiting, missingInfo, failed }
// (lib/queries/home.ts). ?count=1 → { count } for the rail badge (Needs you +
// Needs your team), skipping the missing-info scan.
//
// Scoped to the caller's team (supers see all). This is a WORKLIST, so unlike
// /api/projects rows you can't act on are filtered out.
import { requireAdmin, requireProject } from "@/lib/actor";
import { dismissPublishPrompt, restorePublishPrompt } from "@/lib/db";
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
// row. Stamps the project's latest wrap-up if signed off (publish_dismissed_at), so
// the row stays away until the next one is signed off. Same team rule as editing it.
// POST { action: "restore-publish", projectId } — Undo / Put back: clears the stamp.
// 409 when there is nothing to put back (a teammate already did, or a newer wrap-up
// started). Neither emails anyone or changes visibility.
export async function POST(req: Request) {
  let body: { action?: unknown; projectId?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }
  const restore = body.action === "restore-publish";
  if ((body.action !== "dismiss-publish" && !restore) || typeof body.projectId !== "string" || !body.projectId) {
    return Response.json({ error: "Unknown action" }, { status: 400 });
  }
  const g = await requireProject(body.projectId);
  if (!g.ok) return g.res;
  if (restore) {
    if (!(await restorePublishPrompt(body.projectId))) {
      return Response.json({ error: "Nothing to put back: it is already on Home, or a newer wrap-up has started." }, { status: 409 });
    }
    return Response.json({ ok: true });
  }
  if (!(await dismissPublishPrompt(body.projectId))) {
    return Response.json({ error: "This project has no signed-off wrap-up." }, { status: 404 });
  }
  return Response.json({ ok: true });
}
