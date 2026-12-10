// Every email Atlas sends (design: emails.html). To the PM: wrap-up invitation,
// reminder, receipt, sent back, signed off, screenshot request, screenshots sent
// back. To the lead: wrap-up waiting, you're now the program lead. To a suggester:
// accepted, declined. All best-effort: a send never blocks the action it reports
// on, and callers say in their response whether it went out. The app's real
// delivery path is copy-the-link; this is the auto-send that turns on once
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

// ── Templates ────────────────────────────────────────────────────────────────
// Every email is the same 420px card (design: emails.html): logo bar, a heading,
// "Hi {name},", a few short paragraphs, ONE button, an optional grey footnote, and
// a footer line. Plain on purpose: the app's words, no marketing. Names, titles and
// notes are user text, so everything interpolated goes through escapeHtml.
//
// Names are optional everywhere: a caller that only has an email gets "Hi," and
// "your program lead" rather than an address in the greeting.

const TZ = "America/New_York";
const FONT = "'IBM Plex Sans',Helvetica,Arial,sans-serif";
const HEAD_FONT = "'Space Grotesk',Helvetica,Arial,sans-serif";

/** "Sat 12 December" (body) or "Sat 12 Dec" (subject), in Boston time. */
export function dueLabel(iso: string, month: "long" | "short" = "long"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month, timeZone: TZ });
}

/** "BU Sustainability: Bike Counts" → "Bike Counts" (subjects and headings use the short name). */
export function shortName(title: string): string {
  const i = title.indexOf(": ");
  const rest = i >= 0 ? title.slice(i + 2).trim() : "";
  return rest || title.trim();
}

/** Whole days from now until `iso`, rounded up; 0 or less means today or past. */
export function daysUntil(iso: string, now = Date.now()): number {
  return Math.ceil((new Date(iso).getTime() - now) / 86_400_000);
}

