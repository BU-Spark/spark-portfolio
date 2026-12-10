"use client";
// Reviewing a screenshot request (upload_requests.kind = 'screenshots'): the same
// review page, only the Screenshots section. Keep up to 4, approve, or send back
// with a note. Replaces the review tab of /admin/uploads.
import { useState } from "react";
import Link from "next/link";
import { Breadcrumb, ResultCard, StatePill } from "@/components/ui";
import { ageLabel, wrapUpState, type WrapUpRowLike } from "@/lib/labels";
import { SHOT_CAP } from "@/lib/review";
import { Shots } from "./Shots";

export interface ShotsRequest extends WrapUpRowLike {
  token: string;
  projectId: string;
  projectTitle: string;
  term: string | null;
  submittedAt: string | null;
  images: string[];
  projectImages: string[];
  from: string | null;
  fromName: string | null;
}

export default function ShotsReview({ req }: { req: ShotsRequest }) {
  const all = [...new Set([...req.images, ...req.projectImages])];
  const [status, setStatus] = useState(req.status ?? "submitted");
  const [keep, setKeep] = useState(all.slice(0, SHOT_CAP));
  const [note, setNote] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<
    | { kind: "approved"; count: number }
    | { kind: "sent-back"; emailed: boolean; to: string | null; url: string; reason: string | null }
    | null
  >(null);

  const pm = req.fromName || req.from || "the PM";
  const pending = status === "submitted";
  const state = wrapUpState({ ...req, status, reviewNote: result?.kind === "sent-back" ? note : req.reviewNote }, { pm, lead: "your team" });

  const act = async (path: "approve" | "reject") => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/upload-requests/${encodeURIComponent(req.token)}/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(path === "approve" ? { images: keep } : { note: note.trim() }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "That didn't work. Try again.");
      if (path === "approve") {
        setResult({ kind: "approved", count: keep.length });
        setStatus("approved");
      } else {
        setResult({ kind: "sent-back", emailed: !!j.emailed, to: j.to ?? null, url: j.url, reason: j.reason ?? null });
        setStatus("open");
      }
    } catch (e) {
      setErr(e instanceof TypeError ? "The network request failed. Nothing was changed." : e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="content" style={{ maxWidth: 1100 }}>
      <Breadcrumb items={[{ label: "Home", href: "/admin" }, { label: "Review screenshots" }]} />
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", margin: "10px 0 6px" }}>
        <h1 style={{ margin: 0, font: "600 var(--fs-title-detail)/1.1 var(--display)", letterSpacing: "-.02em" }}>{req.projectTitle}</h1>
        <StatePill state={state} withTags />
      </div>
      <p style={{ margin: "0 0 24px", color: "var(--ink-2)" }}>
        Screenshot request{req.term ? `, ${req.term}` : ""}, from {pm}
        {req.submittedAt ? `, ${ageLabel(req.submittedAt) === "Today" ? "today" : `${ageLabel(req.submittedAt)} ago`}` : ""} ·{" "}
        <strong style={{ fontWeight: 600, color: "var(--ink)" }}>
          {req.images.length === 1 ? "1 screenshot sent" : `${req.images.length} screenshots sent`}, keep up to {SHOT_CAP}
        </strong>{" "}
        · <Link href={`/admin/projects/${encodeURIComponent(req.projectId)}`} className="link">Open the project</Link>
      </p>

      {result && (
        <div style={{ marginBottom: 24 }}>
          {result.kind === "approved" ? (
            <ResultCard tone="neutral" title={`${result.count === 1 ? "1 screenshot is" : `${result.count} screenshots are`} on ${req.projectTitle}. Nobody was emailed.`}>
              Who can see the project did not change. <Link href="/admin" className="link">Back to Home</Link>
            </ResultCard>
          ) : result.emailed ? (
            <ResultCard title={`Sent back. ${pm} was emailed.`}>
              Your note went to {result.to}. The request is now With {pm}. <Link href="/admin" className="link">Back to Home</Link>
            </ResultCard>
          ) : (
            <ResultCard title={`Sent back. ${pm} was not emailed${result.reason ? ` (${result.reason})` : ""}.`} link={result.url}>
              The request is now With {pm}, with your note.
            </ResultCard>
          )}
        </div>
      )}
      {!pending && !result && (
        <div role="status" style={{ padding: "14px 18px", background: "var(--line-soft)", borderRadius: 8, marginBottom: 24 }}>
          Nothing to review: this request is {state.label}. <Link href="/admin" className="link">Back to Home</Link>
        </div>
      )}

      <div style={{ background: "#fff", border: "1px solid var(--line)", borderRadius: 8, padding: 20 }}>
        {all.length ? (
          <Shots all={all} keep={keep} onKeep={setKeep} fresh={new Set(req.images)} disabled={!pending || busy} idPrefix="sr" />
        ) : (
          <p style={{ margin: 0, color: "var(--ink-3)" }}>No screenshots came with this request. Send it back with a note asking for them.</p>
        )}
        {pending && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 16 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <button type="button" className="btn btn-primary" disabled={busy || keep.length === 0} onClick={() => act("approve")}>
                {busy ? "Working…" : `Approve ${keep.length === 1 ? "1 screenshot" : `${keep.length} screenshots`}`}
              </button>
              <button type="button" className="btn btn-secondary" aria-expanded={noteOpen} disabled={busy} onClick={() => setNoteOpen((o) => !o)}>
                Send back with a note
              </button>
              <span style={{ color: "var(--ink-3)", fontSize: 13 }}>
                {keep.length === 0 ? "Keep at least one to approve. " : ""}
                Sending back emails {pm} your note. Approving doesn&rsquo;t change who can see the project.
              </span>
            </div>
            {noteOpen && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8, maxWidth: 560 }}>
                <label htmlFor="sr-note" style={{ fontWeight: 500 }}>Note to {pm}</label>
                <textarea id="sr-note" className="fld" rows={3} maxLength={2000} value={note} placeholder={`What should ${pm} change?`}
                  onChange={(e) => setNote(e.target.value)} style={{ height: "auto", padding: "8px 10px", lineHeight: 1.5 }} />
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <button type="button" className="btn btn-secondary" disabled={busy || !note.trim()} onClick={() => act("reject")}>Send back</button>
                  {!note.trim() && <span style={{ color: "var(--ink-3)", fontSize: 13 }}>Write a note first.</span>}
                </div>
              </div>
            )}
            {err && <p role="alert" style={{ margin: 0, color: "var(--red-ink)" }}>{err}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
