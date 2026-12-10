// Optional email delivery for the screenshot-upload magic link. The app's real
// delivery path is copy-the-link; this is the nicer auto-send that turns on once
// RESEND_API_KEY is set. From-address is env-driven so you can ship against
// Resend's onboarding@resend.dev (testing → your own inbox only) and later point
// EMAIL_FROM at a verified domain (e.g. no-reply@buspark.io) with no code change.
//
// A verified domain is necessary but NOT sufficient: Resend's sandbox sender only
// delivers to the Resend account owner, so an unset EMAIL_FROM means every PM
// invite fails no matter how the domain is configured. And verification only proves
// Resend may send as the domain — it says nothing about whether a given message
// actually landed. Always confirm with a real send to an inbox you can open.
import "server-only";
import { Resend } from "resend";
import { errorText } from "./errorText";

const FROM = process.env.EMAIL_FROM || "onboarding@resend.dev";

// Reply-to is a plain header, so it needs no DNS records of its own — the sending
// domain is the only thing that has to be verified. That's what makes it useful
// here: mail leaves from the verified no-reply@buspark.io, but a PM who just hits
// Reply reaches a real monitored inbox instead of a black hole.
export const REPLY_TO = process.env.EMAIL_REPLY_TO || "buspark@bu.edu";

export function emailConfigured(): boolean {
  return !!process.env.RESEND_API_KEY;
}

/**
 * Best-effort send. Returns { sent: false } (never throws) when Resend isn't
 * configured or the send fails, so the caller always falls back to copy-link.
 */
export type Invite = {
  to: string;
  url: string;
  projectTitle: string;
  expiresAt: string;
  // End-of-semester close-out: a different message, same send machinery.
  kind?: "screenshots" | "closeout";
  term?: string | null;
  note?: string | null; // a sign-off "send back" note, shown in the email
  reminder?: boolean; // close-out only: the "link expires soon" nudge, same link
  sentBack?: boolean; // screenshots only: an admin sent them back (the note is optional there)
};

function closeoutReminderEmail({ to, url, projectTitle, term }: Invite, expires: string) {
  const t = term ? ` (${escapeHtml(term)})` : "";
  return {
    from: FROM,
    replyTo: REPLY_TO,
    to,
    subject: `Reminder: close out "${projectTitle}" by ${expires} — BU Spark!`,
    html: `
        <div style="font-family:system-ui,sans-serif;font-size:15px;color:#16191c;line-height:1.5">
          <p>Hi,</p>
          <p>A friendly reminder: the semester close-out for
             <strong>${escapeHtml(projectTitle)}</strong>${t} hasn't been sent for sign-off yet,
             and the link expires on <strong>${expires}</strong>. Any draft you saved is still there.</p>
          <p><a href="${url}" style="display:inline-block;background:#0fa392;color:#fff;
             text-decoration:none;padding:11px 20px;border-radius:7px;font-weight:600">
             Finish the close-out →</a></p>
          <p style="color:#6a6f74;font-size:13px">Or paste this link into your browser:<br>
             <a href="${url}">${url}</a></p>
          <p style="color:#9a9a9a;font-size:12.5px">Already handed this off, or need more time?
             Just reply to this email.</p>
        </div>`,
  };
}

