"use client";
// Semester close-out: send each project's PM a private link to confirm the
// project's details for a term, and track who has submitted / been signed off.
// Sign-off itself happens from the Approvals queue (→ /admin/closeout/<token>).
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import PageHeader from "@/components/admin/PageHeader";
import CopyButton from "@/components/admin/CopyButton";
import ConfirmModal from "@/components/admin/ConfirmModal";
import { useToast } from "@/components/admin/useToast";
import { currentTerm } from "@/lib/semester";

type Status = "not sent" | "sent" | "submitted" | "approved" | "sent back" | "expired";
interface Row {
  id: string;
  title: string;
  pm: string | null;
  pmEmail: string | null;
  status: Status;
  token: string | null;
  url: string | null;
  emailedAt: string | null;
  emailedTo: string | null;
  submittedAt: string | null;
  reviewNote: string | null;
}
interface Result { id: string; title: string; to?: string; url?: string; sent: boolean; reason?: string }
interface SelfStarted {
  token: string;
  title: string;
  newProject: boolean;
  projectId: string | null;
  startedBy: string;
  status: string;
  createdAt: string;
}

const BADGE: Record<Status, string> = {
  "not sent": "badge badge-draft",
  sent: "badge badge-accent",
  submitted: "badge badge-warn",
  approved: "badge badge-ok",
  "sent back": "badge badge-warn",
  expired: "badge badge-draft",
};
// Rows that can (re)receive a link. Submitted/approved are past that point.
const sendable = (r: Row) => r.status !== "submitted" && r.status !== "approved";
// Select all only picks PMs who have no working link yet, so it never re-emails
// someone who already has one. Sent / sent back rows can still be ticked by hand.
const unsent = (r: Row) => r.status === "not sent" || r.status === "expired";

