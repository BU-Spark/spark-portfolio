"use client";
// The PM's wrap-up form (a kind='closeout' link): one page that saves as you go.
//
// Everything here edits a DRAFT stored on the link. The project itself changes only
// when the chosen program lead signs off. The server re-validates every save and
// submit (lib/closeout.ts): the Required / Heads-up pills come from its answer, so
// the browser never decides what is allowed. Two extra Heads-ups (summary length,
// Drive sharing) are browser hints that never block.
//
// Autosave: an edit schedules a PUT 1.2s later; saves never overlap, and a save's
// problems are applied only if nothing was typed since it left. On a 410 (link
// expired or already sent) the form stays, the draft is kept on this device, and
// "Start again" brings it back on the new link.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { clientTitle } from "@/lib/project-title";
import { wrapUpState } from "@/lib/labels";
import { driveHeadsUp, fieldRoot, fieldsWith, leadEditFlags, shortDate, summaryHeadsUp, PM_FIELDS } from "@/lib/wrap-up-pm";
import type { CloseoutClientContact, CloseoutContributor, CloseoutDraft, Problem } from "@/lib/closeout";
import { FieldPill, ResultCard, StatePill, Tag } from "@/components/ui";
import { PmLogo, PmStyles, eyebrow } from "../../wrap-up/PmChrome";
import SignOutLink from "@/components/SignOutLink";
import Shots from "./Shots";
import WrapUpSummary from "./WrapUpSummary";

const MAX_TEAM = 40; // LIMITS.contributors
const MAX_CLIENTS = 10; // LIMITS.clientContacts
const SAVE_DELAY = 1200;
const MAX_RETRY_ATTEMPTS = 4;
const MAX_RETRY_DELAY = 30_000;
const RESCUE_KEY = "wrap-up-rescue";

const blankRow = (): CloseoutContributor => ({ firstName: "", lastName: "", githubUsername: "", email: "" });
const blankClient = (): CloseoutClientContact => ({ name: "", email: "", role: "" });
const fmtTime = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; at: Date }
  | { kind: "error"; error: string }
  | { kind: "gone"; kept: boolean };

interface Rescue { token: string; title: string; draft: CloseoutDraft; at: string }

function readRescue(): Rescue | null {
  try {
    const r = JSON.parse(localStorage.getItem(RESCUE_KEY) ?? "null");
    return r && typeof r === "object" && r.draft && typeof r.draft === "object" ? (r as Rescue) : null;
  } catch {
    return null;
  }
}

// ── Field frame: label, pill, input, messages ───────────────────────────────
function Field({
  id,
  label,
  hint,
  problems,
  local,
  children,
  help,
  style,
}: {
  id: string;
  label: ReactNode;
  hint?: string;
  problems: Problem[];
  /** A browser-side Heads-up (never blocks). */
  local?: string | null;
  children: (a: { invalid: boolean; describedBy?: string }) => ReactNode;
  help?: ReactNode;
  style?: React.CSSProperties;
}) {
  const blockers = problems.filter((p) => p.severity === "blocker");
  const warnings = problems.filter((p) => p.severity === "warning");
  const pill = blockers.length ? "required" : warnings.length || local ? "heads-up" : null;
  const msgId = `${id}-msg`;
  const hasMsg = blockers.length + warnings.length > 0 || !!local || !!help;
  // The lead edited this field: outlined, as the sent-back screen asks.
  const leadChanged = warnings.some((p) => "lead" in p);
  return (
    <div className={leadChanged ? "pm-lead" : undefined} style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0, ...style }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <label htmlFor={id} style={{ fontWeight: 600 }}>
          {label}
          {hint && <span style={{ fontWeight: 400, color: "var(--ink-3)" }}> {hint}</span>}
        </label>
        {pill && <FieldPill kind={pill} />}
      </div>
      {children({ invalid: blockers.length > 0, describedBy: hasMsg ? msgId : undefined })}
      {hasMsg && (
        <div id={msgId} style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 13 }}>
          {blockers.map((p, i) => <span key={`b${i}`} style={{ color: "var(--red-ink)" }}>{p.message}</span>)}
          {warnings.map((p, i) => <span key={`w${i}`} style={{ color: "var(--amber-ink)" }}>{p.message}</span>)}
          {local && <span style={{ color: "var(--amber-ink)" }}>{local}</span>}
          {help && <span style={{ color: "var(--ink-3)" }}>{help}</span>}
        </div>
      )}
    </div>
  );
}

function Messages({ list }: { list: Problem[] }) {
  if (!list.length) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 13 }}>
      {list.map((p, i) => (
        <span key={i} style={{ color: p.severity === "blocker" ? "var(--red-ink)" : "var(--amber-ink)" }}>{p.message}</span>
      ))}
    </div>
  );
}

function SectionHead({ id, children, note, pill }: { id?: string; children: ReactNode; note?: ReactNode; pill?: "required" | "heads-up" | null }) {
  return (
    <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
      <h2 id={id} className="pm-section-h">
        {children}
        {note && <small>{note}</small>}
      </h2>
      {pill && <FieldPill kind={pill} />}
    </div>
  );
}

