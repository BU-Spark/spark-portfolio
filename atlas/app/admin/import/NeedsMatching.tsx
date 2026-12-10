"use client";
// Step 3: Needs matching. Every row gets one of three answers ("Create a new
// project" / "This is {project}" / "Not a project"); nothing is written until the
// page's submit. Below it: the "Not a project" list with Undo, and the tracker
// names Atlas remembers (aliases written by "This is…"), each of which can be
// forgotten. Rows carry staff names, which are admin-only; this page is admin-only.
import { useMemo, useState } from "react";
import Link from "next/link";
import type { InboxRow } from "@/lib/db";
import type { Project } from "@/lib/types";
import { orgLabel } from "@/components/admin/ActorContext";
import { ConfirmDialog, FieldPill, LoadState, PartialLoad, SearchPicker, Tag } from "@/components/ui";
import type { Answer, MatchRow } from "./plan";
import { card, help, mono13 } from "./bits";

export interface AliasEntry { nameKey: string; projectId: string; createdAt: string }
type Status = "loading" | "error" | "ready";

async function post(body: Record<string, unknown>): Promise<string | null> {
  try {
    const r = await fetch("/api/inbox", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (r.ok) return null;
    return (await r.json().catch(() => null))?.error || `Not saved (HTTP ${r.status}).`;
  } catch {
    return "Couldn't reach Atlas. Check your connection and try again.";
  }
}

const radio = { width: 16, height: 16, margin: 0, accentColor: "var(--teal-deep)", flex: "none" } as const;
const SUMMARY_CLIP = 180;

export function NeedsMatching({
  rows, answers, setAnswer, status, onRetry, projects, isSuper, disabled,
}: {
  rows: MatchRow[];
  answers: Record<string, Answer | undefined>;
  setAnswer: (key: string, a: Answer | undefined) => void;
  /** Loading state of the rows already in Needs matching. */
  status: Status;
  onRetry: () => void;
  projects: Project[];
  isSuper: boolean;
  disabled: boolean;
}) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? rows.filter((r) => [r.name, ...r.meta].some((v) => v.toLowerCase().includes(t))) : rows;
  }, [rows, q]);

  const sourceRows = rows.filter((r) => r.required).length;
  if (status !== "ready" && !sourceRows) {
    return <LoadState status={status} what="the rows that need matching" onRetry={onRetry} />;
  }
  if (!rows.length) {
    return (
      <LoadState
        status="empty"
        empty={{
          title: "Nothing needs matching.",
          body: "Every tracker row is accounted for. Rows the nightly sync or an import can't match will show up here.",
        }}
      />
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {status === "error" && <PartialLoad what="the rows already in Needs matching" onRetry={onRetry} />}
      {status === "loading" && <p style={help}>Loading the rows already in Needs matching…</p>}
      {rows.length > 8 && (
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <label htmlFor="nm-filter" style={{ fontWeight: 500 }}>Filter rows</label>
          <input id="nm-filter" className="fld" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="Name, client, course, PM" style={{ maxWidth: 320 }} />
          {q.trim() && <span style={help}>{shown.length} of {rows.length} match</span>}
        </div>
      )}
      {q.trim() && !shown.length && (
        <LoadState status="empty" empty={{
          title: `No rows match “${q.trim()}”.`,
          action: <button type="button" className="btn" onClick={() => setQ("")}>Clear the filter</button>,
        }} />
      )}
      {shown.length > 1 && (
        <div role="group" aria-label="Same answer for every row shown" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span style={help}>Same answer for all {shown.length}{q.trim() ? " shown" : ""}:</span>
          <button type="button" className="btn" disabled={disabled} onClick={() => shown.forEach((r) => setAnswer(r.key, { kind: "create" }))}>
            Create new projects
          </button>
          <button type="button" className="btn" disabled={disabled} onClick={() => shown.forEach((r) => setAnswer(r.key, { kind: "dismiss" }))}>
            Not a project
          </button>
          <button type="button" className="tlink" disabled={disabled} onClick={() => shown.forEach((r) => setAnswer(r.key, undefined))}>
            Clear answers
          </button>
        </div>
      )}
      {shown.map((r) => (
        <MatchCard key={r.key} row={r} answer={answers[r.key]} setAnswer={(a) => setAnswer(r.key, a)}
          projects={projects} isSuper={isSuper} disabled={disabled} />
      ))}
    </div>
  );
}