function closeoutEmail({ to, url, projectTitle, term, note }: Invite, expires: string) {
  const sentBack = !!note;
  const t = term ? ` (${escapeHtml(term)})` : "";
  return {
    from: FROM,
    replyTo: REPLY_TO,
    to,
    subject: sentBack
      ? `Changes requested: close-out for "${projectTitle}" — BU Spark!`
      : `Close out "${projectTitle}" for the semester — BU Spark!`,
    html: `
        <div style="font-family:system-ui,sans-serif;font-size:15px;color:#16191c;line-height:1.5">
          <p>Hi,</p>
          ${
            sentBack
              ? `<p>Your program lead looked at the semester close-out for
                 <strong>${escapeHtml(projectTitle)}</strong>${t} and asked for a few changes:</p>
                 <blockquote style="margin:0 0 14px;padding:10px 14px;background:#fdf3dd;border-left:3px solid #9a6a00;color:#5a4300">
                   ${escapeHtml(note ?? "")}</blockquote>`
              : `<p>The semester is wrapping up. Please check the details for
                 <strong>${escapeHtml(projectTitle)}</strong>${t} — the description, links, tech,
                 team and screenshots — and send them to your program lead for sign-off.</p>
                 <p>Everything is pre-filled from what we have. It takes about ten minutes, and
                 you can save a draft and come back.</p>`
          }
          <p><a href="${url}" style="display:inline-block;background:#0fa392;color:#fff;
             text-decoration:none;padding:11px 20px;border-radius:7px;font-weight:600">
             ${sentBack ? "Update the close-out →" : "Open the close-out form →"}</a></p>
          <p style="color:#6a6f74;font-size:13px">Or paste this link into your browser:<br>
             <a href="${url}">${url}</a></p>
          <p style="color:#9a9a9a;font-size:12.5px">This link is for this project only and
             expires on ${expires}. Nothing changes on the project until your program lead
             signs off. No login required.</p>
        </div>`,
  };
}

function inviteEmail(invite: Invite) {
  const { to, url, projectTitle, expiresAt } = invite;
  // The real date, not "14 days": a re-send reuses the link's original expiry.
  const expires = new Date(expiresAt).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "America/New_York",
  });
  if (invite.kind === "closeout") {
    return invite.reminder ? closeoutReminderEmail(invite, expires) : closeoutEmail(invite, expires);
  }
  if (invite.sentBack) return screenshotsSentBackEmail(invite, expires);
  return {
    from: FROM,
    replyTo: REPLY_TO,
    to,
    subject: `Add screenshots for "${projectTitle}" — BU Spark!`,
    html: `
        <div style="font-family:system-ui,sans-serif;font-size:15px;color:#16191c;line-height:1.5">
          <p>Hi,</p>
          <p>You've been asked to add up to 4 screenshots for the BU Spark! project
             <strong>${escapeHtml(projectTitle)}</strong>.</p>
          <p><a href="${url}" style="display:inline-block;background:#0fa392;color:#fff;
             text-decoration:none;padding:11px 20px;border-radius:7px;font-weight:600">
             Upload screenshots →</a></p>
          <p style="color:#6a6f74;font-size:13px">Or paste this link into your browser:<br>
             <a href="${url}">${url}</a></p>
          <p style="color:#9a9a9a;font-size:12.5px">This link is for this project only and
             expires on ${expires}. You can forward it to a teammate. No login required.</p>
        </div>`,
  };
}

function screenshotsSentBackEmail({ to, url, projectTitle, note }: Invite, expires: string) {
  return {
    from: FROM,
    replyTo: REPLY_TO,
    to,
    subject: `Changes requested: screenshots for "${projectTitle}" — BU Spark!`,
    html: `
        <div style="font-family:system-ui,sans-serif;font-size:15px;color:#16191c;line-height:1.5">
          <p>Hi,</p>
          <p>BU Spark! looked at the screenshots you sent for
             <strong>${escapeHtml(projectTitle)}</strong> and sent them back for changes${note ? ":" : "."}</p>
          ${
            note
              ? `<blockquote style="margin:0 0 14px;padding:10px 14px;background:#fdf3dd;border-left:3px solid #9a6a00;color:#5a4300">
                   ${escapeHtml(note)}</blockquote>`
              : ""
          }
          <p>Your screenshots are still there. Change them on the same link and send them again.</p>
          <p><a href="${url}" style="display:inline-block;background:#0fa392;color:#fff;
             text-decoration:none;padding:11px 20px;border-radius:7px;font-weight:600">
             Update the screenshots →</a></p>
          <p style="color:#6a6f74;font-size:13px">Or paste this link into your browser:<br>
             <a href="${url}">${url}</a></p>
          <p style="color:#9a9a9a;font-size:12.5px">This link expires on ${expires}. No login required.</p>
        </div>`,
  };
}

/** A wrap-up hand-off: "waiting for you" to the program lead, "approved" to the PM,
 *  "lead" to someone just made the program lead by Change program lead. */