function origin(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

const host = (url: string) => (origin(url) ?? "").replace(/^https?:\/\//, "");

/** Plain-text join for 1–n names: "A", "A and B", "A, B and C". */
function joinWords(xs: string[]): string {
  return xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}

const b = (s: string) => `<strong>${escapeHtml(s)}</strong>`;
const p = (html: string) => `<p style="margin:0 0 12px">${html}</p>`;
const quote = (text: string, tone: "amber" | "grey" = "amber") =>
  `<p style="margin:0 0 14px;padding:12px 14px;background:${tone === "amber" ? "#fbf1d9" : "#eef1ee"};border-radius:6px">${text}</p>`;

function card(o: {
  url: string;
  heading: string;
  hi?: string | null;
  body: string;
  button?: { label: string; url: string };
  foot?: string;
}): string {
  const base = origin(o.url);
  // The real logo (public/spark-logo.png) when the link gives us an absolute origin;
  // the text tile from the mockup otherwise, so a relative URL never renders a broken image.
  const logo = base
    ? `<img src="${base}/spark-logo.png" width="32" height="32" alt="BU Spark!" style="display:block;border:0;border-radius:7px">`
    : `<span style="padding:6px 8px;background:#063e37;border-radius:7px;font:700 12px ${HEAD_FONT};letter-spacing:.05em;color:#fff">SPARK!</span>`;
  const button = o.button
    ? `<a href="${escapeHtml(o.button.url)}" style="display:block;text-align:center;padding:13px 16px;border-radius:6px;background:#0fb6a0;color:#063e37;font-weight:600;text-decoration:none">${escapeHtml(o.button.label)}</a>`
    : "";
  const foot = o.foot ? `<p style="margin:14px 0 0;font-size:13px;color:#677470">${o.foot}</p>` : "";
  return `<div style="background:#fbfaf7;padding:16px 0">
<div style="max-width:420px;margin:0 auto;background:#fff;border:1px solid #e3e7e3;border-radius:8px;overflow:hidden;font:15px/1.55 ${FONT};color:#10201d">
<div style="padding:16px 24px;border-bottom:1px solid #eef1ee">${logo}</div>
<div style="padding:20px 24px">
<div style="font:600 19px/1.25 ${HEAD_FONT};margin-bottom:14px">${escapeHtml(o.heading)}</div>
${p(o.hi ? `Hi ${escapeHtml(o.hi)},` : "Hi,")}
${o.body}
${button}
${foot}
</div>
<div style="padding:14px 24px;border-top:1px solid #eef1ee;font-size:12px;color:#677470">BU Spark! · Boston University${base ? ` · ${escapeHtml(host(o.url))}` : ""}</div>
</div>
</div>`;
}

function message(to: string, subject: string, html: string, replyTo: string = REPLY_TO): Message {
  return { from: FROM, replyTo, to, subject, html };
}

/** Where a PM can always get back in, whatever happened to their link. */
const wrapUpHome = (url: string) => {
  const o = origin(url);
  return o ? `${o}/wrap-up` : "/wrap-up";
};

/**
 * Best-effort send. Returns { sent: false } (never throws) when Resend isn't
 * configured or the send fails, so the caller always falls back to copy-link.
 */
export type Invite = {
  to: string;
  url: string;
  projectTitle: string;
  /** The link's expiry, which is the wrap-up's due date. */
  expiresAt: string;
  // End-of-semester wrap-up: a different message, same send machinery.
  kind?: "screenshots" | "closeout";
  term?: string | null;
  note?: string | null; // a "send back" note, shown in the email
  reminder?: boolean; // wrap-up only: the "due soon" nudge, same link
  sentBack?: boolean; // screenshots only: an admin sent them back (the note is optional there)
  /** The recipient's name for "Hi {name},". */
  toName?: string | null;
  /** Who sent it back, or who asked for screenshots. */
  fromName?: string | null;
  /** Wrap-up invitation / reminder: the program lead who signs it off. */
  leadName?: string | null;
  /** Reminder only: replies go to the lead instead of the shared inbox. */
  leadEmail?: string | null;
};

function wrapUpInvitation(i: Invite): Message {
  const short = shortName(i.projectTitle);
  const term = i.term ? ` for ${escapeHtml(i.term)}` : "";
  const due = dueLabel(i.expiresAt);
  const lead = i.leadName ? `Your program lead is ${b(i.leadName)}. They sign it off. ` : "";
  return message(
    i.to,
    `Wrap up ${short} by ${dueLabel(i.expiresAt, "short")}`,
    card({
      url: i.url,
      heading: `Wrap up ${short} by ${dueLabel(i.expiresAt, "short")}`,
      hi: i.toName,
      body:
        p(`It's time to wrap up ${b(i.projectTitle)}${term}: a summary, links, tech, screenshots and your team. It takes about ten minutes and saves as you go.`) +
        p(`${lead}It is due <strong>${due}</strong>.`),
      button: { label: "Start your wrap-up", url: i.url },
      foot: `Or go to ${escapeHtml(wrapUpHome(i.url).replace(/^https?:\/\//, ""))} any time and sign in with BU. That link never expires.`,
    })
  );
}

function wrapUpReminder(i: Invite): Message {
  const short = shortName(i.projectTitle);
  const n = daysUntil(i.expiresAt);
  const when = n <= 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`;
  const replyTo = i.leadEmail?.trim() || REPLY_TO;
  return message(
    i.to,
    `Reminder: ${short} wrap-up is due ${when}`,
    card({
      url: i.url,
      heading: `Reminder: ${short} wrap-up is due ${when}`,
      hi: i.toName,
      body: p(
        `Your wrap-up for ${b(i.projectTitle)} is still with you. It is due <strong>${dueLabel(i.expiresAt)}</strong>. What you've typed so far is saved.`
      ),
      button: { label: "Continue your wrap-up", url: i.url },
      foot:
        i.leadEmail && i.leadName
          ? `Questions? Reply to this email; it goes to ${escapeHtml(i.leadName)}.`
          : "Questions? Reply to this email.",
    }),
    replyTo
  );
}

function wrapUpSentBack(i: Invite): Message {
  const short = shortName(i.projectTitle);
  const who = i.fromName?.trim() || "Your program lead";
  return message(
    i.to,
    `${who} sent back your ${short} wrap-up`,
    card({
      url: i.url,
      heading: `${who} sent back your ${short} wrap-up`,
      hi: i.toName,
      body:
        p(`${escapeHtml(who)} looked at ${b(i.projectTitle)} and asked for a change:`) +
        quote(`"${escapeHtml(i.note ?? "")}"`),
      button: { label: "See note and fix", url: i.url },
      foot: `Everything else is as you left it. Still due ${dueLabel(i.expiresAt)}.`,
    })
  );
}

function screenshotRequest(i: Invite): Message {
  const short = shortName(i.projectTitle);
  const term = i.term ? ` (${escapeHtml(i.term)})` : "";
  const asked = i.fromName ? `Asked by ${escapeHtml(i.fromName)}. ` : "";
  return message(
    i.to,
    `Can you add screenshots of ${short}?`,
    card({
      url: i.url,
      heading: `Can you add screenshots of ${short}?`,
      hi: i.toName,
      body: p(
        `The BU Spark! project gallery has no pictures of ${b(i.projectTitle)}${term}. Could you add up to 4? It takes two minutes. Nothing else is needed.`
      ),
      button: { label: "Add screenshots", url: i.url },
      foot: `${asked}If this link stops working, sign in at ${escapeHtml(wrapUpHome(i.url).replace(/^https?:\/\//, ""))}.`,
    })
  );
}

