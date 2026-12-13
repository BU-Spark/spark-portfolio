// Admin: the Wrap-ups board.
//   GET  ?term=Fall 2026 → one row per wrap-up the actor's team can act on: every
//        project with that semester (its PM, the PM's email from People, the latest
//        request), plus PM-started ones for projects not in that semester or not in
//        Atlas yet. Also the program-lead list for the lead select.
//   POST { term, projectIds, remind? } → create (or reuse) a wrap-up link per
//        project and email its PM. `remind` sends the reminder wording to wherever
//        the last email went. A live link emailed in the last 24 hours is skipped.
//        An expired link is renewed (same link, draft and screenshots kept) and
//        goes where a reminder would.
//        Rows that were not emailed come back with a reason and the link to copy.
// Org-scoped like the uploads routes: a worklist shows only what you can act on.
import { requireAdmin, requireProjects } from "@/lib/actor";
import {
  getProjectsForList,
  getPeopleMap,
  getProgramLeads,
  listCloseoutRequests,
  createCloseoutRequest,
  renewCloseoutRequest,
  markUploadRequestEmailed,
} from "@/lib/db";
import { sendUploadInvites, recordSends, emailConfigured, type Invite } from "@/lib/email";
import { normalizeName } from "@/lib/gdocs";
import { canonicalTerm, termsEqual } from "@/lib/semester";
import { EMAIL_RE, coerceDraft } from "@/lib/closeout";
import { remindAgainAt, sameEmail, type BoardRow } from "@/lib/wrapups";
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
  for (const r of requests) if (r.projectId && !latest.has(r.projectId)) latest.set(r.projectId, r);
  const rows = projects
    .filter((p) => actor.isSuper || (p.ownerOrg ?? "spark") === actor.org)
    .flatMap((p: Project) => {
      const run = p.runs.find((r) => termsEqual(r.term, term));
      if (!run) return [];
      const pm = (run.pm || "").trim() || null;
      const person = pm ? peopleMap.get(normalizeName(pm)) : undefined;
      const email = person?.email ?? null;
      return [{
        project: p,
        pm,
        pmPersonId: person ? String(person.id) : null,
        pmEmail: email && EMAIL_RE.test(email) ? email : null,
        request: latest.get(p.id),
      }];
    });
  return { rows, requests, latest };
}

function boardRequest(r: UploadRequest | undefined): BoardRow["request"] {
  if (!r) return null;
  return {
    token: r.token,
    status: r.status,
    reviewNote: r.reviewNote,
    expiresAt: r.expiresAt,
    emailedAt: r.emailedAt ?? null,
    emailedTo: r.emailedTo ?? null,
    startedBy: r.startedBy ?? null,
    programLead: r.programLead ?? null,
  };
}

// The lead the row's select shows: the submitted one, else the PM's choice so far.
function leadOf(r: UploadRequest | undefined): string {
  if (!r) return "";
  return (r.programLead || coerceDraft(r.draft).programLead || "").toLowerCase();
}

export async function GET(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const term = canonicalTerm(new URL(req.url).searchParams.get("term"));
  if (!term) return Response.json({ error: "Pick a semester" }, { status: 400 });
  const base = baseUrl(req);
  const [loaded, leads] = await Promise.all([load(term, g.actor), getProgramLeads().catch(() => [])]);
  const urlOf = (r: UploadRequest | undefined) => (r ? `${base}/contribute/${r.token}` : null);

  const rows: BoardRow[] = loaded.rows.map(({ project, pm, pmEmail, pmPersonId, request }) => ({
    key: project.id,
    projectId: project.id,
    inTerm: true,
    title: project.title,
    pm,
    pmEmail,
    pmPersonId,
    url: urlOf(request),
    lead: leadOf(request),
    request: boardRequest(request),
  }));
  // PM-started wrap-ups the rows above don't cover: a project not in Atlas yet
  // (one row per request) or one without this semester (its latest request).
  const covered = new Set(rows.map((r) => r.key));
  for (const r of loaded.requests) {
    if (!r.startedBy) continue;
    const key = r.projectId ?? r.token;
    if (covered.has(key)) continue;
    covered.add(key);
    rows.push({
      key,
      projectId: r.projectId,
      inTerm: false,
      title: r.projectTitle ?? r.proposed?.title ?? "Untitled project",
      pm: r.startedBy,
      pmEmail: EMAIL_RE.test(r.startedBy) ? r.startedBy : null,
      pmPersonId: null,
      url: urlOf(r),
      lead: leadOf(r),
      request: boardRequest(r),
    });
  }
  return Response.json({
    term,
    rows,
    leads,
    startUrl: `${base}/wrap-up`,
    emailConfigured: emailConfigured(),
  });
}

