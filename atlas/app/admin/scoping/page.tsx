"use client";
// Scoping (PD drafts). This semester's scoping cards from Airtable, each shown as
// a five-step timeline (Inputs → First draft → Internal review → Client review →
// Ready) with one "Next step" and the button for it. The steps come from the card's
// own G.I. PD status plus its latest Scoping Engine request (lib/scoping-steps.ts).
// "Draft with AI" files a request row; the engine (Apps Script) drafts and writes
// the Doc link back. Airtable stays the source of truth; see lib/scoping.ts.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { LoadState, PageTitle, SearchPicker, type PickerOption } from "@/components/ui";
import { hasDraftFields, parseDraftNotes } from "@/lib/scoping-notes";
import { httpUrl } from "@/lib/runs";
import { LANES, REFINE_CHIPS, STEPS, airtableCardUrl, stageOf, type Lane, type Stage } from "@/lib/scoping-steps";

interface Card {
  id: string; title: string; semesters: string[]; pdLink: string | null;
  pdStatus: string; projectStatus: string; meetingStatus: string;
  hasIntake: boolean; hasNotes: boolean; people: { role: string; name: string }[];
}
interface Req {
  id: string; createdTime: string; title: string; projectId: string | null; status: string;
  draft: string | null; notes: string; extra: string; started: string | null; model: string; ignorePd: boolean;
}
interface LinkRow { airtableId: string; projectId: string | null; projectTitle: string | null }
interface Data { semester: string; cards: Card[]; requests: Req[]; links: LinkRow[] }

const IN_FLIGHT = new Set(["Requested", "Drafting"]);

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