export default function CloseoutPage() {
  const { toastEl, notify } = useToast();
  const [terms, setTerms] = useState<string[]>([]);
  const [term, setTerm] = useState(currentTerm());
  const [rows, setRows] = useState<Row[]>([]);
  const [emailOk, setEmailOk] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Result[] | null>(null);
  const [selfStarted, setSelfStarted] = useState<SelfStarted[]>([]);
  const [startUrl, setStartUrl] = useState("");
  // Bulk email is confirmed before it goes out.
  const [confirmSend, setConfirmSend] = useState(false);

  useEffect(() => {
    fetch("/api/admin/terms")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.terms?.length) setTerms(d.terms); })
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadErr(null);
    try {
      const res = await fetch(`/api/closeout?term=${encodeURIComponent(term)}`);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
      setRows(d.rows);
      setSelfStarted(d.selfStarted ?? []);
      setStartUrl(d.startUrl ?? "");
      setEmailOk(d.emailConfigured);
      setPicked(new Set());
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : "Could not load.");
    } finally {
      setLoading(false);
    }
  }, [term]);

  useEffect(() => { load(); }, [load]);

  const counts = useMemo(() => {
    const c: Partial<Record<Status, number>> = {};
    for (const r of rows) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [rows]);
  const noEmail = rows.filter((r) => !r.pmEmail && sendable(r));
  const unsentIds = rows.filter(unsent).map((r) => r.id);
  // Picked rows whose PM already has a link, named in the confirm.
  const resends = rows.filter((r) => picked.has(r.id) && !unsent(r)).length;

  const send = async (ids: string[]) => {
    if (!ids.length) return;
    setBusy(true);
    setResults(null);
    try {
      const res = await fetch("/api/closeout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ term, projectIds: ids }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
      setResults(d.results);
      notify(d.failed ? "err" : "ok", `${d.sent} sent${d.failed ? ` · ${d.failed} not sent — see below` : ""}`);
      await load();
    } catch (e) {
      notify("err", e instanceof Error ? e.message : "Could not send.");
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <>
      {toastEl}
      <ConfirmModal
        open={confirmSend}
        title={emailOk ? `Email ${picked.size} PMs?` : `Create ${picked.size} links?`}
        body={
          <>
            {emailOk
              ? "Each PM with an email on file gets an email with their private link."
              : "Email isn’t configured, so nobody is emailed: the links are created for you to copy."}
            {resends > 0 && (
              <> <strong>{resends} of them already {resends === 1 ? "has" : "have"} a link</strong>{emailOk ? " and will get it again" : ""}.</>
            )}
          </>
        }
        confirmLabel={emailOk ? `Send ${picked.size} emails` : `Create ${picked.size} links`}
        onConfirm={() => {
          setConfirmSend(false);
          void send([...picked]);
        }}
        onCancel={() => setConfirmSend(false)}
      />
      <PageHeader eyebrow="Pipeline" title="Semester close-out" />
      <div className="content" style={{ maxWidth: 960 }}>
        <p className="subcopy" style={{ marginTop: 0, marginBottom: 20 }}>
          Email each PM a private link to confirm their project&rsquo;s description, links, tech,
          team and screenshots. Submissions land in{" "}
          <Link href="/admin/approvals">Approvals</Link>; nothing changes on a project until its
          program lead signs off.
        </p>

        {startUrl && (
          <div className="card card-pad" style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginBottom: 14 }}>
            <div style={{ flex: 1, minWidth: 220 }}>
              <div className="lab">PM start link — the same every semester</div>
              <div className="mono" style={{ fontSize: 13, overflowWrap: "anywhere" }}>{startUrl}</div>
              <div className="meta">
                Any PM can sign in with their BU account and start their own close-out, including for a
                project that isn&rsquo;t in Atlas yet. New projects are created only when the lead approves.
              </div>
            </div>
            <CopyButton value={startUrl} title="Copy start link" />
          </div>
        )}

        <div className="card card-pad" style={{ display: "flex", gap: 16, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 14 }}>
          <div style={{ width: 200 }}>
            <label className="lab" htmlFor="co-term">Semester</label>
            <select id="co-term" className="fld" value={term} onChange={(e) => setTerm(e.target.value)}>
              {[...new Set([term, ...terms])].map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div style={{ flex: 1, minWidth: 220, display: "flex", gap: 8, flexWrap: "wrap", paddingBottom: 10 }}>
            {(Object.keys(BADGE) as Status[]).filter((s) => counts[s]).map((s) => (
              <span key={s} className={BADGE[s]}>{counts[s]} {s}</span>
            ))}
          </div>
          <button
            className="btn btn-dark"
            style={{ padding: "11px 18px", fontSize: 14 }}
            disabled={busy || !picked.size}
            onClick={() => (picked.size > 1 ? setConfirmSend(true) : send([...picked]))}
          >
            {busy ? "Sending…" : `Send links${picked.size ? ` (${picked.size})` : ""}`}
          </button>
        </div>

        {!emailOk && (
          <div className="card card-pad" style={{ marginBottom: 14, color: "var(--amber-ink)", fontSize: 13.5 }}>
            Email isn&rsquo;t configured on this deployment — sending creates the links for you to copy.
          </div>
        )}
        {!loading && noEmail.length > 0 && (
          <div className="card card-pad" style={{ marginBottom: 14, fontSize: 13.5, color: "var(--ink)" }}>
            <strong>{noEmail.length} project{noEmail.length === 1 ? " has" : "s have"} no PM email on file:</strong>{" "}
            {noEmail.map((r) => r.title).join(", ")}. Add the PM&rsquo;s email in{" "}
            <Link href="/admin/people">People</Link>, or send anyway and copy the link.
          </div>
        )}

        {results && results.some((r) => !r.sent) && (
          <div className="card card-pad" style={{ marginBottom: 14 }}>
            <div className="lab">Not emailed</div>
            {results.filter((r) => !r.sent).map((r) => (
              <div key={r.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "6px 0", fontSize: 13.5 }}>
                <strong>{r.title}</strong>
                <span style={{ color: "var(--sec)" }}>{r.reason}</span>
                {r.url && <CopyButton value={r.url} title="Copy link" />}
              </div>
            ))}
          </div>
        )}

        {!loading && selfStarted.length > 0 && (
          <>
            <h2 className="sec-title" style={{ marginTop: 0 }}>Started by PMs ({selfStarted.length})</h2>
            <div className="card listcard" style={{ marginBottom: 14 }}>
              {selfStarted.map((r) => (
                <div key={r.token} className="lrow" style={{ cursor: "default" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="ttl">
                      {r.title} {r.newProject && <span className="badge badge-accent">new project</span>}
                    </div>
                    <div className="meta">Started by {r.startedBy} · {new Date(r.createdAt).toLocaleDateString()}</div>
                  </div>
                  <span className={BADGE[r.status as Status] ?? "badge badge-draft"}>{r.status}</span>
                  {r.status === "submitted" ? (
                    <Link href={`/admin/closeout/${r.token}`} className="btn-sm" style={{ textDecoration: "none" }}>Review</Link>
                  ) : r.projectId ? (
                    <Link href={`/admin/edit/${encodeURIComponent(r.projectId)}`} className="btn-sm" style={{ textDecoration: "none" }}>Open project</Link>
                  ) : null}
                </div>
              ))}
            </div>
          </>
        )}

        <div className="card listcard">
          {loading ? (
            <div className="empty">Loading…</div>
          ) : loadErr ? (
            <div className="empty">Couldn&rsquo;t load: {loadErr} <button className="tlink" onClick={load}>Retry</button></div>
          ) : rows.length === 0 ? (
            <div className="empty">No projects have a {term} run.</div>
          ) : (
            <>
              <div className="lrow" style={{ cursor: "default" }}>
                <input
                  type="checkbox"
                  aria-label="Select all not yet sent"
                  disabled={unsentIds.length === 0}
                  checked={unsentIds.length > 0 && unsentIds.every((id) => picked.has(id))}
                  onChange={(e) => setPicked(new Set(e.target.checked ? unsentIds : []))}
                />
                <div className="meta" style={{ flex: 1 }}>Select all not yet sent ({unsentIds.length})</div>
              </div>
              {rows.map((r) => (
                <div key={r.id} className="lrow" style={{ cursor: "default" }}>
                  <input
                    type="checkbox"
                    aria-label={`Select ${r.title}`}
                    disabled={!sendable(r)}
                    checked={picked.has(r.id)}
                    onChange={() => toggle(r.id)}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="ttl">{r.title}</div>
                    <div className="meta">
                      PM: {r.pm ?? "none on the run"}
                      {r.pm && (r.pmEmail ? ` · ${r.pmEmail}` : " · no email on file")}
                      {r.emailedAt && ` · emailed ${new Date(r.emailedAt).toLocaleDateString()}`}
                      {r.status === "sent back" && r.reviewNote && ` · note: ${r.reviewNote}`}
                    </div>
                  </div>
                  <span className={BADGE[r.status]}>{r.status}</span>
                  {r.status === "submitted" && r.token ? (
                    <Link href={`/admin/closeout/${r.token}`} className="btn-sm" style={{ textDecoration: "none" }}>Review</Link>
                  ) : sendable(r) && r.token ? (
                    <>
                      {r.url && <CopyButton value={r.url} title="Copy link" />}
                      <button className="btn-sm" disabled={busy} onClick={() => send([r.id])}>Resend</button>
                    </>
                  ) : null}
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </>
  );
}
