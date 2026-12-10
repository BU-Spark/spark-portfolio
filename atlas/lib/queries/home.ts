// Home's queue (README "Home" + "State and data"), and the Remind claim.
//
//   Needs you        what names the signed-in admin: wrap-ups sent to them, "Decide
//                    who sees" on wrap-ups they signed off; for supers, wrap-ups
//                    whose lead cannot sign in.
//   Needs your team  what anyone on the team can clear: tracker rows to match,
//                    suggested edits, screenshots, failed completion checks, and
//                    "Decide who sees" signed off by someone else.
//   Waiting          wrap-ups with a PM (Remind / Resend) or with another lead.
//
// Worklist rule as listOpenApprovals: only rows the actor's team can act on
// (supers see all). That function still feeds the weekly digest; the 'publish'
// filter below mirrors its 'publish' kind and requiredToLeaveDraft() — keep the
// three in step.
import { query, ensureHomeTables, getProgramLeads, getProjectsForList } from "@/lib/db";
import type { Actor } from "@/lib/authz";
import { wrapUpState } from "@/lib/labels";
import { missingFields } from "@/lib/missing-info";
import { HOME_HREF } from "@/lib/approval-links";
import { shortName, remindAfter, forDays, oldestFirst, type HomeData, type HomeRow, type WaitingRow } from "@/lib/home";

type Scope = Pick<Actor, "org" | "isSuper" | "email">;
const scopeParams = (a: Scope) => [a.isSuper, a.org];

// The address a wrap-up's PM is reached at, in SQL and in JS.
const PM_TO = `coalesce(u.last_emailed_to, u.started_by, u.recipient)`;

interface CloseoutRow {
  token: string;
  project_id: string | null;
  status: string;
  term: string | null;
  title: string;
  program_lead: string | null;
  review_note: string | null;
  expires_at: string;
  last_emailed_at: string | null;
  last_emailed_to: string | null;
  started_by: string | null;
  recipient: string | null;
  submitted_by: string | null;
  run_pm: string | null;
  since: string;
  lead_can_sign_in: boolean;
  pm_reminded_at: string | null;
}

// Submitted wrap-ups, and open ones that reached the PM (emailed, started by them,
// or sent back). An open link that expired more than 30 days ago is left to the
// Wrap-ups board. ponytail: a fixed window; make it a setting if leads ask.
async function closeouts(a: Scope): Promise<CloseoutRow[]> {
  return query<CloseoutRow>(
    `SELECT u.token, u.project_id, u.status, u.term,
            coalesce(p.title, u.proposed->>'title', 'Untitled project') AS title,
            u.program_lead, u.review_note, u.expires_at, u.last_emailed_at, u.last_emailed_to,
            u.started_by, u.recipient, u.submitted_by,
            (SELECT r->>'pm' FROM jsonb_array_elements(p.runs) r
              WHERE lower(btrim(r->>'term')) = lower(btrim(u.term)) LIMIT 1) AS run_pm,
            CASE WHEN u.status = 'submitted' THEN coalesce(u.submitted_at, u.created_at)
                 ELSE coalesce(CASE WHEN u.review_note IS NOT NULL THEN u.reviewed_at END,
                               u.last_emailed_at, u.created_at) END AS since,
            EXISTS (SELECT 1 FROM users a WHERE lower(a.email) = lower(btrim(u.program_lead))) AS lead_can_sign_in,
            (SELECT max(o.reminded_at) FROM upload_requests o
              WHERE o.kind = 'closeout'
                AND lower(coalesce(o.last_emailed_to, o.started_by, o.recipient)) = lower(${PM_TO})) AS pm_reminded_at
       FROM upload_requests u LEFT JOIN projects p ON p.id = u.project_id
      WHERE u.kind = 'closeout'
        AND (u.status = 'submitted'
             OR (u.status = 'open' AND u.expires_at > now() - interval '30 days'
                 AND (u.last_emailed_at IS NOT NULL OR u.started_by IS NOT NULL OR u.review_note IS NOT NULL)))
        AND ($1 OR coalesce(p.owner_org, u.org) = $2)`,
    scopeParams(a)
  );
}

