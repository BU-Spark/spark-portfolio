// Admin: end-of-semester close-out outreach.
//   GET  ?term=Fall 2026 → the org's projects with a run that term, each with its
//        PM, the PM's email (people directory, aliases included) and close-out status
//   POST { term, projectIds } → create (or reuse) a close-out link per project and
//        email its PM. Projects with no PM email come back as rows with a reason and
//        the link to copy — never silently skipped.
// Org-scoped like the uploads routes: a worklist shows only what you can act on.
import { requireAdmin, requireProjects } from "@/lib/actor";
import {
  getProjectsForList,
  getPeopleMap,
  listCloseoutRequests,
  createCloseoutRequest,
  markUploadRequestEmailed,
} from "@/lib/db";
import { sendUploadInvites, recordSends, emailConfigured, type Invite } from "@/lib/email";
import { normalizeName } from "@/lib/gdocs";
import { canonicalTerm, termsEqual } from "@/lib/semester";
import { EMAIL_RE } from "@/lib/closeout";
import type { Project, UploadRequest } from "@/lib/types";

function baseUrl(req: Request): string {
  const explicit = process.env.NEXT_PUBLIC_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  return new URL(req.url).origin;
}

type CloseoutStatus = "not sent" | "sent" | "submitted" | "approved" | "sent back" | "expired";

function statusOf(r: UploadRequest | undefined): CloseoutStatus {
  if (!r) return "not sent";
  if (r.status === "approved") return "approved";
  if (r.status === "submitted") return "submitted";
  if (new Date(r.expiresAt).getTime() < Date.now()) return "expired";
  if (r.reviewedAt) return "sent back";
  return r.emailedAt ? "sent" : "not sent";
}

async function load(term: string, actor: { org: string; isSuper: boolean; id: number; email: string }) {
  const [projects, peopleMap, requests] = await Promise.all([
    getProjectsForList(),
    getPeopleMap(),
    listCloseoutRequests(term, actor),
  ]);
  // Newest first, so the first one seen per project is its current request.
  const latest = new Map<string, UploadRequest>();
  // Project-less (PM-started, new project) requests have no row here; they are
  // listed separately as `selfStarted`.
  for (const r of requests) if (r.projectId && !latest.has(r.projectId)) latest.set(r.projectId, r);
  const rows = projects
    .filter((p) => actor.isSuper || (p.ownerOrg ?? "spark") === actor.org)
    .flatMap((p: Project) => {
      const run = p.runs.find((r) => termsEqual(r.term, term));
      if (!run) return [];
      const pm = (run.pm || "").trim() || null;
      const email = pm ? peopleMap.get(normalizeName(pm))?.email ?? null : null;
      return [{ project: p, pm, pmEmail: email && EMAIL_RE.test(email) ? email : null, request: latest.get(p.id) }];
    });
  return { rows, requests };
}

export async function GET(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const term = canonicalTerm(new URL(req.url).searchParams.get("term"));
  if (!term) return Response.json({ error: "Pick a semester" }, { status: 400 });
  const base = baseUrl(req);
  const loaded = await load(term, g.actor);
  const rows = loaded.rows.map(({ project, pm, pmEmail, request }) => ({
    id: project.id,
    title: project.title,
    pm,
    pmEmail,
    status: statusOf(request),
    token: request?.token ?? null,
    url: request ? `${base}/contribute/${request.token}` : null,
    emailedAt: request?.emailedAt ?? null,
    emailedTo: request?.emailedTo ?? null,
    submittedAt: request?.submittedAt ?? null,
    reviewNote: request?.reviewNote ?? null,
  }));
  rows.sort((a, b) => a.title.localeCompare(b.title));
  // Started by a PM on /closeout (org-scoped by listCloseoutRequests), including
  // ones for projects not in Atlas yet (projectId null — no row in `rows`).
  const selfStarted = loaded.requests
    .filter((r) => r.startedBy)
    .map((r) => ({
      token: r.token,
      title: r.projectTitle ?? r.proposed?.title ?? "Untitled project",
      newProject: !r.projectId,
      projectId: r.projectId,
      startedBy: r.startedBy,
      status: statusOf(r) === "not sent" ? "started" : statusOf(r),
      createdAt: r.createdAt,
      url: `${base}/contribute/${r.token}`,
    }));
  return Response.json({ term, rows, selfStarted, startUrl: `${base}/wrap-up`, emailConfigured: emailConfigured() });
}

export async function POST(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;

  let body: { term?: unknown; projectIds?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }
  const term = canonicalTerm(typeof body.term === "string" ? body.term : "");
  if (!term) return Response.json({ error: "Pick a semester" }, { status: 400 });
  const ids = Array.isArray(body.projectIds) ? [...new Set(body.projectIds.map(String).filter(Boolean))] : [];
  if (!ids.length) return Response.json({ error: "No projects selected" }, { status: 400 });
  // Real mail to external people: an accidental huge payload fails loudly.
  if (ids.length > 200) return Response.json({ error: "Too many projects in one request" }, { status: 413 });

  // Emailing a PM in a project's name — the actor must own every project.
  const pg = await requireProjects(ids);
  if (!pg.ok) return pg.res;

  const rows = new Map((await load(term, g.actor)).rows.map((r) => [r.project.id, r]));
  const base = baseUrl(req);
  const configured = emailConfigured();

  type Result = { id: string; title: string; to?: string; url?: string; sent: boolean; reason?: string; recordFailed?: boolean };
  const results: Result[] = [];
  const queued: { id: string; title: string; to: string; token: string; url: string; invite: Invite }[] = [];

  for (const id of ids) {
    const row = rows.get(id);
    if (!row) {
      results.push({ id, title: id, sent: false, reason: `no ${term} run on this project` });
      continue;
    }
    const { project, pmEmail, request } = row;
    const status = statusOf(request);
    if (status === "submitted") {
      results.push({ id, title: project.title, sent: false, reason: "already submitted — waiting on sign-off" });
      continue;
    }
    if (status === "approved") {
      results.push({ id, title: project.title, sent: false, reason: "already signed off" });
      continue;
    }
    // Resend reuses the live link (and its draft); an expired one gets a fresh link.
    const live = request && status !== "expired" ? request : null;
    const { token, expiresAt } = live ?? (await createCloseoutRequest(id, pmEmail, term));
    const url = `${base}/contribute/${token}`;
    if (!pmEmail) {
      results.push({ id, title: project.title, url, sent: false, reason: "no PM email on file — copy the link or add the PM's email in People" });
      continue;
    }
    if (!configured) {
      results.push({ id, title: project.title, url, to: pmEmail, sent: false, reason: "email is not configured — copy the link" });
      continue;
    }
    queued.push({
      id,
      title: project.title,
      to: pmEmail,
      token,
      url,
      invite: { to: pmEmail, url, projectTitle: project.title, expiresAt, kind: "closeout", term, toName: row.pm },
    });
  }

  const sends = await sendUploadInvites(queued.map((q) => q.invite));
  const recorded = await recordSends(queued, sends, markUploadRequestEmailed);
  results.push(...recorded.map((r, i) => ({ ...r, url: queued[i].url })));

  return Response.json({
    results,
    sent: results.filter((r) => r.sent).length,
    failed: results.filter((r) => !r.sent).length,
  });
}
