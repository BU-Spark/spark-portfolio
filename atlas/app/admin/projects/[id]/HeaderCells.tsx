"use client";
// The three header cells: Who can see it (visibility + its inline confirmation),
// Latest wrap-up (state, or the two "Ask the PM" actions), Missing (chips).
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Visibility } from "@/lib/data";
import { VISIBILITY_MEANING, VISIBILITY_VERB, ageLabel, visibilityMoves, visibilityNeedsConfirm } from "@/lib/labels";
import { MISSING_FIELDS, type MissingField } from "@/lib/missing-info";
import { MissingChips, ResultCard, StatePill, VisibilityLabel, monoLabel, returnFocus } from "@/components/ui";
import RequestUpload from "@/components/RequestUpload";
import { ago } from "./bits";
import type { WrapUpView } from "./wrapups";

type Target = Exclude<Visibility, "restricted">;

const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

export function HeaderCells({
  projectId, title, visibility, blockers, lockedReason, onVisibility, previewHref, preview, shots,
  latest, latestTerm, pm, pmEmail, emailReady, editable, missing,
}: {
  projectId: string;
  title: string;
  visibility: Visibility;
  /** requiredToLeaveDraft of the SAVED record. */
  blockers: string[];
  /** Why the verbs are off right now (read-only, unsaved edits). */
  lockedReason: string | null;
  onVisibility: (next: Target) => Promise<void>;
  previewHref: string | null;
  preview: ReactNode;
  shots: number;
  latest: WrapUpView | null;
  /** Newest semester on the project, for "Ask the PM for a wrap-up". */
  latestTerm: string | null;
  pm: string | null;
  pmEmail: string | null;
  emailReady: boolean;
  editable: boolean;
  missing: MissingField[];
}) {
  const router = useRouter();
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

  const draftBlocked = visibility === "hidden" && blockers.length > 0;
  const reason = lockedReason ?? (draftBlocked ? `Can't leave Draft yet: add ${list(blockers)}.` : null);

  const move = async (to: Target) => {
    setBusy(true);
    setError(null);
    try {
      await onVisibility(to);
      setConfirming(null);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Not changed: the connection dropped. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const shotsWord = shots === 1 ? "1 screenshot" : `${shots} screenshots`;
  const previewLink = previewHref ? (
    <a href={previewHref} target="_blank" rel="noopener" className="link">Preview as the public ↗</a>
  ) : null;

  return (
    <>
      <div className="pp-head">
        {/* Who can see it */}
        <div className="pp-cell">
          <span className="pp-lab" style={monoLabel}>Who can see it</span>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <VisibilityLabel value={visibility} />
            <span style={{ color: "var(--ink-2)" }}>{VISIBILITY_MEANING[visibility]}</span>
          </div>
          {visibility === "restricted" ? (
            <span style={{ fontSize: 13, color: "var(--ink-2)" }}>Change it under Advanced.</span>
          ) : (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {visibilityMoves(visibility).map((to) => (
                <button
                  key={to}
                  type="button"
                  className="btn btn-secondary"
                  aria-expanded={visibilityNeedsConfirm(to) ? confirming === to : undefined}
                  style={confirming === to ? { borderColor: "var(--ink)" } : undefined}
                  disabled={busy || !!lockedReason || (visibility === "hidden" && draftBlocked)}
                  onClick={(e) => (visibilityNeedsConfirm(to) ? (opener.current = e.currentTarget, setError(null), setConfirming(to)) : move(to))}
                >
                  {VISIBILITY_VERB[to]}
                </button>
              ))}
            </div>
          )}
          {reason && <span style={{ fontSize: 13, color: "var(--ink-2)" }}>{reason}</span>}
          {error && !confirming && <span role="alert" style={{ color: "var(--red-ink)" }}>{error}</span>}
        </div>

        {/* Latest wrap-up */}
        <WrapUpCell
          projectId={projectId} latest={latest} latestTerm={latestTerm} pm={pm} pmEmail={pmEmail}
          emailReady={emailReady} editable={editable} onDone={() => router.refresh()}
        />

        {/* Missing */}
        <div className="pp-cell">
          <span className="pp-lab" style={monoLabel}>Missing</span>
          <div><MissingChips fields={missing} compact /></div>
          {visibility === "restricted" ? (
            <span style={{ color: "var(--ink-2)" }}>Restricted projects are left out of Missing info.</span>
          ) : missing.length > 0 ? (
            <span style={{ color: "var(--ink-2)" }}>
              {missing.length} of {MISSING_FIELDS.length}. Select a chip to jump to the field.
            </span>
          ) : null}
        </div>
      </div>

      {confirming && (
        <div
          ref={confirmRef}
          role="alertdialog"
          aria-labelledby={headId}
          onKeyDown={(e) => { if (e.key === "Escape" && !busy) setConfirming(null); }}
          className={confirming === "public" && preview ? "pp-confirm" : undefined}
          style={{ marginTop: 12, padding: 20, background: "#fff", border: "1px solid var(--ink)", borderRadius: 8 }}
        >
          <div>
            <h2 id={headId} style={{ margin: "0 0 8px", font: "600 18px var(--display)" }}>
              {confirming === "public" ? `Add ${title} to the public gallery?` : `Move ${title} back to draft?`}
            </h2>
            {confirming === "public" ? (
              <>
                <p style={{ margin: "0 0 6px", color: "var(--ink-2)" }}>
                  Everyone on the internet will be able to see the title, client organisation, public summary, links,
                  tech, topics and {shotsWord}.
                </p>
                <p style={{ margin: "0 0 16px", color: "var(--ink-2)" }}>
                  Fields marked with a lock are never shown. Nobody is emailed. You can move it back at any time.
                </p>
              </>
            ) : (
              <p style={{ margin: "0 0 16px", color: "var(--ink-2)" }}>
                Only admins will see it. It comes off the public gallery and out of BU-visible lists. Nobody is emailed.
              </p>
            )}
            {error && <p role="alert" style={{ margin: "0 0 16px", color: "var(--red-ink)" }}>{error}</p>}
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => move(confirming)}>
                {busy ? "Saving…" : VISIBILITY_VERB[confirming]}
              </button>
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setConfirming(null)}>
                Cancel
              </button>
              {previewLink && <span style={{ marginLeft: 8 }}>{previewLink}</span>}
            </div>
          </div>
          {confirming === "public" && preview}
        </div>
      )}
    </>
  );
}