function MatchCard({
  row, answer, setAnswer, projects, isSuper, disabled,
}: {
  row: MatchRow;
  answer: Answer | undefined;
  setAnswer: (a: Answer | undefined) => void;
  projects: Project[];
  isSuper: boolean;
  disabled: boolean;
}) {
  const [more, setMore] = useState(false);
  const name = `m-${row.key}`;
  const unanswered = !answer || (answer.kind === "merge" && !answer.projectId);
  const flag = row.required && unanswered;
  // "This is…" can only name a project of the row's own team (mergeInboxRow checks both sides).
  const options = useMemo(
    () => projects
      .filter((p) => !row.org || (p.ownerOrg ?? "spark") === row.org)
      .map((p) => ({ id: p.id, label: p.title, meta: [p.partner, p.runs.map((x) => x.term).filter(Boolean).slice(-1)[0]].filter(Boolean).join(" · ") })),
    [projects, row.org]
  );
  const merge = answer?.kind === "merge" ? answer : null;
  const label = (on: boolean): React.CSSProperties => ({
    display: "flex", gap: 10, alignItems: "center", fontWeight: on ? 600 : 400, cursor: disabled ? "default" : "pointer",
  });
  const long = !!row.summary && row.summary.length > SUMMARY_CLIP;

  return (
    <fieldset
      disabled={disabled}
      style={{
        ...card, margin: 0, padding: "16px 20px", minWidth: 0,
        borderColor: flag ? "var(--amber-ink)" : "var(--line)",
        display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 20,
      }}
    >
      <legend style={{ float: "left", padding: 0, width: "auto", minWidth: 0 }}>
        <span style={{ display: "block", ...mono13, overflowWrap: "anywhere" }}>“{row.name}”</span>
        <span style={{ ...help, color: "var(--ink-3)" }}>{row.meta.join(" · ") || "No other details"}</span>
        <span style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
          {flag && <FieldPill kind="required" />}
          {!row.required && <Tag tone="neutral">From the tracker sync</Tag>}
          {isSuper && row.org && <Tag tone="neutral">{orgLabel(row.org)} tracker</Tag>}
          {(row.seenCount ?? 0) > 1 && (
            <span title="How many tracker syncs have sent this same row. A high count means it keeps coming back.">
              <Tag tone={(row.seenCount ?? 0) >= 3 ? "amber" : "neutral"}>seen {row.seenCount} times</Tag>
            </span>
          )}
        </span>
        {row.summary && (
          <span style={{ display: "block", ...help, marginTop: 6 }}>
            {more || !long ? row.summary : `${row.summary.slice(0, SUMMARY_CLIP)}…`}{" "}
            {long && (
              <button type="button" className="tlink" aria-expanded={more} onClick={() => setMore((m) => !m)}>
                {more ? "Show less" : "Show more"}
              </button>
            )}
          </span>
        )}
      </legend>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
        <label style={label(answer?.kind === "create")}>
          <input type="radio" name={name} style={radio} checked={answer?.kind === "create"}
            onChange={() => setAnswer({ kind: "create" })} />
          Create a new project
        </label>
        <label style={label(!!merge)}>
          <input type="radio" name={name} style={radio} checked={!!merge}
            onChange={() => setAnswer(row.candidate
              ? { kind: "merge", projectId: row.candidate.id, title: row.candidate.title }
              : { kind: "merge", projectId: "", title: "" })} />
          <span>
            This is {row.candidate ? row.candidate.title : merge?.projectId ? merge.title : "an existing project…"}{" "}
            <span style={{ color: "var(--ink-3)", fontWeight: 400 }}>(Atlas will remember the name)</span>
          </span>
        </label>
        {merge && !row.candidate && (
          <div style={{ paddingLeft: 26, display: "flex", flexDirection: "column", gap: 6 }}>
            {merge.projectId ? (
              <span style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <Link href={`/admin/projects/${merge.projectId}`} className="link" target="_blank">Open {merge.title}</Link>
                <button type="button" className="tlink" onClick={() => setAnswer({ kind: "merge", projectId: "", title: "" })}>
                  Choose another project
                </button>
              </span>
            ) : (
              <SearchPicker
                id={`pick-${row.key}`}
                label="Which project is it?"
                placeholder="Type a project title"
                options={options}
                onSelect={(o) => setAnswer({ kind: "merge", projectId: o.id, title: o.label })}
              />
            )}
          </div>
        )}
        <label style={label(answer?.kind === "dismiss")}>
          <input type="radio" name={name} style={radio} checked={answer?.kind === "dismiss"}
            onChange={() => setAnswer({ kind: "dismiss" })} />
          {row.candidate ? "Leave this brief out" : "Not a project (can be undone)"}
        </label>
        {answer && (
          <button type="button" className="tlink" style={{ alignSelf: "flex-start", marginTop: 2 }} onClick={() => setAnswer(undefined)}>
            Clear answer
          </button>
        )}
      </div>
    </fieldset>
  );
}

