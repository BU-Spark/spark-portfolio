"use client";
// Suggested edits from signed-in BU people. Without an id: the list (Waiting for
// review, or Decided = the history), each row opening one. With an id: a pending
// one is the review (per-field ticks, Accept selected, Decline with a note and a
// confirmation, or Dismiss without emailing for spam); a decided one is read-only
// (who, when, what was written and what it replaced), with Reopen for a declined
// or dismissed one. The result stays on the page.
//
// Every proposed field has a tick. Fields the project has empty start ticked, ones
// it already has start unticked; /api/suggestions writes exactly the ticked ones
// (`fields`) and emails the suggester either way. Who worked on this and the note
// are read-only: never applied.
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import { AdminOnly, Breadcrumb, ConfirmDialog, LoadState, PageTitle, QueueRow, ResultCard, SectionHeading } from "@/components/ui";
import { ageLabel } from "@/lib/labels";
import { wordDiff } from "@/lib/worddiff";

const APPLIABLE = ["blurb", "repoUrl", "prodUrl", "tech", "topics", "clientDesc"] as const;
const LABEL: Record<string, string> = {
  blurb: "Public summary", repoUrl: "Repository", prodUrl: "Live site or demo", tech: "Tech", topics: "Topics", clientDesc: "About the client",
};
// "the project already has a summary" — for the Skipped line.
const ALREADY: Record<string, string> = {
  blurb: "a summary", repoUrl: "a repository link", prodUrl: "a live site link", tech: "tech", topics: "topics", clientDesc: "an about-the-client text",
};

interface Suggestion {
  id: number;
  projectId: string;
  projectTitle?: string;
  submittedBy: string;
  payload: Record<string, unknown>;
  createdAt: string;
  current?: Record<string, unknown>;
  status: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewNote: string | null;
  /** Accepted: { field: value before the write }; null = not recorded. */
  applied?: Record<string, unknown> | null;
}
// The decided statuses, in the app's words.
const VERDICT: Record<string, string> = { accepted: "Accepted", rejected: "Declined", dismissed: "Dismissed", withdrawn: "Withdrawn" };
type Result = { verdict: "accepted" | "rejected"; dismissed: boolean; applied: string[]; skipped: string[]; emailed: boolean | null };

const isEmpty = (v: unknown) =>
  v === null || v === undefined || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && v.length === 0);
const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
const text = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const ago = (d: string) => { const a = ageLabel(d); return a === "Today" ? "today" : a ? `${a} ago` : ""; };
const names = (fs: string[]) => fs.map((f) => LABEL[f] ?? f).join(", ");

const chip: CSSProperties = {
  display: "inline-flex", alignItems: "center", padding: "3px 9px", border: "1px solid var(--field)", borderRadius: 4,
  background: "#fff", font: "400 12px var(--mono)", color: "var(--ink)",
};
const add: CSSProperties = { background: "var(--teal-tint-2)", borderColor: "var(--teal-tint-2)" };
const del: CSSProperties = { background: "var(--red-fill)", borderColor: "var(--red-fill)", textDecoration: "line-through" };
// Columns live in ROW_CSS (class sg-row) so phones can stack Now / Will be under the label.
const row: CSSProperties = { display: "grid", gap: 16, padding: "16px 0", borderBottom: "1px solid var(--line)" };
const ROW_CSS = `
.sg-row { grid-template-columns: 24px 150px minmax(0,1fr) minmax(0,1fr); }
.sg-row.sg-note { grid-template-columns: 24px 150px minmax(0,1fr); }
@media (max-width: 700px) {
  .sg-row, .sg-row.sg-note { grid-template-columns: 24px minmax(0,1fr); }
  .sg-row > :nth-child(n+3) { grid-column: 2; }
}`;
const box: CSSProperties = { width: 16, height: 16, accentColor: "var(--teal-deep)", margin: "3px 0 0", flex: "none" };

function Chips({ values, style }: { values: string[]; style?: CSSProperties }) {
  return <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{values.map((v) => <span key={v} style={{ ...chip, ...style }}>{v}</span>)}</span>;
}

