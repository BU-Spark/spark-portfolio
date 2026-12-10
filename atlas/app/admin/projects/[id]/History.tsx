"use client";
// History: wrap-ups, screenshot requests and completion checks, newest first. A
// wrap-up row opens its review page; an open screenshot link can be copied or cancelled.
import { useState } from "react";
import Link from "next/link";
import { ConfirmDialog, CopyLinkButton, LoadState, StatePill } from "@/components/ui";
import { shortDate } from "./bits";
import type { HistoryItem } from "./wrapups";

const row: React.CSSProperties = {
  display: "grid", gridTemplateColumns: "110px minmax(0,1fr) auto", gap: 16, alignItems: "center",
  padding: "12px 16px", borderBottom: "1px solid var(--line-soft)", color: "var(--ink)",
};
const linkBtn: React.CSSProperties = {
  background: "none", border: 0, padding: 0, font: "inherit", fontSize: 12, color: "var(--ink-3)", textDecoration: "underline", cursor: "pointer",
};

export function History({ items, failed, onRetry, onChanged }: {
  items: HistoryItem[]; failed: boolean; onRetry: () => void; onChanged: () => void;
}) {
  const [cancelling, setCancelling] = useState<HistoryItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const doCancel = async () => {
    if (!cancelling?.cancelToken) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/upload-requests/${encodeURIComponent(cancelling.cancelToken)}`, { method: "DELETE" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Not cancelled. Try again.");
      setCancelling(null);
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Not cancelled. Try again.");
    } finally {
      setBusy(false);
    }
  };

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
              {it.cancelToken && (
                <button type="button" style={linkBtn} onClick={() => { setErr(null); setCancelling(it); }}
                  aria-label={`Cancel: ${it.text}`}>
                  Cancel…
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={!!cancelling}
        danger
        title="Cancel this screenshot request?"
        body="The link stops working and any screenshots the PM uploaded to it are deleted. The project's own screenshots are not changed. Nobody is emailed. This can't be undone."
        confirmLabel="Cancel request"
        cancelLabel="Keep it"
        busy={busy}
        error={err ?? undefined}
        onConfirm={doCancel}
        onCancel={() => setCancelling(null)}
      />
    </LoadState>
  );
}
