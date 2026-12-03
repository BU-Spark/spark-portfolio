"use client";
// Admin — Import from PDs. Upload Project Description docs exported as plain text
// (Google Docs → File → Download → Plain text), or paste text, check each one, then
// import the selected PDs. Files are read in the browser; the text goes only to
// /api/admin/import-pd, which never stores it raw. Every import is a dry run first.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import AddProjectsTabs from "@/components/admin/AddProjectsTabs";
import { useToast } from "@/components/admin/useToast";
import { currentTerm } from "@/lib/semester";
import type { PdFields, PdFinding, PdVerdict } from "@/lib/pd-check";
import { docIdFromUrl, docName, exportDoc } from "@/lib/google-doc";

const ACCENT = "#0fa392";
const MAX_FILES = 25;
const MAX_BYTES = 1024 * 1024;

interface Pd {
  key: string;
  name: string;
  text: string;
  source: "file" | "paste";
  pdUrl: string;
  choice: "" | "same" | "new";
  selected: boolean;
}
interface Change { field: string; from: string; to: string }
interface Result {
  /** The PD link this result was checked with (client-side), to flag a later edit. */
  checkedUrl?: string;
  key: string;
  verdict: PdVerdict;
  findings: PdFinding[];
  fixList: string;
  fields: Omit<PdFields, "contacts">;
  outcome: string;
  match?: { kind: "existing" | "fuzzy" | "new" | "cross_org"; projectId?: string; projectTitle?: string };
  changes?: Change[];
  projectId?: string;
}

// Verdict and severity tokens, from the design system's badge palette.
const DANGER = { color: "var(--danger)", background: "#fbeceb", border: "1px solid #f1cfcc" };
const VERDICT: Record<PdVerdict, { label: string; cls: string; edge: string; style?: React.CSSProperties }> = {
  ok: { label: "Compatible", cls: "badge badge-ok", edge: "var(--ok-ink)" },
  warn: { label: "Needs fixes", cls: "badge badge-warn", edge: "#e0b44a" },
  fix: { label: "Blocked", cls: "badge", edge: "var(--danger)", style: DANGER },
};
const SEV: Record<PdFinding["severity"], { label: string; color: string }> = {
  blocker: { label: "Blocker", color: "var(--danger)" },
  warning: { label: "Fix", color: "var(--amber-ink)" },
  info: { label: "Note", color: "var(--faint)" },
};
const ROLE_LABEL: Record<string, string> = {
  sparkProgramLead: "Program Lead", pm: "PM", tpm: "TPM",
  seniorAdvisor: "Senior Advisor", techAdvisor: "Tech Advisor", eir: "EIR",
};

const label: React.CSSProperties = {
  fontFamily: "var(--mono)", fontSize: 10.5, letterSpacing: "0.12em", color: "var(--muted)", textTransform: "uppercase",
};
const summaryStyle: React.CSSProperties = {
  cursor: "pointer", fontFamily: "var(--mono)", fontSize: 11, letterSpacing: "0.1em",
  textTransform: "uppercase", color: "var(--sec)", padding: "10px 0", listStyle: "revert",
};