function WrapUpCell({ projectId, latest, latestTerm, pm, pmEmail, emailReady, editable, onDone }: {
  projectId: string; latest: WrapUpView | null; latestTerm: string | null; pm: string | null; pmEmail: string | null;
  emailReady: boolean; editable: boolean; onDone: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<ReactNode>(null);
  const started = latest && latest.state.key !== "not_started";
  const href = latest?.row.token ? `/admin/closeout/${encodeURIComponent(latest.row.token)}` : null;
  const who = pm || "the PM";

  // POST /api/closeout reuses a live link (and its draft) or mints one, and emails
  // the PM when their address is on file. One email at most, so no confirmation.
  const askWrapUp = async () => {
    if (!latestTerm) return;
    setAsking(true);
    setResult(null);
    try {
      const res = await fetch("/api/closeout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ term: latestTerm, projectIds: [projectId] }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Not started. Try again.");
      const r = d.results?.[0] as { sent: boolean; to?: string; url?: string; reason?: string } | undefined;
      if (r?.sent) {
        setResult(<ResultCard title={`Wrap-up sent to ${who}. ${r.to} was emailed.`}>The link works for 14 days.</ResultCard>);
      } else if (r?.url) {
        setResult(
          <ResultCard title={`Wrap-up started for ${who}. Nobody was emailed.`} link={r.url}>
            {r.reason ? `${r.reason[0].toUpperCase()}${r.reason.slice(1)}.` : null}
          </ResultCard>
        );
      } else {
        setResult(<ResultCard tone="error" title="Not started.">{r?.reason ?? "Try again."}</ResultCard>);
      }
      onDone();
    } catch (e) {
      setResult(<ResultCard tone="error" title="Not started.">{e instanceof Error ? e.message : "Try again."}</ResultCard>);
    } finally {
      setAsking(false);
    }
  };

  let line: ReactNode = null;
  if (latest && started) {
    const r = latest.row;
    const term = r.term ? `${r.term}, ` : "";
    const open = href ? <> <Link href={href} className="link">Open review →</Link></> : null;
    if (latest.state.key === "with_lead") line = <>{term}sent by {latest.pm} {ago(ageLabel(r.submittedAt ?? r.createdAt))}.{open}</>;
    else if (latest.state.key === "signed_off") line = <>{term}signed off by {latest.lead}.{href ? <> <Link href={href} className="link">Open →</Link></> : null}</>;
    else if (r.reviewNote) line = <>{term}sent back to {latest.pm} {ago(ageLabel(r.reviewedAt ?? r.createdAt))}.</>;
    else line = <>{term}sent to {latest.pm} {ago(ageLabel(r.emailedAt ?? r.createdAt))}.</>;
  } else if (!editable) {
    line = <>{latestTerm ? `${latestTerm}. ` : ""}{pmEmail ? "" : "No PM email yet."}</>;
  }

  return (
    <div className="pp-cell">
      <span className="pp-lab" style={monoLabel}>Latest wrap-up</span>
      <div>
        {latest && started && href ? (
          <Link href={href} aria-label={`${latest.state.label}: open the wrap-up`} style={{ textDecoration: "none" }}>
            <StatePill state={latest.state} withTags />
          </Link>
        ) : (
          <StatePill state={latest?.state ?? { key: "not_started", label: "Not started" }} withTags={!!latest} />
        )}
      </div>
      {line && <span style={{ color: "var(--ink-2)" }}>{line}</span>}
      {!started && editable && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-secondary" disabled={asking || !latestTerm} onClick={askWrapUp}>
            {asking ? "Asking…" : "Ask the PM for a wrap-up"}
          </button>
          <RequestUpload projectId={projectId} pmName={pm} pmEmail={pmEmail} emailReady={emailReady} onDone={onDone} compact />
        </div>
      )}
      {!started && editable && !latestTerm && (
        <span style={{ fontSize: 13, color: "var(--ink-2)" }}>Add a semester first; the wrap-up is for that semester.</span>
      )}
      {!started && editable && latestTerm && !asking && !result && (
        <span style={{ fontSize: 13, color: "var(--ink-3)" }}>
          For {latestTerm}. {pmEmail ? `Emails ${who} at ${pmEmail}.` : `No email on file for ${who}: you get a link to send.`}
        </span>
      )}
      {result}
    </div>
  );
}
