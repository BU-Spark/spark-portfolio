// Admin review queue for community suggestions.
//
// GET  — list by status (`pending`, or `decided` = the history), org-scoped (a
//        worklist, so foreign rows are pure noise; same rule as
//        /api/upload-requests/bulk, unlike /admin/projects where foreign rows stay
//        visible so a mis-filed project is noticeable). `?id=N` = one suggestion in
//        any status, guarded like POST.
// POST — accept or reject one (`notify: false` on a reject dismisses it without
//        emailing the suggester, for spam and junk), or `action: "reopen"` a
//        declined/dismissed one (back to pending, nobody emailed). Guarded with
//        requireProject, so the reviewer must have edit authority over the project
//        the suggestion targets, not merely admin-ness somewhere.
import { auth } from "@/auth";
import { requireAdmin, requireProject } from "@/lib/actor";
import {
  listSuggestions,
  getSuggestion,
  reviewSuggestion,
  reopenSuggestion,
  reopenDeclinedSuggestion,
  recordSuggestionApplied,
  getProjectAdmin,
  updateProject,
} from "@/lib/db";
import { applicableFields, SUGGESTABLE, type ApplicableFields } from "@/lib/suggest";
import { emailConfigured, sendSuggestionNotice } from "@/lib/email";
import { revalidateTag } from "next/cache";

// The app's words for the suggestable fields, for the suggester's email.
const FIELD_LABEL: Record<(typeof SUGGESTABLE)[number], string> = {
  blurb: "Public summary",
  repoUrl: "Repository",
  prodUrl: "Live site or demo",
  tech: "Tech",
  topics: "Topics",
  clientDesc: "About the client",
};

function baseUrl(req: Request): string {
  const explicit = process.env.NEXT_PUBLIC_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  return new URL(req.url).origin;
}

/**
 * Tell the suggester what happened. Best-effort: the decision has landed, so a
 * send that fails or never happens only changes what the response reports.
 */
async function tellSuggester(
  req: Request,
  s: { submittedBy: string; projectId: string; projectTitle?: string; payload: Record<string, unknown> },
  verdict: "accepted" | "rejected",
  o: { applied?: string[]; note?: string | null; reviewer?: string | null }
): Promise<{ emailed: boolean; to: string | null; reason?: string }> {
  const to = s.submittedBy?.trim();
  if (!to || !to.includes("@")) return { emailed: false, to: null, reason: "no email for the person who suggested it" };
  if (!emailConfigured()) return { emailed: false, to: null, reason: "email is not configured" };
  const proposed = SUGGESTABLE.filter((k) => {
    const v = s.payload[k];
    return Array.isArray(v) ? v.length > 0 : typeof v === "string" && v.trim() !== "";
  });
  const applied = new Set(o.applied ?? []);
  const r = await sendSuggestionNotice({
    verdict,
    to,
    url: `${baseUrl(req)}/projects/${encodeURIComponent(s.projectId)}`,
    projectTitle: s.projectTitle || "a project",
    changed: proposed.filter((k) => applied.has(k)).map((k) => FIELD_LABEL[k]),
    kept: proposed.filter((k) => !applied.has(k)).map((k) => FIELD_LABEL[k]),
    note: o.note,
    fromName: o.reviewer,
  });
  return r.sent ? { emailed: true, to } : { emailed: false, to: null, reason: r.error || "send failed" };
}

export async function GET(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const params = new URL(req.url).searchParams;
  const rawId = params.get("id");
  if (rawId !== null) {
    const id = Number(rawId);
    const s = Number.isInteger(id) && id > 0 ? await getSuggestion(id) : null;
    if (!s) return Response.json({ error: "No such suggestion." }, { status: 404 });
    // Same authority as deciding it: another team's suggestions (and the
    // contributor notes in them) stay with that team.
    const pg = await requireProject(s.projectId);
    if (!pg.ok) return pg.res;
    return Response.json({ suggestion: s });
  }
  const status = params.get("status") || "pending";
  return Response.json({ suggestions: await listSuggestions(status, g.actor) });
}

