"use client";
// After Approve, on the same page: who was emailed, then "Who should see this
// project?" with a public preview and three answers, none chosen for the lead,
// then the next wrap-up waiting on them. Approving never changed visibility; this
// is the separate, deliberate choice (going public, or leaving public, confirms once more).
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import { ConfirmDialog, LoadState, ResultCard, VisibilityLabel, monoLabel } from "@/components/ui";
import { VISIBILITY_LABEL, ageLabel } from "@/lib/labels";
import { requiredToLeaveDraft } from "@/lib/missing-info";
import { keyToUrl } from "@/lib/imageClient";
import { semesterRank } from "@/lib/semester";
import { savedSentence, seePlan, type SeeChoice } from "@/lib/review";
import type { Visibility } from "@/lib/data";
import type { Project } from "@/lib/types";

export interface NextUp { token: string; title: string; from: string | null; fromName: string | null; since: string; left: number }

const radioCard: CSSProperties = {
  display: "grid", gridTemplateColumns: "20px minmax(0,1fr) auto", gap: 12, alignItems: "start", padding: "16px 18px",
  background: "#fff", border: "1px solid var(--field)", borderRadius: 8, cursor: "pointer",
};
const stripes = "repeating-linear-gradient(135deg,var(--line-soft) 0 8px,var(--line) 8px 16px)";