/** "Not a project" rows, each with Undo (back to Needs matching). */
export function NotAProject({
  rows, status, onRetry, onChanged, open,
}: { rows: InboxRow[]; status: Status; onRetry: () => void; onChanged: () => void; open: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const undo = async (r: InboxRow) => {
    setBusy(r.id);
    setMsg(null);
    const err = await post({ action: "restore", id: r.id });
    setBusy(null);
    setMsg(err ? { ok: false, text: `“${r.rawName}” was not moved: ${err}` } : { ok: true, text: `“${r.rawName}” needs matching again. It is in step 3.` });
    if (!err) onChanged();
  };
  const undoAll = async () => {
    setBusy("all");
    setMsg(null);
    const errs = await Promise.all(rows.map((r) => post({ action: "restore", id: r.id })));
    setBusy(null);
    const failed = errs.filter(Boolean).length;
    setMsg(failed
      ? { ok: false, text: `${rows.length - failed} of ${rows.length} moved back; ${failed} were not: ${errs.find(Boolean)}` }
      : { ok: true, text: `All ${rows.length} need matching again. They are in step 3.` });
    onChanged();
  };
  return (
    <details id="not-a-project" open={open} style={{ marginTop: 20 }}>
      <summary style={{ cursor: "pointer", color: "var(--teal-deep)", fontWeight: 500 }}>
        Not a project{status === "ready" ? ` · ${rows.length}` : ""}
      </summary>
      <div style={{ marginTop: 10 }}>
        {msg && (
          <p role={msg.ok ? "status" : "alert"} style={{ margin: "0 0 10px", color: msg.ok ? "var(--teal-ink)" : "var(--red-ink)" }}>{msg.text}</p>
        )}
        <LoadState
          status={status === "ready" ? (rows.length ? "ready" : "empty") : status}
          what="the Not a project list"
          onRetry={onRetry}
          empty={{ title: "Nothing is marked Not a project.", body: "Rows you mark Not a project in step 3 collect here, and can be undone." }}
        >
          {rows.length > 1 && (
            <button type="button" className="btn" style={{ marginBottom: 10 }} disabled={busy !== null} onClick={undoAll}>
              {busy === "all" ? "Moving…" : `Undo all ${rows.length}: needs matching again`}
            </button>
          )}
          {/* One grid, subgrid rows (as closeout/parts.tsx): the date and button line up down the list. */}
          <div style={{ ...card, display: "grid", gridTemplateColumns: "minmax(0,1fr) auto auto" }}>
            {rows.map((r, i) => (
              <div key={r.id} style={{
                display: "grid", gridTemplateColumns: "subgrid", gridColumn: "1 / -1", gap: 12, alignItems: "center",
                padding: "10px 16px", borderTop: i ? "1px solid var(--line-soft)" : undefined,
              }}>
                <span style={{ ...mono13, overflowWrap: "anywhere" }}>“{r.rawName}”</span>
                <span style={{ color: "var(--ink-3)" }}>Last seen {new Date(r.lastSeen).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>
                <button type="button" className="btn" disabled={busy !== null} onClick={() => undo(r)}
                  aria-label={busy === r.id ? undefined : `Undo: needs matching again, “${r.rawName}”`}>
                  {busy === r.id ? "Moving…" : "Undo: needs matching again"}
                </button>
              </div>
            ))}
          </div>
        </LoadState>
      </div>
    </details>
  );
}

/** Tracker names Atlas matches to a project because someone said "This is…". */
export function RememberedNames({
  aliases, projects, status, onChanged,
}: { aliases: AliasEntry[]; projects: Project[]; status: Status; onChanged: () => void }) {
  const [forget, setForget] = useState<AliasEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const title = (id: string) => projects.find((p) => p.id === id)?.title ?? id;
  if (status !== "ready") return null;
  return (
    <details style={{ marginTop: 12 }}>
      <summary style={{ cursor: "pointer", color: "var(--teal-deep)", fontWeight: 500 }}>
        Names Atlas remembers · {aliases.length}
      </summary>
      <p style={{ ...help, margin: "8px 0 10px" }}>
        A tracker name here matches its project on every sync. Forget one and that name comes back to Needs matching on the next sync.
      </p>
      {done && <p role="status" style={{ margin: "0 0 10px", color: "var(--teal-ink)" }}>{done}</p>}
      {!aliases.length ? (
        <p style={help}>No names yet. Answering “This is…” in step 3 adds one.</p>
      ) : (
        <div style={card}>
          {aliases.map((a, i) => (
            <div key={a.nameKey} style={{
              display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", padding: "10px 16px",
              borderTop: i ? "1px solid var(--line-soft)" : undefined,
            }}>
              <span style={{ ...mono13, flex: "1 1 200px", minWidth: 0, overflowWrap: "anywhere" }}>{a.nameKey}</span>
              <span aria-hidden="true" style={{ color: "var(--teal-deep)" }}>→</span>
              <Link href={`/admin/projects/${a.projectId}`} className="link" style={{ flex: "1 1 200px" }}>{title(a.projectId)}</Link>
              <button type="button" className="tlink" onClick={() => { setErr(null); setDone(null); setForget(a); }}>Forget this name</button>
            </div>
          ))}
        </div>
      )}
      <ConfirmDialog
        open={!!forget}
        title={`Forget “${forget?.nameKey ?? ""}”?`}
        body={forget ? `The next tracker sync won't match this name to ${title(forget.projectId)}. It will come back to Needs matching.` : null}
        confirmLabel="Forget name"
        danger
        busy={busy}
        error={err}
        onCancel={() => setForget(null)}
        onConfirm={async () => {
          if (!forget) return;
          setBusy(true);
          const e = await post({ action: "remove-alias", nameKey: forget.nameKey });
          setBusy(false);
          if (e) return setErr(e);
          setDone(`Forgot “${forget.nameKey}”. Nobody was emailed.`);
          setForget(null);
          onChanged();
        }}
      />
    </details>
  );
}