/** The proposed value, marked against what is there now. */
function Proposed({ field, now, next }: { field: string; now: unknown; next: unknown }) {
  if (field === "tech" || field === "topics") {
    const a = list(now), b = list(next);
    return (
      <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {b.map((v) => <span key={`b${v}`} style={a.includes(v) ? chip : { ...chip, ...add }}>{a.includes(v) ? v : `+ ${v}`}</span>)}
        {a.filter((v) => !b.includes(v)).map((v) => <span key={`a${v}`} style={{ ...chip, ...del }}>− {v}</span>)}
      </span>
    );
  }
  const a = text(now).trim(), b = text(next).trim();
  if (field === "repoUrl" || field === "prodUrl") return <span style={{ font: "13px var(--mono)", color: "var(--teal-ink)", overflowWrap: "anywhere" }}>{b}</span>;
  const parts = a ? wordDiff(a, b) : null;
  return (
    <span style={{ color: "var(--ink-2)" }}>
      {parts
        ? parts.filter((p) => p.op !== "del").map((p, i) => p.op === "add"
          ? <ins key={i} style={{ background: "var(--teal-tint-2)", color: "var(--teal-ink)", textDecoration: "none" }}>{p.text}</ins>
          : <span key={i}>{p.text}</span>)
        : b}
    </span>
  );
}

