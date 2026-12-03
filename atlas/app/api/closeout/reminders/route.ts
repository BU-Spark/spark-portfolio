// Close-out reminders: email the PM of every close-out still OPEN (not submitted)
// whose link expires within 7 days — once per request, ever (reminded_at).
//
// Same auth and scoping as /api/digest/weekly: Bearer DIGEST_TOKEN (constant-time),
// team from DIGEST_ORG, never from the request. Called by a step in
// .github/workflows/weekly-digest.yml; a weekly cadence and a 7-day window mean a
// 14-day link falls into exactly one run.
//
// ?dry=1 lists who would be emailed, sending and recording nothing. The response
// carries PM addresses, so the workflow prints only the counts (public repo logs).
import { timingSafeEqual } from "node:crypto";
import { ORGS } from "@/lib/authz";
import {
  listDueCloseoutReminders,
  claimCloseoutReminders,
  releaseCloseoutReminders,
} from "@/lib/db";
import { emailConfigured, sendUploadInvites } from "@/lib/email";

function bearerMatches(header: string | null, token: string): boolean {
  const a = Buffer.from(header || "");
  const b = Buffer.from(`Bearer ${token}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

function baseUrl(req: Request): string {
  const explicit = process.env.NEXT_PUBLIC_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  return new URL(req.url).origin;
}

async function run(req: Request): Promise<Response> {
  const token = process.env.DIGEST_TOKEN;
  if (!token) {
    return Response.json({ error: "Reminders are not configured (DIGEST_TOKEN unset)." }, { status: 503 });
  }
  if (!bearerMatches(req.headers.get("authorization"), token)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const org = (process.env.DIGEST_ORG ?? "spark").trim();
  if (!ORGS.includes(org as never)) {
    return Response.json({ error: `DIGEST_ORG is "${org}", which is not a known team.` }, { status: 503 });
  }

  const base = baseUrl(req);
  const shape = (r: { projectTitle: string; to: string; term: string | null; expiresAt: string }) => ({
    project: r.projectTitle,
    to: r.to,
    term: r.term,
    expiresAt: r.expiresAt,
  });

  if (new URL(req.url).searchParams.get("dry") === "1") {
    const due = await listDueCloseoutReminders(org);
    return Response.json({ dry: true, count: due.length, reminders: due.map(shape) });
  }

  // Checked before claiming: a claim with no way to send would mark every PM as
  // reminded and silently skip them for good.
  if (!emailConfigured()) {
    return Response.json({ error: "Email is not configured (RESEND_API_KEY unset)." }, { status: 503 });
  }

  // Claim first (at-most-once even if two runs overlap), then send, then hand
  // back whatever failed so next week's run tries again.
  const claimed = await claimCloseoutReminders(org);
  const sends = await sendUploadInvites(
    claimed.map((r) => ({
      to: r.to,
      url: `${base}/contribute/${r.token}`,
      projectTitle: r.projectTitle,
      expiresAt: r.expiresAt,
      kind: "closeout" as const,
      term: r.term,
      reminder: true,
    }))
  );
  const failed = claimed.filter((_, i) => !sends[i].sent);
  try {
    await releaseCloseoutReminders(failed.map((r) => r.token));
  } catch (e) {
    // Not fatal: those rows just won't be retried. The mail that did go out is out.
    console.error("closeout reminders: release failed", e instanceof Error ? e.message : e);
  }

  return Response.json(
    {
      sent: claimed.length - failed.length,
      failed: failed.length,
      errors: [...new Set(sends.filter((s) => !s.sent).map((s) => s.error ?? "send failed"))],
    },
    { status: failed.length ? 502 : 200 }
  );
}

export const POST = run;
export const GET = run;
