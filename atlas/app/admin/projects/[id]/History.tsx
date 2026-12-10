"use client";
// History: wrap-ups, screenshot requests and completion checks, newest first. A
// wrap-up row opens its review page; an open screenshot link can be copied.
import Link from "next/link";
import { CopyLinkButton, LoadState, StatePill } from "@/components/ui";
import { shortDate } from "./bits";
import type { HistoryItem } from "./wrapups";

const row: React.CSSProperties = {
  display: "grid", gridTemplateColumns: "110px minmax(0,1fr) auto", gap: 16, alignItems: "center",
  padding: "12px 16px", borderBottom: "1px solid var(--line-soft)", color: "var(--ink)",
};

export function History({ items, failed, onRetry }: { items: HistoryItem[]; failed: boolean; onRetry: () => void }) {
  return (
    <LoadState
      status={failed ? "error" : items.length ? "ready" : "empty"}
      what="this project's history"
      onRetry={onRetry}
      errorText="The rest of the page is fine. Try again in a moment."
      empty={{
        title: "Nothing here yet.",
        body: "Wrap-ups, screenshot requests and completion checks show here once there are some. Ask the PM for a wrap-up from the top of the page.",
      }}
    >
      <ul role="list" style={{ listStyle: "none", margin: 0, padding: 0, background: "#fff", border: "1px solid var(--line)", borderRadius: 8 }}>
        {items.map((it, i) => (
          <li key={it.key} className={it.href ? "row-hover" : undefined}
            style={{ ...row, ...(i === items.length - 1 ? { borderBottom: 0 } : {}) }}>
            <span style={{ font: "400 12px var(--mono)", color: "var(--ink-2)" }}>{shortDate(it.at)}</span>
            <span style={{ minWidth: 0 }}>
              {it.href ? <Link href={it.href} className="link" style={{ fontWeight: 400, color: "var(--ink)" }}>{it.text}</Link> : it.text}
            </span>
            <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>
              {it.check ? (
                <span style={{ color: it.check.passed ? "var(--ink)" : "var(--red-ink)" }}>
                  {it.check.passed ? "✓ Passed" : "✕ Failed"} · {it.check.detail}
                </span>
              ) : it.view ? (
                <StatePill state={it.view.state} withTags />
              ) : null}
              {it.copyUrl && <CopyLinkButton value={it.copyUrl} />}
            </span>
          </li>
        ))}
      </ul>
    </LoadState>
  );
}
