"use client";
// Every list has three states besides "ready": loading (skeleton), empty (with a
// next step) and error (with Retry). LoadState renders the right one, or its
// children when ready. Skeleton is exported for custom loading shapes.
import type { ReactNode } from "react";

const card = {
  padding: 24, background: "#fff", border: "1px solid var(--line)", borderRadius: 8,
} as const;
const mono = {
  font: "500 11px var(--mono)", letterSpacing: ".08em", textTransform: "uppercase", color: "var(--ink-3)",
} as const;

/** Pulsing bars (the .sk class: 1.4s, off under prefers-reduced-motion). */
export function Skeleton({ lines = 3, label = "Loading…" }: { lines?: number; label?: string }) {
  const widths = ["82%", "64%", "73%", "58%", "77%"];
  return (
    <div role="status" aria-label={label} style={{ ...card, display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="sk" style={{ height: 28, width: "40%", background: "var(--line)", borderRadius: 4 }} />
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="sk" style={{ height: 14, width: widths[i % widths.length] }} />
      ))}
      <span style={mono}>{label}</span>
    </div>
  );
}

export function LoadState({
  status,
  what = "this",
  empty,
  errorText = "Nothing was changed. Check your connection and try again.",
  onRetry,
  children,
}: {
  status: "loading" | "error" | "empty" | "ready";
  /** Noun for the messages: "projects" → "Loading projects…", "Couldn't load projects." */
  what?: string;
  /** Empty state: what's (not) here and the next step. */
  empty?: { title: ReactNode; body?: ReactNode; action?: ReactNode };
  errorText?: ReactNode;
  onRetry?: () => void;
  children?: ReactNode;
}) {
  if (status === "loading") return <Skeleton label={`Loading ${what}…`} />;
  if (status === "error") {
    return (
      <div role="alert" style={{ ...card, border: "1px solid var(--danger)" }}>
        <p style={{ margin: "0 0 4px", fontSize: 16, fontWeight: 500 }}>Couldn&rsquo;t load {what}.</p>
        <p style={{ margin: "0 0 14px", color: "var(--ink-2)" }}>{errorText}</p>
        {onRetry && <button type="button" className="btn btn-secondary" onClick={onRetry}>Retry</button>}
      </div>
    );
  }
  if (status === "empty") {
    return (
      <div style={card}>
        <p style={{ margin: "0 0 4px", fontSize: 16, fontWeight: 500 }}>{empty?.title ?? `No ${what} yet.`}</p>
        {empty?.body != null && <p style={{ margin: "0 0 14px", color: "var(--ink-2)" }}>{empty.body}</p>}
        {empty?.action}
      </div>
    );
  }
  return <>{children}</>;
}

/** "Part of this list didn't load." — keep the rows that did, offer Retry for the rest. */
export function PartialLoad({ what = "this list", onRetry }: { what?: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      style={{
        display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", padding: "12px 16px",
        borderRadius: 8, background: "var(--red-fill)", color: "var(--red-ink)", margin: "12px 0",
      }}
    >
      <span style={{ flex: 1 }}>Part of {what} didn&rsquo;t load. What you see is not everything.</span>
      {onRetry && <button type="button" className="btn btn-secondary" onClick={onRetry}>Retry</button>}
    </div>
  );
}