// "Decide who sees": the latest wrap-up is signed off, the project is Draft or
// BU-visible, nothing blocks it leaving Draft, and nobody said "Not now".
// skipped = the same rows that someone DID say "Not now" to (Home's Skipped list),
// so Put back returns exactly a row this query would show.
async function decideRows(a: Scope, skipped = false) {
  return query<{ id: string; title: string; decider: string | null; since: string; dismissed_at: string | null }>(
    `SELECT p.id, p.title, lower(coalesce(c.reviewed_by, c.program_lead)) AS decider,
            coalesce(c.reviewed_at, c.created_at) AS since, c.publish_dismissed_at AS dismissed_at
       FROM projects p
       JOIN LATERAL (
            SELECT u.status, u.reviewed_at, u.reviewed_by, u.program_lead, u.created_at, u.publish_dismissed_at
              FROM upload_requests u
             WHERE u.project_id = p.id AND u.kind = 'closeout'
             ORDER BY u.created_at DESC LIMIT 1) c ON true
      WHERE c.status = 'approved' AND (c.publish_dismissed_at IS NULL) = NOT $3
        AND p.visibility IN ('hidden', 'internal')
        AND coalesce(btrim(p.blurb), '') <> ''
        AND coalesce(btrim(p.partner), '') <> ''
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(p.runs) r
                     WHERE coalesce(btrim(r->>'term'), '') <> ''
                       AND coalesce(btrim(r->>'course'), '') <> '')
        AND ($1 OR p.owner_org = $2)`,
    [...scopeParams(a), skipped]
  );
}

async function trackerRows(a: Scope) {
  return query<{ term: string | null; n: number; since: string }>(
    `SELECT nullif(btrim(term), '') AS term, count(*)::int AS n, min(first_seen) AS since
       FROM import_inbox WHERE status = 'pending' AND ($1 OR org = $2)
      GROUP BY 1`,
    scopeParams(a)
  );
}

async function suggestionRows(a: Scope) {
  return query<{ id: string; who: string; title: string; since: string }>(
    `SELECT s.id::text AS id, s.submitted_by AS who, p.title, s.created_at AS since
       FROM project_suggestions s JOIN projects p ON p.id = s.project_id
      WHERE s.status = 'pending' AND ($1 OR p.owner_org = $2)`,
    scopeParams(a)
  );
}

async function screenshotRows(a: Scope) {
  return query<{ token: string; who: string | null; title: string; since: string }>(
    `SELECT u.token, coalesce(u.last_emailed_to, u.recipient) AS who, p.title,
            coalesce(u.submitted_at, u.created_at) AS since
       FROM upload_requests u JOIN projects p ON p.id = u.project_id
      WHERE u.kind = 'screenshots' AND u.status = 'submitted' AND ($1 OR p.owner_org = $2)`,
    scopeParams(a)
  );
}

// in_review is written only by /api/pd-complete on a rejected submission (see
// CLAUDE.md "Three independent axes"); the latest completion says why.
async function failedChecks(a: Scope) {
  return query<{ id: string; title: string; since: string; findings: { severity?: string; message?: string }[] }>(
    `SELECT p.id, p.title, c.created_at AS since, c.findings
       FROM projects p
       JOIN LATERAL (SELECT accepted, created_at, findings FROM pd_completions
                      WHERE project_id = p.id ORDER BY created_at DESC LIMIT 1) c ON true
      WHERE p.status = 'in_review' AND NOT c.accepted AND ($1 OR p.owner_org = $2)`,
    scopeParams(a)
  );
}

async function peopleNames(): Promise<Map<string, string>> {
  const rows = await query<{ email: string; name: string }>(
    `SELECT lower(btrim(email)) AS email, name FROM people WHERE coalesce(btrim(email), '') <> ''`
  );
  return new Map(rows.map((r) => [r.email, r.name]));
}

async function missingInfoCount(a: Scope): Promise<number> {
  const projects = await getProjectsForList();
  return projects.filter((p) => (a.isSuper || (p.ownerOrg ?? "spark") === a.org) && missingFields(p).length > 0).length;
}

const lcFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * Home's three sections. Each source loads on its own: one that fails is named in
 * `failed` and the rest still render ("Part of this list didn't load"). Throws only
 * when nothing could load. `withMissingInfo: false` skips the projects scan (the
 * rail badge needs only the counts).
 */
