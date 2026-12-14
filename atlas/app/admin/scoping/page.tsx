"use client";
// Scoping (PD drafts). This semester's scoping cards from Airtable, each with its
// latest Scoping Engine request: status, the draft Doc, Claude's notes. "Draft PD"
// files a request row; the engine (Apps Script) does the drafting and writes the
// Doc link back, which shows up here. Airtable stays the source of truth; see
// lib/scoping.ts.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { LoadState, PageTitle, Tag, SearchPicker, type PickerOption } from "@/components/ui";
import { hasDraftFields, parseDraftNotes } from "@/lib/scoping-notes";

interface Card { id: string; title: string; semesters: string[]; pdLink: string | null }
interface Req {
  id: string; createdTime: string; title: string; projectId: string | null; status: string;
  draft: string | null; notes: string; extra: string; started: string | null; model: string; ignorePd: boolean;
}
interface LinkRow { airtableId: string; projectId: string | null; projectTitle: string | null }
interface Data { semester: string; cards: Card[]; requests: Req[]; links: LinkRow[] }

const IN_FLIGHT = new Set(["Requested", "Drafting"]);
const RETRYABLE = new Set(["Failed", "Needs info"]);

function StatusTag({ status }: { status: string }) {
  if (status === "Done") return <span style={{ font: "500 10px var(--mono)", letterSpacing: ".08em", textTransform: "uppercase", color: "var(--ok-ink)" }}>● Draft ready</span>;
  if (status === "Failed") return <Tag tone="red">Failed</Tag>;
  if (status === "Needs info") return <Tag tone="amber">Needs info</Tag>;
  if (status === "Drafting") return <Tag tone="amber">Drafting…</Tag>;
  if (status === "Requested") return <Tag tone="neutral">Queued</Tag>;
  return <Tag tone="neutral">{status}</Tag>;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// The card title is "(FA'26, SP'27- DS519: SE , DS488: UX) Client: Project".
// Show the courses as a small line, the client in bold and the project after it.
function splitTitle(t: string): { courses: string; client: string; project: string } {
  const m = t.match(/^\(([^)]*)\)\s*(.*)$/);
  const inside = m ? m[1] : "";
  const rest = (m ? m[2] : t).trim();
  const courses = inside.includes("-") ? inside.slice(inside.indexOf("-") + 1) : inside;
  const i = rest.indexOf(":");
  return {
    courses: courses.replace(/\s*,\s*/g, " · ").replace(/\s+/g, " ").trim(),
    client: i > 0 ? rest.slice(0, i).trim() : rest,
    project: i > 0 ? rest.slice(i + 1).trim() : "",
  };
}

// Sections, top to bottom. A card sits in the section of its latest request.
const SECTIONS = [
  { key: "progress", title: "In progress", note: "Queued or drafting. This page refreshes every 30 seconds." },
  { key: "attention", title: "Needs attention", note: "The draft failed or the card needs more information. Fix it, then Retry." },
  { key: "ready", title: "Drafts ready", note: "Newest first." },
  { key: "none", title: "Not drafted yet", note: "" },
] as const;
type SectionKey = (typeof SECTIONS)[number]["key"];
function sectionOf(latest: Req | undefined): SectionKey {
  if (!latest) return "none";
  if (IN_FLIGHT.has(latest.status)) return "progress";
  if (RETRYABLE.has(latest.status)) return "attention";
  return "ready";
}