function screenshotsSentBack(i: Invite): Message {
  const short = shortName(i.projectTitle);
  const who = i.fromName?.trim() || "BU Spark!";
  const note = i.note?.trim();
  return message(
    i.to,
    `${who} sent back your ${short} screenshots`,
    card({
      url: i.url,
      heading: `${who} sent back your ${short} screenshots`,
      hi: i.toName,
      body:
        p(`Thanks for the screenshots of ${b(i.projectTitle)}. ${escapeHtml(who)} asked for a change${note ? ":" : "."}`) +
        (note ? quote(`"${escapeHtml(note)}"`) : p("Your screenshots are still there. Change them and send them again.")),
      button: { label: "See note and fix", url: i.url },
    })
  );
}

function inviteEmail(i: Invite): Message {
  if (i.kind === "closeout") {
    if (i.reminder) return wrapUpReminder(i);
    return i.note ? wrapUpSentBack(i) : wrapUpInvitation(i);
  }
  return i.sentBack ? screenshotsSentBack(i) : screenshotRequest(i);
}

/**
 * A wrap-up hand-off:
 * - submitted   → the lead: "Wrap-up from {PM} for {project} is waiting for you"
 * - receipt     → the PM, on submit: "Sent to {lead}: {project} wrap-up"
 * - approved    → the PM: "Signed off: {project} wrap-up"
 * - leadChanged → the new lead: "You're now the program lead for {project}"
 */
export type WrapUpNotice = {
  kind: "submitted" | "receipt" | "approved" | "leadChanged";
  to: string;
  url: string;
  projectTitle: string;
  term?: string | null;
  /** "Hi {name},". */
  toName?: string | null;
  /** submitted: the PM. approved: the lead who signed off. leadChanged: who made the change. */
  fromName?: string | null;
  /** receipt: the lead it went to. leadChanged: unused. */
  leadName?: string | null;
  /** receipt only: whether the lead's "waiting for you" email went out. */
  leadEmailed?: boolean;
  /** submitted only: "4 fields change, 2 contributors added, 3 screenshots. No required fixes, 1 heads-up." */
  summary?: string | null;
  /** approved only: fields the lead corrected before signing off. */
  corrected?: string[];
  /** leadChanged only: the PM whose wrap-up it is. */
  pmName?: string | null;
  /** leadChanged only: true when the wrap-up is already waiting for sign-off. */
  waiting?: boolean;
};

function wrapUpNoticeEmail(n: WrapUpNotice): Message {
  const short = shortName(n.projectTitle);
  const term = n.term ? ` (${escapeHtml(n.term)})` : "";
  switch (n.kind) {
    case "submitted": {
      const from = n.fromName ? ` from ${n.fromName}` : "";
      return message(
        n.to,
        `Wrap-up${from} for ${n.projectTitle} is waiting for you`,
        card({
          url: n.url,
          heading: `Wrap-up${from} for ${n.projectTitle} is waiting for you`,
          hi: n.toName,
          body: n.summary ? p(escapeHtml(n.summary)) : p(`The ${escapeHtml(n.term ?? "semester")} wrap-up for ${b(n.projectTitle)} is ready for your sign-off.`),
          button: { label: "Review wrap-up", url: n.url },
          foot: "It is also in Needs you on your Home. Approving never makes a project public.",
        })
      );
    }
    case "receipt": {
      const lead = n.leadName?.trim() || "your program lead";
      return message(
        n.to,
        `Sent to ${lead}: ${short} wrap-up`,
        card({
          url: n.url,
          heading: `Sent to ${lead}: ${short} wrap-up`,
          hi: n.toName,
          body:
            p(
              `Your wrap-up for ${b(n.projectTitle)} is now with ${escapeHtml(lead)}.${n.leadEmailed ? " They have been emailed." : ""} You'll hear from us when they sign it off or send it back.`
            ) +
            p(`Spotted a mistake? You can pull it back to edit until ${n.leadName?.trim() ? "they approve" : "your program lead approves"}.`),
          button: { label: "View what you sent", url: n.url },
        })
      );
    }
    case "approved": {
      const who = n.fromName?.trim() || "Your program lead";
      const fixed = (n.corrected ?? []).filter(Boolean);
      return message(
        n.to,
        `Signed off: ${short} wrap-up`,
        card({
          url: n.url,
          heading: `Signed off: ${short} wrap-up`,
          hi: n.toName,
          body:
            p(`${escapeHtml(who)} signed off your wrap-up for ${b(n.projectTitle)}${term}. Thank you. There is nothing more to do.`) +
            p("BU Spark! staff decide when it appears in the BU Spark! project gallery. Signing off does not make it public."),
          button: { label: "View your wrap-up", url: n.url },
          foot: fixed.length
            ? `${escapeHtml(who)} corrected ${fixed.length} field${fixed.length === 1 ? "" : "s"} before signing off: ${escapeHtml(joinWords(fixed))}.`
            : undefined,
        })
      );
    }
    case "leadChanged": {
      const by = n.fromName?.trim() || "BU Spark!";
      const from = n.pmName ? ` from ${escapeHtml(n.pmName)}` : "";
      return message(
        n.to,
        `You're now the program lead for ${n.projectTitle}`,
        card({
          url: n.url,
          heading: `You're now the program lead for ${n.projectTitle}`,
          hi: n.toName,
          body: p(
            `${escapeHtml(by)} made you the program lead for ${b(n.projectTitle)}${term}. ` +
              (n.waiting
                ? `Its wrap-up${from} is waiting for your sign-off.`
                : `Its wrap-up is still with ${n.pmName ? escapeHtml(n.pmName) : "the PM"}. We'll email you when it is sent to you.`)
          ),
          button: { label: n.waiting ? "Review wrap-up" : "Open wrap-up", url: n.url },
        })
      );
    }
  }
}