// Change rows: readable labels instead of the importer's field paths.
const FIELD_LABEL: Record<string, string> = {
  blurb: "Description", blurbTerm: "Description term", partner: "Partner", techNote: "Tech note",
  tech: "Tech tags", repoUrl: "Repository", driveUrl: "Drive folder", pdUrl: "PD link",
  pm: "PM", tpm: "TPM", eir: "EIR", seniorAdvisor: "Senior advisor", techAdvisor: "Tech advisor",
  sparkProgramLead: "Program lead", course: "Course", discipline: "Discipline",
};
function prettyField(field: string): string {
  const m = field.match(/^runs\[(.+?)\](?:\.(\w+))?$/);
  if (m) return m[2] ? `${m[1]} · ${FIELD_LABEL[m[2]] ?? m[2]}` : `${m[1]} run`;
  return FIELD_LABEL[field] ?? field;
}
function prettyValue(v: string): string {
  const t = (v || "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  if (/^https?:\/\/docs\.google\.com\/document\//.test(t)) return "Google Doc";
  if (/^https?:\/\/drive\.google\.com\//.test(t)) return "Drive folder";
  if (/^https?:\/\/github\.com\//.test(t)) return t.replace(/^https?:\/\/github\.com\//, "github.com/");
  return t;
}
const clamp2: React.CSSProperties = {
  display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden",
};

function matchText(r: Result): string {
  const m = r.match;
  if (r.outcome === "blocked") return "Not matched — fix the PD first.";
  if (r.outcome === "duplicate") return "Same title as another PD in this batch — skipped.";
  if (r.outcome === "error") return "Import failed for this PD — the rest of the batch is unaffected. Try it again.";
  if (!m) return "";
  if (m.kind === "existing") return `Existing project “${m.projectTitle}” — adds/updates the run for this term.`;
  if (m.kind === "fuzzy") return `Close to existing project “${m.projectTitle}” — confirm below.`;
  if (m.kind === "cross_org") return `Belongs to the other team (“${m.projectTitle}”) — not imported.`;
  return "New project — created like an inbox Create (never public).";
}

export default function ImportPdPage() {
  const { toastEl, notify } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [terms, setTerms] = useState<string[]>([]);
  const [term, setTerm] = useState(currentTerm());
  const [pds, setPds] = useState<Pd[]>([]);
  const [paste, setPaste] = useState("");
  const [results, setResults] = useState<Record<string, Result>>({});
  const [busy, setBusy] = useState<"" | "check" | "import">("");
  const [dragging, setDragging] = useState(false);
  const [showPaste, setShowPaste] = useState(false);
  const [links, setLinks] = useState("");
  const [fetching, setFetching] = useState(false);
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;

  useEffect(() => {
    fetch("/api/admin/terms")
      .then((r) => (r.ok ? r.json() : { terms: [] }))
      .then((d) => setTerms(d.terms ?? []))
      .catch(() => {});
  }, []);

  const termOptions = terms.includes(term) ? terms : [term, ...terms];
  const update = (key: string, patch: Partial<Pd>) =>
    setPds((list) => list.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  // Anything that changes the input invalidates the last check for that PD.
  const edit = (key: string, patch: Partial<Pd>) => {
    update(key, patch);
    setResults((r) => {
      const { [key]: _drop, ...rest } = r;
      return rest;
    });
  };

  const onFiles = async (files: FileList | null) => {
    if (!files) return;
    const list = [...files].slice(0, MAX_FILES - pds.length);
    const read: Pd[] = [];
    for (const f of list) {
      if (f.size > MAX_BYTES) {
        notify("err", `${f.name} is over 1 MB`);
        continue;
      }
      const text = await new Promise<string>((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result ?? ""));
        fr.onerror = () => rej(fr.error);
        fr.readAsText(f);
      }).catch(() => "");
      if (!text.trim()) continue;
      read.push({ key: `${f.name}-${Date.now()}-${Math.random()}`, name: f.name, text, source: "file", pdUrl: "", choice: "", selected: true });
    }
    setPds((p) => [...p, ...read]);
    if (fileRef.current) fileRef.current.value = "";
  };

  // Read each linked doc in the browser as the signed-in admin (see lib/google-doc)
  // and add it exactly like an uploaded .txt export, with its PD link filled in.
  const addLinks = async () => {
    if (!clientId) return;
    const have = new Set(pds.map((p) => docIdFromUrl(p.pdUrl)).filter(Boolean));
    const lines = links.split(/[\s,]+/).filter(Boolean);
    const ids = [...new Set(lines.map(docIdFromUrl))];
    const bad = lines.filter((l) => !docIdFromUrl(l)).length;
    const todo = ids.filter((id): id is string => !!id && !have.has(id)).slice(0, MAX_FILES - pds.length);
    if (bad) notify("err", `${bad} line${bad === 1 ? " is" : "s are"} not a Google Doc link`);
    if (!todo.length) return;
    setFetching(true);
    const added: Pd[] = [];
    const failed: string[] = [];
    // Sequential: the first call may open Google's consent popup, and a burst of
    // parallel exports gains little for a handful of docs.
    for (const id of todo) {
      try {
        const [text, name] = await Promise.all([exportDoc(clientId, id, "text/plain"), docName(clientId, id)]);
        if (!text.trim()) throw new Error("The doc is empty.");
        if (new TextEncoder().encode(text).length > MAX_BYTES) throw new Error("The doc is over 1 MB as text.");
        added.push({ key: `doc-${id}`, name, text, source: "file", pdUrl: `https://docs.google.com/document/d/${id}/edit`, choice: "", selected: true });
      } catch (e) {
        failed.push(e instanceof Error ? e.message : "Could not read the doc.");
      }
    }
    setPds((p) => [...p, ...added]);
    setFetching(false);
    if (added.length) {
      setLinks("");
      notify("ok", `Added ${added.length} doc${added.length === 1 ? "" : "s"}`);
    }
    if (failed.length) notify("err", `${failed.length} could not be read: ${failed[0]}`);
  };

  const addPaste = () => {
    if (!paste.trim() || pds.length >= MAX_FILES) return;
    setPds((p) => [...p, { key: `paste-${Date.now()}`, name: "Pasted text", text: paste, source: "paste", pdUrl: "", choice: "", selected: true }]);
    setPaste("");
  };

  const send = async (dry: boolean, list: Pd[]) => {
    const res = await fetch(`/api/admin/import-pd${dry ? "?dry=1" : ""}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        term,
        pds: list.map((p) => ({ key: p.key, text: p.text, pdUrl: p.pdUrl, source: p.source, choice: p.choice, projectId: p.choice === "same" ? results[p.key]?.match?.projectId ?? "" : "" })),
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    return data.results as Result[];
  };

  const check = async () => {
    if (!pds.length) return;
    setBusy("check");
    try {
      const rs = await send(true, pds);
      const urlOf = Object.fromEntries(pds.map((p) => [p.key, p.pdUrl]));
      setResults(Object.fromEntries(rs.map((r) => [r.key, { ...r, checkedUrl: urlOf[r.key] }])));
    } catch (e) {
      notify("err", e instanceof Error ? e.message : "Check failed");
    } finally {
      setBusy("");
    }
  };

  const importable = (p: Pd) => {
    const r = results[p.key];
    if (!r || r.outcome !== "preview") return false;
    if (r.match?.kind === "fuzzy" && !p.choice) return false;
    return true;
  };
  const chosen = pds.filter((p) => p.selected && importable(p));

  const doImport = async () => {
    if (!chosen.length) return;
    setBusy("import");
    try {
      const rs = await send(false, chosen);
      const urlOf = Object.fromEntries(chosen.map((p) => [p.key, p.pdUrl]));
      setResults((cur) => ({ ...cur, ...Object.fromEntries(rs.map((r) => [r.key, { ...r, checkedUrl: urlOf[r.key] }])) }));
      const n = rs.filter((r) => ["updated", "created", "unchanged"].includes(r.outcome)).length;
      notify("ok", `Imported ${n} of ${chosen.length} PD${chosen.length === 1 ? "" : "s"}`);
    } catch (e) {
      notify("err", e instanceof Error ? e.message : "Import failed");
    } finally {
      setBusy("");
    }
  };

  const checked = pds.filter((p) => results[p.key]);
  const tally = (v: PdVerdict) => checked.filter((p) => results[p.key].verdict === v).length;
  const removePd = (key: string) => {
    setPds((l) => l.filter((x) => x.key !== key));
    setResults((r) => {
      const { [key]: _drop, ...rest } = r;
      return rest;
    });
  };

  return (
    <>
      <div className="wrap narrow">
        <div className="page-eyebrow">Catalog</div>
        <h1 className="page">Add projects</h1>
        <AddProjectsTabs current="/admin/import/pd" />
        <p className="subcopy">
          Add Project Description docs, check them, then import the ones that pass. Nothing is
          written until you import. For tracker CSVs use{" "}
          <Link href="/admin/import">Import CSV</Link>.
        </p>

        {/* ── 1. Semester + PDs ── */}
        <div className="card" style={{ marginTop: 28, padding: 24 }}>
          <div style={{ display: "flex", gap: 20, alignItems: "flex-end", flexWrap: "wrap" }}>
            <div style={{ width: 220 }}>
              <label className="lab" htmlFor="pd-term">Semester</label>
              <select id="pd-term" className="fld" value={term} onChange={(e) => { setTerm(e.target.value); setResults({}); }}>
                {termOptions.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            <div className="hint" style={{ flex: 1, minWidth: 220, margin: 0, paddingBottom: 12 }}>
              Defaults to the current term. A PD whose header names another semester is flagged.
            </div>
          </div>

          <div
            role="button"
            tabIndex={0}
            onClick={() => fileRef.current?.click()}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") fileRef.current?.click(); }}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); onFiles(e.dataTransfer.files); }}
            style={{
              marginTop: 20,
              border: `2px dashed ${dragging ? ACCENT : "var(--field)"}`,
              borderRadius: 12,
              padding: "30px 24px",
              textAlign: "center",
              cursor: "pointer",
              background: dragging ? `color-mix(in oklab, ${ACCENT} 6%, #fff)` : "#fbfbfb",
              transition: "border-color .15s, background .15s",
            }}
          >
            <input ref={fileRef} type="file" accept=".txt,text/plain" multiple onChange={(e) => onFiles(e.target.files)} style={{ display: "none" }} />
            <div style={{ fontSize: 26, lineHeight: 1, marginBottom: 10, color: dragging ? ACCENT : "#c4c7c5" }}>⬆</div>
            <div style={{ fontFamily: "var(--display)", fontWeight: 600, fontSize: 15, color: "var(--ink)" }}>
              Drop PD .txt files here, or click to browse
            </div>
            <div className="hint" style={{ marginTop: 6 }}>
              In Google Docs: File → Download → Plain text (.txt) · up to {MAX_FILES} files, 1 MB each
            </div>
          </div>

          {clientId && (
            <div style={{ marginTop: 18 }}>
              <label className="lab" htmlFor="pd-links">Or add Google Doc links</label>
              <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                <textarea
                  id="pd-links"
                  className="fld"
                  value={links}
                  onChange={(e) => setLinks(e.target.value)}
                  placeholder={"https://docs.google.com/document/d/…\nOne link per line"}
                  rows={2}
                  style={{ minHeight: 48, flex: 1 }}
                />
                <button className="btn btn-dark" style={{ padding: "11px 18px" }} onClick={addLinks} disabled={!links.trim() || fetching || !!busy}>
                  {fetching ? "Reading…" : "Add docs"}
                </button>
              </div>
              <div className="hint">
                Read in your browser with your own Google access (Google asks once). The PD link is filled in for you.
              </div>
            </div>
          )}

          <div style={{ marginTop: 12 }}>
            {showPaste ? (
              <div>
                <textarea
                  className="fld"
                  value={paste}
                  onChange={(e) => setPaste(e.target.value)}
                  placeholder="Paste the whole PD here"
                  rows={5}
                  autoFocus
                />
                <div className="hint">Pasting loses the contact table&apos;s layout, so contact checks are less reliable than with the .txt export.</div>
                <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                  <button className="btn-sm accent" onClick={addPaste} disabled={!paste.trim()}>Add PD</button>
                  <button className="btn-sm" onClick={() => { setShowPaste(false); setPaste(""); }}>Cancel</button>
                </div>
              </div>
            ) : (
              <button className="btn-sm" onClick={() => setShowPaste(true)}>Paste text instead</button>
            )}
          </div>

          {!!pds.length && (
            <ul style={{ listStyle: "none", margin: "20px 0 0", padding: 0, borderTop: "1px solid var(--rowsep)" }}>
              {pds.map((p) => {
                const r = results[p.key];
                return (
                  <li key={p.key} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 0", borderBottom: "1px solid var(--rowsep)" }}>
                    <span className="mono" style={{ fontSize: 12.5, color: "var(--ink)", flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {p.name}
                    </span>
                    {p.source === "paste" && <span className="badge badge-draft">Pasted</span>}
                    {r && <span className={VERDICT[r.verdict].cls} style={VERDICT[r.verdict].style}>{VERDICT[r.verdict].label}</span>}
                    <button className="xbtn" aria-label={`Remove ${p.name}`} onClick={() => removePd(p.key)}
                      style={{ border: "none", background: "none", cursor: "pointer", color: "var(--faint)", fontSize: 16, padding: "0 4px" }}>×</button>
                  </li>
                );
              })}
            </ul>
          )}

          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginTop: 22 }}>
            <button className="btn btn-dark" onClick={check} disabled={!pds.length || !!busy}>
              {busy === "check" ? "Checking…" : pds.length ? `Check ${pds.length} PD${pds.length === 1 ? "" : "s"}` : "Check PDs"}
            </button>
            {!!checked.length && (
              <button className="btn btn-accent" onClick={doImport} disabled={!chosen.length || !!busy}
                style={!chosen.length || busy ? { opacity: 0.45, cursor: "not-allowed", transform: "none" } : undefined}>
                {busy === "import" ? "Importing…" : `Import ${chosen.length} selected`}
              </button>
            )}
            {!!checked.length && (
              <span style={{ display: "flex", gap: 6, marginLeft: "auto" }}>
                {(["ok", "warn", "fix"] as const).map((v) => tally(v) ? (
                  <span key={v} className={VERDICT[v].cls} style={VERDICT[v].style}>{tally(v)} {VERDICT[v].label}</span>
                ) : null)}
              </span>
            )}
          </div>
        </div>

        {/* ── 2. Results ── */}
        {!!checked.length && (
          <div className="divider-label"><span className="tx neutral">Results · {term}</span><span className="ln" /></div>
        )}
        <div style={{ display: "grid", gap: 14 }}>
          {pds.map((p) => {
            const r = results[p.key];
            if (!r) return null;
            const v = VERDICT[r.verdict];
            const f = r.fields;
            const counts = (sev: PdFinding["severity"]) => r.findings.filter((x) => x.severity === sev).length;
            return (
              <div key={p.key} className="card" style={{ padding: "18px 22px", borderLeft: `4px solid ${v.edge}` }}>
                <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                  <input
                    type="checkbox"
                    aria-label={`Import ${f?.title || p.name}`}
                    checked={p.selected && importable(p)}
                    disabled={!importable(p)}
                    onChange={(e) => update(p.key, { selected: e.target.checked })}
                    style={{ marginTop: 5, accentColor: ACCENT, width: 16, height: 16 }}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                      <span style={{ fontFamily: "var(--display)", fontWeight: 700, fontSize: 17, color: "var(--ink)" }}>
                        {f?.title || p.name}
                      </span>
                      <span className={v.cls} style={v.style}>{v.label}</span>
                      {!["preview", "blocked"].includes(r.outcome) && <span className="badge badge-accent">{r.outcome.replace("_", " ")}</span>}
                    </div>
                    <div style={{ fontSize: 13.5, color: "var(--sec)", marginTop: 4 }}>
                      {matchText(r)}
                      {r.projectId && <> · <Link href={`/admin/projects/${r.projectId}`} className="inlink">Open project</Link></>}
                    </div>
                    {r.match?.kind === "fuzzy" && r.outcome === "preview" && (
                      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                        {(["same", "new"] as const).map((c) => (
                          <button key={c} className={p.choice === c ? "btn-sm accent" : "btn-sm"} onClick={() => update(p.key, { choice: c })}>
                            {c === "same" ? "Same project" : "New project"}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div style={{ marginTop: 6, paddingLeft: 28 }}>
                  {!!r.findings.length && (
                    <details open={r.verdict !== "ok"} style={{ marginTop: 6 }}>
                      <summary style={summaryStyle}>
                        Findings · {[
                          counts("blocker") && `${counts("blocker")} blocking`,
                          counts("warning") && `${counts("warning")} to fix`,
                          counts("info") && `${counts("info")} note${counts("info") === 1 ? "" : "s"}`,
                        ].filter(Boolean).join(" · ")}
                      </summary>
                      <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 10 }}>
                        {r.findings.map((x, i) => (
                          <li key={i} style={{ borderLeft: `2px solid ${SEV[x.severity].color}`, paddingLeft: 12 }}>
                            <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
                              <span style={{ ...label, color: SEV[x.severity].color }}>{SEV[x.severity].label}</span>
                              <span style={label}>{x.section}</span>
                            </div>
                            <div style={{ fontSize: 14, color: "var(--ink)", marginTop: 2 }}>{x.message}</div>
                            {x.quote && <div className="mono" style={{ fontSize: 12, color: "var(--sec)", background: "#f6f7f6", borderRadius: 5, padding: "5px 8px", marginTop: 5 }}>“{x.quote}”</div>}
                            {x.fix && <div style={{ fontSize: 13, color: "var(--sec)", marginTop: 4 }}>→ {x.fix}</div>}
                          </li>
                        ))}
                      </ul>
                      {r.fixList && (
                        <button className="btn-sm" style={{ marginTop: 12 }} onClick={() =>
                          navigator.clipboard.writeText(r.fixList).then(
                            () => notify("ok", "Fix list copied"),
                            () => notify("err", "Could not copy")
                          )
                        }>Copy fix list for the PD author</button>
                      )}
                    </details>
                  )}

                  {f && (
                    <details style={{ marginTop: 4 }}>
                      <summary style={summaryStyle}>What Atlas will store</summary>
                      <dl style={{ display: "grid", gridTemplateColumns: "110px 1fr", gap: "8px 14px", fontSize: 13.5, margin: 0, color: "var(--ink)" }}>
                        <dt style={label}>Title</dt><dd style={{ margin: 0 }}>{f.title || "—"}</dd>
                        <dt style={label}>Partner</dt><dd style={{ margin: 0 }}>{f.partner || "—"}</dd>
                        <dt style={label}>Course</dt><dd style={{ margin: 0 }}>{f.course || "—"}{f.discipline ? ` · ${f.discipline}` : ""}</dd>
                        <dt style={label}>Description</dt><dd style={{ margin: 0, whiteSpace: "pre-line", lineHeight: 1.5 }}>{f.blurb || "—"}</dd>
                        <dt style={label}>Tech</dt>
                        <dd style={{ margin: 0, display: "flex", flexWrap: "wrap", gap: 5 }}>
                          {f.tech.length ? f.tech.map((t) => <span key={t} className="chip">{t}</span>) : "—"}
                        </dd>
                        <dt style={label}>Staff</dt>
                        <dd style={{ margin: 0 }}>{Object.entries(f.roles).map(([k, c]) => `${ROLE_LABEL[k] ?? k}: ${c?.name}`).join(" · ") || "—"}</dd>
                        <dt style={label}>Links</dt>
                        <dd style={{ margin: 0 }}>{[f.pdUrl && "PD", f.repoUrl && `repo ${f.repoUrl}`, f.driveUrl && "Drive folder"].filter(Boolean).join(" · ") || "—"}</dd>
                      </dl>
                    </details>
                  )}

                  {!!r.changes?.length && (
                    <details open style={{ marginTop: 4 }}>
                      <summary style={summaryStyle}>What changes on the existing project · {r.changes.length}</summary>
                      <div style={{ display: "grid", gap: 0, border: "1px solid var(--line)", borderRadius: 8, overflow: "hidden" }}>
                        {r.changes.map((c, i) => {
                          const from = prettyValue(c.from), to = prettyValue(c.to);
                          return (
                            <div key={i} style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 14, padding: "9px 12px", background: i % 2 ? "#fbfbfb" : "#fff", fontSize: 13.5 }}>
                              <span style={label}>{prettyField(c.field)}</span>
                              <span style={{ minWidth: 0 }}>
                                <span style={{ ...clamp2, color: "var(--ink)" }} title={c.to}>
                                  {!from && <span className="badge badge-accent" style={{ marginRight: 6 }}>New</span>}
                                  {to || <span style={{ color: "var(--faint)" }}>cleared</span>}
                                </span>
                                {from && (
                                  <span style={{ ...clamp2, color: "var(--faint)", fontSize: 12.5, marginTop: 2 }} title={c.from}>
                                    was: {from}
                                  </span>
                                )}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </details>
                  )}
                  <div style={{ marginTop: 14 }}>
                    <label className="lab" htmlFor={`pdurl-${p.key}`}>PD link (optional)</label>
                    <input id={`pdurl-${p.key}`} className="fld" value={p.pdUrl} onChange={(e) => update(p.key, { pdUrl: e.target.value })}
                    placeholder="https://docs.google.com/document/d/…" style={{ padding: "8px 11px", fontSize: 13.5 }} />
                    {(r.checkedUrl ?? "") !== p.pdUrl && (
                      <div className="hint" style={{ color: "var(--amber-ink)" }}>
                        Link changed since the check. It is saved with the import; press Check again to re-validate it.
                      </div>
                    )}

                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {toastEl}
    </>
  );
}
