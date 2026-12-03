"use client";
// Admin — Import from PDs. Upload Project Description docs exported as plain text
// (Google Docs → File → Download → Plain text), or paste text, check each one, then
// import the selected PDs. Files are read in the browser; the text goes only to
// /api/admin/import-pd, which never stores it raw. Every import is a dry run first.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useToast } from "@/components/admin/useToast";
import { currentTerm } from "@/lib/semester";
import type { PdFields, PdFinding, PdVerdict } from "@/lib/pd-check";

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

const VERDICT: Record<PdVerdict, { icon: string; label: string; color: string }> = {
  ok: { icon: "✅", label: "Compatible", color: ACCENT },
  warn: { icon: "⚠️", label: "Imports, but the PD should be fixed", color: "#b7791f" },
  fix: { icon: "⛔", label: "Fix the PD first", color: "#c53030" },
};
const SEV_ICON = { blocker: "⛔", warning: "⚠️", info: "ℹ️" } as const;
const ROLE_LABEL: Record<string, string> = {
  sparkProgramLead: "Program Lead", pm: "PM", tpm: "TPM",
  seniorAdvisor: "Senior Advisor", techAdvisor: "Tech Advisor", eir: "EIR",
};

const label: React.CSSProperties = {
  fontFamily: "var(--mono)", fontSize: 11, color: "var(--faint)", textTransform: "uppercase",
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
      setResults(Object.fromEntries(rs.map((r) => [r.key, r])));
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
      setResults((cur) => ({ ...cur, ...Object.fromEntries(rs.map((r) => [r.key, r])) }));
      const n = rs.filter((r) => ["updated", "created", "unchanged"].includes(r.outcome)).length;
      notify("ok", `Imported ${n} of ${chosen.length} PD${chosen.length === 1 ? "" : "s"}`);
    } catch (e) {
      notify("err", e instanceof Error ? e.message : "Import failed");
    } finally {
      setBusy("");
    }
  };

  return (
    <>
      <div className="wrap">
        <div className="page-eyebrow">Ingestion</div>
        <h1 className="page">Import from PDs</h1>
        <p className="subcopy">
          Upload Project Description docs as plain text (in Google Docs: File → Download →
          Plain text .txt). Each PD is checked first; nothing is written until you import.
          For tracker CSVs use <Link href="/admin/import" style={{ color: ACCENT }}>Import CSV</Link>.
        </p>

        <div className="card" style={{ padding: 18, display: "grid", gap: 14 }}>
          <label style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <span style={label}>Semester</span>
            <select value={term} onChange={(e) => { setTerm(e.target.value); setResults({}); }}>
              {termOptions.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <input ref={fileRef} type="file" accept=".txt,text/plain" multiple onChange={(e) => onFiles(e.target.files)} />
            <span style={{ ...label, textTransform: "none" }}>{pds.length}/{MAX_FILES} PDs · 1 MB each</span>
          </div>
          <div>
            <textarea
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
              placeholder="…or paste PD text here (lower fidelity than the .txt export: the contact table loses its layout)"
              rows={4}
              style={{ width: "100%", fontFamily: "var(--mono)", fontSize: 12 }}
            />
            <button className="btn btn-ghost btn-sm" onClick={addPaste} disabled={!paste.trim()}>Add pasted PD</button>
          </div>
          <div style={{ display: "flex", gap: 10 }}>
            <button className="btn btn-dark" onClick={check} disabled={!pds.length || !!busy}>
              {busy === "check" ? "Checking…" : "Check PDs"}
            </button>
            <button className="btn btn-dark" onClick={doImport} disabled={!chosen.length || !!busy} style={{ background: ACCENT }}>
              {busy === "import" ? "Importing…" : `Import selected (${chosen.length})`}
            </button>
          </div>
        </div>

        <div style={{ display: "grid", gap: 14, marginTop: 18 }}>
          {pds.map((p) => {
            const r = results[p.key];
            const v = r ? VERDICT[r.verdict] : null;
            const f = r?.fields;
            return (
              <div key={p.key} className="card" style={{ padding: 16, borderLeft: v ? `4px solid ${v.color}` : undefined }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                  <label style={{ display: "flex", gap: 8, alignItems: "center", fontWeight: 600 }}>
                    <input type="checkbox" checked={p.selected} disabled={!importable(p)} onChange={(e) => update(p.key, { selected: e.target.checked })} />
                    {f?.title || p.name}
                  </label>
                  <span style={{ display: "flex", gap: 8 }}>
                    {v && <span style={{ color: v.color, fontWeight: 600 }}>{v.icon} {v.label}</span>}
                    <button className="btn btn-ghost btn-sm" onClick={() => {
                      setPds((l) => l.filter((x) => x.key !== p.key));
                      edit(p.key, {});
                    }}>Remove</button>
                  </span>
                </div>
                <div style={{ ...label, textTransform: "none", marginTop: 4 }}>
                  {p.name}{p.source === "paste" ? " · pasted (lower fidelity)" : ""}
                  {r && r.outcome !== "preview" ? ` · ${r.outcome.replace("_", " ")}` : ""}
                  {r?.projectId && <> · <Link href={`/admin/projects/${r.projectId}`} style={{ color: ACCENT }}>open project</Link></>}
                </div>
                <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 10 }}>
                  <span style={label}>PD link</span>
                  <input value={p.pdUrl} onChange={(e) => edit(p.key, { pdUrl: e.target.value })} placeholder="https://docs.google.com/document/d/… (optional)" style={{ flex: 1 }} />
                </label>

                {r && f && (
                  <>
                    <div style={{ marginTop: 10 }}>{matchText(r)}</div>
                    {r.match?.kind === "fuzzy" && r.outcome === "preview" && (
                      <div style={{ display: "flex", gap: 14, marginTop: 6 }}>
                        <label><input type="radio" checked={p.choice === "same"} onChange={() => update(p.key, { choice: "same" })} /> Same project</label>
                        <label><input type="radio" checked={p.choice === "new"} onChange={() => update(p.key, { choice: "new" })} /> New project</label>
                      </div>
                    )}

                    <details style={{ marginTop: 10 }} open={r.verdict !== "ok"}>
                      <summary style={{ cursor: "pointer" }}>What Atlas will store</summary>
                      <dl style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "4px 12px", fontSize: 13, marginTop: 8 }}>
                        <dt style={label}>Title</dt><dd>{f.title || "—"}</dd>
                        <dt style={label}>Partner</dt><dd>{f.partner || "—"}</dd>
                        <dt style={label}>Course</dt><dd>{f.course || "—"}{f.discipline ? ` · ${f.discipline}` : ""}</dd>
                        <dt style={label}>Blurb</dt><dd style={{ whiteSpace: "pre-line" }}>{f.blurb || "—"}</dd>
                        <dt style={label}>Tech</dt><dd>{f.tech.join(", ") || "—"}</dd>
                        <dt style={label}>Staff</dt>
                        <dd>{Object.entries(f.roles).map(([k, c]) => `${ROLE_LABEL[k] ?? k}: ${c?.name}`).join(" · ") || "—"}</dd>
                        <dt style={label}>Links</dt>
                        <dd>{[f.pdUrl && "PD", f.repoUrl && `repo ${f.repoUrl}`, f.driveUrl && "Drive folder"].filter(Boolean).join(" · ") || "—"}</dd>
                      </dl>
                    </details>

                    {!!r.changes?.length && (
                      <details style={{ marginTop: 8 }} open>
                        <summary style={{ cursor: "pointer" }}>Changes ({r.changes.length})</summary>
                        <table style={{ fontFamily: "var(--mono)", fontSize: 12, marginTop: 6, borderCollapse: "collapse" }}>
                          <tbody>
                            {r.changes.map((c, i) => (
                              <tr key={i}>
                                <td style={{ padding: "3px 10px 3px 0", verticalAlign: "top" }}>{c.field}</td>
                                <td style={{ padding: "3px 10px 3px 0", color: "var(--faint)", verticalAlign: "top" }}>{(c.from || "∅").slice(0, 120)}</td>
                                <td style={{ padding: "3px 0", verticalAlign: "top" }}>→ {(c.to || "∅").slice(0, 120)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </details>
                    )}

                    {!!r.findings.length && (
                      <ul style={{ listStyle: "none", padding: 0, margin: "10px 0 0", display: "grid", gap: 6, fontSize: 13 }}>
                        {r.findings.map((x, i) => (
                          <li key={i}>
                            {SEV_ICON[x.severity]} <span style={label}>{x.section}</span> {x.message}
                            {x.quote && <div style={{ fontFamily: "var(--mono)", fontSize: 12, color: "var(--faint)", marginLeft: 22 }}>“{x.quote}”</div>}
                            {x.fix && <div style={{ marginLeft: 22 }}>Fix: {x.fix}</div>}
                          </li>
                        ))}
                      </ul>
                    )}
                    {r.fixList && (
                      <button className="btn btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={() =>
                        navigator.clipboard.writeText(r.fixList).then(
                          () => notify("ok", "Fix list copied"),
                          () => notify("err", "Could not copy")
                        )
                      }>Copy fix list</button>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {toastEl}
    </>
  );
}