export default function CloseoutClient({
  token,
  projectTitle,
  fixedName,
  startName,
  term,
  initialDraft,
  initialProblems,
  initialImages,
  topicVocabulary,
  leads,
  reviewNote,
  reviewedAt,
  leadEdited = [],
  initialSubmitted,
  expiresAt,
  replyTo,
  me,
  next,
  newProject = false,
}: {
  token: string;
  /** The project's title ("Client: Project"), or "New project" for a new one. */
  projectTitle: string;
  /** An existing project: its name and client, shown read-only (the lead renames). */
  fixedName?: { name: string; client: string } | null;
  /** What "Start again" posts to /api/closeout/start. */
  startName: string;
  /** A PM-started wrap-up for a project we don't have yet: also asks for its name,
   *  client organisation and course. The lead creates it when they sign off. */
  newProject?: boolean;
  term: string;
  initialDraft: CloseoutDraft;
  initialProblems: Problem[];
  initialImages: string[];
  topicVocabulary: string[];
  leads: { name: string; email: string }[];
  reviewNote: string | null;
  reviewedAt?: string | null;
  /** Draft keys the program lead changed while reviewing, since the PM last submitted. */
  leadEdited?: string[];
  initialSubmitted: boolean;
  expiresAt: string;
  replyTo: string;
  /** The signed-in PM's short name, when signed in. */
  me?: string | null;
  /** The PM's next wrap-up that needs them, for after Submit. */
  next?: { token: string; title: string; sentBack: boolean } | null;
}) {
  const endpoint = `/api/contribute/${token}`;
  const [draft, setDraft] = useState<CloseoutDraft>(initialDraft);
  const [problems, setProblems] = useState<Problem[]>(initialProblems);
  const [images, setImages] = useState<string[]>(initialImages);
  const [techInput, setTechInput] = useState("");
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [status, setStatus] = useState<"open" | "submitted">(initialSubmitted ? "submitted" : "open");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [leadEmailed, setLeadEmailed] = useState<boolean | null>(null);
  const [reopening, setReopening] = useState(false);
  const [reopenError, setReopenError] = useState<string | null>(null);
  const [pulledBack, setPulledBack] = useState(false);
  const [uploads, setUploads] = useState(0);
  const [rescue, setRescue] = useState<Rescue | null>(null);
  const [origin, setOrigin] = useState("");

  const draftRef = useRef(draft);
  // The lead the server last confirmed, sent with every save so a lead an admin
  // picked on the Wrap-ups board isn't overwritten by this form's older copy.
  const leadBase = useRef(initialDraft.programLead);
  const [leadNotice, setLeadNotice] = useState<string | null>(null);
  const takeLead = (data: { lead?: unknown; leadChanged?: unknown }) => {
    if (typeof data.lead !== "string") return;
    leadBase.current = data.lead;
    if (data.leadChanged) {
      const lead = data.lead;
      setDraft((d) => ({ ...d, programLead: lead }));
      draftRef.current = { ...draftRef.current, programLead: lead };
      setLeadNotice(`BU Spark! staff changed your program lead to ${leads.find((l) => l.email === lead)?.name ?? "someone else"}.`);
    }
  };
  const ver = useRef(0);
  const savedVer = useRef(0);
  const retryCount = useRef(0);
  const inflight = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useRef(true); // open and not gone: autosave may run
  useEffect(() => { draftRef.current = draft; }, [draft]);
  useEffect(() => { live.current = status === "open" && save.kind !== "gone"; }, [status, save.kind]);
  useEffect(() => setOrigin(window.location.origin), []);

  const leadName = leads.find((l) => l.email === draft.programLead)?.name ?? null;
  const lead = leadName ?? "your program lead";
  const title = newProject ? clientTitle(draft.title, draft.partner) || draft.title || "Your project" : projectTitle;
  const shortTitle = newProject ? draft.title || "your project" : fixedName?.name || projectTitle;

  // ── Expired mid-edit: keep the draft on this device ──────────────────────
  const markGone = useCallback(
    (d: CloseoutDraft) => {
      let kept = false;
      try {
        localStorage.setItem(RESCUE_KEY, JSON.stringify({ token, title: startName, draft: d, at: new Date().toISOString() } satisfies Rescue));
        kept = true;
      } catch { /* private mode: the form still holds it */ }
      live.current = false;
      setSave({ kind: "gone", kept });
    },
    [token, startName]
  );

  // A rescue from an expired link for this project: offer it back (never silently,
  // a teammate may have edited the new link since).
  useEffect(() => {
    if (status !== "open") return;
    const r = readRescue();
    if (!r) return;
    const names = [startName, projectTitle, title].map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (r.token === token || names.includes((r.title ?? "").trim().toLowerCase())) setRescue(r);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Autosave ─────────────────────────────────────────────────────────────
  const saveNow = useCallback(async (manual = false): Promise<void> => {
    if (manual) retryCount.current = 0;
    if (timer.current) clearTimeout(timer.current);
    if (inflight.current) await inflight.current;
    if (!live.current || ver.current === savedVer.current) return;
    const v = ver.current;
    const body = draftRef.current;
    setSave({ kind: "saving" });
    let failed = false;
    const run = (async () => {
      try {
        const res = await fetch(`${endpoint}/draft`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ draft: body, leadBase: leadBase.current }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 410) return markGone(body);
        takeLead(data);
        if (!res.ok) throw new Error(data.error || `Not saved (error ${res.status}).`);
        savedVer.current = v;
        retryCount.current = 0;
        if (ver.current === v && Array.isArray(data.problems)) setProblems(data.problems);
        setSave({ kind: "saved", at: new Date() });
      } catch (e) {
        failed = true;
        retryCount.current += 1;
        setSave({ kind: "error", error: e instanceof Error ? e.message : "Not saved." });
      }
    })();
    inflight.current = run;
    await run;
    inflight.current = null;
    if (!live.current || ver.current === savedVer.current) return;
    if (failed) {
      // Exponential backoff capped at MAX_RETRY_ATTEMPTS so offline tabs don't spin in a tight loop.
      if (retryCount.current <= MAX_RETRY_ATTEMPTS) {
        const delay = Math.min(SAVE_DELAY * 2 ** retryCount.current, MAX_RETRY_DELAY);
        timer.current = setTimeout(() => void saveNow(), delay);
      }
    } else {
      // Typed while it was saving: go again.
      timer.current = setTimeout(() => void saveNow(), SAVE_DELAY);
    }
  }, [endpoint, markGone]);

  // Resume autosave automatically when the browser regains connectivity.
  useEffect(() => {
    const onOnline = () => {
      if (live.current && ver.current !== savedVer.current) {
        retryCount.current = 0;
        void saveNow();
      }
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [saveNow]);

  // Leaving (tab close, back, or a link inside the app): send what's unsaved.
  useEffect(() => {
    const flush = () => {
      if (!live.current || ver.current === savedVer.current) return;
      try {
        fetch(`${endpoint}/draft`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ draft: draftRef.current, leadBase: leadBase.current }),
          keepalive: true,
        });
      } catch { /* best effort */ }
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [endpoint]);

  // Warn before unloading whenever edits are unsaved, in flight, or failed to save.
  useEffect(() => {
    if (status !== "open" || save.kind === "gone") return;
    const h = (e: BeforeUnloadEvent) => {
      if (ver.current !== savedVer.current || save.kind === "saving" || save.kind === "error") {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [status, save.kind]);

  // Editing a field clears ITS problems; the rest wait for the save's answer.
  const set = useCallback(<K extends keyof CloseoutDraft>(k: K, v: CloseoutDraft[K], clear: string = k) => {
    const next = { ...draftRef.current, [k]: v };
    draftRef.current = next;
    setDraft(next);
    setProblems((ps) => ps.filter((p) => !(p.field === clear || p.field.startsWith(`${clear}.`))));
    ver.current += 1;
    retryCount.current = 0;
    if (timer.current) clearTimeout(timer.current);
    if (live.current) timer.current = setTimeout(() => void saveNow(), SAVE_DELAY);
  }, [saveNow]);

  // The server's problems plus a Heads-up on each field the lead edited. The flags
  // stay until the PM sends it again (lead_edited resets on submit).
  const shown = useMemo(
    () => (status === "open" ? [...problems, ...leadEditFlags(leadEdited, lead, newProject)] : problems),
    [problems, status, leadEdited, lead, newProject]
  );
  const byField = useMemo(() => {
    const m = new Map<string, Problem[]>();
    for (const p of shown) m.set(p.field, [...(m.get(p.field) ?? []), p]);
    return m;
  }, [shown]);
  const at = (f: string) => byField.get(f) ?? [];
  const under = (root: string) => shown.filter((p) => fieldRoot(p.field) === root);
  const required = fieldsWith(shown, "blocker");
  const headsUps = fieldsWith(shown, "warning");

  const goTo = (anchor: string) => {
    const el = document.getElementById(anchor);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    if (el && "focus" in el) (el as HTMLElement).focus({ preventScroll: true });
  };

  // ── Submit / pull back ───────────────────────────────────────────────────
  const submit = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    if (inflight.current) await inflight.current;
    setSubmitting(true);
    setSubmitError(null);
    const v = ver.current;
    const body = draftRef.current;
    try {
      const res = await fetch(`${endpoint}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draft: body, leadBase: leadBase.current }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 410) return markGone(body);
      takeLead(data);
      if (res.status === 409 && data.leadChanged) {
        setSubmitError(data.error || "Your program lead changed. Check it, then submit again.");
        requestAnimationFrame(() => goTo("f-programLead"));
        return;
      }
      if (Array.isArray(data.problems) && ver.current === v) setProblems(data.problems);
      if (res.status === 422) {
        setSubmitError(data.error || "Fix the Required fields first.");
        const first = fieldsWith((data.problems ?? []) as Problem[], "blocker")[0];
        if (first) requestAnimationFrame(() => goTo(first.anchor));
        return;
      }
      if (!res.ok) throw new Error(data.error || `Not sent (error ${res.status}).`);
      savedVer.current = v;
      setLeadEmailed(data.leadEmailed === true);
      setPulledBack(false);
      setStatus("submitted");
      window.scrollTo({ top: 0 });
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : "Not sent.");
    } finally {
      setSubmitting(false);
    }
  }, [endpoint, markGone]);

  const pullBack = useCallback(async () => {
    setReopening(true);
    setReopenError(null);
    try {
      const res = await fetch(`${endpoint}/reopen`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't pull it back.");
      setStatus("open");
      setPulledBack(true);
      setLeadEmailed(null);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setReopenError(e instanceof Error ? e.message : "Couldn't pull it back.");
    } finally {
      setReopening(false);
    }
  }, [endpoint]);

  // ── Header ────────────────────────────────────────────────────────────────
  const statusText =
    save.kind === "saving" ? <span>Saving…</span>
    : save.kind === "saved" ? <span>✓ Saved {fmtTime(save.at)}</span>
    : save.kind === "error" ? (
      <span style={{ color: "var(--red-ink)" }}>
        Not saved. Your edits are still here.{" "}
        <button type="button" className="pm-tlink" onClick={() => void saveNow(true)}>Try again</button>
      </span>
    )
    : save.kind === "gone" ? <span style={{ color: "var(--amber-ink)" }}>{save.kept ? "Saved on this device" : "Not saved"}</span>
    : <span>Saves as you go</span>;

  const header = (
    <header className="pm-head">
      <span className="pm-desk"><PmLogo /></span>
      <Link href="/wrap-up">
        <span className="pm-desk">← Your projects this semester</span>
        <span className="pm-phone" style={{ fontSize: 20, width: 44, textAlign: "center", marginLeft: -12 }}>
          <span aria-hidden="true">←</span>
          <span className="pm-sr">Your projects this semester</span>
        </span>
      </Link>
      {status === "open" && <span className="pm-phone" style={{ font: "600 15px var(--display)", overflowWrap: "anywhere" }}>Wrap up {shortTitle}</span>}
      <span className="pm-right" role="status" style={{ fontSize: 13 }}>
        {status === "open" ? statusText : me ?? null}
      </span>
      {/* Outside the live region. Phone: "Your projects" (the ← link) has Sign out. */}
      {me && <span className="pm-desk" style={{ color: "var(--ink-2)", marginLeft: -6 }}>· <SignOutLink /></span>}
    </header>
  );

  // ── Sent: read-only, with Pull back ──────────────────────────────────────
  if (status === "submitted") {
    const state = wrapUpState({ status: "submitted", programLead: draft.programLead }, { lead });
    return (
      <div className="atlas">
        <PmStyles />
        {header}
        <main className="pm-main tight" style={{ display: "flex", flexDirection: "column", gap: 28 }}>
          <div>
            <ResultCard
              title={
                <span style={{ font: "600 22px/1.2 var(--display)" }}>
                  {leadEmailed === true ? `Sent to ${lead}. They have been emailed.` : leadEmailed === false ? `Sent to ${lead}. Nobody was emailed.` : `Sent to ${lead}.`}
                </span>
              }
              link={leadEmailed === false && origin ? `${origin}/admin/closeout/${encodeURIComponent(token)}` : undefined}
            >
              <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginTop: 4 }}>
                <span>
                  You&rsquo;ll get an email when they sign it off or send it back. Nothing appears in the BU Spark! project
                  gallery until then. Spotted a mistake?
                </span>
                <button type="button" className="btn btn-secondary" onClick={pullBack} disabled={reopening}>
                  {reopening ? "Pulling back…" : "Pull back to edit"}
                </button>
              </div>
            </ResultCard>
            <p style={{ margin: "8px 0 0", fontSize: 13, color: "var(--ink-3)" }}>
              Pull back to edit returns it to you. It works until {lead} approves it.
            </p>
            {reopenError && <p role="alert" style={{ margin: "8px 0 0", color: "var(--red-ink)" }}>{reopenError}</p>}
          </div>
          <div>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
              <h1 style={{ margin: 0, font: "600 30px/1.15 var(--display)", overflowWrap: "anywhere" }}>{title}</h1>
              <StatePill state={state} />
            </div>
            <p style={{ margin: "0 0 18px", color: "var(--ink-2)" }}>You can still read what you sent.</p>
            <WrapUpSummary draft={draft} images={images} newProject={newProject} />
          </div>
          {next && (
            <div style={{ paddingTop: 20, borderTop: "2px solid var(--ink)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
              <span style={{ fontSize: 16 }}>
                <strong style={{ fontWeight: 600 }}>Next:</strong> {next.title} {next.sentBack ? "was sent back with a note." : "is waiting for you."}
              </span>
              <Link className="btn btn-primary pm-wide-phone" href={`/contribute/${next.token}`}>
                {next.sentBack ? "See note and fix" : "Continue"}
              </Link>
            </div>
          )}
          <p style={{ margin: 0, color: "var(--ink-3)" }}>
            Questions? Email <a className="link" href={`mailto:${replyTo}`}>{replyTo}</a>.
          </p>
        </main>
      </div>
    );
  }

  // ── The form ──────────────────────────────────────────────────────────────
  const addTech = (raw: string) => {
    const add = raw.split(",").map((t) => t.trim()).filter(Boolean);
    if (!add.length) return;
    set("tech", [...new Set([...draft.tech, ...add])]);
    setTechInput("");
  };
  const setRow = (i: number, k: keyof CloseoutContributor, v: string) =>
    set("contributors", draft.contributors.map((c, j) => (j === i ? { ...c, [k]: v } : c)), `contributors.${i}.${k === "firstName" || k === "lastName" ? "name" : k}`);
  const setContact = (i: number, k: keyof CloseoutClientContact, v: string) =>
    set("clientContacts", draft.clientContacts.map((c, j) => (j === i ? { ...c, [k]: v } : c)), `clientContacts.${i}.${k}`);

  const sentBack = !!reviewNote;
  const gone = save.kind === "gone";
  const canSubmit = !gone && !submitting && uploads === 0 && required.length === 0;
  const anchorList = (fs: typeof PM_FIELDS[number][]) =>
    fs.map((f, i) => (
      <span key={f.root}>
        {i > 0 && ", "}
        <a className="link" href={`#${f.anchor}`} onClick={(e) => { e.preventDefault(); goTo(f.anchor); }}>{f.label}</a>
      </span>
    ));
  const summary = draft.blurb.trim();

  return (
    <div className="atlas">
      <PmStyles />
      {header}

      {gone && (
        <div role="alert" style={{ background: "var(--red-fill)", color: "var(--ink)" }}>
          <div style={{ maxWidth: 1160, margin: "0 auto", padding: "16px 20px", display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ flex: "1 1 280px" }}>
              <strong style={{ fontWeight: 600 }}>Your link expired.</strong> Everything you typed is still here. Start again to sign in and keep going.
            </span>
            <form method="post" action="/api/closeout/start" style={{ flex: "0 1 auto" }} className="pm-wide-phone">
              <input type="hidden" name="name" value={startName} />
              {/^https?:\/\//i.test(draft.pdUrl) && <input type="hidden" name="pdUrl" value={draft.pdUrl} />}
              <button type="submit" className="btn btn-secondary pm-wide-phone" style={{ borderColor: "var(--ink)", fontWeight: 600 }}>Start again</button>
            </form>
          </div>
        </div>
      )}

      <main className="pm-grid pm-form">
        <form id="pm-top" tabIndex={-1} onSubmit={(e) => e.preventDefault()} style={{ display: "flex", flexDirection: "column", gap: 28, minWidth: 0 }} noValidate>
          <div>
            <div style={eyebrow}>
              {term} wrap-up · {sentBack ? title : `goes to ${lead}`} · due {shortDate(expiresAt)}
            </div>
            <h1 className="pm-h1 detail pm-desk">{sentBack ? "Fix and send again" : `Wrap up ${shortTitle}`}</h1>
            <h1 className="pm-h1 detail pm-phone" style={{ fontSize: 24 }}>{sentBack ? `${shortTitle}: fix and send again` : `Wrap up ${shortTitle}`}</h1>
          </div>

          {pulledBack && (
            <ResultCard title="Pulled back. It's with you again.">
              {lead} can&rsquo;t sign it off until you send it again. Nobody was emailed.
            </ResultCard>
          )}

          {rescue && (
            <div role="status" className="pm-card" style={{ borderColor: "var(--amber-ink)" }}>
              <p style={{ margin: "0 0 10px" }}>
                Your edits from the expired link ({new Date(rescue.at).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}) are still on this device.
              </p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    const next = { ...draftRef.current, ...rescue.draft };
                    draftRef.current = next;
                    setDraft(next);
                    ver.current += 1;
                    retryCount.current = 0;
                    try { localStorage.removeItem(RESCUE_KEY); } catch { /* ignore */ }
                    setRescue(null);
                    timer.current = setTimeout(() => void saveNow(), 50);
                  }}
                >
                  Put them back
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    try { localStorage.removeItem(RESCUE_KEY); } catch { /* ignore */ }
                    setRescue(null);
                  }}
                >
                  Discard them
                </button>
              </div>
            </div>
          )}

          {sentBack && (
            <div role="status" style={{ padding: "16px 20px", background: "var(--amber-fill)", borderRadius: 8 }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6, flexWrap: "wrap" }}>
                <Tag kind="sent_back" />
                <strong style={{ fontWeight: 600 }}>Note from {lead}{reviewedAt ? `, ${shortDate(reviewedAt)}` : ""}</strong>
              </div>
              <p style={{ margin: 0, fontSize: 16, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>&ldquo;{reviewNote}&rdquo;</p>
              <p style={{ margin: "8px 0 0", fontSize: 13, color: "var(--ink-2)" }}>
                {required.length + headsUps.length > 0 ? (
                  <>
                    {plural(new Set([...required, ...headsUps].map((f) => f.root)).size, "field")} to look at:{" "}
                    {anchorList(PM_FIELDS.filter((f) => required.includes(f) || headsUps.includes(f)))}. Everything else is as you left it.
                  </>
                ) : (
                  "Everything else is as you left it."
                )}
              </p>
            </div>
          )}

          <Messages list={at("project")} />

          {/* Name and client organisation */}
          <div className="pm-2col">
            {newProject ? (
              <>
                <Field id="f-title" label="Project name" problems={at("title")}>
                  {({ invalid, describedBy }) => (
                    <input id="f-title" className="fld" maxLength={200} value={draft.title} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Food Pantry Finder" />
                  )}
                </Field>
                <Field id="f-partner" label="Client organisation" hint="not your contact person" problems={at("partner")}>
                  {({ invalid, describedBy }) => (
                    <input id="f-partner" className="fld" maxLength={200} value={draft.partner} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => set("partner", e.target.value)} placeholder="e.g. City of Boston, BU Chemistry Department" />
                  )}
                </Field>
                <Field id="f-course" label="Course" hint="this semester" problems={at("course")}>
                  {({ invalid, describedBy }) => (
                    <input id="f-course" className="fld" maxLength={40} value={draft.course} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => set("course", e.target.value)} placeholder="e.g. DS519" />
                  )}
                </Field>
              </>
            ) : (
              <>
                <Field id="f-title" label="Project name" problems={[]} help="Your program lead can rename it when they sign off.">
                  {() => <input id="f-title" className="fld" value={fixedName?.name || projectTitle} disabled />}
                </Field>
                <Field id="f-partner" label="Client organisation" hint="not your contact person" problems={[]}>
                  {() => <input id="f-partner" className="fld" value={fixedName?.client || "Not set yet. Your program lead adds it."} disabled />}
                </Field>
              </>
            )}
          </div>

          {/* Project brief */}
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <Field id="f-pdUrl" label="Project brief (PD)" hint="the Google Doc link" problems={at("pdUrl")}>
              {({ invalid, describedBy }) => (
                <input id="f-pdUrl" type="url" inputMode="url" maxLength={500} className="fld mono" value={draft.pdUrl} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => set("pdUrl", e.target.value)} placeholder="https://docs.google.com/document/d/…" />
              )}
            </Field>
            <label style={{ display: "flex", gap: 10, alignItems: "flex-start", minHeight: 44, color: at("pdPublic").some((p) => p.severity === "blocker") ? "var(--red-ink)" : undefined }}>
              <input id="f-pdPublic" type="checkbox" checked={draft.pdPublic} onChange={(e) => set("pdPublic", e.target.checked)} style={{ width: 20, height: 20, margin: "1px 0 0", accentColor: "var(--teal-deep)", flex: "none" }} />
              <span>
                Its General access is <strong>Anyone with the link</strong> (Viewer).
                <span style={{ display: "block", fontSize: 13, color: "var(--ink-3)" }}>In the doc: Share → General access → Anyone with the link → Viewer.</span>
              </span>
            </label>
            <Messages list={at("pdPublic")} />
          </div>

          {/* Public summary */}
          <Field id="f-blurb" label="Public summary" hint="2 to 4 sentences" problems={at("blurb")} local={summaryHeadsUp(draft.blurb)}>
            {({ invalid, describedBy }) => (
              <textarea id="f-blurb" rows={4} className="fld" value={draft.blurb} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => set("blurb", e.target.value)} placeholder="What the project does, who uses it, and what the team built." />
            )}
          </Field>

          {/* Links */}
          <fieldset className="pm-section">
            <legend className="pm-section-h" style={{ float: "left", width: "100%", marginBottom: 4 }}>Links</legend>
            <div className="pm-2col" style={{ clear: "both" }}>
              {(
                [
                  ["repoUrl", "Repository", "https://github.com/BU-Spark/…", null],
                  ["prodUrl", "Live site or demo", "https://…", null],
                  ["presentationUrl", "Final presentation", "https://docs.google.com/presentation/…", driveHeadsUp(draft.presentationUrl)],
                  ["reportUrl", "Final report", "https://…", driveHeadsUp(draft.reportUrl)],
                ] as const
              ).map(([k, label, ph, local]) => (
                <Field key={k} id={`f-${k}`} label={label} problems={at(k)} local={local}>
                  {({ invalid, describedBy }) => (
                    <input id={`f-${k}`} type="url" inputMode="url" maxLength={500} className="fld mono" value={draft[k]} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => set(k, e.target.value)} placeholder={ph} />
                  )}
                </Field>
              ))}
            </div>
            <label style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44 }}>
              <input
                type="checkbox"
                checked={draft.codePublic === "no"}
                onChange={(e) => set("codePublic", e.target.checked ? "no" : "yes")}
                style={{ width: 20, height: 20, margin: 0, accentColor: "var(--teal-deep)", flex: "none" }}
              />
              Code is private, available on request
            </label>
          </fieldset>

          {/* Tech and topics */}
          <div className="pm-section pm-2col" style={{ display: "grid" }}>
            <div id="f-tech" tabIndex={-1} style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <label htmlFor="f-tech-in" style={{ fontWeight: 600 }}>Tech</label>
                {at("tech").some((p) => p.severity === "blocker") ? <FieldPill kind="required" /> : at("tech").length > 0 && <FieldPill kind="heads-up" />}
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {draft.tech.map((t) => (
                  <span key={t} className="pm-chip">
                    {t}
                    <button type="button" className="pm-tlink" style={{ minHeight: 0, fontSize: 14 }} aria-label={`Delete ${t}`} onClick={() => set("tech", draft.tech.filter((x) => x !== t))}>×</button>
                  </span>
                ))}
                <input
                  id="f-tech-in"
                  className="pm-chip add"
                  style={{ width: 140, cursor: "text", height: "auto" }}
                  value={techInput}
                  onChange={(e) => setTechInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addTech(techInput); }
                    else if (e.key === "Backspace" && !techInput && draft.tech.length) set("tech", draft.tech.slice(0, -1));
                  }}
                  onBlur={() => addTech(techInput)}
                  placeholder="+ add"
                  aria-describedby="f-tech-h"
                />
              </div>
              <span id="f-tech-h" style={{ fontSize: 13, color: "var(--ink-3)" }}>Press Enter after each one.</span>
              <Messages list={at("tech")} />
            </div>
            <div id="f-topics" tabIndex={-1} style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <span id="f-topics-l" style={{ fontWeight: 600 }}>Topics <span style={{ fontWeight: 400, color: "var(--ink-3)" }}>from the list</span></span>
                {at("topics").some((p) => p.severity === "blocker") ? <FieldPill kind="required" /> : at("topics").length > 0 && <FieldPill kind="heads-up" />}
              </div>
              <div role="group" aria-labelledby="f-topics-l" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {topicVocabulary.map((t) => {
                  const on = draft.topics.includes(t);
                  return (
                    <button key={t} type="button" className="pm-chip" aria-pressed={on} onClick={() => set("topics", on ? draft.topics.filter((x) => x !== t) : [...draft.topics, t])}>
                      {on ? `✓ ${t}` : t}
                    </button>
                  );
                })}
                {/* A topic dropped from the list since it was saved blocks sending, so it
                    stays visible and removable. */}
                {draft.topics.filter((t) => !topicVocabulary.includes(t)).map((t) => (
                  <span key={`stale-${t}`} className="pm-chip" style={{ borderStyle: "dashed" }}>
                    {t}
                    <button type="button" className="pm-tlink" style={{ minHeight: 0 }} aria-label={`Delete topic ${t}`} onClick={() => set("topics", draft.topics.filter((x) => x !== t))}>×</button>
                  </span>
                ))}
              </div>
              {draft.topics.filter((t) => !topicVocabulary.includes(t)).map((t) => (
                <span key={`n-${t}`} style={{ fontSize: 13, color: "var(--ink-3)" }}>&ldquo;{t}&rdquo; is no longer on the list. It stays until you take it off.</span>
              ))}
              <Messages list={at("topics")} />
            </div>
          </div>

          {/* Screenshots */}
          <section id="f-screenshots" className="pm-section" aria-labelledby="f-screenshots-h">
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <SectionHead id="f-screenshots-h" note={`Up to 4 · ${images.length} of 4 · the first is the cover`} pill={images.length ? null : "heads-up"}>Screenshots</SectionHead>
            </div>
            {!images.length && <span style={{ fontSize: 13, color: "var(--amber-ink)" }}>Add at least one. The interface, a chart, analysis results or a Figma wireframe. No personal data or logins.</span>}
            <Shots endpoint={endpoint} images={images} onImages={setImages} onGone={() => markGone(draftRef.current)} onBusy={setUploads} locked={gone} />
          </section>

          {/* Team */}
          <section id="f-contributors" tabIndex={-1} className="pm-section" aria-labelledby="f-team-h">
            <SectionHead id="f-team-h" note="Staff only. Names and emails never appear in the gallery." pill={under("contributors").some((p) => p.severity === "blocker") ? "required" : under("contributors").length ? "heads-up" : null}>
              Team &amp; contributors
            </SectionHead>
            <div className="pm-card" style={{ padding: 0 }}>
              {draft.contributors.map((c, i) => {
                const f = `contributors.${i}`;
                const rowIssues = [...at(`${f}.name`), ...at(`${f}.githubUsername`), ...at(`${f}.email`)];
                const cell = (k: keyof CloseoutContributor, field: string, ph: string, type = "text", cls = "fld") => (
                  <input
                    className={cls}
                    type={type}
                    aria-label={`${ph}, teammate ${i + 1}`}
                    aria-invalid={at(field).some((p) => p.severity === "blocker") || undefined}
                    placeholder={ph}
                    value={c[k]}
                    onChange={(e) => setRow(i, k, e.target.value)}
                  />
                );
                return (
                  <div key={i} style={{ padding: "10px 16px", borderBottom: "1px solid var(--line-soft)" }}>
                    <div className="pm-team-row">
                      {cell("firstName", `${f}.name`, "First name")}
                      {cell("lastName", `${f}.name`, "Last name")}
                      {cell("email", `${f}.email`, "name@bu.edu", "email")}
                      {cell("githubUsername", `${f}.githubUsername`, "GitHub", "text", "fld mono")}
                      <button type="button" className="btn btn-secondary" style={{ width: 40, padding: 0 }} aria-label={`Delete teammate ${i + 1}`} onClick={() => set("contributors", draft.contributors.filter((_, j) => j !== i), "contributors")}>×</button>
                    </div>
                    <Messages list={rowIssues} />
                  </div>
                );
              })}
              <div style={{ padding: "8px 16px", display: "flex", gap: 10, alignItems: "center" }}>
                <button type="button" className="pm-tlink" style={{ minHeight: 36 }} disabled={draft.contributors.length >= MAX_TEAM} onClick={() => set("contributors", [...draft.contributors, blankRow()], "contributors")}>
                  + Add a teammate
                </button>
                <span style={{ fontSize: 13, color: "var(--ink-3)" }}>{draft.contributors.length}/{MAX_TEAM}</span>
              </div>
            </div>
            <Messages list={at("contributors")} />
          </section>

          {/* Client organisation details */}
          <fieldset className="pm-section">
            <legend className="pm-section-h" style={{ float: "left", width: "100%", marginBottom: 4 }}>
              Client organisation <small>The organisation, not your contact person</small>
            </legend>
            <div className="pm-2col" style={{ clear: "both" }}>
              <Field id="f-clientUrl" label="Client website" problems={at("clientUrl")}>
                {({ invalid, describedBy }) => (
                  <input id="f-clientUrl" type="url" inputMode="url" className="fld mono" value={draft.clientUrl} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => set("clientUrl", e.target.value)} placeholder="https://organisation.org" />
                )}
              </Field>
              <Field id="f-clientDesc" label="About the client" hint="1 or 2 sentences" problems={at("clientDesc")} help="Shown publicly. Describe the organisation, not the people in it.">
                {({ invalid, describedBy }) => (
                  <textarea id="f-clientDesc" rows={2} className="fld" style={{ minHeight: 0 }} value={draft.clientDesc} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => set("clientDesc", e.target.value)} placeholder="What the organisation does and who it serves." />
                )}
              </Field>
            </div>
            <div id="f-clientContacts" tabIndex={-1} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <span style={{ fontWeight: 600 }}>Client contacts</span>
                <Tag tone="neutral">Private · staff only</Tag>
              </div>
              {draft.clientContacts.map((c, i) => {
                const f = `clientContacts.${i}`;
                const bad = (k: string) => at(`${f}.${k}`).some((p) => p.severity === "blocker") || undefined;
                return (
                  <div key={i} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <div className="pm-contact-row">
                      <input className="fld" aria-label={`Client contact ${i + 1} name`} placeholder="Full name" value={c.name} aria-invalid={bad("name")} onChange={(e) => setContact(i, "name", e.target.value)} />
                      <input className="fld" type="email" aria-label={`Client contact ${i + 1} email`} placeholder="name@organisation.org" value={c.email} aria-invalid={bad("email")} onChange={(e) => setContact(i, "email", e.target.value)} />
                      <input className="fld" aria-label={`Client contact ${i + 1} role`} placeholder="Role (optional)" value={c.role} aria-invalid={bad("role")} onChange={(e) => setContact(i, "role", e.target.value)} />
                      <button type="button" className="btn btn-secondary" style={{ width: 40, padding: 0 }} aria-label={`Delete ${c.name || `client contact ${i + 1}`}`} onClick={() => set("clientContacts", draft.clientContacts.filter((_, j) => j !== i), "clientContacts")}>×</button>
                    </div>
                    <Messages list={[...at(`${f}.name`), ...at(`${f}.email`), ...at(`${f}.role`)]} />
                  </div>
                );
              })}
              <button type="button" className="pm-tlink" style={{ alignSelf: "flex-start", minHeight: 36 }} disabled={draft.clientContacts.length >= MAX_CLIENTS} onClick={() => set("clientContacts", [...draft.clientContacts, blankClient()], "clientContacts")}>
                + Add a contact
              </button>
              <Messages list={at("clientContacts")} />
            </div>
          </fieldset>

          {/* Program lead */}
          <div className="pm-section" style={{ maxWidth: 360 }}>
            <Field
              id="f-programLead"
              label={<span style={{ font: "600 18px var(--display)" }}>Program lead</span>}
              problems={at("programLead")}
              help={initialDraft.programLead ? "The BU Spark! staff member who signs off your wrap-up. Not sure? Leave it as it is." : "The BU Spark! staff member who signs off your wrap-up."}
            >
              {({ invalid, describedBy }) => (
                <select id="f-programLead" className="fld" value={draft.programLead} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => set("programLead", e.target.value)}>
                  <option value="">Choose your program lead…</option>
                  {leads.map((l) => <option key={l.email} value={l.email}>{l.name}</option>)}
                </select>
              )}
            </Field>
            {leadNotice && <p role="status" style={{ fontSize: 13.5, color: "var(--ink)", margin: "8px 0 0" }}>{leadNotice}</p>}
          </div>

          <p style={{ margin: 0, color: "var(--ink-3)" }}>
            Questions? Email <a className="link" href={`mailto:${replyTo}`}>{replyTo}</a>. You can share this link with a teammate.
          </p>
        </form>

        <aside className="pm-aside" aria-label="Preview and send">
          <div className="pm-card pm-preview" aria-live="polite">
            <div style={eyebrow}>This is how it will appear</div>
            <div style={{ font: "600 22px/1.2 var(--display)", margin: "8px 0", overflowWrap: "anywhere" }}>{title}</div>
            <p style={{ margin: 0, fontSize: 13, color: "var(--ink-2)", overflowWrap: "anywhere" }}>
              {summary ? (summary.length > 280 ? `${summary.slice(0, 277)}…` : summary) : "Your public summary shows here."}
            </p>
          </div>
          <div className="pm-card pm-submit" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <button type="button" className="btn btn-primary" style={{ height: 44, fontSize: 15 }} disabled={!canSubmit} onClick={submit}>
              {submitting ? "Sending…" : "Submit for sign-off"}
            </button>
            <div style={{ fontSize: 13, color: "var(--ink-2)" }}>
              {gone ? (
                "This link has expired. Start again at the top of the page."
              ) : uploads > 0 ? (
                `Waiting for ${plural(uploads, "upload")} to finish.`
              ) : required.length > 0 ? (
                <>
                  {plural(required.length, "Required field")} left: {anchorList(required)}.{" "}
                  <span className="pm-desk">Heads-ups won&rsquo;t stop you sending.</span>
                </>
              ) : (
                <>
                  {sentBack ? `Goes back to ${lead}.` : `Goes to ${lead} for sign-off.`}
                  {headsUps.length > 0 && " Heads-ups won't stop you sending."}
                </>
              )}
            </div>
            {submitError && <p role="alert" style={{ margin: 0, fontSize: 13, color: "var(--red-ink)" }}>{submitError}</p>}
          </div>
        </aside>
      </main>
    </div>
  );
}
