"use client";
// Source 1: the tracker CSV. Step 1 reads the file in the browser (./csv.ts) and
// shows how each column maps, letting the admin map a column Atlas didn't
// recognise. Step 2 previews with POST /api/admin/import-csv?dry=1 (nothing
// written) and lists every change field by field. The real import is run by the
// page's submit, after step 3 is answered.
import { useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import Link from "next/link";
import { LoadState, VisibilityLabel, monoLabel } from "@/components/ui";
import {
  COLUMN_ORDER, FIELD_LABEL, applyChoices, hasProjectColumn, mapHeaders, parseCSV, parseLines,
  type ColumnChoice, type CsvRow, type FieldKey,
} from "./csv";
import { prettyField, prettyValue } from "./format";
import { NameList, alertLine, card, changeTable, help, mono13, plural, subRow, tableHead } from "./bits";

const MAX_BYTES = 5 * 1024 * 1024;

/** The parts of ImportResult (lib/import.ts) the page reads. */
export interface CsvResult {
  ok?: boolean;
  error?: string;
  received?: number;
  updated?: number;
  skipped?: string[];
  notInboxed?: string[];
  crossOrg?: string[];
  fuzzyMatched?: string[];
  noBlurb?: string[];
  held?: { project: string; field: string; why: string }[];
  changes?: { project: string; tracker: string; field: string; from: string; to: string }[];
}

export interface CsvState {
  fileName: string;
  raw: string[][];
  choices: Record<number, ColumnChoice>;
  error: string;
  preview: CsvResult | null;
  previewing: boolean;
  previewError: string;
}
export const CSV_EMPTY: CsvState = {
  fileName: "", raw: [], choices: {}, error: "", preview: null, previewing: false, previewError: "",
};

export function csvDerived(s: CsvState) {
  const header = s.raw[0] ?? [];
  const auto = mapHeaders(header);
  const keys = applyChoices(auto, s.choices);
  const lines = parseLines(s.raw, keys);
  const unknown = header.map((h, i) => (h.trim() && auto[i] === null ? i : -1)).filter((i) => i >= 0);
  const terms = [...new Set(lines.map((l) => l.row.semester).filter(Boolean))] as string[];
  return {
    header, auto, keys, lines, rows: lines.map((l) => l.row), unknown, terms,
    noProject: s.raw.length > 1 && !hasProjectColumn(keys),
  };
}

/** POST the parsed rows; `dry` writes nothing. Throws with the server's words. */
export async function sendCsv(rows: CsvRow[], dry: boolean): Promise<CsvResult> {
  let res: Response;
  try {
    res = await fetch(`/api/admin/import-csv${dry ? "?dry=1" : ""}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rows }),
    });
  } catch {
    throw new Error("Couldn't reach Atlas. Check your connection and try again.");
  }
  const data = (await res.json().catch(() => null)) as CsvResult | null;
  if (!res.ok || !data || data.error) throw new Error(data?.error || `The server said ${res.status}.`);
  return data;
}

export function CsvPick({ s, set, disabled }: { s: CsvState; set: Dispatch<SetStateAction<CsvState>>; disabled: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const d = useMemo(() => csvDerived(s), [s]);

  const read = (file: File) => {
    if (!file.name.toLowerCase().endsWith(".csv")) return set({ ...CSV_EMPTY, error: "That isn't a .csv file. In the tracker: File → Download → Comma-separated values." });
    if (file.size > MAX_BYTES) return set({ ...CSV_EMPTY, error: `That file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 5 MB.` });
    const fr = new FileReader();
    fr.onload = () => {
      try {
        const raw = parseCSV(String(fr.result ?? ""));
        if (raw.length < 2) return set({ ...CSV_EMPTY, fileName: file.name, error: "This file has a header row but no projects under it." });
        set({ ...CSV_EMPTY, fileName: file.name, raw });
      } catch (e) {
        set({ ...CSV_EMPTY, fileName: file.name, error: `Couldn't read this file: ${e instanceof Error ? e.message : String(e)}` });
      }
    };
    fr.onerror = () => set({ ...CSV_EMPTY, error: "Couldn't read this file. Try choosing it again." });
    fr.readAsText(file);
  };

  const taken = new Set(d.keys.filter(Boolean));
  const picker = (
    <input ref={input} type="file" accept=".csv,text/csv" hidden
      onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); e.target.value = ""; }} />
  );

  return (
    <div style={{ marginTop: 12 }}>
      {picker}
      {s.fileName && !s.error ? (
        <div style={{ ...card, borderRadius: 6, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", padding: "10px 14px" }}>
          <span style={{ ...mono13, overflowWrap: "anywhere" }}>{s.fileName}</span>
          <span style={{ color: "var(--ink-3)" }}>
            {plural(d.rows.length, "row")}{d.terms.length ? ` · ${d.terms.slice(0, 2).join(", ")}${d.terms.length > 2 ? "…" : ""}` : ""}
          </span>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn" disabled={disabled} onClick={() => input.current?.click()}>Choose another file</button>
        </div>
      ) : (
        <div
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files[0]; if (f && !disabled) read(f); }}
          style={{
            ...card, borderRadius: 6, border: `1px dashed ${dragging ? "var(--teal-deep)" : "var(--ink-4)"}`,
            background: dragging ? "var(--teal-tint)" : "#fff", padding: "20px 16px",
            display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap",
          }}
        >
          <button type="button" className="btn btn-primary" disabled={disabled} onClick={() => input.current?.click()}>Choose a .csv file</button>
          <span style={help}>or drop it here. In the tracker: File → Download → Comma-separated values. Up to 5 MB.</span>
        </div>
      )}
      {s.error && <p role="alert" style={alertLine}>{s.error}</p>}

      {s.raw.length > 1 && (
        <details open={d.unknown.length > 0 || d.noProject} style={{ marginTop: 12 }}>
          <summary style={{ cursor: "pointer", color: "var(--teal-deep)", fontWeight: 500 }}>
            {d.unknown.length
              ? `${plural(d.unknown.length, "column")} ${d.unknown.length === 1 ? "wasn't" : "weren't"} recognised`
              : `How the ${plural(d.header.length, "column")} were read`}
          </summary>
          {d.unknown.length > 0 && (
            <p style={{ ...help, margin: "8px 0" }}>
              Choose the Atlas field for {d.unknown.length === 1 ? "it" : "each"}, or don&apos;t import it. A column left on
              “Choose a field…” is not imported.
            </p>
          )}
          {/* One grid, subgrid rows (as closeout/parts.tsx): each column fits its widest cell. */}
          <div role="table" aria-label="Columns in your file" style={{
            ...card, marginTop: 8, overflowX: "auto", display: "grid",
            gridTemplateColumns: "fit-content(240px) 24px minmax(180px,1fr) minmax(0,1fr)",
          }}>
            <div role="row" style={{ ...tableHead, display: "grid", gridTemplateColumns: "subgrid", gridColumn: "1 / -1", gap: 12 }}>
              <span role="columnheader">Column in your file</span><span />
              <span role="columnheader">Atlas field</span><span role="columnheader">First row</span>
            </div>
            {d.header.map((h, i) => {
              if (!h.trim()) return null;
              const isUnknown = d.auto[i] === null;
              const choice = s.choices[i] ?? "";
              const first = s.raw[1]?.[i] ?? "";
              return (
                <div key={i} role="row" style={{
                  display: "grid", gridTemplateColumns: "subgrid", gridColumn: "1 / -1", gap: 12, alignItems: "center",
                  padding: "8px 16px", borderTop: "1px solid var(--line-soft)",
                  background: isUnknown && !choice ? "var(--amber-fill)" : undefined,
                }}>
                  {isUnknown
                    ? <label htmlFor={`map-${i}`} style={{ ...mono13, overflowWrap: "anywhere" }}>{h}</label>
                    : <span style={{ ...mono13, overflowWrap: "anywhere" }}>{h}</span>}
                  <span aria-hidden="true" style={{ color: "var(--teal-deep)" }}>→</span>
                  {isUnknown ? (
                    <select id={`map-${i}`} className="fld" value={choice} disabled={disabled}
                      onChange={(e) => set((p) => {
                        const choices = { ...p.choices };
                        if (e.target.value) choices[i] = e.target.value as ColumnChoice;
                        else delete choices[i];
                        return { ...p, choices, preview: null, previewError: "" };
                      })}>
                      <option value="">Choose a field…</option>
                      {COLUMN_ORDER.filter((k) => !taken.has(k) || choice === k).map((k) => (
                        <option key={k} value={k}>{FIELD_LABEL[k]}</option>
                      ))}
                      <option value="skip">Don&apos;t import this column</option>
                    </select>
                  ) : (
                    <span>
                      {d.keys[i] ? FIELD_LABEL[d.keys[i] as FieldKey] : "Not imported"}{" "}
                      <span style={{ color: "var(--ink-3)" }}>· matched automatically</span>
                    </span>
                  )}
                  <span style={{ color: "var(--ink-2)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={first}>
                    {first || "—"}
                  </span>
                </div>
              );
            })}
          </div>
        </details>
      )}
      {d.noProject && (
        <p role="alert" style={alertLine}>
          No column holds the project name, so no row can be imported. Choose Title for one column above, or use a file
          with a “Project” column.
        </p>
      )}
    </div>
  );
}

/** Step 2 for the CSV: counts, heads-ups, and every change field by field. */
export function CsvPreview({
  s, set, leftovers, stillNotAProject, createCount, titleOf,
}: {
  s: CsvState;
  set: Dispatch<SetStateAction<CsvState>>;
  leftovers: number;
  stillNotAProject: string[];
  /** Rows answered "Create a new project" in step 3. */
  createCount: number;
  titleOf: (id: string) => string | undefined;
}) {
  const d = useMemo(() => csvDerived(s), [s]);
  const p = s.preview;
  const run = async () => {
    set((x) => ({ ...x, previewing: true, previewError: "" }));
    try {
      const preview = await sendCsv(d.rows, true);
      set((x) => ({ ...x, previewing: false, preview }));
    } catch (e) {
      set((x) => ({ ...x, previewing: false, previewError: e instanceof Error ? e.message : String(e) }));
    }
  };

  if (!s.raw.length || s.error) return <p style={{ margin: 0, color: "var(--ink-3)" }}>Choose a file in step 1 first.</p>;
  if (d.noProject) return <p style={{ margin: 0, color: "var(--ink-3)" }}>Map a column to Title in step 1 first.</p>;
  if (s.previewing) return <LoadState status="loading" what="the preview" />;
  if (s.previewError) return <LoadState status="error" what="the preview" errorText={`The preview didn't load: ${s.previewError}`} onRetry={run} />;
  if (!p) {
    return (
      <button type="button" className="btn btn-primary" onClick={run}>
        Preview changes for {plural(d.rows.length, "row")}
      </button>
    );
  }

  const changes = p.changes ?? [];
  const skipped = new Set(p.skipped ?? []);
  const crossExact = (p.crossOrg ?? []).filter((n) => !skipped.has(n));
  const crossNear = (p.crossOrg ?? []).filter((n) => skipped.has(n));
  const cell = { padding: "16px 20px" } as const;
  const big = { font: "600 32px var(--display)" } as const;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ ...card, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
        <div style={cell}>
          <div style={big}>{createCount}</div>
          <div>new {createCount === 1 ? "project" : "projects"} will be created as <VisibilityLabel value="hidden" /></div>
          <div style={{ ...help, marginTop: 4 }}>From your answers in step 3.</div>
        </div>
        <div style={{ ...cell, borderLeft: "1px solid var(--line)" }}>
          <div style={big}>{p.updated ?? 0}</div>
          <div>existing {(p.updated ?? 0) === 1 ? "project" : "projects"} will be updated</div>
        </div>
        <div style={{ ...cell, borderLeft: "1px solid var(--line)" }}>
          <div style={{ ...big, color: leftovers ? "var(--amber-ink)" : undefined }}>{leftovers}</div>
          <div>{leftovers === 1 ? "row needs" : "rows need"} matching, in step 3</div>
        </div>
      </div>
      <NameList label="Marked Not a project before; they stay that way" names={stillNotAProject} tone="neutral" />
      <NameList label="Owned by the other team: not imported, not asked" names={crossExact} />
      <NameList label="Look like the other team's projects: check before creating one" names={crossNear} />
      <NameList label="Matched by a close spelling: check they landed on the right project" names={p.fuzzyMatched ?? []} />
      <NameList label="Not project names (an email, one character): ignored" names={p.notInboxed ?? []} tone="neutral" />
      <NameList label="No public summary found in their project brief" names={p.noBlurb ?? []} tone="neutral" />
      {!!p.held?.length && (
        <div style={{ padding: "10px 14px", borderRadius: 6, background: "var(--amber-fill)", color: "var(--amber-ink)" }}>
          <div style={{ fontWeight: 600 }}>Held back, not written: fix the project brief, then import again ({p.held.length})</div>
          <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
            {p.held.map((h, i) => (
              <li key={i}><strong>{h.project}</strong> · {h.field === "description" ? "Public summary" : "Tech note"}: {h.why}</li>
            ))}
          </ul>
        </div>
      )}
      {changes.length > 0 ? (
        <details>
          <summary style={{ cursor: "pointer", color: "var(--teal-deep)", fontWeight: 500 }}>
            Show all {plural(changes.length, "change")}, field by field
          </summary>
          <p style={{ ...help, margin: "8px 0" }}>
            Check staff names especially: the tracker&apos;s value replaces one corrected by hand.
          </p>
          <div role="table" aria-label="Every change" style={{ ...card, ...changeTable }}>
            <div role="row" style={{ ...tableHead, ...subRow }}>
              {["Change", "Project", "Field", "Now", "Will be"].map((h) => <span key={h} role="columnheader">{h}</span>)}
            </div>
            {changes.map((c, i) => {
              const from = prettyValue(c.from), to = prettyValue(c.to);
              return (
                <div key={i} role="row" style={{
                  ...subRow, padding: "8px 16px",
                  borderTop: "1px solid var(--line-soft)",
                }}>
                  <span role="cell"><span style={{ ...monoLabel, fontSize: 10, background: "var(--line-soft)", color: "var(--ink-2)", padding: "2px 6px", borderRadius: 3 }}>Update</span></span>
                  <strong role="cell" style={{ fontWeight: 600, minWidth: 0 }}>
                    <Link href={`/admin/projects/${c.project}`} target="_blank" className="link" style={{ color: "var(--ink)" }}>
                      {titleOf(c.project) ?? c.tracker}
                    </Link>
                  </strong>
                  <span role="cell">{prettyField(c.field)}</span>
                  <span role="cell" title={c.from} style={{ color: from ? "var(--ink-2)" : "var(--ink-3)", overflowWrap: "anywhere" }}>{from || "Nothing"}</span>
                  <span role="cell" title={c.to} style={{ overflowWrap: "anywhere" }}>
                    {to ? <ins style={{ background: from ? undefined : "var(--teal-tint-2)", textDecoration: "none" }}>{to}</ins> : <span style={{ color: "var(--ink-3)" }}>Cleared</span>}
                  </span>
                </div>
              );
            })}
          </div>
        </details>
      ) : (
        <p style={{ ...help, margin: 0 }}>No field on an existing project changes.</p>
      )}
    </div>
  );
}