/** Best-effort, never throws: { sent: false } when email is off or the send fails. */
export async function sendWrapUpNotice(n: WrapUpNotice): Promise<{ sent: boolean; error?: string }> {
  return (await sendBatches([wrapUpNoticeEmail(n)]))[0];
}

/** To the BU person who suggested a correction, once an admin decides on it. */
export type SuggestionNotice = {
  verdict: "accepted" | "rejected";
  to: string;
  /** accepted: the public project page. */
  url: string;
  projectTitle: string;
  toName?: string | null;
  /** accepted: labels of the fields that were written ("Live site or demo", "Tech"). */
  changed?: string[];
  /** accepted: labels of proposed fields left as they were. */
  kept?: string[];
  /** rejected: the reviewer's note, quoted. */
  note?: string | null;
  /** rejected: who declined it, shown after the note. */
  fromName?: string | null;
};

function suggestionEmail(n: SuggestionNotice): Message {
  if (n.verdict === "accepted") {
    const changed = (n.changed ?? []).filter(Boolean);
    const kept = (n.kept ?? []).filter(Boolean);
    const did = changed.length
      ? `We changed ${joinHtml(changed)}.`
      : "We noted it; nothing on the page needed to change.";
    const keptLine = kept.length
      ? ` We kept the ${escapeHtml(joinWords(kept))} as ${kept.length === 1 ? "it was" : "they were"}.`
      : "";
    return message(
      n.to,
      `Your correction to ${n.projectTitle} was accepted`,
      card({
        url: n.url,
        heading: `Your correction to ${n.projectTitle} was accepted`,
        hi: n.toName,
        body: p(`Thanks for the correction. ${did}${keptLine}`),
        button: { label: "See the project page", url: n.url },
      })
    );
  }
  const note = n.note?.trim();
  const by = n.fromName?.trim();
  return message(
    n.to,
    `About your correction to ${n.projectTitle}`,
    card({
      url: n.url,
      heading: `About your correction to ${n.projectTitle}`,
      hi: n.toName,
      body:
        p(`Thanks for taking the time. We didn't make this change${note ? ":" : "."}`) +
        (note ? quote(`"${escapeHtml(note)}"${by ? ` (${escapeHtml(by)})` : ""}`, "grey") : ""),
      foot: "Reply to this email if we've got it wrong.",
    })
  );
}

/** "<strong>A</strong> and <strong>B</strong>". */
function joinHtml(xs: string[]): string {
  const bs = xs.map(b);
  return bs.length <= 1 ? bs.join("") : `${bs.slice(0, -1).join(", ")} and ${bs[bs.length - 1]}`;
}

/** Best-effort, never throws. */
export async function sendSuggestionNotice(n: SuggestionNotice): Promise<{ sent: boolean; error?: string }> {
  return (await sendBatches([suggestionEmail(n)]))[0];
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

/** The lead email's one-line summary: "4 fields change, 2 contributors added, 3 screenshots. No required fixes, 1 heads-up." */
export function wrapUpSummary(s: {
  fields: number;
  added: number;
  screenshots: number;
  required: number;
  headsUp: number;
  newProject?: boolean;
}): string {
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  const first = s.newProject
    ? `A new project, ${n(s.added, "contributor", "contributors")}, ${n(s.screenshots, "screenshot", "screenshots")}.`
    : `${n(s.fields, "field changes", "fields change")}, ${n(s.added, "contributor added", "contributors added")}, ${n(s.screenshots, "screenshot", "screenshots")}.`;
  const req = s.required ? n(s.required, "required fix", "required fixes") : "No required fixes";
  const heads = s.headsUp ? n(s.headsUp, "heads-up", "heads-ups") : "no heads-ups";
  return `${first} ${req}, ${heads}.`;
}