export async function POST(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;

  let body: { term?: unknown; projectIds?: unknown; remind?: unknown };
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
  const remind = body.remind === true;

  // Emailing a PM in a project's name — the actor must own every project.
  const pg = await requireProjects(ids);
  if (!pg.ok) return pg.res;

  const rows = new Map((await load(term, g.actor)).rows.map((r) => [r.project.id, r]));
  const base = baseUrl(req);
  const configured = emailConfigured();
  const now = Date.now();

  type Result = { id: string; title: string; to?: string; url?: string; sent: boolean; reason?: string; recordFailed?: boolean };
  const results: Result[] = [];
  const queued: { id: string; title: string; to: string; token: string; url: string; invite: Invite }[] = [];

  for (const id of ids) {
    const row = rows.get(id);
    if (!row) {
      results.push({ id, title: id, sent: false, reason: `no ${term} semester on this project` });
      continue;
    }
    const { project, pmEmail, request } = row;
    const status = statusOf(request);
    if (status === "submitted") {
      results.push({ id, title: project.title, sent: false, reason: "already with the program lead" });
      continue;
    }
    if (status === "approved") {
      results.push({ id, title: project.title, sent: false, reason: "already signed off" });
      continue;
    }
    // Resend reuses the live link (and its draft). An expired one is renewed, not
    // replaced, so the PM's draft and screenshots stay on it — but only while its
    // holder is still the PM on file: renewing revives the token for whoever has it,
    // so after a corrected PM email a fresh link goes to the current PM instead.
    const live = request && status !== "expired" ? request : null;
    if (live && remindAgainAt(live.emailedAt, now) !== null) {
      results.push({ id, title: project.title, url: `${base}/contribute/${live.token}`, sent: false, reason: "emailed in the last 24 hours" });
      continue;
    }
    let renewed: UploadRequest | null = null;
    if (request && status === "expired" && sameEmail(request.emailedTo || request.startedBy || request.recipient, pmEmail)) {
      const r = await renewCloseoutRequest(request.token);
      if (!r) {
        results.push({ id, title: project.title, sent: false, reason: "it changed in the meantime; reload" });
        continue;
      }
      renewed = { ...request, expiresAt: r.expiresAt };
    }
    const { token, expiresAt } = live ?? renewed ?? (await createCloseoutRequest(id, pmEmail, term));
    const url = `${base}/contribute/${token}`;
    // A reminder follows the last email (or the PM who started it): that is who holds
    // the live link. Everything else goes to the PM on file (a renewed link's holder is them).
    const held = remind && live;
    const candidate = held ? held.emailedTo || held.startedBy || pmEmail : pmEmail;
    const to = candidate && EMAIL_RE.test(candidate) ? candidate : null;
    if (!to) {
      results.push({ id, title: project.title, url, sent: false, reason: "no PM email" });
      continue;
    }
    if (!configured) {
      results.push({ id, title: project.title, url, to, sent: false, reason: "email isn't set up here" });
      continue;
    }
    queued.push({
      id,
      title: project.title,
      to,
      token,
      url,
      invite: { to, url, projectTitle: project.title, expiresAt, kind: "closeout", term, reminder: remind && !!live, toName: row.pm },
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