export function AfterApprove({
  projectId, pm, outcome, reviewedAt, next, showChanges, onToggleChanges,
}: {
  projectId: string;
  pm: string;
  /** Present right after Approve on this page; null when a signed-off wrap-up is opened later. */
  outcome: { emailed: boolean; counts: { fields: number; contributors: number; shots: number }; created: boolean } | null;
  reviewedAt: string | null;
  next: NextUp | null;
  showChanges: boolean;
  onToggleChanges: () => void;
}) {
  const [p, setP] = useState<Project | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [choice, setChoice] = useState<SeeChoice | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ choice: SeeChoice; note?: string } | null>(null);

  const load = useCallback(async () => {
    setLoadErr(false);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`);
      if (!res.ok) throw new Error();
      setP((await res.json()).project);
    } catch {
      setLoadErr(true);
    }
  }, [projectId]);
  useEffect(() => { void load(); }, [load]);

  const vis = ((p?.visibility as Visibility) || "hidden") as Visibility;
  const blockers = p ? requiredToLeaveDraft(p) : [];
  const stuckInDraft = vis === "hidden" && blockers.length > 0;
  const projectHref = `/admin/projects/${encodeURIComponent(projectId)}`;

  const run = async (c: SeeChoice) => {
    if (!p) return;
    const plan = seePlan(c, vis);
    setBusy(true);
    setErr(null);
    try {
      if (plan.visibility) {
        const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ visibility: plan.visibility }),
        });
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Not changed. Try again.");
        setP({ ...p, visibility: plan.visibility });
      }
      let note: string | undefined;
      if (plan.dismiss) {
        // Clears "Decide who sees" from Home. A failure here leaves the row, not the choice.
        const res = await fetch("/api/approvals", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "dismiss-publish", projectId }),
        }).catch(() => null);
        if (!res?.ok) note = `"Decide who sees ${p.title}" may still show on Home; choose Not now there.`;
      }
      setDone({ choice: c, note });
      setAsking(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Not changed. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const confirmClick = () => {
    if (!choice) return;
    if (seePlan(choice, vis).confirm) setAsking(true);
    else void run(choice);
  };

  const options: { c: SeeChoice; title: string; body: string; label?: Visibility; off?: boolean }[] = p ? [
    {
      c: "public", title: vis === "public" ? "Keep in the public gallery" : "Add to public gallery", label: "public", off: stuckInDraft,
      body: vis === "public" ? "Everyone can see it. This is how it is now." : "Everyone can see it, as in the preview. You will confirm once more.",
    },
    {
      c: "bu", title: "BU-visible only", label: "internal", off: stuckInDraft,
      body: vis === "internal" ? "Any signed-in BU person can see it. This is how it is now."
        : vis === "public" ? "Any signed-in BU person can see it. It leaves the public gallery; you will confirm once more."
        : "Any signed-in BU person can see it.",
    },
    { c: "later", title: "Decide later", body: `Nothing changes. "Decide who sees ${p.title}" is added to your Needs you list.` },
  ] : [];

  return (
    <>
      {outcome && (
        <div style={{ marginBottom: 36 }}>
          <ResultCard tone={outcome.emailed ? "success" : "neutral"} title={outcome.emailed ? `Signed off. ${pm} was emailed.` : "Signed off. Nobody was emailed."}>
            {savedSentence(outcome.counts.fields, outcome.counts.contributors, outcome.counts.shots)}{" "}
            {outcome.created
              ? "The project was created as a Draft: only admins can see it."
              : p ? `It is still ${VISIBILITY_LABEL[vis]}: nothing went public.` : "Its visibility did not change."}{" "}
            <button type="button" className="tlink" aria-expanded={showChanges} onClick={onToggleChanges}>
              {showChanges ? "Hide what changed" : "See what changed"}
            </button>
          </ResultCard>
        </div>
      )}
      {!outcome && (
        <p style={{ margin: "0 0 28px", color: "var(--ink-2)" }}>
          This wrap-up was signed off{reviewedAt ? ` ${ageLabel(reviewedAt) === "Today" ? "today" : `${ageLabel(reviewedAt)} ago`}` : ""}.{" "}
          <Link href={projectHref} className="link">Open the project</Link>
        </p>
      )}

      <h2 style={{ margin: "0 0 4px", font: "600 26px var(--display)", letterSpacing: "-.01em" }}>Who should see this project?</h2>
      <p style={{ margin: "0 0 20px", color: "var(--ink-2)" }}>Choose one. Nothing is selected for you.</p>

      {!p ? (
        <LoadState status={loadErr ? "error" : "loading"} what="the project" onRetry={load} />
      ) : vis === "restricted" ? (
        <p style={{ margin: 0 }}>
          <VisibilityLabel value="restricted" /> This project is Restricted on purpose, so it stays admins-only. Change that under Advanced on{" "}
          <Link href={projectHref} className="link">the project page</Link>.
        </p>
      ) : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 32, alignItems: "flex-start" }}>
          <div style={{ flex: "1 1 300px", maxWidth: 360 }}>
            <div style={{ ...monoLabel, marginBottom: 8 }}>Public preview</div>
            <PreviewCard p={p} />
            <p style={{ margin: "10px 0 0", fontSize: 13, color: "var(--ink-3)" }}>
              No student names, emails or team details appear.{" "}
              <Link href={projectHref} className="link" target="_blank">Open the project ↗</Link>
            </p>
          </div>
          <fieldset style={{ flex: "999 1 360px", margin: 0, padding: 0, border: 0, display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
            <legend style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)" }}>Who should see this project?</legend>
            {options.map((o) => (
              <label key={o.c} style={{ ...radioCard, gridTemplateColumns: o.label ? radioCard.gridTemplateColumns : "20px minmax(0,1fr)", borderColor: choice === o.c ? "var(--ink)" : "var(--field)", opacity: o.off ? 0.6 : 1, cursor: o.off || done ? "default" : "pointer" }}>
                <input type="radio" name="rv-who" checked={choice === o.c} disabled={!!o.off || !!done || busy}
                  onChange={() => { setChoice(o.c); setErr(null); }}
                  style={{ margin: "3px 0 0", width: 16, height: 16, accentColor: "var(--teal-deep)" }} />
                <span>
                  <span style={{ display: "block", fontWeight: 600, fontSize: 16 }}>{o.title}</span>
                  <span style={{ color: "var(--ink-2)" }}>{o.body}</span>
                </span>
                {o.label && <VisibilityLabel value={o.label} />}
              </label>
            ))}
            {stuckInDraft && (
              <p style={{ margin: 0, fontSize: 13, color: "var(--ink-2)" }}>
                It can&rsquo;t leave Draft yet. Missing: {blockers.join(", ")}.{" "}
                <Link href={projectHref} className="link">Fill it in on the project page</Link>.
              </p>
            )}
            {done ? (
              <div style={{ marginTop: 6 }}>
                <ResultCard tone="neutral" title={
                  done.choice === "public" ? `${p.title} is in the public gallery. Nobody was emailed.`
                  : done.choice === "bu" ? `${p.title} is BU-visible. Nobody was emailed.`
                  : "Nothing changed. Nobody was emailed."
                }>
                  {done.choice === "public" ? "Everyone can see it now. "
                    : done.choice === "bu" ? "Any signed-in BU person can see it. "
                    : stuckInDraft ? `It stays a Draft until it has ${blockers.join(", ")}. `
                    : `"Decide who sees ${p.title}" is on your Needs you list. `}
                  {done.note}
                </ResultCard>
              </div>
            ) : (
              <div style={{ display: "flex", gap: 12, alignItems: "center", marginTop: 6, flexWrap: "wrap" }}>
                <button type="button" className="btn btn-primary" disabled={!choice || busy} onClick={confirmClick}>
                  {busy ? "Saving…" : "Confirm"}
                </button>
                {!choice && <span style={{ color: "var(--ink-3)", fontSize: 13 }}>Pick an answer to continue.</span>}
                {err && !asking && <span role="alert" style={{ color: "var(--red-ink)", fontSize: 13 }}>{err}</span>}
              </div>
            )}
          </fieldset>
        </div>
      )}

      <div style={{ marginTop: 44, paddingTop: 20, borderTop: "2px solid var(--ink)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
        {next ? (
          <>
            <div>
              <div style={monoLabel}>Next wrap-up waiting for you · {next.left} left</div>
              <div style={{ fontSize: 16, marginTop: 4 }}>
                <strong style={{ fontWeight: 600 }}>Review wrap-up</strong> from {next.fromName || next.from || "the PM"} · {next.title}, {ageLabel(next.since)}
              </div>
            </div>
            <Link href={`/admin/closeout/${encodeURIComponent(next.token)}`} className="btn btn-secondary">Open next →</Link>
          </>
        ) : (
          <>
            <div>
              <div style={monoLabel}>Next wrap-up waiting for you</div>
              <div style={{ fontSize: 16, marginTop: 4 }}>None. Nothing else is waiting on your sign-off.</div>
            </div>
            <Link href="/admin" className="btn btn-secondary">Back to Home</Link>
          </>
        )}
      </div>

      {p && choice === "bu" ? (
        <ConfirmDialog
          open={asking}
          title={`Take ${p.title} out of the public gallery?`}
          body={
            <p style={{ margin: 0 }}>
              It stops showing in the public gallery and its public page stops working for people who are not signed in.
              Any signed-in BU person can still see it. Nobody is emailed.
            </p>
          }
          confirmLabel="Make BU-visible only"
          busy={busy}
          error={err}
          onConfirm={() => run("bu")}
          onCancel={() => { setAsking(false); setErr(null); }}
        />
      ) : p && (
        <ConfirmDialog
          open={asking}
          title={`Add ${p.title} to the public gallery?`}
          body={
            <>
              <p style={{ margin: "0 0 8px" }}>
                Everyone can see its title, public summary, client organisation, tech, links and screenshots, as in the preview.
                Student names, emails and team details stay hidden. Nobody is emailed.
              </p>
              <div style={{ maxWidth: 320 }}><PreviewCard p={p} /></div>
            </>
          }
          confirmLabel="Add to public gallery"
          busy={busy}
          error={err}
          onConfirm={() => run("public")}
          onCancel={() => { setAsking(false); setErr(null); }}
        />
      )}
    </>
  );
}

/** The gallery card as the public would see it: public fields only. */
function PreviewCard({ p }: { p: Project }) {
  const cover = (p.images ?? []).find(Boolean);
  const latest = p.runs.map((r) => r.term).filter(Boolean).sort((a, b) => semesterRank(b) - semesterRank(a))[0];
  const meta = [...(p.topics ?? []).slice(0, 2), latest].filter(Boolean).join(" · ");
  return (
    <div style={{ background: "#fff", border: "1px solid var(--line)", borderRadius: 8, overflow: "hidden" }}>
      <div style={{ height: 170, background: stripes }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {cover && <img src={keyToUrl(cover)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />}
      </div>
      <div style={{ padding: "16px 18px" }}>
        {meta && <div style={{ ...monoLabel, fontSize: 10 }}>{meta}</div>}
        <div style={{ font: "600 19px var(--display)", margin: "6px 0" }}>{p.title}</div>
        <p style={{ margin: "0 0 10px", fontSize: 13, color: "var(--ink-2)", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
          {p.blurb || "No public summary yet."}
        </p>
        {(p.tech ?? []).length > 0 && <div style={{ font: "400 11px var(--mono)", color: "var(--ink-2)" }}>{p.tech.join(" · ")}</div>}
      </div>
    </div>
  );
}