export async function loadHome(a: Scope, { withMissingInfo = true } = {}): Promise<HomeData> {
  await ensureHomeTables();
  const me = a.email.trim().toLowerCase();
  const sources = {
    "wrap-ups": closeouts(a),
    "Decide who sees": decideRows(a),
    "tracker rows": trackerRows(a),
    "suggested edits": suggestionRows(a),
    screenshots: screenshotRows(a),
    "completion checks": failedChecks(a),
    names: peopleNames(),
    leads: getProgramLeads(),
    "missing info": withMissingInfo ? missingInfoCount(a) : Promise.resolve(null),
    skipped: withMissingInfo ? decideRows(a, true) : Promise.resolve(null),
  };
  const keys = Object.keys(sources) as (keyof typeof sources)[];
  const settled = await Promise.allSettled(Object.values(sources));
  const failed = keys.filter((k, i) => settled[i].status === "rejected");
  if (failed.length === keys.length) throw new Error("Home could not load");
  for (const [i, r] of settled.entries()) {
    if (r.status === "rejected") console.error(`home: ${keys[i]} failed`, r.reason instanceof Error ? r.reason.message : r.reason);
  }
  const got = <K extends keyof typeof sources>(k: K): Awaited<(typeof sources)[K]> | null => {
    const r = settled[keys.indexOf(k)];
    return r.status === "fulfilled" ? (r.value as Awaited<(typeof sources)[K]>) : null;
  };

  // Display names: program-lead list, then the people directory, then the address.
  const names = got("names") ?? new Map<string, string>();
  for (const l of got("leads") ?? []) names.set(l.email, l.name);
  const nameOf = (email: string | null | undefined, fallback?: string | null) => {
    const e = (email ?? "").trim().toLowerCase();
    return shortName(fallback || names.get(e) || e) || "the PM";
  };

  const needsYou: HomeRow[] = [];
  const needsTeam: HomeRow[] = [];
  const waiting: WaitingRow[] = [];

  for (const r of got("wrap-ups") ?? []) {
    const lead = (r.program_lead ?? "").trim().toLowerCase();
    const pmEmail = r.submitted_by || r.last_emailed_to || r.started_by || r.recipient;
    const pm = nameOf(pmEmail, r.run_pm);
    const since = new Date(r.since).toISOString();
    if (r.status === "submitted" && lead && lead === me) {
      needsYou.push({ key: `review:${r.token}`, kind: "review", verb: "Review wrap-up", text: ` from ${pm}: ${r.title}`, since, href: HOME_HREF.review(r.token) });
      continue;
    }
    if (r.status === "submitted" && !r.lead_can_sign_in && a.isSuper) {
      needsYou.push({ key: `nolead:${r.token}`, kind: "no-lead", verb: "Wrap-up has no lead who can sign in", text: `: ${r.title}`, tag: "Super admins only", since, href: HOME_HREF.review(r.token) });
      continue;
    }
    const leadName = lead ? nameOf(lead) : null;
    const state = wrapUpState(
      {
        status: r.status, reviewNote: r.review_note, expiresAt: new Date(r.expires_at).toISOString(),
        emailedAt: r.last_emailed_at ? new Date(r.last_emailed_at).toISOString() : null, emailedTo: r.last_emailed_to, startedBy: r.started_by,
        recipient: r.recipient, programLead: r.program_lead,
      },
      { pm, lead: leadName }
    );
    const withLead = r.status === "submitted";
    waiting.push({
      key: `wait:${r.token}`,
      token: r.token,
      projectId: r.project_id,
      term: r.term,
      verb: `${state.label} ${forDays(since)}`,
      text: `: ${r.title}`,
      since,
      state,
      who: withLead ? leadName ?? "the program lead" : pm,
      to: withLead ? null : (r.last_emailed_to || r.started_by || r.recipient),
      withLead,
      remindAfter: withLead || !r.pm_reminded_at ? null : remindAfter(new Date(r.pm_reminded_at).toISOString()),
    });
  }

  for (const r of got("Decide who sees") ?? []) {
    const mine = r.decider === me;
    const row: HomeRow = {
      key: `decide:${r.id}`, kind: "decide", verb: "Decide who sees", text: ` ${r.title}`,
      note: mine ? 'you answered "Decide later"' : r.decider ? `signed off by ${nameOf(r.decider)}` : undefined,
      since: new Date(r.since).toISOString(), href: HOME_HREF.decide(r.id), projectId: r.id, title: r.title,
    };
    (mine ? needsYou : needsTeam).push(row);
  }

  for (const r of got("tracker rows") ?? []) {
    needsTeam.push({
      key: `match:${r.term ?? ""}`, kind: "match", verb: `Match ${r.n} tracker row${r.n === 1 ? "" : "s"}`,
      text: r.term ? ` from the ${r.term} tracker` : " from the tracker", note: "Needs matching",
      since: new Date(r.since).toISOString(), href: HOME_HREF.match(),
    });
  }
  for (const r of got("suggested edits") ?? []) {
    needsTeam.push({ key: `sugg:${r.id}`, kind: "suggestion", verb: "Review a suggested edit", text: ` from ${nameOf(r.who)}: ${r.title}`, since: new Date(r.since).toISOString(), href: HOME_HREF.suggestion(r.id) });
  }
  for (const r of got("screenshots") ?? []) {
    needsTeam.push({ key: `shots:${r.token}`, kind: "screenshots", verb: "Review screenshots", text: ` from ${nameOf(r.who)}: ${r.title}`, since: new Date(r.since).toISOString(), href: HOME_HREF.screenshots(r.token) });
  }
  for (const r of got("completion checks") ?? []) {
    const why = (r.findings ?? []).find((f) => f.severity === "blocker")?.message;
    needsTeam.push({ key: `check:${r.id}`, kind: "check-failed", verb: "Completion check failed", text: `: ${r.title}`, note: why ? lcFirst(why) : undefined, since: new Date(r.since).toISOString(), href: HOME_HREF.checkFailed(r.id) });
  }

  // names/leads failing only costs display names; not worth a "part didn't load".
  const shown = failed.filter((k) => k !== "names" && k !== "leads");
  return {
    needsYou: needsYou.sort(oldestFirst),
    needsTeam: needsTeam.sort(oldestFirst),
    waiting: waiting.sort(oldestFirst),
    missingInfo: got("missing info"),
    skipped: (got("skipped") ?? []).map((r) => ({
      projectId: r.id, title: r.title, skippedAt: new Date(r.dismissed_at ?? r.since).toISOString(), href: HOME_HREF.decide(r.id),
    })),
    failed: shown,
  };
}

