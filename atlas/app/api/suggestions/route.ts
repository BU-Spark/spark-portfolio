// Admin review queue for community suggestions.
//
// GET  — list by status, org-scoped (a worklist, so foreign rows are pure noise;
//        same rule as /api/upload-requests/bulk, unlike /admin/projects where
//        foreign rows stay visible so a mis-filed project is noticeable).
// POST — accept or reject one. Guarded with requireProject, so the reviewer must
//        have edit authority over the project the suggestion targets, not merely
//        admin-ness somewhere.
import { requireAdmin, requireProject } from "@/lib/actor";
import {
  listSuggestions,
  getSuggestion,
  reviewSuggestion,
  getProjectAdmin,
  updateProject,
  getPeopleMap,
  type ProjectSuggestion,
} from "@/lib/db";
import { applicableFields, SUGGESTABLE, type SuggestionPayload } from "@/lib/suggest";
import { emailConfigured, sendSuggestionVerdict } from "@/lib/email";
import { fieldLabel } from "@/lib/review";
import { revalidateTag } from "next/cache";

export async function GET(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const status = new URL(req.url).searchParams.get("status") || "pending";
  return Response.json({ suggestions: await listSuggestions(status, g.actor) });
}

export async function POST(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;

  let body: { id?: unknown; verdict?: unknown; note?: unknown; overwrite?: unknown; fields?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) {
    return Response.json({ error: "id is required." }, { status: 400 });
  }
  const verdict = body.verdict === "accepted" || body.verdict === "rejected" ? body.verdict : null;
  if (!verdict) {
    return Response.json({ error: `verdict must be "accepted" or "rejected".` }, { status: 400 });
  }

  const s = await getSuggestion(id);
  if (!s) return Response.json({ error: "No such suggestion." }, { status: 404 });
  if (s.status !== "pending") {
    return Response.json(
      { error: `Already ${s.status} by ${s.reviewedBy ?? "someone"}.` },
      { status: 409 }
    );
  }
  // Authority over the TARGET project, not just admin-ness. A CDS admin must not be
  // able to apply a suggestion onto a Spark project.
  const pg = await requireProject(s.projectId);
  if (!pg.ok) return pg.res;

  // Close the suggestion FIRST. The UPDATE is guarded on status='pending', so two
  // admins clicking accept concurrently means the second gets `false` here and the
  // project is written once — claiming the row before mutating anything is what
  // makes that safe.
  const note = typeof body.note === "string" ? body.note.trim() || null : null;
  const claimed = await reviewSuggestion(id, verdict, g.actor.email, note);
  if (!claimed) {
    return Response.json({ error: "Someone else just reviewed this." }, { status: 409 });
  }

  if (verdict === "rejected") {
    const told = await tellSuggester(req, s, { verdict, note, reviewer: g.actor.email });
    return Response.json({ ok: true, id, verdict, applied: [], ...told });
  }

  // Additive by default: only fields that are currently blank are written. An admin
  // who genuinely wants to replace curated content passes `overwrite: ["blurb"]`.
  const project = await getProjectAdmin(s.projectId);
  if (!project) return Response.json({ error: "Project vanished." }, { status: 409 });
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null);
  // `fields` (the review page's ticks): write exactly these, blank or not. Without
  // it (older callers): every blank field, plus the ones named in `overwrite`.
  const fields = strings(body.fields);
  const overwrite = fields ?? strings(body.overwrite) ?? [];
  const applied = applicableFields(s.payload, project, overwrite);
  if (fields) for (const k of Object.keys(applied)) if (!fields.includes(k)) delete (applied as Record<string, unknown>)[k];

  if (Object.keys(applied).length) {
    await updateProject(s.projectId, applied);
    revalidateTag("projects", { expire: 0 });
  }
  // `applied` can legitimately be empty — e.g. the suggestion was only a
  // contributorsNote, or the gaps got filled between submission and review. The
  // suggestion is still accepted; the note is the deliverable.
  const proposed = SUGGESTABLE.filter((f) => (s.payload as SuggestionPayload)[f] !== undefined);
  const told = await tellSuggester(req, s, {
    verdict,
    changed: Object.keys(applied).map(fieldLabel),
    kept: proposed.filter((f) => !(f in applied)).map(fieldLabel),
    url: project.visibility === "public" ? `${baseUrl(req)}/projects/${encodeURIComponent(s.projectId)}` : null,
  });
  return Response.json({ ok: true, id, verdict, applied: Object.keys(applied), ...told });
}

/** Email the suggester. Best-effort: the verdict is already committed, so a send
 *  that fails or never happens only changes what the response reports. */
async function tellSuggester(
  req: Request,
  s: ProjectSuggestion,
  v: { verdict: "accepted" | "rejected"; changed?: string[]; kept?: string[]; note?: string | null; reviewer?: string; url?: string | null }
): Promise<{ emailed: boolean; to: string | null }> {
  const to = s.submittedBy.includes("@") ? s.submittedBy : null;
  if (!to || !emailConfigured()) return { emailed: false, to: null };
  let reviewer: string | null = null;
  if (v.reviewer && v.note) {
    // A name, never the reviewer's address; no name on file means no attribution.
    const people = await getPeopleMap().catch(() => null);
    reviewer = people ? [...people.values()].find((p) => (p.email ?? "").toLowerCase() === v.reviewer!.toLowerCase())?.name ?? null : null;
  }
  const r = await sendSuggestionVerdict({
    to, projectTitle: s.projectTitle || "the project", verdict: v.verdict,
    changed: v.changed, kept: v.kept, note: v.note, reviewer, url: v.url,
  });
  return { emailed: r.sent, to: r.sent ? to : null };
}

function baseUrl(req: Request): string {
  const explicit = process.env.NEXT_PUBLIC_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  return new URL(req.url).origin;
}
