"use client";
// "Request screenshots only" (atlas-design-screens/shots-mode.html): one semester's
// projects with no screenshots, ticked for a counted bulk send, each with the same
// wrap-up states and one action. Replaces the old /admin/uploads "Bulk outreach" tab
// and uses its routes: /api/upload-requests/bulk mints links (never emails) and
// /api/upload-requests/email sends them. Review of what comes back is the Review page.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ConfirmDialog, LoadState, ResultCard, StatePill, Tag } from "@/components/ui";
import { wrapUpState } from "@/lib/labels";
import { termsEqual } from "@/lib/semester";
import { remindAgainAt, shotsSkipNote } from "@/lib/wrapups";
import {
  InlineConfirm, PmEmailCell, ResultsRow, bodyRow, fullRow, clock, headRow, shortDate, smallBtn, table, titleLink,
  type SendResult,
} from "./parts";

const COLS = "20px minmax(220px,1fr) fit-content(260px) auto minmax(110px,auto)";

interface Candidate {
  id: string;
  title: string;
  pm: string | null;
  pmEmail: string | null;
  pmPersonId: string | null;
  openUrl: string | null;
  terms: string[];
  request: {
    token: string; status: string; reviewNote: string | null; expiresAt: string | null;
    emailedAt: string | null; emailedTo: string | null;
  } | null;
}

type Act = { kind: "send" | "remind" | "review"; disabledReason?: string; againAt?: number };

function actionOf(c: Candidate, emailOn: boolean): Act {
  const s = wrapUpState(c.request, { pm: c.pm });
  if (s.key === "with_lead") return { kind: "review" };
  if (s.key === "with_pm") {
    if (!emailOn) return { kind: "remind", disabledReason: "Email isn't set up here" };
    if (!(c.request?.emailedTo || c.pmEmail)) return { kind: "remind", disabledReason: "Add the PM's email first" };
    const again = remindAgainAt(c.request?.emailedAt);
    return again ? { kind: "remind", disabledReason: "Reminded in the last 24 hours", againAt: again } : { kind: "remind" };
  }
  if (!c.pm) return { kind: "send", disabledReason: "Add a PM to the project first" };
  if (!c.pmEmail && emailOn) return { kind: "send", disabledReason: "Add the PM's email first" };
  return { kind: "send" };
}

