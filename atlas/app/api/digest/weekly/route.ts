// Weekly approvals digest → Slack.
//
// Auth: a shared secret (DIGEST_TOKEN) as `Authorization: Bearer …`, matching
// /api/import. No session is involved because the caller is a scheduler, not a
// person.
//
// WHY AN HTTP ROUTE AND NOT A CLOUDFLARE CRON TRIGGER: a Worker cron needs the
// deployed script to export a `scheduled` handler, and @opennextjs/cloudflare
// generates a fetch-only worker — wiring one up means a custom entrypoint and new
// wrangler config on a prod deployment that is currently still 500ing for an
// unrelated missing Hyperdrive binding. A token-guarded route reuses a pattern
// already in this codebase, is callable by any scheduler (GitHub Actions here — see
// .github/workflows/weekly-digest.yml), and can be tested with one curl.
import { timingSafeEqual } from "node:crypto";
import { ORGS } from "@/lib/authz";
import { listOpenApprovals, lastDigestCounts, saveDigestCounts, getProgramLeads, getProjectsForList } from "@/lib/db";
import { waitingByLead, wrapUpSeason } from "@/lib/queries/digest";
import { missingFields } from "@/lib/missing-info";
import { buildDigest, leadLines, hasActionableWork, type SinceLine } from "@/lib/digest";

// Constant-time bearer check (avoids leaking the secret via timing). Same helper as
// /api/import; duplicated rather than shared because it's three lines and extracting
// it would put a crypto import in the module graph of every route that imports it.
function bearerMatches(header: string | null, token: string): boolean {
  const a = Buffer.from(header || "");
  const b = Buffer.from(`Bearer ${token}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

const LABELS: Record<string, string> = { spark: "Spark!", cds: "CDS" };

function baseUrl(req: Request): string {
  const explicit = process.env.NEXT_PUBLIC_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  return new URL(req.url).origin;
}

async function run(req: Request): Promise<Response> {
  const token = process.env.DIGEST_TOKEN;
  if (!token) {
    return Response.json(
      { error: "Digest is not configured (DIGEST_TOKEN unset)." },
      { status: 503 }
    );
  }
  if (!bearerMatches(req.headers.get("authorization"), token)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Which team's queue this digest reports on. Configuration, not request data —
  // same reasoning as IMPORT_ORG: a scheduler holding a shared secret must not be
  // able to nominate its own scope. Validated rather than defaulted through, so a
  // typo fails loudly instead of silently reporting an empty queue forever.
  const org = (process.env.DIGEST_ORG ?? "spark").trim();
  if (!ORGS.includes(org as never)) {
    return Response.json(
      { error: `DIGEST_ORG is "${org}", which is not a known team.` },
      { status: 503 }
    );
  }

  // isSuper: false — the digest reports exactly one team's queue, so it uses the
  // same org predicate a scoped admin would. A super-scoped digest would mix both
  // teams' work into one channel.
  const scope = { org, isSuper: false };
  // listOpenApprovals first: it ensures the lazily created tables the others read.
  const items = await listOpenApprovals(scope);
  const [previous, byLead, leads, season, projects] = await Promise.all([
    lastDigestCounts(org),
    waitingByLead(org),
    getProgramLeads(),
    wrapUpSeason(org),
    getProjectsForList(),
  ]);
  // Names only: lead emails never reach Slack (or the response the workflow logs).
  const { lines, unassigned } = leadLines(byLead, leads);
  const TEAM_KINDS = new Set(["screenshots", "publish", "inbox", "suggestion"]);
  const team = items.filter((i) => TEAM_KINDS.has(i.kind)).length + unassigned;

  // Running counts, snapshotted so next week can show the movement. The signed-off
  // key carries the season, so a new semester starts without a misleading delta.
  const counts: Record<string, number> = {
    "Missing info": projects.filter((p) => (p.ownerOrg ?? "spark") === org && missingFields(p).length > 0).length,
    "Needs matching": items.filter((i) => i.kind === "inbox").length,
  };
  const signedOffKey = season.term ? `Signed off · ${season.term}` : null;
  if (signedOffKey) counts[signedOffKey] = season.signedOff;
  const was = (k: string) => previous?.[k] ?? null;
  const since: SinceLine[] = [
    ...(signedOffKey ? [{ label: "Signed off", now: season.signedOff, was: was(signedOffKey) }] : []),
    { label: "Missing info", unit: "projects", now: counts["Missing info"], was: was("Missing info") },
    { label: "Needs matching", unit: "rows", now: counts["Needs matching"], was: was("Needs matching") },
  ];

  const input = {
    orgLabel: LABELS[org] ?? org,
    homeUrl: `${baseUrl(req)}/admin`,
    leads: lines,
    team,
    withPms: season.withPms,
    expired: season.expired,
    since,
  };
  const text = buildDigest(input);
  const actionable = hasActionableWork(input);

  // ?dry=1 renders the message without posting or recording a snapshot, so the
  // output can be checked before wiring up a schedule.
  const dry = new URL(req.url).searchParams.get("dry") === "1";
  if (dry) return Response.json({ dry: true, wouldSend: actionable, text });

  if (!actionable) {
    // Snapshot anyway: skipping it would make next week's deltas measure two weeks
    // of movement while claiming to cover one.
    await saveDigestCounts(org, counts);
    return Response.json({ sent: false, reason: "nothing waiting on anyone" });
  }

  const webhook = process.env.SLACK_WEBHOOK_URL;
  if (!webhook) {
    return Response.json(
      { error: "SLACK_WEBHOOK_URL unset — nothing to post to.", text },
      { status: 503 }
    );
  }

  // Bounded: an unresponsive webhook would otherwise hold the request open until
  // the Worker is killed, which loses the digest AND the snapshot with no error
  // anyone sees. A timeout turns that into the ordinary 502 path below.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10_000);
  const res = await fetch(webhook, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, mrkdwn: true }),
    signal: abort.signal,
  })
    .catch(() => null)
    .finally(() => clearTimeout(timer));

  if (!res || !res.ok) {
    // Do NOT snapshot on a failed post: recording it would make the next run diff
    // against counts nobody ever saw, silently swallowing a week of movement.
    return Response.json(
      { error: `Slack rejected the digest (${res ? res.status : "network error"}).`, text },
      { status: 502 }
    );
  }

  await saveDigestCounts(org, counts);
  return Response.json({ sent: true, items: items.length, text });
}

// POST is the real entry point; GET exists so `?dry=1` is easy to hit from a browser
// or curl without remembering a method flag.
export const POST = run;
export const GET = run;
