"use client";
// One field's change, as the review page shows it: a word diff for long text,
// old → new for short values, +/− chips for lists, and "new, nothing before" when
// there was no value. Uses lib/worddiff.ts.
import type { CSSProperties, ReactNode } from "react";
import { wordDiff } from "@/lib/worddiff";

const ins: CSSProperties = { background: "var(--teal-tint-2)", color: "var(--teal-ink)", textDecoration: "none" };
const del: CSSProperties = { background: "var(--red-fill)", color: "var(--red-ink)" };
const chip: CSSProperties = {
  display: "inline-flex", alignItems: "center", padding: "3px 9px", border: "1px solid var(--field)",
  borderRadius: 4, background: "#fff", font: "400 12px var(--mono)", color: "var(--ink)",
};
const muted: CSSProperties = { fontFamily: "var(--body)", color: "var(--ink-3)" };

/** Long prose gets a word diff; anything else is a short value. */
const isLong = (s: string) => s.length > 80 || s.trim().split(/\s+/).length > 6;
/** URLs, handles and codes read better in mono. */
const looksCode = (s: string) => !/\s/.test(s) && /[./@]/.test(s);

export function diffKind(before: unknown, after: unknown): "list" | "text" | "short" {
  if (Array.isArray(before) || Array.isArray(after)) return "list";
  return isLong(String(before ?? "")) || isLong(String(after ?? "")) ? "text" : "short";
}

function Value({ before, after }: { before: string | string[] | null | undefined; after: string | string[] | null | undefined }) {
  const kind = diffKind(before, after);
  if (kind === "list") {
    const a = (Array.isArray(before) ? before : before ? [before] : []).filter(Boolean);
    const b = (Array.isArray(after) ? after : after ? [after] : []).filter(Boolean);
    const out: ReactNode[] = [];
    for (const v of b) out.push(
      <span key={`b-${v}`} style={a.includes(v) ? chip : { ...chip, ...ins, borderColor: "var(--teal-tint-2)" }}>
        {a.includes(v) ? v : `+ ${v}`}
      </span>
    );
    for (const v of a) if (!b.includes(v)) out.push(
      <span key={`a-${v}`} style={{ ...chip, ...del, borderColor: "var(--red-fill)", textDecoration: "line-through" }}>− {v}</span>
    );
    return <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{out}</span>;
  }
  const a = String(before ?? "").trim();
  const b = String(after ?? "").trim();
  const mono = looksCode(a || b);
  const font: CSSProperties = mono ? { font: "13px var(--mono)" } : {};
  if (!a) {
    return <span style={{ ...font, color: "var(--teal-ink)" }}>{b} <span style={muted}>new, nothing before</span></span>;
  }
  if (!b) {
    return <span style={font}><del style={{ color: "var(--red-ink)" }}>{a}</del> <span style={muted}>removed, now empty</span></span>;
  }
  if (kind === "text") {
    const parts = wordDiff(a, b);
    if (parts) {
      return (
        <span>
          {parts.map((p, i) =>
            p.op === "same" ? <span key={i}>{p.text}</span>
              : p.op === "add" ? <ins key={i} style={ins}>{p.text}</ins>
              : <del key={i} style={del}>{p.text}</del>
          )}
        </span>
      );
    }
  }
  return (
    <span style={font}>
      <del style={{ color: "var(--red-ink)" }}>{a}</del> → <span style={{ color: "var(--teal-ink)" }}>{b}</span>
    </span>
  );
}

export function FieldDiff({
  label,
  before,
  after,
  last = false,
  id,
}: {
  label: ReactNode;
  before: string | string[] | null | undefined;
  after: string | string[] | null | undefined;
  /** Drop the bottom rule on the last row of a group. */
  last?: boolean;
  id?: string;
}) {
  return (
    <div
      id={id}
      style={{
        display: "grid", gridTemplateColumns: "180px minmax(0,1fr)", gap: 16, padding: "14px 0",
        borderBottom: last ? "none" : "1px solid var(--line)", overflowWrap: "anywhere",
      }}
    >
      <span style={{ fontWeight: 600 }}>{label}</span>
      <Value before={before} after={after} />
    </div>
  );
}