export default function ShotsMode({ term, semesterPicker, onBack }: { term: string; semesterPicker: ReactNode; onBack: () => void }) {
  const [all, setAll] = useState<Candidate[]>([]);
  const [emailOn, setEmailOn] = useState(false);
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null); // "bulk" or a project id
  const [confirmErr, setConfirmErr] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [results, setResults] = useState<{ list: SendResult[]; at: number } | null>(null);
  const [cancelRow, setCancelRow] = useState<Candidate | null>(null);
  const [cancelErr, setCancelErr] = useState<string | null>(null);
  const [cancelled, setCancelled] = useState<string | null>(null);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setStatus("loading");
    try {
      const res = await fetch("/api/upload-requests/bulk");
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
      setAll(d.candidates ?? []);
      setEmailOn(!!d.emailConfigured);
      setStatus("ready");
    } catch {
      if (!quiet) setStatus("error");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const rows = useMemo(
    () => all.filter((c) => c.terms.some((t) => termsEqual(t, term))).sort((a, b) => a.title.localeCompare(b.title)),
    [all, term]
  );
  // Tickable: anything that can be sent or reminded now.
  const tickable = useMemo(() => rows.filter((c) => !actionOf(c, emailOn).disabledReason && actionOf(c, emailOn).kind !== "review"), [rows, emailOn]);
  // Everything sendable starts ticked; a new semester starts over and drops any
  // result card, which belonged to the semester it was sent from.
  useEffect(() => {
    setPicked(new Set(tickable.map((c) => c.id)));
    setAsking(false);
  }, [term, status]);
  useEffect(() => { setResults(null); setCancelled(null); }, [term]);

  const ticked = tickable.filter((c) => picked.has(c.id));
  const toEmail = emailOn ? ticked.filter((c) => c.request?.emailedTo || c.pmEmail) : [];
  // Rows that need a send but can't be ticked: no PM, or (with email on) no PM email.
  // Tickable rows always have an address, so these are the only ones skipped.
  const blocked = rows.map((c) => actionOf(c, emailOn)).filter((a) => a.kind === "send" && a.disabledReason);
  const noPm = blocked.filter((a) => a.disabledReason === "Add a PM to the project first").length;
  const skipNote = shotsSkipNote(noPm, blocked.length - noPm);

  // Send = mint a link where there is none, then email it to the PM on file.
  const run = async (list: Candidate[], key: string, fromConfirm: boolean) => {
    setBusy(key);
    setConfirmErr(null);
    setActionErr(null);
    const out = new Map<string, SendResult>();
    try {
      const mint = list.filter((c) => !c.openUrl && !c.request).map((c) => c.id);
      const urls = new Map(list.map((c) => [c.id, c.openUrl ?? undefined]));
      if (mint.length) {
        const res = await fetch("/api/upload-requests/bulk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectIds: mint }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || `Nothing was sent (HTTP ${res.status}). Try again.`);
        for (const r of d.results as { id: string; url?: string; note?: string }[]) if (r.url) urls.set(r.id, r.url);
      }
      const emailable = emailOn ? list.filter((c) => urls.get(c.id) && (c.request?.emailedTo || c.pmEmail)) : [];
      for (const c of list) {
        if (!emailable.includes(c)) {
          out.set(c.id, {
            id: c.id, title: c.title, sent: false, url: urls.get(c.id),
            reason: !urls.get(c.id) ? "no link was created" : emailOn ? "no PM email" : "email isn't set up here",
          });
        }
      }
      // One project, or a reminder to a custom address: the single route, which
      // takes the address. Many: the bulk route, each to its own PM on file.
      if (emailable.length === 1) {
        const c = emailable[0];
        const to = (c.request?.emailedTo || c.pmEmail)!;
        const res = await fetch("/api/upload-requests/email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: c.id, email: to }),
        });
        const d = await res.json().catch(() => ({}));
        out.set(c.id, res.ok
          ? { id: c.id, title: c.title, sent: true, to, recordFailed: !!d.recordFailed }
          : { id: c.id, title: c.title, sent: false, url: urls.get(c.id), reason: d.error || "send failed" });
      } else if (emailable.length > 1) {
        const res = await fetch("/api/upload-requests/email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectIds: emailable.map((c) => c.id) }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
          for (const c of emailable) out.set(c.id, { id: c.id, title: c.title, sent: false, url: urls.get(c.id), reason: d.error || "send failed" });
        } else {
          for (const r of d.results as SendResult[]) {
            const c = emailable.find((x) => x.id === r.id);
            out.set(r.id, { ...r, title: c?.title ?? r.title ?? r.id, url: r.sent ? undefined : urls.get(r.id) });
          }
        }
      }
      setResults({ list: list.map((c) => out.get(c.id)!).filter(Boolean), at: Date.now() });
      setAsking(false);
      await load(true);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Nothing was sent. Try again.";
      if (fromConfirm) setConfirmErr(msg);
      else setActionErr(msg);
    } finally {
      setBusy(null);
    }
  };

  // Cancel a request still with the PM: the link dies and its uploads go. Nobody is emailed.
  const doCancel = async () => {
    const c = cancelRow;
    if (!c?.request) return;
    setBusy(c.id);
    setCancelErr(null);
    try {
      const res = await fetch(`/api/upload-requests/${encodeURIComponent(c.request.token)}`, { method: "DELETE" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Not cancelled. Try again.");
      setCancelRow(null);
      setResults(null);
      setCancelled(c.title);
      await load(true);
    } catch (e) {
      setCancelErr(e instanceof Error ? e.message : "Not cancelled. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allTicked = tickable.length > 0 && ticked.length === tickable.length;

  const n = toEmail.length;
  const confirmTitle = emailOn
    ? `Send ${n} screenshot request${n === 1 ? "" : "s"}? ${n} email${n === 1 ? "" : "s"} will go out.`
    : `Create ${ticked.length} link${ticked.length === 1 ? "" : "s"}? Nobody is emailed.`;
  const confirmBody = [
    emailOn ? "One to each ticked project's PM." : "Email isn't set up here. Each link is created for you to copy and send.",
    skipNote,
  ].filter(Boolean).join(" ");
  const confirmLabel = emailOn && n ? `Send ${n} email${n === 1 ? "" : "s"}` : `Create ${ticked.length} link${ticked.length === 1 ? "" : "s"}`;

  return (
    <div className="content">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 16, flexWrap: "wrap", marginBottom: 20 }}>
        <div>
          <div className="eyebrow" style={{ margin: 0 }}>
            {term}{status === "ready" && ` · ${rows.length} project${rows.length === 1 ? "" : "s"} without screenshots`}
          </div>
          <h1 style={{ margin: "8px 0 0", font: "600 32px/1.05 var(--display)", letterSpacing: "-.02em" }}>Request screenshots only</h1>
        </div>
        <div style={{ display: "flex", gap: 16, alignItems: "flex-end", flexWrap: "wrap" }}>
          {semesterPicker}
          <button type="button" className="tlink" onClick={onBack} style={{ fontWeight: 500, height: 36 }}>← Back to the board</button>
        </div>
      </div>
      <p style={{ margin: "0 0 16px", color: "var(--ink-2)", maxWidth: 680 }}>
        A screenshot request is a wrap-up with only the Screenshots section. It uses the same four states and comes
        back to &ldquo;Needs your team&rdquo; for review.
      </p>

      {status === "ready" && !emailOn && (
        <div role="note" style={{ padding: "12px 16px", background: "var(--amber-fill)", color: "var(--amber-ink)", borderRadius: 8, marginBottom: 16 }}>
          <strong style={{ fontWeight: 600 }}>Email isn&rsquo;t set up here, so nobody is emailed.</strong>{" "}
          Sending creates each link for you to copy and send yourself.
        </div>
      )}

      {status === "ready" && rows.length > 0 && (
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
          <button
            type="button"
            className="btn btn-primary"
            aria-expanded={asking}
            disabled={!!busy || ticked.length === 0}
            onClick={() => { setConfirmErr(null); setAsking(true); }}
          >
            {emailOn ? `Send ${ticked.length} screenshot request${ticked.length === 1 ? "" : "s"}…` : `Create ${ticked.length} link${ticked.length === 1 ? "" : "s"}…`}
          </button>
          {ticked.length === 0 && <span style={{ fontSize: 13, color: "var(--ink-3)" }}>Tick the projects to ask.</span>}
        </div>
      )}

      {asking && (
        <InlineConfirm
          title={confirmTitle}
          body={confirmBody}
          confirmLabel={confirmLabel}
          busy={busy === "bulk"}
          error={confirmErr}
          onConfirm={() => run(ticked, "bulk", true)}
          onCancel={() => setAsking(false)}
        />
      )}
      {cancelled && (
        <div style={{ marginBottom: 12 }}>
          <ResultCard title={`Cancelled the screenshot request for ${cancelled}.`}>
            Nobody was emailed. The link no longer works. The project is not changed.
          </ResultCard>
        </div>
      )}
      {actionErr && <p role="alert" style={{ margin: "0 0 12px", color: "var(--red-ink)" }}>{actionErr}</p>}

      <LoadState
        status={status === "ready" && rows.length === 0 ? "empty" : status}
        what="projects without screenshots"
        onRetry={() => load()}
        empty={{
          title: `Every ${term} project has screenshots.`,
          body: "Pick another semester, or go back to the board.",
          action: <button type="button" className="btn btn-secondary" onClick={onBack}>Back to the board</button>,
        }}
      >
        <div role="table" aria-label={`${term} projects without screenshots`} style={{ ...table, gridTemplateColumns: COLS }}>
          <div role="row" style={headRow}>
            <span role="columnheader" style={{ display: "flex" }}><input
              type="checkbox"
              aria-label={`Select all ${tickable.length}`}
              checked={allTicked}
              disabled={tickable.length === 0}
              onChange={(e) => setPicked(new Set(e.target.checked ? tickable.map((c) => c.id) : []))}
              style={{ width: 16, height: 16, accentColor: "var(--teal-deep)", margin: 0 }}
            /></span>
            <span role="columnheader">Project</span>
            <span role="columnheader">PM</span>
            <span role="columnheader">State</span>
            <span role="columnheader">Action</span>
          </div>
          {results && results.list.length > 0 && (
            <div role="row" style={fullRow}>
              <ResultsRow results={results.list} at={results.at} names={Object.fromEntries(rows.map((c) => [c.id, c.pm]))} />
            </div>
          )}
          {rows.map((c) => {
            const s = wrapUpState(c.request, { pm: c.pm });
            const a = actionOf(c, emailOn);
            const canTick = tickable.includes(c);
            const needsEmail = !c.pmEmail && !(s.key === "with_pm" && c.request?.emailedTo);
            return (
              <div key={c.id} role="row" style={bodyRow}>
                <span role="cell" style={{ display: "flex" }}><input
                  type="checkbox"
                  aria-label={`Select ${c.title}`}
                  checked={picked.has(c.id)}
                  disabled={!canTick}
                  onChange={() => toggle(c.id)}
                  style={{ width: 16, height: 16, accentColor: "var(--teal-deep)", margin: 0 }}
                /></span>
                <span role="cell" style={{ minWidth: 0 }}>
                  <Link href={`/admin/projects/${encodeURIComponent(c.id)}`} style={titleLink}>{c.title}</Link>
                </span>
                <span role="cell" style={{ minWidth: 0 }}>
                  {needsEmail && s.key !== "with_lead" ? (
                    <PmEmailCell pm={c.pm} personId={c.pmPersonId} title={c.title} onSaved={() => load(true)} />
                  ) : (
                    <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {c.pm ?? <span style={{ color: "var(--ink-3)" }}>No PM</span>}
                    </span>
                  )}
                </span>
                <span role="cell" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                  <StatePill state={s} />
                  {s.tags.includes("sent_back") && (
                    <span title={c.request?.reviewNote ? `Note: ${c.request.reviewNote}` : undefined}><Tag kind="sent_back" /></span>
                  )}
                </span>
                <span role="cell" style={{ display: "grid", gap: 2 }}>
                  {a.kind === "review" ? (
                    <Link href={`/admin/closeout/${encodeURIComponent(c.request?.token ?? "")}`} className="btn btn-primary" style={smallBtn}>
                      Review
                    </Link>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={smallBtn}
                        disabled={!!busy || !!a.disabledReason}
                        title={a.disabledReason}
                        onClick={() => run([c], c.id, false)}
                      >
                        {busy === c.id ? "…" : a.kind === "send" ? "Send" : a.againAt ? "Reminded" : "Remind"}
                      </button>
                      {a.againAt && (
                        <span style={{ fontSize: 11, color: "var(--ink-3)" }}>
                          Again {shortDate(new Date(a.againAt).toISOString()).toLowerCase()} {clock(a.againAt)}
                        </span>
                      )}
                      {c.request?.status === "open" && (
                        <button type="button" disabled={!!busy} onClick={() => { setCancelErr(null); setCancelRow(c); }}
                          aria-label={`Cancel the screenshot request for ${c.title}`}
                          style={{ background: "none", border: 0, padding: 0, font: "inherit", fontSize: 12, color: "var(--ink-3)", textDecoration: "underline", cursor: "pointer", justifySelf: "start" }}>
                          Cancel…
                        </button>
                      )}
                    </>
                  )}
                </span>
              </div>
            );
          })}
        </div>
        <ConfirmDialog
          open={!!cancelRow}
          danger
          title={cancelRow ? `Cancel the screenshot request for ${cancelRow.title}?` : ""}
          body="The link stops working and any screenshots the PM uploaded to it are deleted. The project's own screenshots are not changed. Nobody is emailed. This can't be undone."
          confirmLabel="Cancel request"
          cancelLabel="Keep it"
          busy={!!cancelRow && busy === cancelRow.id}
          error={cancelErr ?? undefined}
          onConfirm={doCancel}
          onCancel={() => setCancelRow(null)}
        />
      </LoadState>
    </div>
  );
}
