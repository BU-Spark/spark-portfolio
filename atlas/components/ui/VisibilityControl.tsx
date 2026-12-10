"use client";
// "Who can see it": the visibility label, its plain-words meaning, the two verbs
// that apply, and "Preview as the public". Going public or back to draft opens an
// inline confirmation (role=alertdialog) that says what becomes visible, that
// nobody is emailed, and shows a public preview. Restricted is never offered
// here; it is set only under Advanced.
//
// The component never writes anything itself: onChange does (PATCH
// /api/projects/[id] with { visibility }, which also dual-writes `published`).
// Throw from onChange to show the failure in place.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Visibility } from "@/lib/data";
import {
  VISIBILITY_MEANING, VISIBILITY_VERB, visibilityMoves, visibilityNeedsConfirm,
} from "@/lib/labels";
import { VisibilityLabel } from "./marks";
import { returnFocus } from "./dialogs";

type Target = Exclude<Visibility, "restricted">;

const list = (xs: string[]) =>
  xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

export function VisibilityControl({
  value,
  title,
  onChange,
  blockers = [],
  disabledReason,
  previewHref,
  preview,
  screenshots,
}: {
  value: Visibility;
  /** Project title, for the confirmation ("Add GBH: Beach Equity to the public gallery?"). */
  title: string;
  onChange: (next: Target) => Promise<void> | void;
  /** requiredToLeaveDraft(project). While Draft, both verbs are disabled with this reason. */
  blockers?: string[];
  /** Read-only (another team's project, not the lead…): every verb disabled, reason shown. */
  disabledReason?: string;
  /** "Preview as the public ↗" target, e.g. /projects/<slug>?preview=1. */
  previewHref?: string;
  /** Public preview card shown inside the "Add to public gallery" confirmation. */
  preview?: ReactNode;
  /** Screenshot count, for "…tech, topics and 2 screenshots". */
  screenshots?: number;
}) {
  const [confirming, setConfirming] = useState<Target | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headId = useId();
  const confirmRef = useRef<HTMLDivElement>(null);

  // The verb button that opened the confirmation; Esc/Cancel puts focus back on it.
  const opener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!confirming) return;
    confirmRef.current?.querySelector<HTMLElement>("button")?.focus();
    return () => returnFocus(opener.current);
  }, [confirming]);

  const draftBlocked = value === "hidden" && blockers.length > 0;
  const reason = disabledReason ?? (draftBlocked ? `Can't leave Draft yet: add ${list(blockers)}.` : null);

  const run = async (to: Target) => {
    setBusy(true);
    setError(null);
    try {
      await onChange(to);
      setConfirming(null);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Not changed: the connection dropped. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const shots = screenshots == null ? "screenshots" : screenshots === 1 ? "1 screenshot" : `${screenshots} screenshots`;
  const previewLink = previewHref ? (
    <a href={previewHref} target="_blank" rel="noopener" className="link">Preview as the public ↗</a>
  ) : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div
        style={{
          padding: "18px 20px", background: "#fff", border: "1px solid var(--line)", borderRadius: 8,
          display: "flex", flexDirection: "column", gap: 10,
        }}
      >
        <span style={{ font: "500 11px var(--mono)", letterSpacing: ".08em", textTransform: "uppercase", color: "var(--ink-3)" }}>
          Who can see it
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <VisibilityLabel value={value} />
          <span style={{ color: "var(--ink-2)" }}>{VISIBILITY_MEANING[value]}</span>
        </div>
        {value === "restricted" ? (
          <span style={{ fontSize: 13, color: "var(--ink-2)" }}>Change it under Advanced.</span>
        ) : (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {visibilityMoves(value).map((to) => {
              const leavesDraft = value === "hidden";
              return (
                <button
                  key={to}
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy || !!disabledReason || (leavesDraft && draftBlocked)}
                  onClick={(e) => (visibilityNeedsConfirm(to) ? (opener.current = e.currentTarget, setError(null), setConfirming(to)) : run(to))}
                >
                  {VISIBILITY_VERB[to]}
                </button>
              );
            })}
          </div>
        )}
        {reason && <span style={{ fontSize: 13, color: "var(--ink-2)" }}>{reason}</span>}
        {previewLink && <span>{previewLink}</span>}
        {error && !confirming && <span role="alert" style={{ color: "var(--red-ink)" }}>{error}</span>}
      </div>

      {confirming && (
        <div
          ref={confirmRef}
          role="alertdialog"
          aria-labelledby={headId}
          onKeyDown={(e) => { if (e.key === "Escape" && !busy) setConfirming(null); }}
          style={{ padding: 20, background: "#fff", border: "1px solid var(--ink)", borderRadius: 8 }}
        >
          <h2 id={headId} style={{ margin: "0 0 8px", font: "600 18px var(--display)" }}>
            {confirming === "public" ? `Add ${title} to the public gallery?` : `Move ${title} back to draft?`}
          </h2>
          <p style={{ margin: "0 0 16px", color: "var(--ink-2)" }}>
            {confirming === "public"
              ? `Everyone on the internet will be able to see the title, client organisation, public summary, links, tech, topics and ${shots}. Students' names are never shown. Nobody is emailed.`
              : "Only admins will see it. It comes off the public gallery and out of BU-visible lists. Nobody is emailed."}
          </p>
          {confirming === "public" && preview != null && <div style={{ margin: "0 0 16px" }}>{preview}</div>}
          {error && <p role="alert" style={{ margin: "0 0 16px", color: "var(--red-ink)" }}>{error}</p>}
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(confirming)}>
              {busy ? "Saving…" : VISIBILITY_VERB[confirming]}
            </button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setConfirming(null)}>
              Cancel
            </button>
            {previewLink && <span style={{ marginLeft: 8 }}>{previewLink}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
