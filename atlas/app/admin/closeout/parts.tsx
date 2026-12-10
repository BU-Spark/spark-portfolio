"use client";
// Pieces shared by the Wrap-ups board and "Request screenshots only": the inline
// confirmation, the PM email cell, the in-table result card, and the table styles
// (atlas-design-screens/wrapups.html, shots-mode.html).
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { CopyLinkButton } from "@/components/ui";

export const mono: CSSProperties = { font: "400 12px var(--mono)", color: "var(--ink-2)" };
// One grid for the whole table; each row is a subgrid of it, so a column is as
// wide as its widest cell (a per-row grid can't size columns to content).
export const headRow: CSSProperties = {
  display: "grid", gridTemplateColumns: "subgrid", gridColumn: "1 / -1", gap: 12, padding: "10px 16px", borderBottom: "1px solid var(--line)",
  font: "500 11px var(--mono)", letterSpacing: ".08em", textTransform: "uppercase", color: "var(--ink-3)",
};
export const bodyRow: CSSProperties = {
  display: "grid", gridTemplateColumns: "subgrid", gridColumn: "1 / -1", gap: 12, alignItems: "center", padding: "10px 16px", borderTop: "1px solid var(--line-soft)",
};
/** A row that spans every column (results, notes). */
export const fullRow: CSSProperties = { gridColumn: "1 / -1" };
export const table: CSSProperties = {
  display: "grid", background: "#fff", border: "1px solid var(--line)", borderRadius: 8, overflow: "hidden",
};
export const titleLink: CSSProperties = { fontWeight: 600, color: "var(--ink)", textDecoration: "none" };
export const cellSelect: CSSProperties = {
  height: 36, padding: "0 4px", border: "1px solid var(--field)", borderRadius: 6,
  font: "14px var(--body)", color: "var(--ink)", background: "#fff", minWidth: 0, width: "100%",
};
export const smallBtn: CSSProperties = { padding: 0, width: "100%" };

/** "2 DEC", "TODAY". */
export function shortDate(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  if (d.toDateString() === new Date(now).toDateString()) return "TODAY";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }).toUpperCase();
}
export const clock = (t: number | Date = Date.now()) =>
  new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** The mockup's inline alertdialog: question, consequence, the verb with the number, Cancel. */
export function InlineConfirm({
  title, body, confirmLabel, busy, error, onConfirm, onCancel,
}: {
  title: string; body: ReactNode; confirmLabel: string; busy?: boolean; error?: string | null;
  onConfirm: () => void; onCancel: () => void;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => { btn.current?.focus(); }, []);
  return (
    <div
      role="alertdialog"
      aria-labelledby="wb-confirm-q"
      onKeyDown={(e) => { if (e.key === "Escape" && !busy) onCancel(); }}
      style={{
        display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap", padding: "16px 20px", marginBottom: 16,
        background: "#fff", border: "1px solid var(--ink)", borderRadius: 8,
      }}
    >
      <div style={{ flex: 1, minWidth: 260 }}>
        <h2 id="wb-confirm-q" style={{ margin: "0 0 2px", font: "600 16px var(--display)" }}>{title}</h2>
        <span style={{ color: "var(--ink-2)" }}>{body}</span>
        {error && <p role="alert" style={{ margin: "6px 0 0", color: "var(--red-ink)" }}>{error}</p>}
      </div>
      <button ref={btn} type="button" className="btn btn-primary" disabled={busy} onClick={onConfirm}>
        {busy ? "Sending…" : confirmLabel}
      </button>
      <button type="button" className="btn btn-secondary" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  );
}

export interface SendResult {
  id: string;
  title: string;
  sent: boolean;
  to?: string;
  url?: string;
  reason?: string;
  recordFailed?: boolean;
}

/** "Who was told", as a card inside the table: one line per project. */
export function ResultsRow({
  results, at, fallbackLink, names = {},
}: { results: SendResult[]; at: number; fallbackLink?: string; names?: Record<string, string | null> }) {
  const allSent = results.every((r) => r.sent && !r.recordFailed);
  return (
    <div role="cell" style={{ padding: "10px 16px", borderTop: "1px solid var(--line-soft)", background: "var(--page)" }}>
      <div
        role="status"
        style={{
          display: "grid", gap: 8, padding: "10px 14px", borderRadius: 8,
          background: allSent ? "var(--teal-tint)" : "var(--line-soft)",
        }}
      >
        {results.map((r) => (
          <div key={r.id} style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ flex: 1, minWidth: 240 }}>
              {r.sent ? (
                <>
                  <strong style={{ fontWeight: 600 }}>{r.title}: sent. {names[r.id] || "The PM"} was emailed</strong> at {r.to}, today {clock(at)}.
                  {r.recordFailed && <> The send wasn&rsquo;t recorded, so the row may look unsent. Don&rsquo;t send it again.</>}
                </>
              ) : (
                <>
                  <strong style={{ fontWeight: 600 }}>{r.title}: nobody was emailed</strong> ({r.reason ?? "not sent"}).
                  {(r.url || fallbackLink) && (
                    <> Send them this link: <span style={mono}>{r.url || fallbackLink}</span></>
                  )}
                </>
              )}
            </span>
            {!r.sent && (r.url || fallbackLink) && <CopyLinkButton value={(r.url || fallbackLink)!} />}
          </div>
        ))}
      </div>
    </div>
  );
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The PM column when there is no email on file: an amber-bordered field and Add.
 * Saves to People (the PM's existing entry, or a new one under the PM's name),
 * which is where every send looks the address up.
 */
export function PmEmailCell({
  pm, personId, title, onSaved,
}: { pm: string | null; personId: string | null; title: string; onSaved: () => void }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!pm) return <span style={{ color: "var(--ink-3)", fontSize: 13 }}>No PM on this semester</span>;
  const id = `wb-em-${title.replace(/\W+/g, "-")}`;
  const save = async () => {
    const v = email.trim();
    if (!EMAIL_RE.test(v)) { setErr("Not a valid email address."); return; }
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/people", {
        method: personId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(personId ? { id: personId, email: v } : { action: "add", name: pm, email: v }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Not saved. Try again.");
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Not saved. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <span style={{ display: "grid", gap: 4, minWidth: 0 }}>
      <span style={{ display: "flex", gap: 6 }}>
        <label htmlFor={id} style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)" }}>
          PM email for {title}
        </label>
        <input
          id={id}
          type="email"
          className="fld"
          placeholder="add email@bu.edu"
          title={`${pm}'s email`}
          value={email}
          aria-invalid={err ? "true" : undefined}
          onChange={(e) => setEmail(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void save(); }}
          style={{ minWidth: 0, flex: 1, height: 36, padding: "0 8px", fontSize: 13, borderColor: err ? undefined : "var(--amber-ink)" }}
        />
        <button type="button" className="btn btn-secondary" style={{ padding: "0 10px" }} disabled={busy} onClick={save}>
          {busy ? "Adding…" : "Add"}
        </button>
      </span>
      {err && <span role="alert" style={{ color: "var(--red-ink)", fontSize: 13 }}>{err}</span>}
    </span>
  );
}