export type WrapUpNotice = {
  kind: "submitted" | "approved" | "lead";
  to: string;
  url: string;
  projectTitle: string;
  term?: string | null;
  /** approved only: signed-in BU users can already open the project page. */
  visible?: boolean;
  /** lead only: who made the change, and whose wrap-up is waiting. */
  by?: string | null;
  pm?: string | null;
};

function wrapUpNoticeEmail({ kind, to, url, projectTitle, term, visible, by, pm }: WrapUpNotice) {
  const name = `<strong>${escapeHtml(projectTitle)}</strong>${term ? ` (${escapeHtml(term)})` : ""}`;
  const submitted = kind !== "approved";
  return {
    from: FROM,
    replyTo: REPLY_TO,
    to,
    subject: kind === "lead"
      ? `You're now the program lead for "${projectTitle}" — BU Spark!`
      : submitted
      ? `Wrap-up waiting for your sign-off: "${projectTitle}" — BU Spark!`
      : `Your wrap-up for "${projectTitle}" was approved — BU Spark!`,
    html: `
        <div style="font-family:system-ui,sans-serif;font-size:15px;color:#16191c;line-height:1.5">
          <p>Hi,</p>
          ${
            kind === "lead"
              ? `<p>${by ? escapeHtml(by) : "A BU Spark! admin"} made you the program lead for ${name}.
                 Its wrap-up${pm ? ` from ${escapeHtml(pm)}` : ""} is waiting for your sign-off.</p>`
              : submitted
              ? `<p>The semester wrap-up for ${name} was sent to you for sign-off.
                 Check it, then approve it or send it back with a note.</p>`
              : `<p>Your program lead approved the semester wrap-up for ${name}.
                 Thank you, there is nothing more you need to do.</p>`
          }
          <p><a href="${url}" style="display:inline-block;background:#0fa392;color:#fff;
             text-decoration:none;padding:11px 20px;border-radius:7px;font-weight:600">
             ${submitted ? "Review the wrap-up →" : "See the project page →"}</a></p>
          <p style="color:#6a6f74;font-size:13px">Or paste this link into your browser:<br>
             <a href="${url}">${url}</a></p>
          ${
            !submitted && !visible
              ? `<p style="color:#9a9a9a;font-size:12.5px">The page opens once BU Spark! adds the
                 project to the BU Spark! project gallery.</p>`
              : ""
          }
        </div>`,
  };
}

/** To the person who suggested an edit: accepted (what changed, what was kept) or
 *  declined (with the reviewer's note). `url` only when the public page opens. */
export type SuggestionVerdict = {
  to: string;
  projectTitle: string;
  verdict: "accepted" | "rejected";
  changed?: string[];
  kept?: string[];
  note?: string | null;
  reviewer?: string | null;
  url?: string | null;
};

const andList = (xs: string[]) => {
  const b = xs.map((x) => `<strong>${escapeHtml(x)}</strong>`);
  return b.length < 2 ? b.join("") : `${b.slice(0, -1).join(", ")} and ${b[b.length - 1]}`;
};

