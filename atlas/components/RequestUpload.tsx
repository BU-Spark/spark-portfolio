"use client";
// "Ask the PM for screenshots" on the admin project page. Creates a screenshot
// request (upload_requests kind 'screenshots', listed on the Wrap-ups board) and,
// only after the admin confirms the address, emails its link. Minting and sending
// stay two calls (POST /api/upload-requests never sends; /email does), so a wrong
// address on file can be corrected before anything leaves. The result stays on
// the page: who was emailed, or the link to send by hand.
import { useId, useState, type ReactNode } from "react";
import { ResultCard } from "@/components/ui";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function RequestUpload({
  projectId,
  pmName,
  pmEmail,
  emailReady,
  onDone,
  disabledReason,
}: {
  projectId: string;
  /** The latest semester's PM, by name. */
  pmName?: string | null;
  /** Their address from the People directory, if any. Editable before sending. */
  pmEmail?: string | null;
  /** Email sending is configured on this server. */
  emailReady: boolean;
  /** Called after a request was created (e.g. to refresh History). */
  onDone?: () => void;
  disabledReason?: string | null;
  /** Kept for call sites that sit in a tight row; layout is the same. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState(pmEmail ?? "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ReactNode>(null);
  const inputId = useId();
  const who = pmName || "the PM";
  const addr = to.trim();
  const willEmail = emailReady && EMAIL_RE.test(addr);

  const go = async () => {
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch("/api/upload-requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId, email: addr || undefined }),
      });
      const made = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(made.error || "The request was not created. Try again.");
      onDone?.();
      setOpen(false);
      if (!willEmail) {
        setResult(
          <ResultCard title={`Screenshot request created for ${who}. Nobody was emailed.`} link={made.url}>
            {!emailReady ? "Email isn't set up here. " : addr ? "" : "No address was given. "}The link works for 14 days.
          </ResultCard>
        );
        return;
      }
      const sent = await fetch("/api/upload-requests/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId, email: addr }),
      });
      const d = await sent.json().catch(() => ({}));
      if (!sent.ok) {
        setResult(
          <ResultCard title={`Screenshot request created for ${who}. Nobody was emailed.`} link={made.url}>
            The email did not go: {d.error || "try again later"}.
          </ResultCard>
        );
        return;
      }
      setResult(
        <ResultCard title={`Screenshot request sent to ${who}. ${d.to ?? addr} was emailed.`}>
          It shows on the Wrap-ups board. The link works for 14 days.
          {d.recordFailed ? " The send was not recorded, so it may look unsent later: don't send it again." : ""}
        </ResultCard>
      );
    } catch (e) {
      setResult(<ResultCard tone="error" title="Nothing was created.">{e instanceof Error ? e.message : "Try again."}</ResultCard>);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="btn btn-secondary"
        aria-expanded={open}
        disabled={!!disabledReason || busy}
        onClick={() => { setResult(null); setTo(pmEmail ?? ""); setOpen((o) => !o); }}
      >
        Ask the PM for screenshots
      </button>
      {disabledReason && <span style={{ fontSize: 13, color: "var(--ink-2)" }}>{disabledReason}</span>}
      {open && (
        <div
          role="group"
          aria-label="Ask the PM for screenshots"
          style={{
            flexBasis: "100%", display: "flex", flexDirection: "column", gap: 10, padding: 16, background: "#fff",
            border: "1px solid var(--ink)", borderRadius: 8,
          }}
        >
          <strong style={{ font: "600 16px var(--display)" }}>Ask {who} for screenshots?</strong>
          <span style={{ color: "var(--ink-2)" }}>
            Creates a screenshot request on the Wrap-ups board: up to 4 images, reviewed before they go on the project.
          </span>
          <label htmlFor={inputId} style={{ fontWeight: 500 }}>Send to</label>
          <input
            id={inputId}
            className="fld"
            type="email"
            value={to}
            placeholder="name@bu.edu (leave empty to get a link instead)"
            onChange={(e) => setTo(e.target.value)}
            aria-invalid={addr && !EMAIL_RE.test(addr) ? "true" : undefined}
          />
          {addr && !EMAIL_RE.test(addr) && <span style={{ fontSize: 13, color: "var(--red-ink)" }}>That isn&rsquo;t an email address.</span>}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary" disabled={busy || (!!addr && !EMAIL_RE.test(addr))} onClick={go}>
              {busy ? "Working…" : willEmail ? `Create and email ${addr}` : "Create the link"}
            </button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
          </div>
          {!emailReady && <span style={{ fontSize: 13, color: "var(--ink-3)" }}>Email isn&rsquo;t set up here, so you get a link to send yourself.</span>}
        </div>
      )}
      {result && <div style={{ flexBasis: "100%" }}>{result}</div>}
    </>
  );
}
