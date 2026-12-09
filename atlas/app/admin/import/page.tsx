"use client";
// Admin — CSV import page. Upload a CSV exported from the Spark! PM tracker
// Google Sheet, preview the parsed rows, then POST them to /api/admin/import-csv:
// first with ?dry=1 to show every field that would change (nothing written), then
// for real. The CSV is parsed in the browser (./csv.ts) — no third-party lib.
import { useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import AddProjectsTabs from "@/components/admin/AddProjectsTabs";
import { useToast } from "@/components/admin/useToast";
import { COLUMN_ORDER, hasProjectColumn, mapHeaders, parseCSV, parseRows, type CsvRow, type FieldKey } from "./csv";
import { prettyField, prettyValue } from "./format";

const ACCENT = "#0fa392";
const MAX_BYTES = 5 * 1024 * 1024; // ~5MB cap

// ---------------------------------------------------------------------------
// Types for API response
// ---------------------------------------------------------------------------
interface ImportResult {
  ok: boolean;
  received?: number;
  updated?: number;
  skippedCount?: number;
  skipped?: string[];
  inboxed?: number;
  /** Of `inboxed`, the rows that did not exist before this run. */
  inboxedNew?: number;
  /** Unmatched names that were never queued — nobody will find these in the inbox. */
  notInboxed?: string[];
  /** Exact matches owned by the OTHER team. lib/import.ts deliberately does not
   *  inbox these and relies on someone reading this list; it was absent from
   *  this interface, so the names were returned and rendered nowhere. */
  crossOrg?: string[];
  /** Applied via edit-distance matching rather than an exact hit — a guess that
   *  wrote to a real project, so it is disclosed rather than assumed right. */
  fuzzyMatched?: string[];
  noBlurb?: string[];
  /** PD values the sync refused to write (see ImportResult.held in lib/import.ts). */
  held?: { project: string; field: string; why: string }[];
  /** True on the ?dry=1 preview: nothing was written. */
  dry?: boolean;
  /** Dry run only: every field the import would overwrite, with its current value. */
  changes?: { project: string; tracker: string; field: string; from: string; to: string }[];
  error?: string;
}

// ---------------------------------------------------------------------------
// Shared style tokens for the column header / cell chrome
// ---------------------------------------------------------------------------
const thStyle: React.CSSProperties = {
  padding: "10px 14px",
  textAlign: "left",
  fontFamily: "var(--mono)",
  fontSize: 10,
  letterSpacing: "0.07em",
  textTransform: "uppercase",
  color: "var(--faint)",
  borderBottom: "1px solid var(--rowsep)",
  whiteSpace: "nowrap",
  background: "var(--card-bg, #fff)",
};

const errBoxStyle: React.CSSProperties = {
  marginTop: 16,
  padding: "12px 16px",
  background: "#fdf2f2",
  border: "1px solid #f5c6c6",
  borderRadius: 8,
  color: "#c0392b",
  fontFamily: "var(--mono)",
  fontSize: 13,
};

const nameListLabelStyle: React.CSSProperties = {
  fontFamily: "var(--mono)",
  fontSize: 11,
  color: "var(--faint)",
  marginBottom: 6,
  letterSpacing: "0.07em",
  textTransform: "uppercase",
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
export default function ImportCSVPage() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { toastEl, notify } = useToast();
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsedRows, setParsedRows] = useState<CsvRow[]>([]);
  // No column the importer can read a project name from: every row would be dropped.
  const [noProjectColumn, setNoProjectColumn] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [columnCount, setColumnCount] = useState(0);
  const [unknownHeaders, setUnknownHeaders] = useState<string[]>([]);
  const [importing, setImporting] = useState<"" | "check" | "import">("");
  const [result, setResult] = useState<ImportResult | null>(null);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [skippedExpanded, setSkippedExpanded] = useState(false);

  const resetState = useCallback(() => {
    setFileName(null);
    setParsedRows([]);
    setParseError(null);
    setColumnCount(0);
    setUnknownHeaders([]);
    setNoProjectColumn(false);
    setResult(null);
    setNetworkError(null);
    setShowAll(false);
    setSkippedExpanded(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  const handleFile = useCallback((file: File) => {
    setResult(null);
    setNetworkError(null);
    setParseError(null);
    setUnknownHeaders([]);
    setShowAll(false);

    // Reject non-.csv before reading.
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setParseError("Please upload a .csv file.");
      setParsedRows([]);
      return;
    }
    // Size cap before reading — avoid pulling a huge file into memory.
    if (file.size > MAX_BYTES) {
      setParseError(
        `File is too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Max is 5MB.`
      );
      setParsedRows([]);
      return;
    }

    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = e.target?.result;
      if (typeof text !== "string") {
        setParseError("Could not read file.");
        return;
      }
      try {
        const raw = parseCSV(text);
        if (raw.length < 2) {
          setParseError("CSV has no data rows (need at least a header + 1 row).");
          setParsedRows([]);
          return;
        }
        const headerRow = raw[0] ?? [];
        setColumnCount(headerRow.length);
        // Compute unrecognized headers client-side: any non-empty header that
        // maps to null in HEADER_MAP. Catches a mislabeled column before import.
        const mapped = mapHeaders(headerRow);
        const unknown = headerRow
          .map((h, i) => ({ h: h.trim(), key: mapped[i] }))
          .filter((c) => c.h !== "" && c.key === null)
          .map((c) => c.h);
        setUnknownHeaders(unknown);
        setNoProjectColumn(!hasProjectColumn(mapped));
        const rows = parseRows(raw);
        setParsedRows(rows);
      } catch (err) {
        setParseError(`CSV parse error: ${err instanceof Error ? err.message : String(err)}`);
        setParsedRows([]);
      }
    };
    reader.onerror = () => setParseError("Failed to read file.");
    reader.readAsText(file);
  }, []);

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
    // Reset so the same file can be re-selected
    e.target.value = "";
  };

  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const onDragLeave = () => setIsDragging(false);

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  };

  // Two steps: the first click previews (?dry=1, nothing written) and lists every
  // field that would change — the import overwrites staffing from the tracker, so a
  // hand-corrected PM is otherwise reverted unseen. Only the second click writes.
  const dry = !result?.dry;
  const handleImport = async () => {
    if (!parsedRows.length || importing || noProjectColumn) return;
    setImporting(dry ? "check" : "import");
    setResult(null);
    setNetworkError(null);

    try {
      const res = await fetch(`/api/admin/import-csv${dry ? "?dry=1" : ""}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows: parsedRows }),
      });
      let data: ImportResult | null = null;
      try {
        data = (await res.json()) as ImportResult;
      } catch {
        data = null;
      }
      // Guard on res.ok: a 4xx/5xx (even with a JSON body) is an error, never
      // "Import complete".
      if (!res.ok) {
        const msg =
          data?.error || `Import failed (HTTP ${res.status} ${res.statusText}).`;
        setNetworkError(msg);
        notify("err", dry ? "Preview failed" : "Import failed");
        return;
      }
      setResult(data);
      if (data?.error) {
        notify("err", dry ? "Preview failed" : "Import failed");
      } else if (!dry) {
        notify("ok", `Imported · ${data?.updated ?? 0} updated`);
      }
    } catch (err) {
      const msg = `Network error: ${
        err instanceof Error ? err.message : "Could not reach the server."
      }`;
      setNetworkError(msg);
      notify("err", "Network error");
    } finally {
      setImporting("");
    }
  };

  // Preview: all keys present across the rows, ordered by COLUMN_ORDER.
  const previewKeys = useMemo(() => {
    const present = new Set<FieldKey>(
      parsedRows.flatMap((r) => Object.keys(r) as FieldKey[])
    );
    const ordered = COLUMN_ORDER.filter((k) => present.has(k));
    // Any present key not in COLUMN_ORDER goes to the end (defensive).
    const rest = [...present].filter((k) => !COLUMN_ORDER.includes(k));
    return [...ordered, ...rest];
  }, [parsedRows]);

  // Dry-run changes grouped by project, in first-seen order.
  const changeGroups = useMemo(() => {
    const m = new Map<string, NonNullable<ImportResult["changes"]>>();
    for (const c of result?.changes ?? []) m.set(c.project, [...(m.get(c.project) ?? []), c]);
    return [...m];
  }, [result]);

  const PREVIEW_CAP = 5;
  const previewRows = showAll ? parsedRows : parsedRows.slice(0, PREVIEW_CAP);
  const hiddenCount = parsedRows.length - previewRows.length;

  const rowsLabel = `${parsedRows.length} row${parsedRows.length === 1 ? "" : "s"}`;
  const importBtn = (
    <button
      className="btn btn-dark"
      onClick={handleImport}
      disabled={!!importing || noProjectColumn}
      style={{
        cursor: !!importing || noProjectColumn ? "not-allowed" : "pointer",
        opacity: !!importing || noProjectColumn ? 0.5 : 1,
        display: "flex",
        alignItems: "center",
        gap: 8,
      }}
    >
      {importing ? (
        <>
          <span
            style={{
              display: "inline-block",
              width: 13,
              height: 13,
              border: "2px solid rgba(255,255,255,0.3)",
              borderTopColor: "#fff",
              borderRadius: "50%",
              animation: "spin 0.7s linear infinite",
            }}
          />
          {importing === "check" ? "Checking…" : "Importing…"}
        </>
      ) : dry ? (
        `Preview changes for ${rowsLabel}`
      ) : (
        `Import ${rowsLabel}`
      )}
    </button>
  );

  return (
    <>
      <div className="wrap">
        <div className="page-eyebrow">Catalog</div>
        <h1 className="page">Add projects</h1>
        <AddProjectsTabs current="/admin/import" />
        <p className="subcopy">
          Upload a CSV exported from the Spark! PM tracker Google Sheet. Columns are matched
          case-insensitively — unrecognized columns are ignored. You see every change
          before anything is written. Rows that don&apos;t match
          an existing project are queued in the{" "}
          <Link href="/admin/inbox" style={{ color: ACCENT }}>
            import inbox
          </Link>{" "}
          for triage. Have Project Description docs instead?{" "}
          <Link href="/admin/import/pd" style={{ color: ACCENT }}>
            Import from PDs
          </Link>
          .
        </p>

        {/* ── File drop zone ── */}
        <div
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          onClick={() => fileInputRef.current?.click()}
          style={{
            marginTop: 28,
            border: `2px dashed ${isDragging ? ACCENT : "var(--line, #d8dbd9)"}`,
            borderRadius: 12,
            padding: "36px 24px",
            textAlign: "center",
            cursor: "pointer",
            background: isDragging
              ? `color-mix(in oklab, ${ACCENT} 6%, #fff)`
              : "var(--card-bg, #fff)",
            transition: "border-color .15s, background .15s",
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv"
            onChange={onFileChange}
            style={{ display: "none" }}
          />
          <div style={{ fontSize: 28, lineHeight: 1, marginBottom: 12, color: isDragging ? ACCENT : "#c4c7c5" }}>
            ⬆
          </div>
          {fileName ? (
            <div>
              <div
                style={{
                  fontFamily: "var(--mono)",
                  fontSize: 13,
                  color: "var(--ink)",
                  fontWeight: 600,
                }}
              >
                {fileName}
              </div>
              <div style={{ fontSize: 12, color: "var(--faint)", marginTop: 4 }}>
                Click or drag to replace
              </div>
            </div>
          ) : (
            <div>
              <div
                style={{
                  fontFamily: "var(--display)",
                  fontWeight: 600,
                  fontSize: 15,
                  color: "var(--ink)",
                }}
              >
                Drop a .csv file here, or click to browse
              </div>
              <div style={{ fontSize: 12.5, color: "var(--faint)", marginTop: 6 }}>
                Accepts .csv files from the Spark! PM tracker sheet (max 5MB)
              </div>
            </div>
          )}
        </div>

        {/* ── Clear / import another ── */}
        {(fileName || parsedRows.length > 0 || parseError || result) && (
          <div style={{ marginTop: 14 }}>
            <button className="btn btn-ghost btn-sm" onClick={resetState}>
              Clear &amp; import another file
            </button>
          </div>
        )}

        {/* ── Parse error ── */}
        {parseError && <div style={errBoxStyle}>{parseError}</div>}

        {/* ── No project column: nothing could be imported ── */}
        {noProjectColumn && parsedRows.length > 0 && !parseError && (
          <div style={errBoxStyle} role="alert">
            No column holds the project name, so no row can be imported. Name one column
            &ldquo;Project&rdquo; (or include the &ldquo;PD Links&rdquo; column from the tracker) and upload again.
          </div>
        )}

        {/* ── Unrecognized column headers ── */}
        {unknownHeaders.length > 0 && !parseError && (
          <div
            style={{
              marginTop: 16,
              padding: "12px 16px",
              background: "var(--amber-bg, #fdf6e3)",
              border: "1px solid var(--amber-line, #ecd9a0)",
              borderRadius: 8,
              color: "var(--amber-ink, #8a6d1f)",
              fontFamily: "var(--mono)",
              fontSize: 12.5,
            }}
          >
            <div style={{ fontWeight: 600, marginBottom: 4 }}>
              {unknownHeaders.length} column
              {unknownHeaders.length === 1 ? "" : "s"} not recognized — data in
              {unknownHeaders.length === 1 ? " it" : " them"} will be ignored:
            </div>
            <div style={{ lineHeight: 1.6 }}>
              {unknownHeaders.map((h) => (
                <span key={h} className="chip" style={{ marginRight: 6 }}>
                  {h}
                </span>
              ))}
            </div>
            <div style={{ marginTop: 6, opacity: 0.85 }}>
              Re-check the header row if a column above should have been mapped.
            </div>
          </div>
        )}

        {/* ── Parse success summary ── */}
        {parsedRows.length > 0 && !parseError && (
          <div style={{ marginTop: 22 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 12,
                flexWrap: "wrap",
                gap: 10,
              }}
            >
              <div>
                <span
                  style={{
                    fontFamily: "var(--display)",
                    fontWeight: 700,
                    fontSize: 15,
                    color: "var(--ink)",
                  }}
                >
                  Preview
                </span>
                <span
                  style={{
                    fontFamily: "var(--mono)",
                    fontSize: 12,
                    color: "var(--faint)",
                    marginLeft: 12,
                  }}
                >
                  {parsedRows.length} row{parsedRows.length === 1 ? "" : "s"} ·{" "}
                  {columnCount} column{columnCount === 1 ? "" : "s"} detected ·{" "}
                  showing {showAll ? "all" : `first ${Math.min(PREVIEW_CAP, parsedRows.length)}`}
                </span>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                {parsedRows.length > PREVIEW_CAP && (
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => setShowAll((s) => !s)}
                  >
                    {showAll ? "Show first 5" : `Show all ${parsedRows.length}`}
                  </button>
                )}
                {importBtn}
              </div>
            </div>

            {/* Preview table */}
            <div className="card" style={{ overflow: "auto", padding: 0 }}>
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontFamily: "var(--mono)",
                  fontSize: 12,
                }}
              >
                <thead>
                  <tr>
                    <th style={thStyle}>#</th>
                    {previewKeys.map((k) => (
                      <th key={k} style={thStyle}>
                        {k}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((row, i) => (
                    <tr key={i}>
                      <td
                        style={{
                          padding: "9px 14px",
                          borderBottom: "1px solid var(--rowsep)",
                          color: "var(--faint)",
                          verticalAlign: "top",
                        }}
                      >
                        {i + 1}
                      </td>
                      {previewKeys.map((k) => (
                        <td
                          key={k}
                          style={{
                            padding: "9px 14px",
                            borderBottom: "1px solid var(--rowsep)",
                            color: "var(--ink)",
                            verticalAlign: "top",
                            maxWidth: 220,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                          title={row[k] ?? ""}
                        >
                          {row[k] ?? (
                            <span style={{ color: "var(--faint)", fontStyle: "italic" }}>—</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {hiddenCount > 0 && (
                <div
                  style={{
                    padding: "10px 14px",
                    fontFamily: "var(--mono)",
                    fontSize: 11.5,
                    color: "var(--faint)",
                    borderTop: "1px solid var(--rowsep)",
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  … and {hiddenCount} more row{hiddenCount === 1 ? "" : "s"} not shown
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => setShowAll(true)}
                  >
                    Show all
                  </button>
                </div>
              )}
            </div>

            {/* Duplicate import CTA below the table for long files */}
            <div
              style={{
                marginTop: 14,
                display: "flex",
                justifyContent: "flex-end",
              }}
            >
              {importBtn}
            </div>
          </div>
        )}

        {/* ── Network / HTTP error ── */}
        {networkError && (
          <div style={{ ...errBoxStyle, marginTop: 20 }}>{networkError}</div>
        )}

        {/* ── Import result summary ── */}
        {result && !networkError && (
          <div
            style={{
              marginTop: 20,
              padding: "18px 20px",
              background: result.ok
                ? `color-mix(in oklab, ${ACCENT} 8%, #fff)`
                : "#fdf2f2",
              border: `1px solid ${result.ok ? `color-mix(in oklab, ${ACCENT} 30%, #fff)` : "#f5c6c6"}`,
              borderRadius: 10,
            }}
          >
            {result.error ? (
              <div style={{ color: "#c0392b", fontFamily: "var(--mono)", fontSize: 13 }}>
                API error: {result.error}
              </div>
            ) : (
              <>
                <div
                  style={{
                    fontFamily: "var(--display)",
                    fontWeight: 700,
                    fontSize: 16,
                    color: ACCENT,
                    marginBottom: 10,
                  }}
                >
                  {result.dry ? "Preview — nothing has been written yet" : "Import complete"}
                </div>
                {result.dry && (
                  <div style={{ fontSize: 13.5, color: "var(--sec)", marginBottom: 12, lineHeight: 1.5 }}>
                    Check the changes below, especially staff names: the tracker&apos;s value replaces
                    one corrected by hand. Then press <strong>Import {rowsLabel}</strong>.
                  </div>
                )}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))",
                    gap: 12,
                  }}
                >
                  {[
                    { label: "Received", value: result.received ?? 0 },
                    // A dry run cannot tell a new inbox row from a re-seen one
                    // (lib/import.ts counts every one as inserted), so it shows the total.
                    ...(result.dry
                      ? [
                          { label: "Will update", value: result.updated ?? 0 },
                          { label: "Go to inbox", value: result.inboxed ?? 0 },
                        ]
                      : [
                          { label: "Updated", value: result.updated ?? 0 },
                          { label: "New in inbox", value: result.inboxedNew ?? result.inboxed ?? 0 },
                        ]),
                    { label: "Skipped", value: result.skippedCount ?? 0 },
                  ].map(({ label, value }) => (
                    <div
                      key={label}
                      style={{
                        background: "var(--card-bg, #fff)",
                        borderRadius: 8,
                        padding: "12px 14px",
                        border: "1px solid var(--line, #e2e5e3)",
                      }}
                    >
                      <div
                        style={{
                          fontFamily: "var(--display)",
                          fontWeight: 700,
                          fontSize: 26,
                          lineHeight: 1,
                          color: "var(--ink)",
                        }}
                      >
                        {value}
                      </div>
                      <div
                        style={{
                          fontFamily: "var(--mono)",
                          fontSize: 10,
                          letterSpacing: "0.08em",
                          textTransform: "uppercase",
                          color: "var(--faint)",
                          marginTop: 6,
                        }}
                      >
                        {label}
                      </div>
                    </div>
                  ))}
                </div>

                {result.dry && (
                  <div style={{ marginTop: 16 }}>
                    <div style={nameListLabelStyle}>
                      What changes on existing projects · {changeGroups.length}
                    </div>
                    {changeGroups.length === 0 ? (
                      <div style={{ fontSize: 13, color: "var(--sec)" }}>
                        No existing project changes.
                      </div>
                    ) : (
                      <div style={{ display: "grid", gap: 10 }}>
                        {changeGroups.map(([id, cs]) => (
                          <div key={id} style={{ border: "1px solid var(--line, #e2e5e3)", borderRadius: 8, overflow: "hidden", background: "var(--card-bg, #fff)" }}>
                            <div style={{ padding: "8px 12px", fontSize: 13.5, borderBottom: "1px solid var(--rowsep)" }}>
                              <Link href={`/admin/projects/${id}`} className="inlink" target="_blank">
                                {cs[0].tracker}
                              </Link>
                            </div>
                            {cs.map((c, i) => {
                              const from = prettyValue(c.from), to = prettyValue(c.to);
                              return (
                                <div key={i} style={{ display: "grid", gridTemplateColumns: "minmax(120px, 170px) 1fr", gap: 14, padding: "7px 12px", fontSize: 13 }}>
                                  <span style={{ fontFamily: "var(--mono)", fontSize: 11, color: "var(--faint)" }}>{prettyField(c.field)}</span>
                                  <span style={{ minWidth: 0, overflowWrap: "anywhere" }} title={c.to}>
                                    {to || <span style={{ color: "var(--faint)" }}>cleared</span>}
                                    {from && <span style={{ color: "var(--faint)" }}> · was: {from}</span>}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Unmatched project names. Split by whether they were actually
                    queued: the old label said "(queued in inbox)" for the whole
                    list, including the email addresses and one-character cells
                    the noise filter drops — sending an admin to the inbox to
                    triage rows that were never written. */}
                {result.skipped && result.skipped.length > 0 && (
                  <div style={{ marginTop: 14 }}>
                    <div style={nameListLabelStyle}>
                      Unmatched project names
                      {result.notInboxed && result.notInboxed.length > 0
                        ? ` (${result.skipped.length - result.notInboxed.length} ${result.dry ? "will be " : ""}queued in inbox, ${result.notInboxed.length} ignored as noise)`
                        : ` (${result.dry ? "will be " : ""}queued in inbox)`}
                    </div>
                    <div
                      style={{
                        fontFamily: "var(--mono)",
                        fontSize: 12,
                        color: "var(--sec)",
                        lineHeight: 1.6,
                      }}
                    >
                      {(skippedExpanded
                        ? result.skipped
                        : result.skipped.slice(0, 10)
                      ).join(", ")}
                      {!skippedExpanded && result.skipped.length > 10 && (
                        <>
                          {" "}
                          <button
                            className="btn btn-ghost btn-sm"
                            onClick={() => setSkippedExpanded(true)}
                          >
                            Show all {result.skipped.length}
                          </button>
                        </>
                      )}
                    </div>
                    {!result.dry && <div style={{ marginTop: 8 }}>
                      <Link
                        href="/admin/inbox"
                        style={{
                          fontFamily: "var(--mono)",
                          fontSize: 12.5,
                          color: ACCENT,
                          textDecoration: "none",
                        }}
                      >
                        Open the import inbox →
                      </Link>
                    </div>}
                  </div>
                )}

                {/* Matched but PD had no extractable blurb */}
                {/* Exact matches owned by the OTHER team. lib/import.ts skips the
                    inbox for these deliberately and says recovery "depends on
                    someone reading the crossOrg list" — which nothing rendered,
                    so the names vanished between Received and Updated with no
                    trace. */}
                {/* crossOrg also carries FUZZY cross-org hits, which lib/import.ts
                    still pushes to `skipped` and inboxes. Only the ones absent from
                    `skipped` are exact, and only those are "not queued". */}
                {[
                  { exact: true, label: "Owned by the other team (not imported, not queued)" },
                  { exact: false, label: "Resembles the other team's project (listed as unmatched above; check before creating one)" },
                ].map(({ exact, label }) => {
                  const names = (result.crossOrg ?? []).filter(
                    (n) => (result.skipped ?? []).includes(n) !== exact
                  );
                  return names.length > 0 && (
                    <div key={label} style={{ marginTop: 14 }}>
                      <div style={nameListLabelStyle}>{label}</div>
                      <div
                        style={{
                          fontFamily: "var(--mono)",
                          fontSize: 12,
                          color: "var(--sec)",
                          lineHeight: 1.6,
                        }}
                      >
                        {names.join(", ")}
                      </div>
                    </div>
                  );
                })}

                {/* A fuzzy hit WROTE to a real project on an edit-distance-2
                    guess. Disclosed rather than assumed correct: it is the one
                    class of write here that can silently land on the wrong row. */}
                {result.fuzzyMatched && result.fuzzyMatched.length > 0 && (
                  <div style={{ marginTop: 14 }}>
                    <div style={nameListLabelStyle}>
                      Matched by similarity — check these landed on the right project
                    </div>
                    <div
                      style={{
                        fontFamily: "var(--mono)",
                        fontSize: 12,
                        color: "var(--sec)",
                        lineHeight: 1.6,
                      }}
                    >
                      {result.fuzzyMatched.join(", ")}
                    </div>
                  </div>
                )}

                {result.noBlurb && result.noBlurb.length > 0 && (
                  <div style={{ marginTop: 14 }}>
                    <div style={nameListLabelStyle}>
                      Missing blurb (matched, but the PD doc had no description block)
                    </div>
                    <div
                      style={{
                        fontFamily: "var(--mono)",
                        fontSize: 12,
                        color: "var(--sec)",
                        lineHeight: 1.6,
                      }}
                    >
                      {result.noBlurb.join(", ")}
                    </div>
                  </div>
                )}

                {result.held && result.held.length > 0 && (
                  <div style={{ marginTop: 14 }}>
                    <div style={nameListLabelStyle}>
                      Not written: fix the PD, then sync again ({result.held.length})
                    </div>
                    <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 12.5, color: "var(--sec)", lineHeight: 1.6 }}>
                      {result.held.map((h, i) => (
                        <li key={i}>
                          <strong style={{ color: "var(--ink)" }}>{h.project}</strong> · {h.field}: {h.why}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {!result.dry && (result.inboxed ?? 0) > 0 && (
                  <div style={{ marginTop: 14 }}>
                    <Link
                      href="/admin/inbox"
                      style={{
                        fontFamily: "var(--mono)",
                        fontSize: 12.5,
                        color: ACCENT,
                        textDecoration: "none",
                      }}
                    >
                      {/* `inboxed` counts upserts, and the upsert bumps seen_count
                          on a row that already existed — so re-syncing last week's
                          CSV used to report the whole feed as new. Only inboxedNew
                          is actually new, and a re-seen row that was dismissed is
                          not even in the pending queue. */}
                      {(result.inboxedNew ?? result.inboxed) === 0
                        ? `${result.inboxed} inbox row${result.inboxed === 1 ? "" : "s"} seen again, none new →`
                        : `Review ${result.inboxedNew ?? result.inboxed} new inbox row${(result.inboxedNew ?? result.inboxed) === 1 ? "" : "s"}` +
                          ((result.inboxed ?? 0) > (result.inboxedNew ?? 0)
                            ? ` (${(result.inboxed ?? 0) - (result.inboxedNew ?? 0)} seen again) →`
                            : " →")}
                    </Link>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {toastEl}

      <style>{`
        @keyframes spin {
          to { transform: rotate(360deg); }
        }
      `}</style>
    </>
  );
}
