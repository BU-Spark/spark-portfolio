"use client";
// Source 2: project briefs (PD). Step 1 collects briefs: Google Doc links read in
// the browser with the admin's own Google access (lib/google-doc), .txt exports,
// or pasted text. A brief that can't be read stays on the page with Retry / Leave
// it out and holds nothing else up. Step 2 checks them with
// POST /api/admin/import-pd?dry=1 (nothing written): what Atlas read, what is
// required or a heads-up, fields held back, and every change field by field. A
// brief close to an existing project is answered in step 3.
import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import Link from "next/link";
import type { PdFields, PdFinding, PdVerdict } from "@/lib/pd-check";
import { HOLD_BLURB, HOLD_TECH } from "@/lib/pd-check";
import { docIdFromUrl, docName, exportDoc } from "@/lib/google-doc";
import { AdminOnly, FieldDiff, FieldPill, LoadState, VisibilityLabel, copyText, monoLabel } from "@/components/ui";
import type { Answer, MatchRow } from "./plan";
import { prettyField, prettyValue } from "./format";
import { alertLine, card, help, mono13, plural } from "./bits";

const MAX_DOCS = 25;
const MAX_BYTES = 1024 * 1024;

export interface PdDoc {
  key: string;
  name: string;
  text: string;
  source: "file" | "paste";
  pdUrl: string;
  /** Google Doc id, for Retry. */
  docId?: string;
  /** Set when the doc couldn't be read; `text` is then empty. */
  failed?: string;
}

export interface PdResult {
  key: string;
  verdict: PdVerdict;
  findings: PdFinding[];
  fixList: string;
  fields: Partial<Omit<PdFields, "contacts">>;
  outcome: string;
  match?: { kind: "existing" | "fuzzy" | "new" | "cross_org"; projectId?: string; projectTitle?: string };
  changes?: { field: string; from: string; to: string }[];
  projectId?: string;
  error?: string;
  /** Client-side: the brief link this result was checked with. */
  checkedUrl?: string;
}

export interface PdState {
  term: string;
  docs: PdDoc[];
  results: Record<string, PdResult>;
  checking: boolean;
  checkError: string;
  links: string;
  paste: string;
  showPaste: boolean;
  fetching: boolean;
  addError: string;
}
export const pdEmpty = (term: string): PdState => ({
  term, docs: [], results: {}, checking: false, checkError: "", links: "", paste: "", showPaste: false, fetching: false, addError: "",
});

const readable = (d: PdDoc) => !d.failed && !!d.text.trim();
const without = <T,>(o: Record<string, T>, k: string) => { const { [k]: _drop, ...rest } = o; return rest; };

/** What the submit will send, and what it counts as. `stale` = a readable brief has no check yet. */
export function pdPlan(s: PdState, answers: Record<string, Answer | undefined>) {
  const send: (PdDoc & { choice: "" | "same" | "new"; projectId: string })[] = [];
  let create = 0, update = 0;
  const live = s.docs.filter(readable);
  const stale = live.some((d) => !s.results[d.key]);
  for (const d of live) {
    const r = s.results[d.key];
    if (!r || r.outcome !== "preview" || !r.match || r.match.kind === "cross_org") continue;
    if (r.match.kind === "fuzzy") {
      // Sent here but not counted: the brief is a step 3 row (pdMatchRows), so
      // tally() already counts its answer.
      const a = answers[`pd:${d.key}`];
      if (a?.kind === "create") send.push({ ...d, choice: "new", projectId: "" });
      else if (a?.kind === "merge") send.push({ ...d, choice: "same", projectId: r.match.projectId ?? "" });
      continue;
    }
    send.push({ ...d, choice: "", projectId: "" });
    if (r.match.kind === "new") create++; else update++;
  }
  return { send, create, update, stale };
}

/** Step 3 rows: briefs close to one existing project. */
export function pdMatchRows(s: PdState): MatchRow[] {
  return s.docs.flatMap((d) => {
    const r = s.results[d.key];
    if (!readable(d) || r?.outcome !== "preview" || r.match?.kind !== "fuzzy" || !r.match.projectId) return [];
    return [{
      key: `pd:${d.key}`, name: r.fields.title || d.name, meta: [d.name, r.fields.partner ?? ""].filter(Boolean), required: true,
      candidate: { id: r.match.projectId, title: r.match.projectTitle ?? r.match.projectId },
    }];
  });
}

