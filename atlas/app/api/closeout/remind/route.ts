// POST { token } — Remind on a Home "Waiting" row: re-send the PM their wrap-up link
// with the reminder email (the same one the weekly reminder run sends). Once per 24
// hours per PM: the claim on reminded_at is taken before sending and handed back if
// the send fails. Admins of the wrap-up's team only.
import { requireAdmin } from "@/lib/actor";
import { canEdit } from "@/lib/authz";
import { emailConfigured, sendUploadInvites } from "@/lib/email";
import { remindTarget, claimRemind, releaseRemind } from "@/lib/queries/home";
import { remindAfter } from "@/lib/home";

function baseUrl(req: Request): string {
  const explicit = process.env.NEXT_PUBLIC_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  return new URL(req.url).origin;
}

const fail = (status: number, error: string, extra?: object) => Response.json({ error, ...extra }, { status });

export async function POST(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  let token: unknown;
  try {
    token = (await req.json())?.token;
  } catch {
    return fail(400, "Invalid body");
  }
  if (typeof token !== "string" || !token) return fail(400, "No wrap-up given");

  const t = await remindTarget(token);
  // Same answer for "no such token" and "another team's": don't confirm it exists.
  if (!t || t.kind !== "closeout" || !canEdit(g.actor, t.org ?? "")) return fail(404, "No such wrap-up");
  if (t.status !== "open") return fail(409, "This wrap-up is no longer with the PM. Reload Home.");
  if (new Date(t.expires_at).getTime() <= Date.now()) return fail(409, "The link has expired. Use Resend to send a new one.");
  if (!t.to) return fail(409, "There is no email on file for this PM. Add it on the Wrap-ups board.");
  const url = `${baseUrl(req)}/contribute/${t.token}`;
  const after = t.pm_reminded_at ? remindAfter(new Date(t.pm_reminded_at).toISOString()) : null;
  if (after) return fail(429, "This PM was reminded in the last 24 hours.", { remindAfter: after });

  // Nothing claimed when nothing can be sent: the admin gets the link to send by hand.
  if (!emailConfigured()) return Response.json({ emailed: false, url, to: t.to });

  const claim = await claimRemind(t.token, t.to);
  if (!claim) return fail(429, "This PM was reminded in the last 24 hours.");

  const [sent] = await sendUploadInvites([
    {
      to: t.to, url, projectTitle: t.title, expiresAt: new Date(t.expires_at).toISOString(),
      kind: "closeout", term: t.term, reminder: true,
    },
  ]);
  if (!sent.sent) {
    try {
      await releaseRemind(t.token, claim.prev, claim.raw);
    } catch (e) {
      console.error("remind: release failed", e instanceof Error ? e.message : e);
    }
    return Response.json({ emailed: false, url, to: t.to, error: sent.error || "The email didn't send." }, { status: 502 });
  }
  return Response.json({ emailed: true, to: t.to, at: claim.at, remindAfter: remindAfter(claim.at) });
}
