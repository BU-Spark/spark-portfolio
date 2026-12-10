"use client";
// "Suggest a correction" (design: suggest.html) — the submitter side of the
// community-contribution flow.
//
// Rendered only for signed-in @bu.edu viewers (the page decides; this component is
// not mounted otherwise, and POST /api/suggest re-checks the session). It proposes,
// it never writes: the payload is staged for staff review, and the copy says so.
//
// Takes only the project's id and title, not the Project: anything handed to a
// client component is serialised into the page, so the smallest prop is the safest.
//
// Every field starts empty ("Fill in only what should change"); an empty field is
// not sent. Staff see which fields already have a value when they review it.
//
// Below the button: this viewer's own suggestions on this project that are still
// waiting, each with Withdraw (GET/DELETE /api/suggest, scoped to the session).
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { buildSuggestBody } from "@/lib/suggest";
import { ageLabel } from "@/lib/labels";
import { ConfirmDialog } from "@/components/ui";

type TextField = "blurb" | "repoUrl" | "prodUrl" | "tech" | "clientDesc" | "contributorsNote" | "note";
const URL_FIELDS: TextField[] = ["repoUrl", "prodUrl"];
const FIELD_NAME: Record<string, string> = {
  blurb: "Public summary", repoUrl: "Repository", prodUrl: "Live site or demo", tech: "Tech", topics: "Topics",
  clientDesc: "About the client", contributorsNote: "Who worked on it", note: "Note to staff",
};
type Mine = { id: number; createdAt: string; fields: string[] };

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