// Notes from Claude, as fields. A finished draft's notes are parsed into labelled
// facts; any other status (drafting, needs info, failed) shows its one line as is.
function DraftFacts({ req }: { req: Req }) {
  if (!req.notes) return null;
  const n = parseDraftNotes(req.notes);
  if (req.status !== "Done" || !hasDraftFields(n)) {
    const tone = req.status === "Failed" ? "var(--red-ink)" : req.status === "Needs info" ? "var(--amber-ink)" : "var(--ink-3)";
    return <p style={{ margin: 0, color: tone, fontSize: 14 }}>{req.notes}</p>;
  }
  const facts: [string, React.ReactNode, string?][] = [];
  if (n.toConfirm != null) facts.push(["To confirm", n.toConfirm, n.toConfirm > 0 ? "var(--amber-ink)" : undefined]);
  if (n.cost != null) facts.push(["Cost", `$${n.cost.toFixed(2)}`]);
  if (n.searches != null) facts.push(["Web searches", n.searches]);
  if (n.template) facts.push(["Template", n.template]);
  if (n.model) facts.push(["Model", n.model]);
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <dl className="sc-facts">
        {facts.map(([k, v, color]) => (
          <div key={k}><dt>{k}</dt><dd style={color ? { color } : undefined}>{v}</dd></div>
        ))}
      </dl>
      {n.missing.length > 0 && (
        <p style={{ margin: 0, color: "var(--amber-ink)", fontSize: 14 }}>
          <b>Missing inputs:</b> {n.missing.join(" · ")}
        </p>
      )}
      {n.warnings.map((w) => <p key={w} style={{ margin: 0, color: "var(--amber-ink)", fontSize: 14 }}>{w}</p>)}
      <details>
        <summary className="tlink" style={{ cursor: "pointer", fontSize: 13 }}>Full notes</summary>
        <p className="sc-notes">
          {req.notes}
          {n.inputTokens != null && `\n\nTokens: ${n.inputTokens.toLocaleString()} in (${(n.cachedTokens ?? 0).toLocaleString()} cached), ${(n.outputTokens ?? 0).toLocaleString()} out.`}
        </p>
      </details>
    </div>
  );
}

function DraftForm({ card, onDone, onCancel }: { card: Card; onDone: (msg: string) => void; onCancel: () => void }) {
  const [model, setModel] = useState<"Standard" | "Thorough">("Standard");
  const [ignorePd, setIgnorePd] = useState(false);
  const [extra, setExtra] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/scoping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: card.id, model, ignorePd, extra }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Couldn't file the request.");
      onDone(d.woke ? "Requested. Drafting starts within a minute; a draft usually takes 5–30 minutes." : "Requested. Drafting starts at the engine's next check (every 5 minutes in working hours).");
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="sc-form">
      <fieldset style={{ border: 0, padding: 0, margin: 0, display: "flex", gap: 16, flexWrap: "wrap" }}>
        <legend className="sc-lbl">Model</legend>
        {(["Standard", "Thorough"] as const).map((m) => (
          <label key={m} style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input type="radio" name={`m-${card.id}`} checked={model === m} onChange={() => setModel(m)} />
            {m}
            <span style={{ color: "var(--ink-3)" }}>{m === "Standard" ? "Sonnet · most projects" : "Opus · complex or a weak first draft"}</span>
          </label>
        ))}
      </fieldset>
      <label style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
        <input type="checkbox" checked={ignorePd} onChange={(e) => setIgnorePd(e.target.checked)} style={{ marginTop: 3 }} />
        <span>
          Ignore the existing PD
          <span style={{ display: "block", color: "var(--ink-3)" }}>
            Draft from the intake form, client record and meeting notes only{card.pdLink ? "" : " (this card has no PD linked)"}.
          </span>
        </span>
      </label>
      <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <span className="sc-lbl">Extra links and notes (optional)</span>
        <textarea className="fld" rows={3} value={extra} onChange={(e) => setExtra(e.target.value)}
          placeholder="Similar tools, datasets or APIs, notes from a call that aren't on the card yet" />
      </label>
      {error && <p role="alert" style={{ margin: 0, color: "var(--red-ink)" }}>{error}</p>}
      <div style={{ display: "flex", gap: 8 }}>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Requesting…" : "Request draft"}</button>
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

