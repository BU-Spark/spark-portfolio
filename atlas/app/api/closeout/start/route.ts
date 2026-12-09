// Public (outside /admin), SESSION-gated: a signed-in @bu.edu PM starts their own
// semester close-out from /wrap-up. A plain HTML form posts here; the answer is
// always a 303 — to the close-out form on success, back to /wrap-up?e=… otherwise.
//
// The session is identity only. It grants no admin access (that is actor() / the
// users table), and the PM only ever gets a close-out link that writes its own draft.
//
//   - exact/alias match + a run this term + the PM's email on file for it
//       → that project's close-out for the term (reused exactly as "Send links" does)
//   - anything else → a close-out with NO project; the program lead creates the
//       project on approval, or attaches it to an existing one
// Repeat starts for the same account + project + term reuse the live request, and
// an expired, unsubmitted one is revived for 14 days so its draft is not lost.
import {
  getProjectsForList,
  getAliasMap,
  getPeopleMap,
  listContributors,
  latestCloseoutForProject,
  listOpenSelfStarted,
  createSelfStartedCloseout,
  countRecentSelfStarts,
  query,
} from "@/lib/db";
import { actor } from "@/lib/actor";
import { isAdminActor } from "@/lib/authz";
import { checkRateLimit, clientIp } from "@/lib/ratelimit";
import { sessionEmail, closeoutOrg } from "@/lib/closeout-server";
import { buildIndex } from "@/lib/import-match";
import { cleanStartInput, decideStart, onFileEmails, sameProposed, startTerm, START_LIMITS } from "@/lib/closeout-start";
import { canonicalTerm, termsEqual } from "@/lib/semester";

// New rows one account may create per day, whatever Upstash says (it ships dormant).
const DAILY_STARTS = 10;

function base(req: Request): string {
  const explicit = process.env.NEXT_PUBLIC_BASE_URL;
  return explicit ? explicit.replace(/\/$/, "") : new URL(req.url).origin;
}
const back = (req: Request, path: string) => Response.redirect(`${base(req)}${path}`, 303);
const fail = (req: Request, code: string) => back(req, `/wrap-up?e=${code}`);

// Starting again after a link expired used to mint a fresh, empty request and strand
// the saved draft. These two give the expired one back instead, for another 14 days.
// ponytail: raw SQL here, not lib/db.ts, to keep this fix to the start route.
async function revive(token: string): Promise<void> {
  await query(
    `UPDATE upload_requests SET expires_at = now() + interval '14 days'
      WHERE token = $1 AND kind = 'closeout' AND status = 'open' AND expires_at <= now()`,
    [token]
  );
}

/** This PM's expired, still-open project-less close-outs for the term, newest first. */
function listExpiredSelfStarted(email: string, term: string, org: string) {
  return query<{ token: string; title: string | null }>(
    `SELECT token, proposed->>'title' AS title FROM upload_requests
      WHERE kind = 'closeout' AND project_id IS NULL AND started_by = $1 AND term = $2 AND org = $3
        AND status = 'open' AND expires_at <= now()
      ORDER BY created_at DESC LIMIT 50`,
    [email, canonicalTerm(term) || term, org]
  );
}

export async function POST(req: Request) {
  // Same-origin form posts only (the session cookie is SameSite=Lax already; this
  // closes the rest of the CSRF gap for a state-changing POST).
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return new Response("Forbidden", { status: 403 });

  const email = await sessionEmail();
  if (!email) return back(req, "/wrap-up");

  if (!(await checkRateLimit(`closeout-start:ip:${clientIp(req)}`)) || !(await checkRateLimit(`closeout-start:acct:${email}`))) {
    return fail(req, "busy");
  }

  const text = await req.text();
  if (text.length > START_LIMITS.body) return fail(req, "input");
  const form = new URLSearchParams(text);
  const input = cleanStartInput({ name: form.get("name") ?? "", pdUrl: form.get("pdUrl") ?? "" });
  if ("error" in input) return fail(req, "input");

  const org = closeoutOrg();
  const term = startTerm(form.get("term"), isAdminActor(await actor()));

  const [projects, aliases, people] = await Promise.all([getProjectsForList(), getAliasMap(), getPeopleMap()]);
  const own = projects.filter((p) => (p.ownerOrg ?? "spark") === org);
  const index = buildIndex(own);

  // Only the exact/alias candidate needs its contributors, so look them up first.
  const exact = decideStart({ index, aliases, name: input.name, term, email, onFile: () => new Set() });
  let onFile = new Set<string>();
  let latest: Awaited<ReturnType<typeof latestCloseoutForProject>> = null;
  const candidate = exact.kind === "new" ? exact.suggestion : exact.project;
  if (candidate) {
    const contributors = await listContributors(candidate.id);
    latest = await latestCloseoutForProject(candidate.id, term);
    onFile = onFileEmails(
      candidate,
      term,
      (n) => people.get(n)?.email,
      [
        ...contributors.filter((c) => termsEqual(c.term, term)).map((c) => c.email ?? ""),
        // Someone a link was already minted for or sent to is on file too.
        latest?.recipient ?? "",
        latest?.emailedTo ?? "",
      ]
    );
  }
  const decision = decideStart({ index, aliases, name: input.name, term, email, onFile: () => onFile });

  if (decision.kind === "project") {
    // Reuse exactly as "Send links" does: a submitted or signed-off close-out is
    // the one (its page says so), and so is an open one. An expired open one is
    // revived rather than replaced, so its saved draft is kept: this PM is on file
    // for the project, the same check that lets them reuse it while it is live.
    if (latest) {
      if (latest.status === "open" && new Date(latest.expiresAt).getTime() <= Date.now()) await revive(latest.token);
      return back(req, `/contribute/${latest.token}`);
    }
    if ((await countRecentSelfStarts(email)) >= DAILY_STARTS) return fail(req, "busy");
    const token = await createSelfStartedCloseout({ projectId: decision.project.id, org, term, startedBy: email, proposed: null });
    return back(req, `/contribute/${token}`);
  }

  const mine = (await listOpenSelfStarted(email, term, org)).find((r) => sameProposed(r.proposed?.title ?? "", input.name));
  if (mine) return back(req, `/contribute/${mine.token}`);
  const expired = (await listExpiredSelfStarted(email, term, org)).find((r) => sameProposed(r.title ?? "", input.name));
  if (expired) {
    await revive(expired.token);
    return back(req, `/contribute/${expired.token}`);
  }
  if ((await countRecentSelfStarts(email)) >= DAILY_STARTS) return fail(req, "busy");
  const token = await createSelfStartedCloseout({
    projectId: null,
    org,
    term,
    startedBy: email,
    proposed: { title: input.name, pdUrl: input.pdUrl },
  });
  return back(req, `/contribute/${token}`);
}