function suggestionVerdictEmail({ to, projectTitle, verdict, changed = [], kept = [], note, reviewer, url }: SuggestionVerdict) {
  const t = `<strong>${escapeHtml(projectTitle)}</strong>`;
  const body = verdict === "accepted"
    ? `<p>Thanks for the correction to ${t}.${changed.length ? ` We changed ${andList(changed)}.` : ""}${
        kept.length ? ` We kept ${andList(kept)} as ${kept.length === 1 ? "it was" : "they were"}.` : ""}</p>`
    : `<p>Thanks for taking the time. We didn't make this change to ${t}.</p>${
        note
          ? `<blockquote style="margin:0 0 12px;padding-left:12px;border-left:3px solid #d0d4d8">&ldquo;${escapeHtml(note)}&rdquo;${
              reviewer ? ` (${escapeHtml(reviewer)})` : ""}</blockquote>`
          : ""
      }<p>Reply to this email if we have it wrong.</p>`;
  return {
    from: FROM,
    replyTo: REPLY_TO,
    to,
    subject: verdict === "accepted"
      ? `Your correction to "${projectTitle}" was accepted — BU Spark!`
      : `About your correction to "${projectTitle}" — BU Spark!`,
    html: `
        <div style="font-family:system-ui,sans-serif;font-size:15px;color:#16191c;line-height:1.5">
          <p>Hi,</p>
          ${body}
          ${url ? `<p><a href="${url}" style="display:inline-block;background:#0fa392;color:#fff;
             text-decoration:none;padding:11px 20px;border-radius:7px;font-weight:600">See the project page →</a></p>` : ""}
        </div>`,
  };
}

/** Best-effort, never throws. */
export async function sendSuggestionVerdict(n: SuggestionVerdict): Promise<{ sent: boolean; error?: string }> {
  return (await sendBatches([suggestionVerdictEmail(n)]))[0];
}

/** Best-effort, never throws: { sent: false } when email is off or the send fails. */
export async function sendWrapUpNotice(n: WrapUpNotice): Promise<{ sent: boolean; error?: string }> {
  return (await sendBatches([wrapUpNoticeEmail(n)]))[0];
}

/**
 * Best-effort send. Returns { sent: false } (never throws) when Resend isn't
 * configured or the send fails, so the caller always falls back to copy-link.
 */
export async function sendUploadInvite(
  to: string,
  url: string,
  projectTitle: string,
  expiresAt: string
): Promise<{ sent: boolean; error?: string }> {
  return (await sendUploadInvites([{ to, url, projectTitle, expiresAt }]))[0];
}

// Resend's batch endpoint takes up to 100 messages per call.
const BATCH = 100;

/**
 * Send many invites, one Resend call per 100. One call per message is what broke
 * bulk outreach on 2026-11-05: a Worker request may make only 50 outbound
 * fetches, so message 51 onward failed while the key itself was fine. Results
 * line up with `invites` by index. A batch fails or succeeds as a whole, so a
 * rejected address fails the other messages in its chunk too, with the reason.
 */
export async function sendUploadInvites(
  invites: Invite[]
): Promise<{ sent: boolean; error?: string }[]> {
  return sendBatches(invites.map(inviteEmail));
}

type Message = { from: string; replyTo: string; to: string; subject: string; html: string };

async function sendBatches(messages: Message[]): Promise<{ sent: boolean; error?: string }[]> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return messages.map(() => ({ sent: false }));
  const resend = new Resend(apiKey);
  const out: { sent: boolean; error?: string }[] = [];
  for (let i = 0; i < messages.length; i += BATCH) {
    const chunk = messages.slice(i, i + BATCH);
    let error: string | undefined;
    try {
      // Resend returns an OBJECT error ({ name, message, statusCode }); String()
      // of it is "[object Object]", which hid the real reason once already.
      const r = await resend.batch.send(chunk);
      if (r.error) error = errorText(r.error);
    } catch (e) {
      error = e instanceof Error ? e.message : "send failed";
    }
    for (const _ of chunk) out.push(error ? { sent: false, error } : { sent: true });
  }
  return out;
}

/**
 * Record each delivered invite, AFTER the mail has gone. A record that fails to
 * save must not turn into a 500: the mail is already out, and an error with no
 * per-row result makes the admin retry and email the same people again. So a
 * failed mark stays `sent: true` with `recordFailed` and a reason.
 */
export async function recordSends<T extends { id: string; title: string; to: string; token: string }>(
  queued: T[],
  sends: { sent: boolean; error?: string }[],
  mark: (token: string, to: string) => Promise<unknown>
): Promise<{ id: string; title: string; to: string; sent: boolean; reason?: string; recordFailed?: boolean }[]> {
  const out = [];
  for (const [i, q] of queued.entries()) {
    const r = sends[i];
    const row = { id: q.id, title: q.title, to: q.to, sent: r.sent, reason: r.sent ? undefined : r.error || "send failed" };
    if (r.sent) {
      try {
        await mark(q.token, q.to);
      } catch (e) {
        // Raw DB text stays server-side; the client only needs to know not to resend.
        console.error("upload invite sent but not recorded", { projectId: q.id, tokenTail: q.token.slice(-6), err: errorText(e) });
        out.push({ ...row, recordFailed: true, reason: "sent, but the send record failed to save — do not resend" });
        continue;
      }
    }
    out.push(row);
  }
  return out;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