export default function SuggestionsView({ id, decided = false }: { id?: number; decided?: boolean }) {
  const [items, setItems] = useState<Suggestion[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Bumped after a reopen so the page re-mounts as the review form.
  const [gen, setGen] = useState(0);
  const [reopened, setReopened] = useState(false);

  const load = useCallback(async () => {
    setErr(null);
    setItems(null);
    try {
      const res = await fetch(id !== undefined ? `/api/suggestions?id=${id}` : `/api/suggestions?status=${decided ? "decided" : "pending"}`);
      const d = await res.json().catch(() => ({}));
      if (res.status === 404 && id !== undefined) return setItems([]);
      if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
      setItems(id !== undefined ? [d.suggestion] : d.suggestions ?? []);
    } catch (e) {
      setErr(e instanceof TypeError ? "The network request failed. Nothing was changed." : e instanceof Error ? e.message : "Unknown error.");
    }
  }, [id, decided]);
  useEffect(() => { void load(); }, [load]);

  const status = err ? "error" : !items ? "loading" : "ready";

  if (id === undefined) {
    const tab = (href: string, label: string, on: boolean) => (
      <Link href={href} aria-current={on ? "page" : undefined} style={{
        padding: "0 0 10px", borderBottom: `2px solid ${on ? "var(--ink)" : "transparent"}`, textDecoration: "none",
        font: `${on ? 600 : 500} 15px var(--body)`, color: on ? "var(--ink)" : "var(--ink-2)",
      }}>{label}</Link>
    );
    return (
      <div className="content">
        <PageTitle eyebrow="From signed-in BU people" title="Suggested edits" count={decided ? undefined : items?.length} />
        <nav aria-label="Suggested edits" style={{ display: "flex", gap: 28, borderBottom: "1px solid var(--line)", marginBottom: 20 }}>
          {tab("/admin/suggestions", "Waiting for review", !decided)}
          {tab("/admin/suggestions?view=decided", "Decided", decided)}
        </nav>
        <SectionHeading count={items?.length} note={decided ? "Newest first, last 200" : undefined}>{decided ? "Decided" : "Waiting for review"}</SectionHeading>
        <LoadState
          status={status === "ready" && !items!.length ? "empty" : status}
          what="suggested edits"
          errorText={err ?? undefined}
          onRetry={load}
          empty={decided ? {
            title: "Nothing decided yet.",
            body: "Accepted, declined, dismissed and withdrawn suggested edits show up here, newest first.",
          } : {
            title: "No suggested edits waiting.",
            body: "Signed-in BU people can suggest a correction from a project's page. Each one shows up here and on Home. Nothing is written to a project until you accept it.",
            action: <Link href="/admin" className="btn btn-secondary">Back to Home</Link>,
          }}
        >
          {items?.map((s) => decided ? (
            <QueueRow key={s.id} href={`/admin/suggestions/${s.id}`} verb={VERDICT[s.status] ?? s.status} age={ageLabel(s.reviewedAt ?? s.createdAt)}>
              {s.projectTitle || s.projectId}, from {s.submittedBy}
              {s.status !== "withdrawn" && s.reviewedBy && <span style={{ color: "var(--ink-3)" }}> · by {s.reviewedBy}</span>}
            </QueueRow>
          ) : (
            <QueueRow key={s.id} href={`/admin/suggestions/${s.id}`} verb="Review a suggested edit" age={ageLabel(s.createdAt)}>
              from {s.submittedBy}: {s.projectTitle || s.projectId}
            </QueueRow>
          ))}
        </LoadState>
      </div>
    );
  }

  const s = items?.[0] ?? null;
  const isPending = !s || s.status === "pending";
  return (
    <div className="content" style={{ maxWidth: 1100 }}>
      <Breadcrumb items={isPending
        ? [{ label: "Home", href: "/admin" }, { label: "Review a suggested edit" }]
        : [{ label: "Decided", href: "/admin/suggestions?view=decided" }, { label: "A decided suggested edit" }]} />
      <div style={{ marginTop: 16 }}>
        {status !== "ready" ? (
          <LoadState status={status} what="this suggested edit" errorText={err ?? undefined} onRetry={load} />
        ) : isPending ? (
          <>
            {reopened && (
              <div style={{ marginBottom: 20 }}>
                <ResultCard tone="neutral" title="Reopened. It's waiting for review again; nobody was emailed." />
              </div>
            )}
            <One key={`${id}-${gen}`} s={s} />
          </>
        ) : (
          <Decided key={`${id}-${gen}`} s={s!} onReopened={async () => { setReopened(true); await load(); setGen((n) => n + 1); }} />
        )}
      </div>
    </div>
  );
}

/**
 * A decided suggestion, read-only: who decided and when, each proposed field with
 * whether it was written and what it replaced. Declined and dismissed ones can be
 * reopened; an accepted one can't be undone here, only edited back by hand.
 */
function Decided({ s, onReopened }: { s: Suggestion; onReopened: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const title = s.projectTitle || s.projectId;
  const verdict = VERDICT[s.status] ?? s.status;
  const fields = APPLIABLE.filter((f) => s.payload[f] !== undefined);
  const accepted = s.status === "accepted";
  const recorded = accepted && s.applied != null;
  const written = recorded ? fields.filter((f) => f in s.applied!) : [];
  const canReopen = s.status === "rejected" || s.status === "dismissed";
  const projectHref = `/admin/projects/${encodeURIComponent(s.projectId)}`;

  const reopen = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: s.id, action: "reopen" }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Not reopened. Nothing was changed.");
      setAsking(false);
      await onReopened();
    } catch (e) {
      setErr(e instanceof TypeError ? "The network request failed. Nothing was changed." : e instanceof Error ? e.message : "Not reopened.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <style>{ROW_CSS}</style>
      <h1 style={{ margin: "10px 0 6px", font: "600 var(--fs-title-detail)/1.1 var(--display)", letterSpacing: "-.02em", overflowWrap: "anywhere" }}>{title}</h1>
      <p style={{ margin: "0 0 8px", color: "var(--ink-2)" }}>
        Suggested by {s.submittedBy} {ago(s.createdAt)} · <Link href={projectHref} className="link">Open the project</Link>
      </p>
      <p style={{ margin: "0 0 24px", color: "var(--ink)" }}>
        <strong>{verdict}</strong>{" "}
        {s.status === "withdrawn" ? "by the person who suggested it" : s.reviewedBy ? `by ${s.reviewedBy}` : ""}
        {s.reviewedAt ? ` ${ago(s.reviewedAt)}` : ""}.
        {s.status === "dismissed" && " Nobody was emailed."}
        {s.reviewNote && <span style={{ display: "block", marginTop: 4, color: "var(--ink-2)", whiteSpace: "pre-wrap" }}>Note: &ldquo;{s.reviewNote}&rdquo;</span>}
      </p>

      <div style={{ paddingBottom: 10, borderBottom: "2px solid var(--ink)" }}>
        <h2 style={{ margin: 0, font: "600 18px var(--display)" }}>{accepted ? "Proposed and applied" : "Proposed"}</h2>
      </div>
      {!fields.length && <p style={{ ...row, display: "block", margin: 0, color: "var(--ink-3)" }}>No field changes, only notes.</p>}
      {fields.map((f) => {
        const was = recorded && written.includes(f) ? s.applied![f] : undefined;
        return (
          <div key={f} className="sg-row sg-note" style={row}>
            <span />
            <span>
              <span style={{ fontWeight: 600, display: "block" }}>{LABEL[f]}</span>
              {accepted && <MiniTag>{!recorded ? "Not recorded" : written.includes(f) ? "Written" : "Not written"}</MiniTag>}
            </span>
            <span style={{ overflowWrap: "anywhere", color: "var(--ink-2)" }}>
              {f === "tech" || f === "topics" ? <Chips values={list(s.payload[f])} /> : text(s.payload[f])}
              {recorded && written.includes(f) && (
                <span style={{ display: "block", marginTop: 6, fontSize: 13, color: "var(--ink-3)" }}>
                  Before: {isEmpty(was) ? "empty" : f === "tech" || f === "topics" ? list(was).join(", ") : text(was)}
                </span>
              )}
            </span>
          </div>
        );
      })}
      {s.payload.contributorsNote !== undefined && (
        <div className="sg-row sg-note" style={row}>
          <span />
          <span style={{ fontWeight: 600 }}>Who worked on this <span style={{ display: "block", marginTop: 4 }}><AdminOnly /></span></span>
          <span style={{ color: "var(--ink-2)", whiteSpace: "pre-wrap" }}>&ldquo;{text(s.payload.contributorsNote)}&rdquo;</span>
        </div>
      )}
      {s.payload.note !== undefined && (
        <div className="sg-row sg-note" style={row}>
          <span />
          <span style={{ fontWeight: 600 }}>Note</span>
          <span style={{ color: "var(--ink-2)", whiteSpace: "pre-wrap" }}>&ldquo;{text(s.payload.note)}&rdquo;</span>
        </div>
      )}

      <div style={{ margin: "28px 0", color: "var(--ink-2)" }}>
        {accepted ? (
          <p style={{ margin: 0 }}>
            An accepted suggestion can&rsquo;t be undone here.{" "}
            {recorded
              ? written.length ? "To change a value back, edit the project by hand; what each field held before is shown above." : "It wrote nothing to the project."
              : "What it wrote wasn't recorded (it was accepted before this was kept). Check the project by hand."}{" "}
            <Link href={projectHref} className="link">Edit {title}</Link>
          </p>
        ) : canReopen ? (
          <button type="button" className="btn btn-secondary" onClick={() => { setErr(null); setAsking(true); }}>Reopen this suggested edit…</button>
        ) : (
          <p style={{ margin: 0 }}>A withdrawn suggestion can&rsquo;t be reopened. The person who suggested it can send a new one.</p>
        )}
      </div>

      <ConfirmDialog
        open={asking}
        title="Reopen this suggested edit?"
        body={`It goes back to Waiting for review, so it can be accepted or declined again. ${s.status === "dismissed" ? "It was dismissed" : "It was declined"} by ${s.reviewedBy ?? "someone"}; that decision and its note are cleared. Nothing is written to ${title} and nobody is emailed now. To undo, decline it again.`}
        confirmLabel="Reopen"
        busy={busy}
        error={err ?? undefined}
        onConfirm={reopen}
        onCancel={() => { setAsking(false); setErr(null); }}
      />
    </>
  );
}

function One({ s: initial }: { s: Suggestion | null }) {
  // Kept in state so the page stays put after it leaves the pending list.
  const [s] = useState(initial);
  // Starts with the fields that fill a blank; the admin may tick or untick any.
  const [picked, setPicked] = useState<string[]>(() =>
    initial ? APPLIABLE.filter((f) => initial.payload[f] !== undefined && isEmpty(initial.current?.[f])) : []);
  const [asking, setAsking] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const [declineNote, setDeclineNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  if (!s) {
    return (
      <LoadState status="empty" empty={{
        title: "There's no suggested edit here.",
        body: "It may have been removed along with its project, or the link is wrong. Decided ones are listed under Decided on Suggested edits.",
        action: <Link href="/admin" className="btn btn-secondary">Back to Home</Link>,
      }} />
    );
  }

  const fields = APPLIABLE.filter((f) => s.payload[f] !== undefined);
  const fills = fields.filter((f) => isEmpty(s.current?.[f]));
  const selected = fields.filter((f) => picked.includes(f));
  const title = s.projectTitle || s.projectId;
  const who = s.submittedBy;

  // notify=false: dismiss (declined, nobody emailed). Only meaningful on a decline.
  const review = async (verdict: "accepted" | "rejected", notify = true) => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: s.id, verdict, fields: verdict === "accepted" ? selected : [], note: verdict === "rejected" && notify ? declineNote.trim() || undefined : undefined, notify }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "That didn't work. Nothing was changed.");
      const applied: string[] = Array.isArray(d.applied) ? d.applied : [];
      setResult({
        verdict,
        dismissed: !notify,
        applied,
        skipped: verdict === "accepted" ? fields.filter((f) => !applied.includes(f)) : [],
        // The route may or may not email the suggester; say only what it reports.
        emailed: typeof d.emailed === "boolean" ? d.emailed : null,
      });
      setAsking(false);
      setDismissing(false);
    } catch (e) {
      setErr(e instanceof TypeError ? "The network request failed. Nothing was changed." : e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };

  const told = (r: Result) => (r.emailed ? ` ${who} has been emailed.` : ` ${who} was not emailed.`);

  return (
    <>
      <style>{ROW_CSS}</style>
      <h1 style={{ margin: "10px 0 6px", font: "600 var(--fs-title-detail)/1.1 var(--display)", letterSpacing: "-.02em", overflowWrap: "anywhere" }}>{title}</h1>
      <p style={{ margin: "0 0 24px", color: "var(--ink-2)" }}>
        Suggested by {who} {ago(s.createdAt)} · <Link href={`/admin/projects/${encodeURIComponent(s.projectId)}`} className="link">Open the project</Link>
      </p>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, paddingBottom: 10, borderBottom: "2px solid var(--ink)" }}>
        <h2 style={{ margin: 0, font: "600 18px var(--display)" }}>Proposed changes</h2>
        {fields.length > 0 && <span style={{ fontSize: 13, color: "var(--ink-3)" }}>Tick the ones to accept</span>}
      </div>

      {!fields.length && (
        <p style={{ ...row, display: "block", margin: 0, color: "var(--ink-3)" }}>No field changes, only the read-only notes below.</p>
      )}
      {fields.map((f) => {
        const fill = fills.includes(f);
        const on = picked.includes(f);
        const now = s.current?.[f];
        return (
          <div key={f} className="sg-row" style={{ ...row, background: on ? undefined : "var(--page)" }}>
            <input
              type="checkbox" style={box} checked={on} disabled={!!result || busy}
              aria-label={fill ? `Fill ${LABEL[f]}` : `Overwrite ${LABEL[f]}`}
              onChange={() => setPicked((o) => (o.includes(f) ? o.filter((x) => x !== f) : [...o, f]))}
            />
            <span>
              <span style={{ fontWeight: 600, display: "block" }}>{LABEL[f]}</span>
              {!on && <MiniTag>Skipped</MiniTag>}
              {!fill && on && <MiniTag>Overwrite</MiniTag>}
            </span>
            <span style={{ color: "var(--ink-2)", overflowWrap: "anywhere" }}>
              {isEmpty(now) ? <span style={{ color: "var(--ink-3)" }}>Now: empty</span>
                : f === "tech" || f === "topics" ? <Chips values={list(now)} />
                : <>Now: {text(now)}</>}
            </span>
            <span style={{ overflowWrap: "anywhere" }}>
              <Proposed field={f} now={now} next={s.payload[f]} />
              <span style={{ display: "block", marginTop: 6, fontSize: 13, color: "var(--ink-3)" }}>
                {fill ? (on ? "Fills an empty field." : "Left empty. Tick the box to fill it.")
                  : on ? "Will replace what the project has now."
                  : `Skipped because the project already has ${ALREADY[f]}. Tick the box to overwrite it.`}
              </span>
            </span>
          </div>
        );
      })}
      {s.payload.contributorsNote !== undefined && (
        <div className="sg-row sg-note" style={row}>
          <span />
          <span style={{ fontWeight: 600 }}>Who worked on this <span style={{ display: "block", marginTop: 4 }}><AdminOnly /></span></span>
          <span style={{ color: "var(--ink-2)", whiteSpace: "pre-wrap" }}>
            &ldquo;{text(s.payload.contributorsNote)}&rdquo;{" "}
            <span style={{ color: "var(--ink-3)" }}>Read-only. Add people on the project page if this is right.</span>
          </span>
        </div>
      )}
      {s.payload.note !== undefined && (
        <div className="sg-row sg-note" style={{ ...row, borderBottom: 0, paddingBottom: 28 }}>
          <span />
          <span style={{ fontWeight: 600 }}>Note</span>
          <span style={{ color: "var(--ink-2)", whiteSpace: "pre-wrap" }}>
            &ldquo;{text(s.payload.note)}&rdquo; <span style={{ color: "var(--ink-3)" }}>Read-only.</span>
          </span>
        </div>
      )}

      {result ? (
        <div style={{ marginTop: 28 }}>
          <ResultCard
            tone={result.emailed ? "success" : "neutral"}
            title={result.dismissed
              ? `Dismissed. Nothing was written to ${title}.${told(result)}`
              : result.verdict === "rejected"
              ? `Declined. Nothing was written to ${title}.${told(result)}`
              : `${result.applied.length === 1 ? "1 change" : `${result.applied.length} changes`} saved to ${title}.${told(result)}`}
          >
            {result.verdict === "accepted" && result.skipped.length > 0 && <div>{names(result.skipped)} {result.skipped.length === 1 ? "was" : "were"} left as {result.skipped.length === 1 ? "it was" : "they were"}.</div>}
            {result.verdict === "accepted" && <div>Who can see the project did not change.</div>}
            {result.verdict === "rejected" && <div>To undo, reopen it from <Link href="/admin/suggestions?view=decided" className="link">Decided</Link>. Reopening emails nobody.</div>}
          </ResultCard>
          <p style={{ margin: "12px 0 0" }}>
            <Link href="/admin" className="btn btn-secondary">Back to Home</Link>
          </p>
        </div>
      ) : (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", margin: "28px 0" }}>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => review("accepted")}>
            {busy && !asking && !dismissing ? "Saving…" : selected.length ? `Accept selected (${selected.length})` : "Accept, nothing to write"}
          </button>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setErr(null); setAsking(true); }}>Decline</button>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setErr(null); setDismissing(true); }}>Dismiss without emailing</button>
          <span style={{ color: "var(--ink-3)", fontSize: 13 }}>Accept or Decline emails {who}. Dismiss is for spam and emails nobody. Accepting changes the project but not who can see it.</span>
          {err && !asking && !dismissing && <p role="alert" style={{ flexBasis: "100%", margin: 0, color: "var(--red-ink)" }}>{err}</p>}
        </div>
      )}

      <ConfirmDialog
        open={asking}
        title="Decline this suggested edit?"
        body={
          <>
            <p style={{ margin: "0 0 12px" }}>Nothing is written to {title} and {who} is emailed. You can reopen it later from Decided; that emails nobody.</p>
            <label htmlFor="sg-note" style={{ display: "block", fontWeight: 500, marginBottom: 6 }}>Note (optional, saved with the decline)</label>
            <textarea id="sg-note" className="fld" rows={3} maxLength={2000} value={declineNote} placeholder={`Why it was declined, for ${who}`}
              onChange={(e) => setDeclineNote(e.target.value)} style={{ height: "auto", width: "100%", padding: "8px 10px", lineHeight: 1.5 }} />
          </>
        }
        confirmLabel="Decline"
        danger
        busy={busy}
        error={asking ? err : undefined}
        onConfirm={() => review("rejected")}
        onCancel={() => { setAsking(false); setErr(null); }}
      />
      <ConfirmDialog
        open={dismissing}
        title="Dismiss this suggested edit?"
        body={<p style={{ margin: 0 }}>Nothing is written to {title} and {who} is not emailed. Use this for spam or junk. It is recorded as dismissed and can be reopened later from Decided.</p>}
        confirmLabel="Dismiss"
        danger
        busy={busy}
        error={dismissing ? err : undefined}
        onConfirm={() => review("rejected", false)}
        onCancel={() => { setDismissing(false); setErr(null); }}
      />
    </>
  );
}

function MiniTag({ children }: { children: string }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", height: 20, padding: "0 6px", borderRadius: 3, marginTop: 6, font: "500 10px var(--mono)", letterSpacing: ".08em", textTransform: "uppercase", whiteSpace: "nowrap", background: "var(--line-soft)", color: "var(--ink-2)" }}>
      {children}
    </span>
  );
}