// ── Remind ──────────────────────────────────────────────────────────────────

export interface RemindTarget {
  token: string;
  status: string;
  kind: string;
  org: string;
  term: string | null;
  title: string;
  to: string | null;
  expires_at: string;
  pm_reminded_at: string | null;
}

export async function remindTarget(token: string): Promise<RemindTarget | null> {
  await ensureHomeTables();
  const rows = await query<RemindTarget>(
    `SELECT u.token, u.status, u.kind, coalesce(p.owner_org, u.org) AS org, u.term,
            coalesce(p.title, u.proposed->>'title', 'your project') AS title,
            ${PM_TO} AS "to", u.expires_at,
            (SELECT max(o.reminded_at) FROM upload_requests o
              WHERE o.kind = 'closeout'
                AND lower(coalesce(o.last_emailed_to, o.started_by, o.recipient)) = lower(${PM_TO})) AS pm_reminded_at
       FROM upload_requests u LEFT JOIN projects p ON p.id = u.project_id
      WHERE u.token = $1`,
    [token]
  );
  return rows[0] ?? null;
}

/**
 * Claim this wrap-up's reminder BEFORE sending, so a double click mails once.
 * Returns the previous reminded_at (to hand back on a failed send) and the new
 * one, or null when this PM was reminded in the last 24h or the link left 'open'.
 * The target-row condition is what serialises a double click (Postgres rechecks it
 * on the updated row). ponytail: two different wrap-ups of the same PM reminded in
 * the same instant can both pass the per-PM check; lock on the address if that bites.
 */
export async function claimRemind(token: string, to: string): Promise<{ prev: string | null; at: string; raw: string } | null> {
  // ::text round-trips the exact microseconds, so the release matches only our claim.
  const rows = await query<{ prev: string | null; raw: string; at: Date }>(
    `UPDATE upload_requests u SET reminded_at = now()
       FROM (SELECT token, reminded_at AS prev FROM upload_requests WHERE token = $1) o
      WHERE u.token = o.token AND u.kind = 'closeout' AND u.status = 'open' AND u.expires_at > now()
        AND (u.reminded_at IS NULL OR u.reminded_at <= now() - interval '24 hours')
        AND NOT EXISTS (
              SELECT 1 FROM upload_requests x
               WHERE x.kind = 'closeout' AND x.token <> u.token
                 AND lower(coalesce(x.last_emailed_to, x.started_by, x.recipient)) = lower($2)
                 AND x.reminded_at > now() - interval '24 hours')
      RETURNING o.prev::text AS prev, u.reminded_at::text AS raw, u.reminded_at AS at`,
    [token, to]
  );
  const r = rows[0];
  return r ? { prev: r.prev, raw: r.raw, at: new Date(r.at).toISOString() } : null;
}

/** A failed send hands the claim back, so Remind works again at once. */
export async function releaseRemind(token: string, prev: string | null, raw: string): Promise<void> {
  await query(
    `UPDATE upload_requests SET reminded_at = $2::timestamptz WHERE token = $1 AND reminded_at = $3::timestamptz`,
    [token, prev, raw]
  );
}