// The five steps as a row of dots joined by a line. Done steps are filled, the
// current one is ringed, later ones are hollow. Parked cards show no current step.
function Stepper({ stage }: { stage: Stage }) {
  return (
    <ol className="sc-steps" aria-label="Scoping steps">
      {STEPS.map((label, i) => {
        const state = stage.step < 0 ? "todo" : i < stage.step || (i === stage.step && stage.complete) ? "done" : i === stage.step ? "now" : "todo";
        return (
          <li key={label} className={`sc-step ${state}`} aria-current={state === "now" ? "step" : undefined}>
            <span className="dot" aria-hidden="true">{state === "done" ? "✓" : ""}</span>
            <span className="lbl">{label}</span>
            <span className="sr-only">{state === "done" ? " (done)" : state === "now" ? " (current step)" : ""}</span>
          </li>
        );
      })}
    </ol>
  );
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

const isRefine = (r: Req) => r.extra.startsWith("REFINE AN EARLIER DRAFT");

// Send the latest draft back with direction. The engine reads the linked draft
// and revises it (see refineInstructions in lib/scoping-steps.ts).
function RefineForm({ card, draftUrl, onDone, onCancel }: {
  card: Card; draftUrl: string; onDone: (msg: string) => void; onCancel: () => void;
}) {
  const [chips, setChips] = useState<string[]>([]);
  const [direction, setDirection] = useState("");
  const [model, setModel] = useState<"Standard" | "Thorough">("Standard");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toggle = (c: string) => setChips((cs) => (cs.includes(c) ? cs.filter((x) => x !== c) : [...cs, c]));
  const ready = chips.length > 0 || direction.trim() !== "";
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/scoping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: card.id, model, refine: { draftUrl, chips, direction } }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Couldn't send the refinement.");
      onDone("Sent back for refinement. The new version is a new Doc; the earlier one stays under History.");
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="sc-form">
      <div>
        <span className="sc-lbl">How should the draft change?</span>
        <div className="sc-chips" role="group" aria-label="Quick directions">
          {REFINE_CHIPS.map((c) => (
            <button key={c} type="button" className="sc-chip" aria-pressed={chips.includes(c)} onClick={() => toggle(c)}>{c}</button>
          ))}
        </div>
      </div>
      <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <span className="sc-lbl">Direction or notes (optional with a quick pick above)</span>
        <textarea className="fld" rows={3} value={direction} onChange={(e) => setDirection(e.target.value)}
          placeholder="e.g. The client confirmed they want a dashboard, not an app. Drop the mobile scope. Add notes from today's call." />
      </label>
      <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input type="checkbox" checked={model === "Thorough"} onChange={(e) => setModel(e.target.checked ? "Thorough" : "Standard")} />
        Use the thorough model (Opus) <span style={{ color: "var(--ink-3)" }}>for a big rewrite</span>
      </label>
      {error && <p role="alert" style={{ margin: 0, color: "var(--red-ink)" }}>{error}</p>}
      <div style={{ display: "flex", gap: 8 }}>
        <button type="submit" className="btn btn-primary" disabled={busy || !ready}>{busy ? "Sending…" : "Refine draft"}</button>
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

export default function ScopingPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [notConnected, setNotConnected] = useState(false);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [flash, setFlash] = useState<Record<string, string>>({});
  const [projects, setProjects] = useState<PickerOption[] | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/scoping");
      const d = await r.json().catch(() => ({}));
      if (d.notConnected) { setNotConnected(true); return; }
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

  const [refining, setRefining] = useState<string | null>(null);

  const staged = useMemo(
    () => (data?.cards ?? []).map((c) => ({ card: c, stage: stageOf(c, byCard.get(c.id) ?? []) })),
    [data, byCard]
  );
  const groups = useMemo(() => {
    const s = q.trim().toLowerCase();
    const out = Object.fromEntries(LANES.map((l) => [l.key, [] as typeof staged])) as Record<Lane, typeof staged>;
    for (const x of staged) if (!s || x.card.title.toLowerCase().includes(s)) out[x.stage.lane].push(x);
    const newest = (c: Card) => byCard.get(c.id)?.[0]?.createdTime ?? "";
    for (const k of Object.keys(out) as Lane[]) {
      out[k].sort((a, b) => newest(b.card).localeCompare(newest(a.card)) ||
        splitTitle(a.card.title).client.localeCompare(splitTitle(b.card.title).client));
    }
    return out;
  }, [staged, q, byCard]);
  const shownCount = LANES.reduce((n, l) => n + groups[l.key].length, 0);
  const yourMove = groups.refine.length + groups.start.length + groups.attention.length;
  const status = error && !data ? "error" : !data ? "loading" : shownCount === 0 ? "empty" : "ready";

  const retry = async (r: Req) => {
    const res = await fetch(`/api/scoping/${r.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "retry" }) });
    if (res.ok) load();
  };
  const done = (cardId: string) => (msg: string) => {
    setOpen(null);
    setRefining(null);
    setFlash((f) => ({ ...f, [cardId]: msg }));
    load();
  };

  // Which cards are open. Collapsed by default; remembered per browser.
  // Read after mount (not in the initializer) so the server render and the first
  // client render match; save only once it has been read.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    try { setExpanded(new Set(JSON.parse(localStorage.getItem("atlas:scoping:open") || "[]"))); } catch { /* private mode */ }
    setRestored(true);
  }, []);
  useEffect(() => {
    if (!restored) return;
    try { localStorage.setItem("atlas:scoping:open", JSON.stringify([...expanded])); } catch { /* private mode */ }
  }, [expanded, restored]);
  const setOpenCard = (id: string, on: boolean) =>
    setExpanded((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });

  const renderCard = ({ card: c, stage }: { card: Card; stage: Stage }) => {
    const reqs = byCard.get(c.id) ?? [];
    const latest = reqs[0];
    const lastDraft = reqs.find((r) => r.status === "Done" && r.draft);
    const { courses, client, project } = splitTitle(c.title);
    const formOpen = open === c.id;
    const refineOpen = refining === c.id;
    const isOpen = expanded.has(c.id) || formOpen || refineOpen;
    const toggleForm = () => { setRefining(null); setOpen(formOpen ? null : c.id); setOpenCard(c.id, true); };
    const toggleRefine = () => { setOpen(null); setRefining(refineOpen ? null : c.id); setOpenCard(c.id, true); };

    const pdHref = httpUrl(c.pdLink);
    const lastDraftHref = httpUrl(lastDraft?.draft);
    const latestDraftHref = httpUrl(latest?.draft);
    const airtableHref = httpUrl(airtableCardUrl(c.id));

    let primary: React.ReactNode = null;
    if (stage.primary === "draft") primary = <button type="button" className="btn btn-primary" aria-expanded={formOpen} onClick={toggleForm}>Draft with AI</button>;
    else if (stage.primary === "refine" && lastDraftHref) primary = (
      <>
        <a className="btn btn-primary" href={lastDraftHref} target="_blank" rel="noreferrer">Open draft ↗</a>
        <button type="button" className="btn btn-secondary" aria-expanded={refineOpen} onClick={toggleRefine}>Refine…</button>
      </>
    );
    else if (stage.primary === "retry" && latest) primary = <button type="button" className="btn btn-primary" onClick={() => retry(latest)}>Retry</button>;
    else if (stage.primary === "open-pd" && pdHref) primary = <a className="btn btn-secondary" href={pdHref} target="_blank" rel="noreferrer">Open PD ↗</a>;
    else if (stage.primary === "airtable" && airtableHref) primary = <a className="btn btn-secondary" href={airtableHref} target="_blank" rel="noreferrer">Open in Airtable ↗</a>;

    const tick = (ok: boolean, label: string) => (
      <span className={ok ? "sc-in ok" : "sc-in"}>{ok ? "✓" : "○"} {label}</span>
    );
    const stepLabel = stage.step < 0 ? null : stage.complete ? "Handed off" : `${stage.step + 1}/${STEPS.length} · ${STEPS[stage.step]}`;

    return (
      <article key={c.id} className={`sc-card lane-${stage.lane}${isOpen ? " open" : ""}`} role="listitem">
        <div className="sc-sum">
          <button type="button" className="sc-toggle" aria-expanded={isOpen} onClick={() => setOpenCard(c.id, !isOpen)}>
            <span className="sc-chev" aria-hidden="true">▸</span>
            <span style={{ minWidth: 0 }}>
              <span className="sc-name"><b>{client}</b>{project && <span className="sc-proj"> · {project}</span>}</span>
              <span className="sc-tag">
                {[courses, ...c.people.map((p) => `${p.role} ${p.name}`)].filter(Boolean).join(" · ")}
              </span>
              {!isOpen && <span className="sc-peek">{stage.next}</span>}
            </span>
          </button>
          {stepLabel && <span className="sc-pill">{stepLabel}</span>}
          <div className="sc-actions">{primary}</div>
        </div>

        {isOpen && (
          <div className="sc-body">
            {stage.step >= 0 && <Stepper stage={stage} />}

            <p className={`sc-next sc-next-${stage.lane}`}>
              <span className="sc-lbl">Next step</span>
              {stage.next}
            </p>
            {flash[c.id] && <p role="status" style={{ margin: 0, color: "var(--ok-ink)" }}>{flash[c.id]}</p>}

            <div className="sc-links">
              {tick(c.hasNotes, "Meeting notes")}
              {tick(c.hasIntake, "Intake form")}
              {pdHref && stage.primary !== "open-pd" && <a className="link" href={pdHref} target="_blank" rel="noreferrer">Card&rsquo;s PD ↗</a>}
              {stage.primary !== "airtable" && airtableHref && <a className="link" href={airtableHref} target="_blank" rel="noreferrer">Airtable card ↗</a>}
              {c.pdStatus && <span style={{ color: "var(--ink-3)" }}>Airtable: {c.pdStatus.replace(/^\d+\.\s*/, "")}</span>}
            </div>

            {latest && (
              <div className="sc-ai">
                <div className="sc-ai-head">
                  <span className="sc-lbl">
                    {isRefine(latest) ? "Refinement" : "Draft"} · {when(latest.createdTime)}{latest.ignorePd ? " · PD ignored" : ""}
                  </span>
                  {latestDraftHref && stage.primary !== "refine" && <a className="link" href={latestDraftHref} target="_blank" rel="noreferrer">Open ↗</a>}
                </div>
                <DraftFacts req={latest} />
              </div>
            )}

            {refineOpen && lastDraftHref && (
              <RefineForm card={c} draftUrl={lastDraftHref} onCancel={() => setRefining(null)} onDone={done(c.id)} />
            )}
            {formOpen && <DraftForm card={c} onCancel={() => setOpen(null)} onDone={done(c.id)} />}

            <details className="sc-more">
              <summary className="tlink">More options</summary>
              <div style={{ display: "grid", gap: 12, marginTop: 10 }}>
                {stage.primary !== "draft" && stage.lane !== "drafting" && (
                  <div>
                    <button type="button" className="btn btn-secondary" aria-expanded={formOpen} onClick={toggleForm}>
                      {lastDraft ? "Start over with a fresh draft" : "Draft with AI"}
                    </button>
                    <p style={{ margin: "6px 0 0", color: "var(--ink-3)", fontSize: 13 }}>
                      {lastDraft
                        ? "Writes a new draft from the card, ignoring earlier drafts. Use Refine instead to keep what works."
                        : "A separate Doc; it won't replace the card's PD."}
                    </p>
                  </div>
                )}
                {reqs.length > 1 && (
                  <div>
                    <span className="sc-lbl">History</span>
                    <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                      {reqs.slice(1).map((r) => {
                        const draftHref = httpUrl(r.draft);
                        return (
                          <li key={r.id}>
                            {when(r.createdTime)} · {isRefine(r) ? "Refinement" : "Draft"} · {r.status}
                            {draftHref && <> · <a className="link" href={draftHref} target="_blank" rel="noreferrer">open ↗</a></>}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
                <AtlasLink card={c} link={links.get(c.id)} options={projects} onSaved={load} />
              </div>
            </details>
          </div>
        )}
      </article>
    );
  };

  return (
    <div className="content">
      <style>{`
        /* One bordered card per project, a gap between cards, a coloured left edge by lane. */
        .sc-list { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
        .sc-card { min-width: 0; background: #fff; border: 1px solid var(--line); border-left: 4px solid var(--line); border-radius: 8px; }
        .sc-card.open { box-shadow: 0 2px 10px rgba(0,0,0,.06); }
        .sc-card.lane-refine, .sc-card.lane-start { border-left-color: var(--amber-ink); }
        .sc-card.lane-attention { border-left-color: var(--red-ink); }
        .sc-card.lane-drafting { border-left-color: var(--teal-ink); }
        .sc-card.lane-handed { border-left-color: var(--ok-ink); }
        .sc-sum { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 12px; align-items: center; padding: 12px 14px 12px 6px; }
        .sc-toggle { all: unset; box-sizing: border-box; cursor: pointer; display: grid; grid-template-columns: 20px minmax(0, 1fr); gap: 6px; align-items: start; min-width: 0; padding: 2px 4px; border-radius: 6px; }
        .sc-toggle:focus-visible { outline: 2px solid var(--teal-ink); outline-offset: 2px; }
        .sc-toggle:hover .sc-name b { text-decoration: underline; }
        .sc-chev { display: inline-block; color: var(--ink-3); transition: transform .15s; margin-top: 3px; text-align: center; }
        .sc-card.open .sc-chev { transform: rotate(90deg); }
        .sc-toggle > span:last-child { display: grid; gap: 2px; }
        .sc-peek { color: var(--ink-3); font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .sc-pill { font: 500 11px var(--mono); letter-spacing: .04em; color: var(--ink-2); background: var(--line-soft); border-radius: 999px; padding: 3px 9px; white-space: nowrap; }
        .sc-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
        .sc-body { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; padding: 4px 18px 16px 36px; border-top: 1px solid var(--line-soft); padding-top: 14px; }
        .sc-body p, .sc-body dd, .sc-body li { overflow-wrap: anywhere; }
        .sc-name { font-size: 16px; overflow-wrap: anywhere; }
        .sc-name b { font-weight: 600; }
        .sc-proj { color: var(--ink-2); }
        .sc-tag { font: 500 11px var(--mono); letter-spacing: .04em; color: var(--ink-3); margin-top: 3px; }
        .sc-lbl { display: block; font: 500 10px var(--mono); letter-spacing: .08em; text-transform: uppercase; color: var(--ink-3); margin-bottom: 2px; }
        .sc-sec { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; cursor: pointer; list-style: none; }
        .sc-sec::-webkit-details-marker { display: none; }
        .sc-section[open] > .sc-sec .sc-chev { transform: rotate(90deg); }
        .sc-section:not([open]) > .sc-sec { margin-bottom: 0; }
        .sc-section { min-width: 0; }
        .sc-sec h2 { font: 600 18px var(--display); margin: 0; }
        .sc-count { font: 500 12px var(--mono); color: var(--ink-3); margin-left: 4px; }
        .sc-note { color: var(--ink-3); font-size: 13px; }

        .sc-steps { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(4, 1fr); max-width: 560px; }
        .sc-in { font-size: 13px; color: var(--ink-3); }
        .sc-in.ok { color: var(--ok-ink); }
        .sc-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
        .sc-chip { font: inherit; font-size: 13px; padding: 5px 10px; border-radius: 999px; border: 1px solid var(--line); background: #fff; color: var(--ink-2); cursor: pointer; }
        .sc-chip[aria-pressed="true"] { background: var(--teal-ink); border-color: var(--teal-ink); color: #fff; }
        .sc-next-refine, .sc-next-start { border-left-color: var(--amber-ink); background: var(--amber-fill); }
        .sc-step { position: relative; display: flex; flex-direction: column; align-items: center; gap: 6px; text-align: center; }
        .sc-step::before { content: ""; position: absolute; top: 9px; left: -50%; width: 100%; height: 2px; background: var(--line); z-index: 0; }
        .sc-step:first-child::before { display: none; }
        .sc-step.done::before, .sc-step.now::before { background: var(--teal-ink); }
        .sc-step .dot { position: relative; z-index: 1; width: 20px; height: 20px; border-radius: 50%; box-sizing: border-box;
          border: 2px solid var(--line); background: #fff; display: grid; place-items: center; font-size: 11px; color: #fff; }
        .sc-step.done .dot { background: var(--teal-ink); border-color: var(--teal-ink); }
        .sc-step.now .dot { border-color: var(--teal-ink); box-shadow: 0 0 0 4px color-mix(in srgb, var(--teal-ink) 18%, transparent); }
        .sc-step .lbl { font: 500 11px var(--mono); letter-spacing: .03em; color: var(--ink-3); }
        .sc-step.now .lbl { color: var(--ink); font-weight: 600; }
        .sc-step.done .lbl { color: var(--ink-2); }

        .sc-next { margin: 0; padding: 10px 12px; border-radius: 6px; background: var(--page); border-left: 3px solid var(--teal-ink); }
        .sc-next-attention { border-left-color: var(--red-ink); background: var(--red-fill); }
        .sc-next-review-ai, .sc-next-start { border-left-color: var(--amber-ink); background: var(--amber-fill); }
        .sc-ai { display: grid; gap: 8px; padding: 10px 12px; border: 1px solid var(--line-soft); border-radius: 6px; }
        .sc-ai-head { display: flex; justify-content: space-between; gap: 12px; align-items: baseline; }
        .sc-links { display: flex; gap: 16px; flex-wrap: wrap; align-items: baseline; font-size: 14px; }
        .sc-more summary { cursor: pointer; font-size: 13px; }
        .sc-facts { display: flex; flex-wrap: wrap; gap: 8px 28px; margin: 0; }
        .sc-facts dt { font: 500 10px var(--mono); letter-spacing: .08em; text-transform: uppercase; color: var(--ink-3); }
        .sc-facts dd { margin: 2px 0 0; font: 600 18px var(--display); font-variant-numeric: tabular-nums; }
        .sc-form { display: grid; gap: 14px; padding: 16px; border: 1px solid var(--ink); border-radius: 8px; background: var(--page); }
        .sc-notes { white-space: pre-wrap; color: var(--ink-2); margin: 6px 0 0; font-size: 14px; }
        .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
        @media (max-width: 700px) {
          .sc-sum { grid-template-columns: minmax(0, 1fr); padding-left: 10px; }
          .sc-pill { justify-self: start; margin-left: 30px; }
          .sc-actions { justify-content: flex-start; margin-left: 30px; }
          .sc-body { padding-left: 16px; }
          .sc-step .lbl { font-size: 9px; }
        }
      `}</style>
      <PageTitle
        eyebrow={data ? `${data.semester} · ${data.cards.length} cards` : undefined}
        title="Scoping"
        lead={data ? `${yourMove} ${yourMove === 1 ? "card needs" : "cards need"} a next step from the scoping team. Each card shows where it is and what to do next.` : undefined}
      />

      {notConnected ? (
        <LoadState status="empty" empty={{
          title: "The Scoping Engine isn’t connected yet.",
          body: "Scoping cards and PD drafts come from the Scoping Engine. Once it’s connected to Atlas, this semester’s cards show up here.",
        }} />
      ) : (<>
      <div style={{ display: "flex", gap: 12, alignItems: "end", flexWrap: "wrap", marginBottom: 16 }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 6, flex: "1 1 280px", maxWidth: 480 }}>
          <span className="sc-lbl">Search</span>
          <input type="search" className="fld" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Client or project" />
        </label>
        <button type="button" className="btn btn-secondary" onClick={load}>Refresh</button>
        <span style={{ display: "flex", gap: 12, marginLeft: "auto" }}>
          <button type="button" className="tlink" onClick={() => setExpanded(new Set(staged.filter((x) => !LANES.find((l) => l.key === x.stage.lane)?.collapsed).map((x) => x.card.id)))}>Expand all</button>
          <button type="button" className="tlink" onClick={() => setExpanded(new Set())}>Collapse all</button>
        </span>
      </div>
      {error && data && <p role="alert" style={{ color: "var(--red-ink)" }}>{error}</p>}

      <LoadState status={status} what="scoping cards" errorText={error} onRetry={load}
        empty={{ title: q ? "No cards match." : `No cards are tagged ${data?.semester ?? ""} yet.` }}>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 28 }}>
          {LANES.map((lane) => groups[lane.key].length > 0 && (
            <details key={lane.key} className="sc-section" open={!lane.collapsed || !!q.trim() || undefined}>
              <summary className="sc-sec">
                <span className="sc-chev" aria-hidden="true">▸</span>
                <h2>{lane.title} <span className="sc-count">{groups[lane.key].length}</span></h2>
                {lane.note && <span className="sc-note">{lane.note}</span>}
              </summary>
              <div className="sc-list" role="list">{groups[lane.key].map(renderCard)}</div>
            </details>
          ))}
        </div>
      </LoadState>
      </>)}
    </div>
  );
}