export async function sendPd(term: string, list: (PdDoc & { choice?: string; projectId?: string })[], dry: boolean): Promise<PdResult[]> {
  let res: Response;
  try {
    res = await fetch(`/api/admin/import-pd${dry ? "?dry=1" : ""}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        term,
        pds: list.map((p) => ({ key: p.key, text: p.text, pdUrl: p.pdUrl, source: p.source, choice: p.choice ?? "", projectId: p.projectId ?? "" })),
      }),
    });
  } catch {
    throw new Error("Couldn't reach Atlas. Check your connection and try again.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new Error(data?.error || `The server said ${res.status}.`);
  return data.results as PdResult[];
}

async function readDoc(clientId: string, id: string): Promise<PdDoc> {
  const [text, name] = await Promise.all([exportDoc(clientId, id, "text/plain"), docName(clientId, id)]);
  if (!text.trim()) throw new Error("The document is empty.");
  if (new TextEncoder().encode(text).length > MAX_BYTES) throw new Error("The document is over 1 MB as text.");
  return { key: `doc-${id}`, docId: id, name, text, source: "file", pdUrl: `https://docs.google.com/document/d/${id}/edit` };
}

export function PdPick({
  s, set, terms, disabled,
}: { s: PdState; set: Dispatch<SetStateAction<PdState>>; terms: string[]; disabled: boolean }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  const termOptions = terms.includes(s.term) ? terms : [s.term, ...terms];
  const room = MAX_DOCS - s.docs.length;

  const addLinks = async () => {
    if (!clientId) return;
    const lines = s.links.split(/[\s,]+/).filter(Boolean);
    const have = new Set(s.docs.map((d) => d.docId).filter(Boolean));
    const bad = lines.filter((l) => !docIdFromUrl(l));
    const ids = [...new Set(lines.map(docIdFromUrl))].filter((id): id is string => !!id && !have.has(id)).slice(0, room);
    set((p) => ({ ...p, fetching: true, addError: bad.length ? `Not a Google Doc link: ${bad.join(", ")}` : "" }));
    const added: PdDoc[] = [];
    // One at a time: the first read may open Google's consent window.
    for (const id of ids) {
      try {
        added.push(await readDoc(clientId, id));
      } catch (e) {
        added.push({
          key: `doc-${id}`, docId: id, name: `docs.google.com/document/d/${id.slice(0, 6)}…`, text: "", source: "file",
          pdUrl: `https://docs.google.com/document/d/${id}/edit`, failed: e instanceof Error ? e.message : "Couldn't read it.",
        });
      }
    }
    set((p) => ({ ...p, fetching: false, links: bad.join("\n"), docs: [...p.docs, ...added] }));
  };

  const retry = async (d: PdDoc) => {
    if (!clientId || !d.docId) return;
    set((p) => ({ ...p, fetching: true }));
    let next: PdDoc;
    try {
      next = await readDoc(clientId, d.docId);
    } catch (e) {
      next = { ...d, failed: e instanceof Error ? e.message : "Couldn't read it." };
    }
    set((p) => ({ ...p, fetching: false, docs: p.docs.map((x) => (x.key === d.key ? next : x)), results: without(p.results, d.key) }));
  };

  const onFiles = async (files: FileList | null) => {
    if (!files) return;
    const read: PdDoc[] = [];
    const errs: string[] = [];
    for (const f of [...files].slice(0, room)) {
      if (f.size > MAX_BYTES) { errs.push(`${f.name} is over 1 MB.`); continue; }
      const text = await f.text().catch(() => "");
      if (!text.trim()) { errs.push(`${f.name} is empty.`); continue; }
      read.push({ key: `${f.name}-${Date.now()}-${Math.random()}`, name: f.name, text, source: "file", pdUrl: "" });
    }
    set((p) => ({ ...p, docs: [...p.docs, ...read], addError: errs.join(" ") }));
    if (fileRef.current) fileRef.current.value = "";
  };

  const leaveOut = (key: string) => set((p) => ({ ...p, docs: p.docs.filter((x) => x.key !== key), results: without(p.results, key) }));

  return (
    <div style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", gap: 16, alignItems: "flex-end", flexWrap: "wrap" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, width: 200 }}>
          <label htmlFor="pd-term" style={{ fontWeight: 500 }}>Semester</label>
          <select id="pd-term" className="fld" value={s.term} disabled={disabled}
            onChange={(e) => set((p) => ({ ...p, term: e.target.value, results: {} }))}>
            {termOptions.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <span style={{ ...help, flex: "1 1 240px", paddingBottom: 8 }}>
          Every brief is added to this semester. One whose header names another semester gets a heads-up.
        </span>
      </div>

      {clientId && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <label htmlFor="pd-links" style={{ fontWeight: 500 }}>Project brief links, one per line</label>
          <textarea id="pd-links" className="fld" rows={3} value={s.links} disabled={disabled || s.fetching}
            onChange={(e) => set((p) => ({ ...p, links: e.target.value }))}
            placeholder={"https://docs.google.com/document/d/…"}
            style={{ ...mono13, height: "auto", padding: "8px 10px", lineHeight: 1.6 }} />
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary" onClick={addLinks} disabled={disabled || s.fetching || !s.links.trim() || room <= 0}>
              {s.fetching ? "Reading…" : "Read these briefs"}
            </button>
            <span style={help}>Read in your browser with your own Google access; Google asks once.</span>
          </div>
        </div>
      )}

      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <input ref={fileRef} type="file" accept=".txt,text/plain" multiple hidden onChange={(e) => onFiles(e.target.files)} />
        <button type="button" className="btn" disabled={disabled || room <= 0} onClick={() => fileRef.current?.click()}>
          {clientId ? "Or add .txt exports" : "Add .txt exports"}
        </button>
        <button type="button" className="tlink" aria-expanded={s.showPaste} disabled={disabled}
          onClick={() => set((p) => ({ ...p, showPaste: !p.showPaste }))}>Paste text instead</button>
        <span style={help}>In Google Docs: File → Download → Plain text. Up to {MAX_DOCS} briefs, 1 MB each.</span>
      </div>

      {s.showPaste && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <label htmlFor="pd-paste" style={{ fontWeight: 500 }}>Paste the whole brief</label>
          <textarea id="pd-paste" className="fld" rows={6} value={s.paste} style={{ height: "auto", padding: "8px 10px" }}
            onChange={(e) => set((p) => ({ ...p, paste: e.target.value }))} />
          <span style={help}>Pasting loses the contact table&apos;s layout, so contact checks are less reliable than with the .txt export.</span>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn" disabled={disabled || !s.paste.trim() || room <= 0}
              onClick={() => set((p) => ({
                ...p, paste: "", showPaste: false,
                docs: [...p.docs, { key: `paste-${Date.now()}`, name: "Pasted text", text: p.paste, source: "paste", pdUrl: "" }],
              }))}>Add this brief</button>
          </div>
        </div>
      )}
      {s.addError && <p role="alert" style={{ ...alertLine, margin: 0 }}>{s.addError}</p>}
      {room <= 0 && <p style={{ ...help, margin: 0 }}>That&apos;s {MAX_DOCS} briefs, the most one import takes. Import these first.</p>}

      {s.docs.length > 0 && (
        <ul aria-label="Briefs" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 12 }}>
          {s.docs.map((d) => d.failed ? (
            <li key={d.key} role="alert" style={{ ...card, borderColor: "var(--danger)", padding: "14px 16px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginBottom: 6 }}>
                <span style={{ ...mono13, overflowWrap: "anywhere" }}>{d.name}</span>
                <span style={{ color: "var(--red-ink)", whiteSpace: "nowrap" }}>✕ Couldn&apos;t read</span>
              </div>
              <p style={{ margin: "0 0 10px", color: "var(--ink-2)" }}>
                {d.failed} Check that your Google account can open it, then retry. The other briefs are not held up.
              </p>
              <div style={{ display: "flex", gap: 8 }}>
                {d.docId && clientId && <button type="button" className="btn" disabled={disabled || s.fetching} onClick={() => retry(d)}>Retry</button>}
                <button type="button" className="btn" disabled={disabled} onClick={() => leaveOut(d.key)}>Leave it out</button>
              </div>
            </li>
          ) : (
            <li key={d.key} style={{ ...card, padding: "10px 14px", display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ ...mono13, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={d.name}>{d.name}</span>
              <span style={{ color: "var(--teal-ink)", whiteSpace: "nowrap" }}>✓ Read</span>
              <button type="button" className="tlink" disabled={disabled} onClick={() => leaveOut(d.key)} aria-label={`Leave out ${d.name}`}>Leave it out</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const SEV: Record<PdFinding["severity"], { label: string; color: string }> = {
  blocker: { label: "Required", color: "var(--red-ink)" },
  warning: { label: "Heads-up", color: "var(--amber-ink)" },
  info: { label: "Note", color: "var(--ink-3)" },
};

function outcomeLine(r: PdResult): React.ReactNode {
  const m = r.match;
  if (r.outcome === "blocked") return <>Not imported until the <strong style={{ fontWeight: 600 }}>Required</strong> fixes below are made in the brief.</>;
  if (r.outcome === "duplicate") return "Same title as another brief here: left out.";
  if (r.outcome === "cross_org" || m?.kind === "cross_org") return `Belongs to the other team (${m?.projectTitle ?? "another project"}): left out.`;
  if (m?.kind === "existing") return <>Will <strong style={{ fontWeight: 600 }}>update</strong> {m.projectTitle} for this semester.</>;
  if (m?.kind === "fuzzy") return <>Close to {m.projectTitle}. Answer in step 3.</>;
  if (m?.kind === "new") return <>Will <strong style={{ fontWeight: 600 }}>create</strong> a new project as <VisibilityLabel value="hidden" /></>;
  return r.error ?? "";
}

export function PdPreview({ s, set }: { s: PdState; set: Dispatch<SetStateAction<PdState>> }) {
  const [copied, setCopied] = useState<string | null>(null);
  const live = s.docs.filter(readable);
  const run = async () => {
    set((p) => ({ ...p, checking: true, checkError: "" }));
    try {
      const rs = await sendPd(s.term, live, true);
      const url = Object.fromEntries(live.map((d) => [d.key, d.pdUrl]));
      set((p) => ({ ...p, checking: false, results: Object.fromEntries(rs.map((r) => [r.key, { ...r, checkedUrl: url[r.key] }])) }));
    } catch (e) {
      set((p) => ({ ...p, checking: false, checkError: e instanceof Error ? e.message : String(e) }));
    }
  };

  if (!live.length) return <p style={{ margin: 0, color: "var(--ink-3)" }}>Add a project brief in step 1 first.</p>;
  if (s.checking) return <LoadState status="loading" what="the check" />;
  if (s.checkError) return <LoadState status="error" what="the check" errorText={`The check didn't run: ${s.checkError}`} onRetry={run} />;
  const unchecked = live.filter((d) => !s.results[d.key]).length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {unchecked > 0 && (
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <button type="button" className="btn btn-primary" onClick={run}>Check {plural(live.length, "brief")}</button>
          {unchecked < live.length && <span style={help}>{plural(unchecked, "brief")} added since the last check.</span>}
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(360px, 1fr))", gap: 12 }}>
        {live.map((d) => {
          const r = s.results[d.key];
          if (!r) return null;
          const f = r.fields ?? {};
          const held = r.findings.filter((x) => HOLD_BLURB.has(x.code) || HOLD_TECH.has(x.code));
          const staff = Object.keys(f.roles ?? {}).length;
          return (
            <article key={d.key} style={{ ...card, padding: "14px 16px", borderColor: r.verdict === "fix" ? "var(--danger)" : "var(--line)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginBottom: 6 }}>
                <strong style={{ fontWeight: 600, overflowWrap: "anywhere" }}>
                  {f.partner && f.title ? `${f.partner}: ${f.title}` : f.title || d.name}
                </strong>
                {r.verdict === "ok" ? <span style={{ color: "var(--teal-ink)", whiteSpace: "nowrap" }}>✓ Read</span>
                  : <FieldPill kind={r.verdict === "fix" ? "required" : "heads-up"} />}
              </div>
              <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "90px minmax(0,1fr)", gap: "4px 10px", fontSize: 13 }}>
                <dt style={{ color: "var(--ink-3)" }}>Client</dt><dd style={{ margin: 0 }}>{f.partner || "—"}</dd>
                <dt style={{ color: "var(--ink-3)" }}>Course</dt><dd style={{ margin: 0 }}>{f.course || "—"}{f.discipline ? ` · ${f.discipline}` : ""}</dd>
                <dt style={{ color: "var(--ink-3)" }}>Tech</dt><dd style={{ margin: 0 }}>{f.tech?.length ? f.tech.join(", ") : "—"}</dd>
                <dt style={{ color: "var(--ink-3)" }}>Staff</dt>
                <dd style={{ margin: 0, display: "flex", gap: 6, alignItems: "center" }}>{staff ? plural(staff, "person", "people") : "—"} <AdminOnly iconOnly /></dd>
                <dt style={{ color: "var(--ink-3)" }}>Summary</dt>
                <dd style={{ margin: 0, display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }} title={f.blurb}>{f.blurb || "—"}</dd>
              </dl>
              <div style={{ marginTop: 8, fontSize: 13 }}>{outcomeLine(r)}</div>

              {held.length > 0 && (
                <div style={{ marginTop: 8, padding: "8px 10px", borderRadius: 6, background: "var(--amber-fill)", color: "var(--amber-ink)", fontSize: 13 }}>
                  <strong style={{ fontWeight: 600 }}>Held back, not written:</strong>{" "}
                  {held.map((h) => `${HOLD_TECH.has(h.code) ? "Tech note" : "Public summary"}: ${h.message}`).join(" ")}
                  {" "}Fix the brief, then import it again.
                </div>
              )}

              {r.findings.length > 0 && (
                <details open={r.verdict === "fix"} style={{ marginTop: 8 }}>
                  <summary style={{ cursor: "pointer", color: "var(--teal-deep)", fontWeight: 500 }}>
                    {(["blocker", "warning", "info"] as const).map((sev) => {
                      const k = r.findings.filter((x) => x.severity === sev).length;
                      return k ? `${k} ${SEV[sev].label.toLowerCase()}` : null;
                    }).filter(Boolean).join(" · ")}
                  </summary>
                  <ul style={{ listStyle: "none", padding: 0, margin: "8px 0 0", display: "grid", gap: 8 }}>
                    {r.findings.map((x, i) => (
                      <li key={i} style={{ borderLeft: `2px solid ${SEV[x.severity].color}`, paddingLeft: 10, fontSize: 13 }}>
                        <span style={{ ...monoLabel, color: SEV[x.severity].color }}>{SEV[x.severity].label} · {x.section}</span>
                        <div>{x.message}</div>
                        {x.quote && <div style={{ ...mono13, fontSize: 12, color: "var(--ink-2)", background: "var(--line-soft)", borderRadius: 4, padding: "4px 8px", marginTop: 4 }}>“{x.quote}”</div>}
                        {x.fix && <div style={{ color: "var(--ink-2)", marginTop: 2 }}>→ {x.fix}</div>}
                      </li>
                    ))}
                  </ul>
                  {r.fixList && (
                    <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 8 }}>
                      <button type="button" className="btn" onClick={async () => setCopied((await copyText(r.fixList)) ? d.key : `fail:${d.key}`)}>
                        Copy fix list for the brief&apos;s author
                      </button>
                      <span role="status" style={help}>{copied === d.key ? "Copied." : copied === `fail:${d.key}` ? "Copy failed. Select the text above instead." : ""}</span>
                    </div>
                  )}
                </details>
              )}

              {!!r.changes?.length && (
                <details style={{ marginTop: 8 }}>
                  <summary style={{ cursor: "pointer", color: "var(--teal-deep)", fontWeight: 500 }}>
                    {plural(r.changes.length, "field changes", "fields change")} on {r.match?.projectTitle}
                  </summary>
                  <div style={{ marginTop: 8 }}>
                    {r.changes.map((c, i) => (
                      <FieldDiff key={i} label={prettyField(c.field)} before={prettyValue(c.from)} after={prettyValue(c.to)} last={i === r.changes!.length - 1} />
                    ))}
                  </div>
                </details>
              )}
              {r.projectId && <Link href={`/admin/projects/${r.projectId}`} className="link" target="_blank" style={{ display: "inline-block", marginTop: 8 }}>Open the project</Link>}

              <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 4 }}>
                <label htmlFor={`pdurl-${d.key}`} style={{ fontWeight: 500, fontSize: 13 }}>Project brief (PD) link</label>
                <input id={`pdurl-${d.key}`} className="fld" value={d.pdUrl} placeholder="https://docs.google.com/document/d/…"
                  onChange={(e) => set((p) => ({ ...p, docs: p.docs.map((x) => (x.key === d.key ? { ...x, pdUrl: e.target.value } : x)) }))} />
                {(r.checkedUrl ?? "") !== d.pdUrl && (
                  <span style={{ ...help, color: "var(--amber-ink)" }}>Changed since the check. It is saved with the import; check again to test the link.</span>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {unchecked === 0 && (
        <button type="button" className="tlink" style={{ alignSelf: "flex-start" }} onClick={run}>Check again</button>
      )}
    </div>
  );
}
