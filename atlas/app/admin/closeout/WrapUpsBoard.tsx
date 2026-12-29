"use client";
// Wrap-ups board (atlas-design-screens/wrapups.html): one semester's wrap-ups, the
// PM start link, the two counted bulk sends, and a table where each row has its PM
// (or an add-email field), its program lead, its state and one action. Results stay
// in the table. "Request screenshots only…" switches to ShotsMode (?mode=shots).
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ConfirmDialog, CopyLinkButton, LoadState, ResultCard, StatePill, Tag } from "@/components/ui";
import { useActor } from "@/components/admin/ActorContext";
import { canonicalTerm, currentTerm } from "@/lib/semester";
import { canApprove } from "@/lib/closeout";
import {
  boardAction, bulkPlan, canChangeLead, commonDue, remindRecipient, rowState, sortRows, stateCounts,
  type BoardRow,
} from "@/lib/wrapups";
import {
  InlineConfirm, PmEmailCell, ResultsRow, bodyRow, fullRow, cellSelect, clock, headRow, mono, shortDate, smallBtn,
  table, titleLink, type SendResult,
} from "./parts";
import ShotsMode from "./ShotsMode";

// Project takes what is left; names fit their widest (capped); the rest fit content.
const COLS = "minmax(220px,1fr) fit-content(220px) fit-content(220px) auto auto auto minmax(92px,auto)";
// Rows shown before "Show all": sorted, so the lead's and PMs' work is on top.
const PAGE = 50;

interface BoardData {
  rows: BoardRow[];
  leads: { name: string; email: string }[];
  startUrl: string;
  emailConfigured: boolean;
}

export default function WrapUpsBoard() {
  const sp = useSearchParams();
  const router = useRouter();
  const term = canonicalTerm(sp.get("term")) || currentTerm();
  const mode = sp.get("mode") === "shots" ? "shots" : "board";
  const go = useCallback(
    (next: { term?: string; mode?: "board" | "shots" }) => {
      const p = new URLSearchParams(sp.toString());
      if (next.term) p.set("term", next.term);
      if (next.mode === "shots") p.set("mode", "shots");
      else if (next.mode === "board") p.delete("mode");
      router.replace(`/admin/closeout?${p}`, { scroll: false });
    },
    [router, sp]
  );

  const [terms, setTerms] = useState<string[]>([]);
  useEffect(() => {
    fetch("/api/admin/terms")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.terms?.length) setTerms(d.terms); })
      .catch(() => {});
  }, []);
  const now = currentTerm();
  const semesterPicker = (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <label htmlFor="wb-sem" className="eyebrow" style={{ margin: 0 }}>Semester</label>
      <select id="wb-sem" className="fld" value={term} onChange={(e) => go({ term: e.target.value })} style={{ width: "auto" }}>
        {[...new Set([term, ...terms])].map((t) => (
          <option key={t} value={t}>{t === now ? `${t} (current)` : t}</option>
        ))}
      </select>
    </div>
  );

  if (mode === "shots") {
    return <ShotsMode term={term} semesterPicker={semesterPicker} onBack={() => go({ mode: "board" })} />;
  }
  return <Board term={term} semesterPicker={semesterPicker} onShots={() => go({ mode: "shots" })} />;
}