/** Reopen a declined or dismissed suggestion: back to pending, nobody emailed. */
async function reopen(id: number): Promise<Response> {
  const s = await getSuggestion(id);
  if (!s) return Response.json({ error: "No such suggestion." }, { status: 404 });
  const pg = await requireProject(s.projectId);
  if (!pg.ok) return pg.res;
  if (s.status !== "rejected" && s.status !== "dismissed") {
    return Response.json(
      { error: s.status === "pending" ? "It's already waiting for review." : `It was ${s.status}; only a declined suggestion can be reopened.` },
      { status: 409 }
    );
  }
  if (!(await reopenDeclinedSuggestion(id))) {
    return Response.json({ error: "Someone else just changed this. Reload to see where it is." }, { status: 409 });
  }
  return Response.json({ ok: true, id, status: "pending" });
}

export async function POST(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;

  let body: { id?: unknown; action?: unknown; verdict?: unknown; note?: unknown; overwrite?: unknown; fields?: unknown; notify?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) {
    return Response.json({ error: "id is required." }, { status: 400 });
  }
  if (body.action === "reopen") return reopen(id);
  const verdict = body.verdict === "accepted" || body.verdict === "rejected" ? body.verdict : null;
  if (!verdict) {
    return Response.json({ error: `verdict must be "accepted" or "rejected".` }, { status: 400 });
  }

  const s = await getSuggestion(id);
  if (!s) return Response.json({ error: "No such suggestion." }, { status: 404 });
  if (s.status !== "pending") {
    return Response.json(
      { error: s.status === "withdrawn" ? "The person who suggested this withdrew it." : `Already ${s.status} by ${s.reviewedBy ?? "someone"}.` },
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
  // Dismiss: spam or junk. Stored as 'dismissed' (a decline nobody was told about).
  const dismiss = verdict === "rejected" && body.notify === false;
  const claimed = await reviewSuggestion(id, dismiss ? "dismissed" : verdict, g.actor.email, note);
  if (!claimed) {
    return Response.json({ error: "Someone else just reviewed or withdrew this." }, { status: 409 });
  }

  if (verdict === "rejected") {
    if (dismiss) {
      return Response.json({ ok: true, id, verdict, applied: {}, emailed: false, to: null, reason: "dismissed without emailing" });
    }
    // The reviewer's name goes under the note; the admin's session name, never an address.
    const reviewer = (await auth().catch(() => null))?.user?.name ?? null;
    const told = await tellSuggester(req, s, verdict, { note, reviewer });
    return Response.json({ ok: true, id, verdict, applied: {}, ...told });
  }

  // The suggestion is claimed as accepted above; if the write behind it fails, put
  // it back to pending so the values aren't stranded on a closed row.
  let applied: ApplicableFields;
  let before: Record<string, unknown>;
  try {
    ({ applied, before } = await applySuggestion(s, body));
  } catch (e) {
    await reopenSuggestion(id, g.actor.email).catch(() => {});
    console.error("[suggestions] apply failed", id, e);
    return Response.json(
      { error: "Couldn't save the changes to the project. Nothing was written and the suggestion is still waiting for review. Try again." },
      { status: 500 }
    );
  }
  // `applied` can legitimately be empty — e.g. the suggestion was only a
  // contributorsNote, or the gaps got filled between submission and review. The
  // suggestion is still accepted; the note is the deliverable.
  // History only: the project is already written, so a failure here is logged and
  // the row reads "not recorded" rather than failing a decision that landed.
  await recordSuggestionApplied(id, g.actor.email, before).catch((e) =>
    console.error("[suggestions] couldn't record what was applied", id, e));
  const told = await tellSuggester(req, s, verdict, { applied: Object.keys(applied) });
  return Response.json({ ok: true, id, verdict, applied: Object.keys(applied), ...told });
}

/**
 * Write the accepted fields to the project. Throws if the project is gone or the
 * write fails. `before` is what those fields held, for the history.
 */
async function applySuggestion(
  s: { projectId: string; payload: Record<string, unknown> },
  body: { overwrite?: unknown; fields?: unknown }
): Promise<{ applied: ApplicableFields; before: Record<string, unknown> }> {
  const project = await getProjectAdmin(s.projectId);
  if (!project) throw new Error("project vanished");
  // Additive by default: only fields that are currently blank are written. An admin
  // who genuinely wants to replace curated content passes `overwrite: ["blurb"]`.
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
  const before = Object.fromEntries(
    Object.keys(applied).map((k) => [k, (project as unknown as Record<string, unknown>)[k] ?? null]));
  return { applied, before };
}