function AtlasLink({ card, link, options, onSaved }: {
  card: Card; link: LinkRow | undefined; options: PickerOption[] | null; onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const save = async (projectId: string | null) => {
    setError("");
    const r = await fetch(`/api/scoping/${card.id}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId }),
    });
    if (!r.ok) { setError((await r.json().catch(() => ({}))).error || "Couldn't save."); return; }
    setEditing(false);
    onSaved();
  };
  if (link?.projectId && !editing) {
    return (
      <span style={{ display: "inline-flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
        <span className="sc-lbl">Atlas</span>
        <Link className="link" href={`/admin/projects/${link.projectId}`}>{link.projectTitle || link.projectId}</Link>
        <button type="button" className="tlink" onClick={() => save(null)}>Unlink</button>
      </span>
    );
  }
  if (!editing) return <button type="button" className="tlink" onClick={() => setEditing(true)}>Link to an Atlas project</button>;
  return (
    <div style={{ maxWidth: 420 }}>
      {options ? (
        <SearchPicker label="Atlas project" options={options} onSelect={(o) => save(o.id)} placeholder="Search Atlas projects" />
      ) : <span style={{ color: "var(--ink-3)" }}>Loading projects…</span>}
      <button type="button" className="tlink" onClick={() => setEditing(false)}>Cancel</button>
      {error && <p role="alert" style={{ margin: "4px 0 0", color: "var(--red-ink)" }}>{error}</p>}
    </div>
  );
}

export default function ScopingPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [flash, setFlash] = useState<Record<string, string>>({});
  const [projects, setProjects] = useState<PickerOption[] | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/scoping");
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Couldn't load scoping.");
      setData(d);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Atlas projects for the link picker, fetched once.
  useEffect(() => {
    fetch("/api/projects").then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (Array.isArray(d?.projects)) setProjects(d.projects.map((p: { id: string; title: string }) => ({ id: p.id, label: p.title })));
    }).catch(() => {});
  }, []);

  const byCard = useMemo(() => {
    const m = new Map<string, Req[]>();
    for (const r of data?.requests ?? []) if (r.projectId) m.set(r.projectId, [...(m.get(r.projectId) ?? []), r]);
    return m;
  }, [data]);
  const links = useMemo(() => new Map((data?.links ?? []).map((l) => [l.airtableId, l])), [data]);

  // While anything is queued or drafting, refresh every 30 seconds.
  const inFlight = (data?.requests ?? []).some((r) => IN_FLIGHT.has(r.status));
  useEffect(() => {
    if (!inFlight) return;
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [inFlight, load]);

  const groups = useMemo(() => {
    const s = q.trim().toLowerCase();
    const out: Record<SectionKey, Card[]> = { progress: [], attention: [], ready: [], none: [] };
    for (const c of data?.cards ?? []) {
      if (s && !c.title.toLowerCase().includes(s)) continue;
      out[sectionOf(byCard.get(c.id)?.[0])].push(c);
    }
    // Requested cards: newest request first. Not drafted: by client name.
    const newest = (c: Card) => byCard.get(c.id)?.[0]?.createdTime ?? "";
    for (const k of ["progress", "attention", "ready"] as const) out[k].sort((a, b) => newest(b).localeCompare(newest(a)));
    out.none.sort((a, b) => splitTitle(a.title).client.localeCompare(splitTitle(b.title).client));
    return out;
  }, [data, q, byCard]);
  const shownCount = SECTIONS.reduce((n, sec) => n + groups[sec.key].length, 0);

  const drafted = (data?.cards ?? []).filter((c) => (byCard.get(c.id) ?? []).some((r) => r.status === "Done")).length;
  const status = error && !data ? "error" : !data ? "loading" : shownCount === 0 ? "empty" : "ready";

  const retry = async (r: Req) => {
    const res = await fetch(`/api/scoping/${r.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "retry" }) });
    if (res.ok) load();
  };

  const renderCard = (c: Card) => {
    const reqs = byCard.get(c.id) ?? [];
    const latest = reqs[0];
    const { courses, client, project } = splitTitle(c.title);
    const busy = latest && IN_FLIGHT.has(latest.status);
    return (
      <div key={c.id} className="sc-row" role="listitem">
        <div className="sc-head">
          <div style={{ minWidth: 0 }}>
            <div className="sc-name"><b>{client}</b>{project && <span className="sc-proj"> · {project}</span>}</div>
            {courses && <div className="sc-tag">{courses}</div>}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            {latest && RETRYABLE.has(latest.status) && (
              <button type="button" className="btn btn-secondary" onClick={() => retry(latest)}>Retry</button>
            )}
            <button type="button" className={latest ? "btn btn-secondary" : "btn btn-primary"} disabled={!!busy}
              aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? null : c.id)}>
              {latest ? "Redraft" : "Draft PD"}
            </button>
          </div>
        </div>

        <div className="sc-meta">
          {latest ? (
            <>
              <StatusTag status={latest.status} />
              {latest.draft && <a className="link" href={latest.draft} target="_blank" rel="noreferrer">Open draft ↗</a>}
              <span style={{ color: "var(--ink-3)" }}>
                {latest.model}{latest.ignorePd ? " · PD ignored" : ""} · {when(latest.createdTime)}
              </span>
            </>
          ) : null}
          {c.pdLink && <a className="link" href={c.pdLink} target="_blank" rel="noreferrer">Current PD ↗</a>}
        </div>
        {flash[c.id] && <p role="status" style={{ margin: 0, color: "var(--ok-ink)" }}>{flash[c.id]}</p>}

        {latest && <DraftFacts req={latest} />}
        {reqs.length > 1 && (
          <details>
            <summary className="tlink" style={{ cursor: "pointer" }}>Earlier drafts ({reqs.length - 1})</summary>
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {reqs.slice(1).map((r) => (
                <li key={r.id}>
                  {when(r.createdTime)} · {r.status} · {r.model}{r.ignorePd ? " · PD ignored" : ""}
                  {r.draft && <> · <a className="link" href={r.draft} target="_blank" rel="noreferrer">draft ↗</a></>}
                </li>
              ))}
            </ul>
          </details>
        )}

        {open === c.id && (
          <DraftForm card={c} onCancel={() => setOpen(null)} onDone={(msg) => {
            setOpen(null);
            setFlash((f) => ({ ...f, [c.id]: msg }));
            load();
          }} />
        )}
        <AtlasLink card={c} link={links.get(c.id)} options={projects} onSaved={load} />
      </div>
    );
  };

  return (
    <div className="content">
      <style>{`
        .sc-list { background: #fff; border: 1px solid var(--line); border-radius: 8px; }
        .sc-row { padding: 16px; border-bottom: 1px solid var(--line-soft); display: grid; gap: 10px; }
        .sc-row:last-child { border-bottom: 0; }
        .sc-head { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 16px; align-items: start; }
        .sc-name { font-size: 16px; }
        .sc-name b { font-weight: 600; }
        .sc-proj { color: var(--ink-2); }
        .sc-sec { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; margin-bottom: 8px; }
        .sc-sec h2 { font: 600 18px var(--display); margin: 0; }
        .sc-count { font: 500 12px var(--mono); color: var(--ink-3); margin-left: 4px; }
        .sc-note { color: var(--ink-3); font-size: 13px; }
        .sc-progress { border-color: var(--amber-ink); }
        .sc-attention { border-color: var(--red-ink); }
        .sc-tag { font: 500 11px var(--mono); letter-spacing: .04em; color: var(--ink-3); margin-top: 3px; }
        .sc-lbl { font: 500 11px var(--mono); letter-spacing: .06em; text-transform: uppercase; color: var(--ink-3); }
        .sc-meta { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; color: var(--ink-2); }
        .sc-form { display: grid; gap: 14px; padding: 16px; border: 1px solid var(--ink); border-radius: 8px; background: var(--page); }
        .sc-facts { display: flex; flex-wrap: wrap; gap: 8px 28px; margin: 0; }
        .sc-facts dt { font: 500 10px var(--mono); letter-spacing: .08em; text-transform: uppercase; color: var(--ink-3); }
        .sc-facts dd { margin: 2px 0 0; font: 600 18px var(--display); font-variant-numeric: tabular-nums; }
        .sc-notes { white-space: pre-wrap; color: var(--ink-2); margin: 6px 0 0; font-size: 14px; }
        @media (max-width: 700px) { .sc-head { grid-template-columns: 1fr; } }
      `}</style>
      <PageTitle
        eyebrow={data ? `${data.semester} · ${data.cards.length} cards · ${drafted} drafted` : "Scoping"}
        title="Scoping"
        lead="Draft a first-pass PD for any card being scoped. The Scoping Engine reads the card, intake form and meeting notes, researches similar work, and saves a Google Doc."
      />

      <div style={{ display: "flex", gap: 12, alignItems: "end", flexWrap: "wrap", marginBottom: 12 }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 6, flex: "1 1 280px", maxWidth: 480 }}>
          <span className="sc-lbl">Search</span>
          <input type="search" className="fld" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Client or project" />
        </label>
        <button type="button" className="btn btn-secondary" onClick={load}>Refresh</button>
      </div>
      {error && data && <p role="alert" style={{ color: "var(--red-ink)" }}>{error}</p>}

      <LoadState status={status} what="scoping cards" errorText={error} onRetry={load}
        empty={{ title: q ? "No cards match." : `No cards are tagged ${data?.semester ?? ""} yet.` }}>
        <div style={{ display: "grid", gap: 28 }}>
          {SECTIONS.map((sec) => groups[sec.key].length > 0 && (
            <section key={sec.key} aria-labelledby={`sc-${sec.key}`}>
              <div className="sc-sec">
                <h2 id={`sc-${sec.key}`}>{sec.title} <span className="sc-count">{groups[sec.key].length}</span></h2>
                {sec.note && <span className="sc-note">{sec.note}</span>}
              </div>
              <div className={`sc-list sc-${sec.key}`} role="list">
                {groups[sec.key].map(renderCard)}
              </div>
            </section>
          ))}
        </div>
      </LoadState>
    </div>
  );
}