function Board({ term, semesterPicker, onShots }: { term: string; semesterPicker: ReactNode; onShots: () => void }) {
  const actor = useActor();
  const [data, setData] = useState<BoardData | null>(null);
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");
  const [asking, setAsking] = useState<null | "send" | "remind">(null);
  const [busy, setBusy] = useState(false);
  const [confirmErr, setConfirmErr] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [results, setResults] = useState<{ list: SendResult[]; at: number } | null>(null);
  const [leadNote, setLeadNote] = useState<{ title: string; body: string; error?: boolean } | null>(null);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [delRow, setDelRow] = useState<BoardRow | null>(null);
  const [delErr, setDelErr] = useState<string | null>(null);
  const [delBusy, setDelBusy] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setStatus("loading");
    try {
      const res = await fetch(`/api/closeout?term=${encodeURIComponent(term)}`);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
      setData(d);
      setStatus("ready");
    } catch {
      if (!quiet) setStatus("error");
    }
  }, [term]);
  useEffect(() => {
    setResults(null);
    setLeadNote(null);
    setAsking(null);
    void load();
  }, [load]);

  const rows = useMemo(() => sortRows(data?.rows ?? []), [data]);
  const leadName = useMemo(() => new Map((data?.leads ?? []).map((l) => [l.email, l.name])), [data]);
  const nameOf = (email: string) => (email ? leadName.get(email) ?? email : null);
  const counts = stateCounts(rows);
  const plan = bulkPlan(rows);
  const emailOn = !!data?.emailConfigured;
  const due = commonDue(rows);

  const send = async (ids: string[], remind: boolean, fromConfirm: boolean) => {
    setBusy(true);
    setConfirmErr(null);
    setActionErr(null);
    setLeadNote(null);
    try {
      const res = await fetch("/api/closeout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ term, projectIds: ids, remind }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `Nothing was sent (HTTP ${res.status}). Try again.`);
      setResults({ list: d.results, at: Date.now() });
      setAsking(null);
      await load(true);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Nothing was sent. Try again.";
      if (fromConfirm) setConfirmErr(msg);
      else setActionErr(msg);
    } finally {
      setBusy(false);
      setRowBusy(null);
    }
  };

  const changeLead = async (r: BoardRow, lead: string) => {
    setRowBusy(r.key);
    setLeadNote(null);
    setResults(null);
    try {
      const res = await fetch("/api/closeout/lead", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(r.request ? { token: r.request.token, lead } : { term, projectId: r.projectId, lead }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Not changed. Try again.");
      const who = d.leadName ?? (lead || null);
      setLeadNote({
        title: who ? `${r.title}: ${who} is now the program lead.` : `${r.title}: no program lead chosen.`,
        body: d.leadEmailed
          ? `${who} was emailed at ${lead}, today ${clock()}, that it is waiting for their sign-off.`
          : d.status === "submitted"
            ? `Nobody was emailed. Tell ${who} it is waiting for their sign-off.`
            : "Nobody was emailed. The PM sees this lead on their form.",
      });
      await load(true);
    } catch (e) {
      setLeadNote({ title: `${r.title}: the program lead didn't change.`, body: e instanceof Error ? e.message : "Try again.", error: true });
    } finally {
      setRowBusy(null);
    }
  };

  const doDelete = async () => {
    const r = delRow;
    if (!r?.request) return;
    setDelBusy(true);
    setDelErr(null);
    try {
      const res = await fetch(`/api/closeout/${encodeURIComponent(r.request.token)}`, { method: "DELETE" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Not deleted. Try again.");
      setDelRow(null);
      setResults(null);
      setLeadNote({ title: `Deleted the wrap-up for ${r.title}.`, body: "Nobody was emailed. The project itself is not changed." });
      await load(true);
    } catch (e) {
      setDelErr(e instanceof Error ? e.message : "Not deleted. Try again.");
    } finally {
      setDelBusy(false);
    }
  };

  const sendTitle = emailOn
    ? `Send to all not started? ${plan.sendEmails} email${plan.sendEmails === 1 ? "" : "s"} will go out.`
    : `Create ${plan.sendIds.length} link${plan.sendIds.length === 1 ? "" : "s"}? Nobody is emailed.`;
  const noEmailSend = plan.sendIds.length - plan.sendEmails;
  const sendBody = emailOn
    ? `One to each PM who hasn't started.${noEmailSend ? ` ${noEmailSend} ${noEmailSend === 1 ? "has" : "have"} no PM email: you get ${noEmailSend === 1 ? "that link" : "those links"} to send yourself.` : ""}`
    : "Email isn't set up here. Each PM's link is created for you to copy and send.";
  const sendLabel = emailOn && plan.sendEmails
    ? `Send ${plan.sendEmails} email${plan.sendEmails === 1 ? "" : "s"}`
    : `Create ${plan.sendIds.length} link${plan.sendIds.length === 1 ? "" : "s"}`;
  const remindN = plan.remindIds.length;
  const remindBody =
    `One to each PM whose wrap-up is with them. PMs reminded in the last 24 hours are skipped (${plan.remindSkippedRecent}).` +
    (plan.remindNoEmail ? ` ${plan.remindNoEmail} with no email on file ${plan.remindNoEmail === 1 ? "is" : "are"} skipped too.` : "");

  const bulkBtn = (open: boolean): CSSProperties => (open ? { borderColor: "var(--ink)" } : {});

  return (
    <div className="content">
      <style>{`
        .wb-table-wrap {
          background: #fff;
          border: 1px solid var(--line);
          border-radius: 8px;
          overflow-x: auto;
          -webkit-overflow-scrolling: touch;
        }
        @media (max-width: 900px) {
          .wb-table { min-width: 820px; }
        }
        @media (max-width: 600px) {
          .wb-title { font-size: 30px !important; }
        }
      `}</style>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 16, flexWrap: "wrap", marginBottom: 24 }}>
        <div>
          <div className="eyebrow" style={{ margin: 0 }}>
            {rows.length} project{rows.length === 1 ? "" : "s"}
            {due && ` · due ${new Date(`${due}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long" })}`}
          </div>
          <h1 className="wb-title" style={{ margin: "8px 0 0", font: "600 44px/1.05 var(--display)", letterSpacing: "-.02em" }}>Wrap-ups</h1>
        </div>
        <div style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
          {semesterPicker}
          <button type="button" className="btn btn-secondary" onClick={onShots}>Request screenshots only…</button>
        </div>
      </div>

      {data?.startUrl && (
        <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", padding: "12px 16px", background: "#fff", border: "1px solid var(--line)", borderRadius: 8, marginBottom: 20 }}>
          <span className="eyebrow" style={{ margin: 0 }}>PM start link</span>
          <code style={{ font: "400 14px var(--mono)", overflowWrap: "anywhere" }}>{data.startUrl.replace(/^https?:\/\//, "")}</code>
          <span style={{ color: "var(--ink-2)" }}>One link for every PM. It never expires; they sign in with BU and see their own projects.</span>
          <span style={{ flex: 1 }} />
          <CopyLinkButton value={data.startUrl} />
        </div>
      )}

      {data && !emailOn && (
        <div role="note" style={{ padding: "12px 16px", background: "var(--amber-fill)", color: "var(--amber-ink)", borderRadius: 8, marginBottom: 16 }}>
          <strong style={{ fontWeight: 600 }}>Email isn&rsquo;t set up here, so nobody is emailed.</strong>{" "}
          Send creates each PM&rsquo;s link for you to copy and send yourself. Reminders are off.
        </div>
      )}

      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
        <button
          type="button"
          className="btn btn-secondary"
          aria-expanded={asking === "send"}
          disabled={status !== "ready" || busy || plan.sendIds.length === 0}
          title={plan.sendIds.length === 0 ? "Nothing is not started" : undefined}
          style={bulkBtn(asking === "send")}
          onClick={() => { setConfirmErr(null); setAsking("send"); }}
        >
          Send to all not started
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          aria-expanded={asking === "remind"}
          disabled={status !== "ready" || busy || !emailOn || remindN === 0}
          title={!emailOn ? "Email isn't set up here" : remindN === 0 ? "Nobody can be reminded right now" : undefined}
          style={bulkBtn(asking === "remind")}
          onClick={() => { setConfirmErr(null); setAsking("remind"); }}
        >
          Remind all waiting
        </button>
        {data && !emailOn && <span style={{ fontSize: 13, color: "var(--ink-3)" }}>Reminders need email.</span>}
        <span style={{ flex: 1 }} />
        {status === "ready" && (
          <span style={mono}>
            {counts.not_started} NOT STARTED · {counts.with_pm} WITH PMS · {counts.with_lead} WITH LEADS · {counts.signed_off} SIGNED OFF
          </span>
        )}
      </div>

      {asking === "send" && (
        <InlineConfirm
          title={sendTitle}
          body={sendBody}
          confirmLabel={sendLabel}
          busy={busy}
          error={confirmErr}
          onConfirm={() => send(plan.sendIds, false, true)}
          onCancel={() => setAsking(null)}
        />
      )}
      {asking === "remind" && (
        <InlineConfirm
          title={`Remind all waiting? ${remindN} email${remindN === 1 ? "" : "s"} will go out.`}
          body={remindBody}
          confirmLabel={`Send ${remindN} email${remindN === 1 ? "" : "s"}`}
          busy={busy}
          error={confirmErr}
          onConfirm={() => send(plan.remindIds, true, true)}
          onCancel={() => setAsking(null)}
        />
      )}

      {actionErr && (
        <p role="alert" style={{ margin: "0 0 12px", color: "var(--red-ink)" }}>{actionErr}</p>
      )}
      {leadNote && (
        <div style={{ marginBottom: 12 }}>
          <ResultCard title={leadNote.title} tone={leadNote.error ? "error" : leadNote.body.startsWith("Nobody") ? "neutral" : "success"}>
            {leadNote.body}
          </ResultCard>
        </div>
      )}

      <LoadState
        status={status === "ready" && rows.length === 0 ? "empty" : status}
        what="wrap-ups"
        onRetry={() => load()}
        empty={{
          title: `No projects have a ${term} semester.`,
          body: "Pick another semester, or add this semester's projects first.",
          action: <Link href="/admin/import" className="btn btn-secondary">Add projects</Link>,
        }}
      >
        <div className="wb-table-wrap">
          <div role="table" aria-label={`${term} wrap-ups`} className="wb-table" style={{ ...table, border: 0, borderRadius: 0, overflow: "visible", gridTemplateColumns: COLS }}>
          <div role="row" style={headRow}>
            <span role="columnheader">Project</span>
            <span role="columnheader">PM</span>
            <span role="columnheader">Program lead</span>
            <span role="columnheader">State</span>
            <span role="columnheader">Last emailed</span>
            <span role="columnheader">Due</span>
            <span role="columnheader">Action</span>
          </div>
          {results && (
            <div role="row" style={fullRow}>
              <ResultsRow
                results={results.list}
                at={results.at}
                fallbackLink={data?.startUrl}
                names={Object.fromEntries(rows.map((r) => [r.key, r.pm]))}
              />
            </div>
          )}
          {(showAll ? rows : rows.slice(0, PAGE)).map((r) => (
            <BoardRowView
              key={r.key}
              r={r}
              term={term}
              emailOn={emailOn}
              leads={data?.leads ?? []}
              leadLabel={nameOf(r.lead)}
              canLead={!!actor && canChangeLead(actor, r.request)}
              busy={busy || rowBusy === r.key}
              onSend={(remind) => { setRowBusy(r.key); void send([r.key], remind, false); }}
              onLead={(v) => changeLead(r, v)}
              onEmailSaved={() => load(true)}
              onDelete={
                // The server's rule (DELETE /api/closeout/[token]): open, or submitted and this actor may sign off.
                r.request && (r.request.status === "open" || (r.request.status === "submitted" && !!actor && canApprove(actor, r.request.programLead)))
                  ? () => { setDelErr(null); setDelRow(r); }
                  : undefined
              }
            />
          ))}
          </div>
        </div>
        <ConfirmDialog
          open={!!delRow}
          danger
          title={delRow ? `Delete the ${term} wrap-up for ${delRow.title}?` : ""}
          body={
            delRow?.request?.status === "submitted"
              ? "The PM's submitted answers and screenshots are deleted. The project itself is not changed. Nobody is emailed. This can't be undone."
              : "The PM's draft and any screenshots are deleted, and their link stops working. The project itself is not changed. Nobody is emailed. This can't be undone."
          }
          confirmLabel="Delete wrap-up"
          busy={delBusy}
          error={delErr ?? undefined}
          onConfirm={doDelete}
          onCancel={() => setDelRow(null)}
        />
        {!showAll && rows.length > PAGE && (
          <p style={{ margin: "16px 0 0", color: "var(--ink-3)", fontSize: 13 }}>
            Showing {PAGE} of {rows.length}.{" "}
            <button type="button" onClick={() => setShowAll(true)} style={{ background: "none", border: 0, padding: 0, font: "inherit", color: "var(--ink)", textDecoration: "underline", cursor: "pointer" }}>
              Show all {rows.length}
            </button>
          </p>
        )}
      </LoadState>
    </div>
  );
}

function BoardRowView({
  r, term, emailOn, leads, leadLabel, canLead, busy, onSend, onLead, onEmailSaved, onDelete,
}: {
  r: BoardRow; term: string; emailOn: boolean; leads: { name: string; email: string }[]; leadLabel: string | null;
  canLead: boolean; busy: boolean; onSend: (remind: boolean) => void; onLead: (lead: string) => void; onEmailSaved: () => void; onDelete?: () => void;
}) {
  const s = rowState(r, leadLabel);
  const a = boardAction(r, { emailOn });
  const startedByPm = s.tags.includes("started_by_pm");
  // The add-email field shows where a send or a reminder has nowhere to go.
  const needsEmail = r.inTerm && (s.key === "not_started" ? !r.pmEmail : s.key === "with_pm" && !remindRecipient(r));
  const leadOptions = r.lead && !leads.some((l) => l.email === r.lead) ? [...leads, { name: r.lead, email: r.lead }] : leads;
  const leadLocked = s.key === "signed_off" || !canLead;
  const leadWhy = s.key === "signed_off"
    ? "Signed off: the lead can't change"
    : !canLead ? `Only ${leadLabel ?? "the program lead"} or a super admin can hand this on` : undefined;

  return (
    <div role="row" style={bodyRow}>
      <span role="cell" style={{ minWidth: 0 }}>
        {r.projectId ? (
          <Link href={`/admin/projects/${encodeURIComponent(r.projectId)}`} style={titleLink}>{r.title}</Link>
        ) : (
          <span style={{ fontWeight: 600 }}>&ldquo;{r.title}&rdquo;</span>
        )}
        {startedByPm && <> <Tag kind="started_by_pm" /></>}
        {!r.projectId && (
          <span style={{ display: "block", fontSize: 13, color: "var(--amber-ink)" }}>
            Not in Atlas yet. The lead creates or attaches it at sign-off.
          </span>
        )}
        {r.projectId && !r.inTerm && (
          <span style={{ display: "block", fontSize: 13, color: "var(--amber-ink)" }}>
            This project has no {term} semester yet. Sign-off adds it.
          </span>
        )}
      </span>
      <span role="cell" style={{ minWidth: 0 }}>
        {!needsEmail ? (
          <span title={r.pmEmail ?? undefined} style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {r.pm ?? <span style={{ color: "var(--ink-3)" }}>No PM</span>}
          </span>
        ) : (
          <PmEmailCell pm={r.pm} personId={r.pmPersonId} title={r.title} onSaved={onEmailSaved} />
        )}
      </span>
      <span role="cell" style={{ minWidth: 0 }}>
        <select
          aria-label={`Program lead for ${r.title}`}
          value={r.lead}
          disabled={leadLocked || busy || (!r.projectId && !r.request)}
          title={leadWhy}
          onChange={(e) => onLead(e.target.value)}
          style={cellSelect}
        >
          <option value="">No lead</option>
          {leadOptions.map((l) => <option key={l.email} value={l.email}>{l.name}</option>)}
        </select>
      </span>
      <span role="cell" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        <StatePill state={s} />
        {s.tags.includes("sent_back") && (
          <span title={r.request?.reviewNote ? `Note: ${r.request.reviewNote}` : undefined}><Tag kind="sent_back" /></span>
        )}
        {s.tags.includes("link_expired") && <Tag kind="link_expired" />}
      </span>
      <span role="cell" style={r.request?.emailedAt ? mono : { ...mono, color: "var(--ink-3)" }}>
        {r.request?.emailedAt ? shortDate(r.request.emailedAt) : "NEVER"}
      </span>
      <span role="cell" style={mono}>{r.request?.expiresAt ? shortDate(r.request.expiresAt) : "—"}</span>
      <span role="cell" style={{ display: "grid", gap: 2 }}>
        <RowAction r={r} a={a} busy={busy} onSend={onSend} />
        {onDelete && (
          <button type="button" onClick={onDelete} disabled={busy} aria-label={`Delete the wrap-up for ${r.title}`}
            style={{ background: "none", border: 0, padding: 0, font: "inherit", fontSize: 12, color: "var(--ink-3)", textDecoration: "underline", cursor: "pointer", justifySelf: "start" }}>
            Delete…
          </button>
        )}
      </span>
    </div>
  );
}

function RowAction({ r, a, busy, onSend }: { r: BoardRow; a: ReturnType<typeof boardAction>; busy: boolean; onSend: (remind: boolean) => void }) {
  const token = r.request?.token ?? "";
  if (a.kind === "review") {
    return <Link href={`/admin/closeout/${encodeURIComponent(token)}`} className="btn btn-primary" style={smallBtn}>Review</Link>;
  }
  if (a.kind === "open") {
    return <Link href={`/admin/closeout/${encodeURIComponent(token)}`} className="btn btn-secondary" style={smallBtn}>Open</Link>;
  }
  if (a.kind === "none") return <span style={{ color: "var(--ink-3)" }} title="The PM has the start link">—</span>;
  const label = a.kind === "send" ? "Send" : a.kind === "resend" ? "Resend" : a.againAt ? "Reminded" : "Remind";
  const to = a.kind === "send" ? r.pmEmail : remindRecipient(r);
  return (
    <>
      <button
        type="button"
        className="btn btn-secondary"
        style={smallBtn}
        disabled={busy || !!a.disabledReason}
        title={a.disabledReason ?? (to ? `Email ${to}` : undefined)}
        onClick={() => onSend(a.kind === "remind")}
      >
        {busy ? "…" : label}
      </button>
      {a.againAt ? (
        <span style={{ fontSize: 11, color: "var(--ink-3)" }}>Again {shortDate(new Date(a.againAt).toISOString()).toLowerCase()} {clock(a.againAt)}</span>
      ) : a.disabledReason === "Email isn't set up here" ? (
        <span style={{ fontSize: 11, color: "var(--ink-3)" }}>Email is off</span>
      ) : null}
    </>
  );
}
