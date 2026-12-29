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
//   - `match` (a project id) is the PM's "Yes" on "Is this it?": it is the candidate
//       instead of the name match, under the same rules, and an unbound start keeps
//       it as proposed.matchId so the lead's attach choice comes pre-selected
// Repeat starts for the same account + project + term reuse the live request, and
// an expired open one this account started is revived for 14 days so its draft is kept.
import {
  getProjectsForList,
  getAliasMap,
  getPeopleMap,
  listContributors,
  latestCloseoutForProject,
  listOpenSelfStarted,
  createSelfStartedCloseout,
  countRecentSelfStarts,
  listExpiredSelfStarted,
  reviveSelfStarted,
} from "@/lib/db";
import { actor } from "@/lib/actor";
import { isAdminActor } from "@/lib/authz";
import { checkRateLimit, clientIp } from "@/lib/ratelimit";
import { sessionEmail, closeoutOrg } from "@/lib/closeout-server";
import { buildIndex } from "@/lib/import-match";
import { cleanStartInput, decideStart, onFileEmails, sameProposed, startTerm, START_LIMITS } from "@/lib/closeout-start";
import { termsEqual } from "@/lib/semester";

// New rows one account may create per day, whatever Upstash says (it ships dormant).
const DAILY_STARTS = 10;

function base(req: Request): string {
  const explicit = process.env.NEXT_PUBLIC_BASE_URL;
  return explicit ? explicit.replace(/\/$/, "") : new URL(req.url).origin;
}
const back = (req: Request, path: string) => Response.redirect(`${base(req)}${path}`, 303);
const fail = (req: Request, code: string) => back(req, `/wrap-up?e=${code}`);

// A top-level form post: an uncaught throw (a DB blip) would show the browser's bare
// "HTTP ERROR 500", so every failure still answers with a 303 back to /wrap-up.
export async function POST(req: Request) {
  try {
    return await start(req);
  } catch (e) {
    console.error("closeout start failed:", e);
    return fail(req, "down");
  }
}

async function start(req: Request) {
  // Same-origin form posts only (the session cookie is SameSite=Lax already; this
  // closes the rest of the CSRF gap for a state-changing POST).
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return fail(req, "input");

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
  // Same org only: an id from elsewhere is ignored, as if "No" had been pressed.
  const matchId = form.get("match");
  const confirmed = (matchId && own.find((p) => p.id === matchId)) || null;

  // Only the exact/alias candidate needs its contributors, so look them up first.
  const exact = decideStart({ index, aliases, name: input.name, term, email, onFile: () => new Set(), confirmed });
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
  const decision = decideStart({ index, aliases, name: input.name, term, email, onFile: () => onFile, confirmed });

  if (decision.kind === "project") {
    // Reuse exactly as "Send links" does: a submitted or signed-off close-out is
    // the one (its page says so), and so is a live open one. An expired open one
    // this PM started is revived, so its saved draft is kept. One someone else
    // started, or a lead emailed, is not extended: this PM gets a fresh one, as before.
    if (latest) {
      const expired = latest.status === "open" && new Date(latest.expiresAt).getTime() <= Date.now();
      if (!expired || (await reviveSelfStarted(latest.token, email))) return back(req, `/contribute/${latest.token}`);
    }
    if ((await countRecentSelfStarts(email)) >= DAILY_STARTS) return fail(req, "busy");
    try {
      const token = await createSelfStartedCloseout({ projectId: decision.project.id, org, term, startedBy: email, proposed: null });
      return back(req, `/contribute/${token}`);
    } catch (e) {
      // Concurrent duplicate insert hit a partial unique index on (project_id, term):
      // redirect to the existing open/submitted close-out instead of 500-ing.
      if ((e as { code?: string })?.code === "23505") {
        const existing = await latestCloseoutForProject(decision.project.id, term);
        if (existing) return back(req, `/contribute/${existing.token}`);
      }
      throw e;
    }
  }

  const mine = (await listOpenSelfStarted(email, term, org)).find((r) => sameProposed(r.proposed?.title ?? "", input.name));
  if (mine) return back(req, `/contribute/${mine.token}`);
  const expired = (await listExpiredSelfStarted(email, term, org)).find((r) => sameProposed(r.proposed?.title ?? "", input.name));
  if (expired && (await reviveSelfStarted(expired.token, email))) return back(req, `/contribute/${expired.token}`);
  if ((await countRecentSelfStarts(email)) >= DAILY_STARTS) return fail(req, "busy");
  try {
    const token = await createSelfStartedCloseout({
      projectId: null,
      org,
      term,
      startedBy: email,
      proposed: { title: input.name, pdUrl: input.pdUrl, ...(confirmed ? { matchId: confirmed.id } : {}) },
    });
    return back(req, `/contribute/${token}`);
  } catch (e) {
    if ((e as { code?: string })?.code === "23505") {
      const existing = (await listOpenSelfStarted(email, term, org)).find((r) => sameProposed(r.proposed?.title ?? "", input.name));
      if (existing) return back(req, `/contribute/${existing.token}`);
    }
    throw e;
  }
}