export default function SuggestEdit({
  projectId,
  projectTitle,
  email,
  topicVocabulary,
}: {
  projectId: string;
  projectTitle: string;
  email: string;
  topicVocabulary: string[];
}) {
  const [open, setOpen] = useState(false);
  const [vals, setVals] = useState<Partial<Record<TextField, string>>>({});
  const [topics, setTopics] = useState<string[]>([]);
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [urlErrors, setUrlErrors] = useState<TextField[]>([]);
  const titleId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLFormElement>(null);
  const [mine, setMine] = useState<Mine[]>([]);
  const [withdrawing, setWithdrawing] = useState<Mine | null>(null);
  const [wBusy, setWBusy] = useState(false);
  const [wErr, setWErr] = useState<string | null>(null);
  const [wDone, setWDone] = useState(false);

  // Best-effort: if this fails the list just doesn't show; the form still works.
  const loadMine = useCallback(async () => {
    try {
      const res = await fetch(`/api/suggest?projectId=${encodeURIComponent(projectId)}`);
      const d = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(d.suggestions)) setMine(d.suggestions);
    } catch {}
  }, [projectId]);
  useEffect(() => { void loadMine(); }, [loadMine]);

  async function withdraw() {
    if (!withdrawing) return;
    setWBusy(true);
    setWErr(null);
    try {
      const res = await fetch("/api/suggest", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: withdrawing.id }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Not withdrawn. Try again.");
      setWithdrawing(null);
      setWDone(true);
    } catch (e) {
      setWErr(e instanceof TypeError ? "The network request failed. Nothing was changed." : e instanceof Error ? e.message : "Not withdrawn. Try again.");
    } finally {
      setWBusy(false);
      // On a 409 too: it may have been decided meanwhile, so show the list as it is now.
      void loadMine();
    }
  }

  // Modal plumbing: lock page scroll, move focus in, trap Tab, close on Escape, and
  // hand focus back on close — to the trigger, or to the result card after a send.
  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel?.querySelector<HTMLElement>("textarea, input")?.focus();

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      const els = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (!els.length) return;
      const first = els[0];
      const last = els[els.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !panel.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !panel.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      (resultRef.current ?? triggerRef.current)?.focus();
    };
  }, [open]);

  const set = (f: TextField, v: string) => {
    setVals((p) => ({ ...p, [f]: v }));
    if (urlErrors.includes(f)) setUrlErrors((p) => p.filter((x) => x !== f));
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (state === "sending") return;
    setError(null);
    // The API drops anything that isn't an http(s) URL, so the form checks with the
    // same rule and says so, instead of "sent" with the link silently gone.
    const { body, badUrls, empty } = buildSuggestBody(projectId, vals, topics, URL_FIELDS);
    setUrlErrors(badUrls as TextField[]);
    if (badUrls.length) {
      document.getElementById(`sg-${badUrls[0]}`)?.focus();
      return;
    }
    if (empty) {
      setError("Fill in at least one field, or write a note to staff.");
      return;
    }
    setState("sending");
    try {
      const res = await fetch("/api/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Not sent. Try again.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Not sent. Try again.");
      setState("idle");
      return;
    }
    setState("done");
    setVals({});
    setTopics([]);
    setOpen(false);
    setWDone(false);
    void loadMine();
  }

  const field = (f: TextField, label: React.ReactNode, opts: { area?: boolean; placeholder?: string } = {}) => {
    const bad = urlErrors.includes(f);
    const common = {
      id: `sg-${f}`,
      className: "fld",
      value: vals[f] ?? "",
      placeholder: opts.placeholder,
      "aria-invalid": bad || undefined,
      "aria-describedby": bad ? `sg-${f}-err` : undefined,
    };
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
        <label htmlFor={`sg-${f}`} style={{ fontWeight: 500 }}>{label}</label>
        {opts.area ? (
          <textarea {...common} rows={2} style={{ height: "auto", padding: "8px 10px", lineHeight: 1.5 }} onChange={(e) => set(f, e.target.value)} />
        ) : (
          <input {...common} type={URL_FIELDS.includes(f) ? "url" : "text"} onChange={(e) => set(f, e.target.value)} />
        )}
        {bad && (
          <span id={`sg-${f}-err`} style={{ fontSize: 13, color: "var(--red-ink)" }}>
            That isn&rsquo;t a web address. Use a full link, like https://github.com/org/repo.
          </span>
        )}
      </div>
    );
  };

  const modal = (
    <div
      className="sg-overlay"
      onMouseDown={(e) => {
        // mousedown, not click: a text selection dragged out of a field and released
        // over the backdrop must not throw away the dialog.
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <form ref={panelRef} className="sg-panel" role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={submit} noValidate>
        <div>
          <h2 id={titleId} style={{ margin: "0 0 4px", font: "600 24px var(--display)" }}>Suggest a correction</h2>
          <p style={{ margin: 0, color: "var(--ink-2)" }}>
            {projectTitle} · Fill in only what should change. BU Spark! staff review it before anything is shown.
          </p>
        </div>
        {field("blurb", "Public summary", { area: true, placeholder: "Leave empty to keep it as it is" })}
        <div className="sg-two">
          {field("repoUrl", "Repository", { placeholder: "https://" })}
          {field("prodUrl", "Live site or demo", { placeholder: "https://" })}
        </div>
        {field("tech", "Tech", { placeholder: "React, Postgres, Python" })}
        {topicVocabulary.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span id="sg-topics-label" style={{ fontWeight: 500 }}>Topics</span>
            <div role="group" aria-labelledby="sg-topics-label" style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {topicVocabulary.map((t) => {
                const on = topics.includes(t);
                return (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={on}
                    className="sg-chip"
                    onClick={() => setTopics((p) => (on ? p.filter((x) => x !== t) : [...p, t]))}
                  >
                    {t}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {field("clientDesc", "About the client")}
        {field(
          "contributorsNote",
          <>Who worked on it <span style={{ fontWeight: 400, color: "var(--ink-3)" }}>only staff see this; names are never shown publicly</span></>
        )}
        {field("note", "Note to staff", { area: true })}
        <div className="sg-actions">
          {/* Inside the (sticky on phone) action bar so it's always in view. */}
          {error && (
            <div role="alert" style={{ flexBasis: "100%", padding: "10px 14px", background: "var(--red-fill)", color: "var(--red-ink)", borderRadius: 6 }}>
              ✕ {error}
            </div>
          )}
          <button type="submit" className="btn btn-primary" disabled={state === "sending"}>
            {state === "sending" ? "Sending…" : "Send for review"}
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setOpen(false)}>Cancel</button>
          <span style={{ fontSize: 13, color: "var(--ink-3)", overflowWrap: "anywhere" }}>Sent as {email}</span>
        </div>
      </form>
    </div>
  );

  return (
    <>
      <style>{CSS}</style>
      {state === "done" ? (
        <div
          ref={resultRef}
          tabIndex={-1}
          role="status"
          style={{ display: "grid", gridTemplateColumns: "24px minmax(0, 1fr)", gap: 12, padding: "14px 18px", background: "var(--teal-tint)", borderRadius: 8, color: "var(--teal-ink)", outline: "none" }}
        >
          <span aria-hidden="true">✓</span>
          <div>
            <div style={{ fontWeight: 600 }}>Sent for review; you&rsquo;ll hear back.</div>
            {/* The decision email is sendSuggestionNotice, sent from /api/suggestions. */}
            <div style={{ overflowWrap: "anywhere" }}>BU Spark! staff will email {email} when they accept or decline it. Until then you can withdraw it below.</div>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ marginTop: 10 }}
              onClick={() => {
                resultRef.current = null;
                setState("idle");
                requestAnimationFrame(() => triggerRef.current?.focus());
              }}
            >
              Close
            </button>
          </div>
        </div>
      ) : (
        <button ref={triggerRef} type="button" className="btn btn-secondary" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          Suggest a correction
        </button>
      )}
      {(mine.length > 0 || wDone) && (
        <div style={{ marginTop: 16 }}>
          {wDone && (
            <p role="status" style={{ margin: "0 0 8px", color: "var(--ink-2)" }}>
              Withdrawn. Staff won&rsquo;t review it and nobody was emailed.
            </p>
          )}
          {mine.length > 0 && (
            <>
              <div style={{ fontWeight: 600, marginBottom: 6 }}>Your suggestions waiting for review</div>
              <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {mine.map((m) => {
                  const age = ageLabel(m.createdAt);
                  return (
                    <li key={m.id} style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", padding: "8px 0", borderTop: "1px solid var(--line)" }}>
                      <span style={{ flex: "1 1 200px", minWidth: 0, color: "var(--ink-2)", overflowWrap: "anywhere" }}>
                        {m.fields.map((f) => FIELD_NAME[f] ?? f).join(", ")}
                        {age && <span style={{ color: "var(--ink-3)" }}> · sent {age === "Today" ? "today" : `${age} ago`}</span>}
                      </span>
                      <button type="button" className="btn btn-secondary" onClick={() => { setWErr(null); setWithdrawing(m); }}>
                        Withdraw
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}
      <ConfirmDialog
        open={withdrawing !== null}
        title="Withdraw this suggestion?"
        body={`Staff won't review it, nothing is written to ${projectTitle}, and nobody is emailed. It can't be undone, but you can send a new suggestion.`}
        confirmLabel="Withdraw"
        danger
        busy={wBusy}
        error={wErr ?? undefined}
        onConfirm={withdraw}
        onCancel={() => { setWithdrawing(null); setWErr(null); }}
      />
      {/* Portal to <body> so no page container can clip or out-stack the dialog. */}
      {open && createPortal(modal, document.body)}
    </>
  );
}

// ponytail: component-scoped CSS in a <style> tag, because inline styles can't carry
// :focus-visible or the phone breakpoint, and this component is the only consumer.
// The dialog is portalled out of .atlas, so it restates the focus ring itself.
const CSS = `
.sg-overlay { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center;
  padding: 40px 24px; background: rgba(16, 32, 29, .45); font: 400 var(--fs-body)/1.45 var(--body); color: var(--ink); }
.sg-overlay :focus-visible { outline: 2px solid var(--teal-deep); outline-offset: 2px; }
.sg-panel { box-sizing: border-box; width: 100%; max-width: 640px; max-height: calc(100dvh - 48px); overflow-y: auto;
  overscroll-behavior: contain; display: flex; flex-direction: column; gap: 16px; padding: 28px; background: #fff;
  border: 1px solid var(--ink); border-radius: var(--r-dialog); box-shadow: var(--shadow-dialog); }
.sg-two { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.sg-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.sg-chip { height: 28px; padding: 0 10px; border: 1px solid var(--field); border-radius: 4px; background: #fff;
  color: var(--ink-2); font: 400 13px var(--body); cursor: pointer; }
.sg-chip:hover { border-color: var(--ink); }
.sg-chip[aria-pressed="true"] { background: var(--teal-tint-2); border-color: var(--teal-deep); color: var(--teal-ink); }
@media (max-width: 600px) {
  .sg-overlay { align-items: flex-end; padding: 0; }
  .sg-panel { max-width: none; max-height: 92dvh; padding: 20px; border-radius: var(--r-dialog) var(--r-dialog) 0 0; }
  .sg-two { grid-template-columns: minmax(0, 1fr); }
  .sg-actions { position: sticky; bottom: -20px; margin: 0 -20px -20px; padding: 12px 20px calc(12px + env(safe-area-inset-bottom));
    background: #fff; border-top: 1px solid var(--line); }
  .sg-actions .btn { flex: 1; }
  .sg-chip { height: 44px; }
}
`;
