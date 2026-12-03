"use client";
// Admin-only "paste the doc URL → auto-fill the blurb" control.
//
// Why this exists: the PD summaries live in bu.edu-restricted Google Docs. Our
// server has no BU Google session, so it can't read them (that's why the bulk
// backfill goes through the Apps Script, which runs AS a BU user). But the admin
// IS signed into a BU Google account in their browser — so we reproduce the
// Apps Script trick client-side: ask Google for a ONE-TIME Drive-read token via
// Google Identity Services, fetch the doc's plain text directly from Google AS
// the admin, then run the same extractPdBlurb() parser locally.
//
// The token is ephemeral (in memory, ~1hr, reused within the session) and NEVER
// touches our server or DB. Only the final blurb text is saved, via the normal
// form save — exactly as if the admin had typed it. The Drive scope is requested
// with incremental consent: the "view your Google Docs" prompt appears only when
// an admin first clicks Fetch, not at login (login stays email/profile only).
import { useCallback, useState } from "react";
import { extractPdBlurb } from "@/lib/gdocs";
import { parseTechStack, type TechParse } from "@/lib/tech";
import { docIdFromUrl, exportDoc } from "@/lib/google-doc";
import { parsePd } from "@/lib/pd-check";
import { pdFillSuggestions, type PdFillField, type PdFillValues } from "@/lib/pd-fill";

// "Red" = high red, low green/blue. Catches #ff0000, #cc0000, #e60000, Google
// red #ea4335, and rgb() forms. Leaves blue links + black body untouched.
// NOTE: keep this threshold in sync with the Apps Script (scripts/pd-sync.gs).
function colorIsRed(c: string): boolean {
  if (!c) return false;
  let r: number, g: number, b: number;
  const rgb = c.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgb) {
    [r, g, b] = [+rgb[1], +rgb[2], +rgb[3]];
  } else {
    const hex = c.replace(/[^0-9a-f]/gi, "");
    if (hex.length < 6) return false;
    r = parseInt(hex.slice(0, 2), 16);
    g = parseInt(hex.slice(2, 4), 16);
    b = parseInt(hex.slice(4, 6), 16);
  }
  return r >= 0x99 && g <= 0x66 && b <= 0x66;
}

// Turn the doc's exported HTML into plain text for extractPdBlurb. Each block
// (paragraph / list item / heading) becomes its own line, list items get a "* "
// prefix (cleanBlurb later renders "•"). When dropRed is set, a block whose
// MAJORITY of characters are red is dropped entirely — red editorial notes often
// wrap a blue hyperlink, so dropping only the red runs would orphan the link
// text. DOMParser does not execute scripts; we only read text + inline color.
function htmlToBlurbText(html: string, dropRed: boolean): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const blocks = doc.body.querySelectorAll("p, li, h1, h2, h3, h4, h5, h6");
  const lines: string[] = [];
  blocks.forEach((el) => {
    const text = (el.textContent || "").replace(/ /g, " ").trim();
    if (dropRed && text) {
      let redLen = 0;
      el.querySelectorAll<HTMLElement>("[style]").forEach((s) => {
        if (colorIsRed(s.style.color)) redLen += (s.textContent || "").length;
      });
      const total = (el.textContent || "").length || 1;
      if (redLen / total > 0.5) return; // skip majority-red block
    }
    if (!text) {
      lines.push(""); // preserve paragraph spacing
      return;
    }
    lines.push((el.tagName === "LI" ? "* " : "") + text);
  });
  return lines.join("\n");
}

// Find the "Tech Stack / Design system Used" row in the doc's tables and return
// its value cell as text ("* "-prefixed list items), matching the Apps Script
// extractor. The server-shared parseTechStack() then derives the tags.
function techCellFromHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const LABEL = /tech stack|design system|preferred tech/i;
  const rows = doc.body.querySelectorAll("tr");
  for (const row of Array.from(rows)) {
    const cells = row.querySelectorAll("td, th");
    if (cells.length < 2) continue;
    if (!LABEL.test(cells[0].textContent || "")) continue;
    const value = cells[1];
    const lines: string[] = [];
    const blocks = value.querySelectorAll("p, li");
    const els = blocks.length ? Array.from(blocks) : [value];
    els.forEach((el) => {
      const text = (el.textContent || "").replace(/ /g, " ").trim();
      if (text) lines.push((el.tagName === "LI" ? "* " : "") + text);
    });
    return lines.join("\n");
  }
  return "";
}

type Status =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ok"; msg: string }
  | { kind: "warn"; msg: string }
  | { kind: "err"; msg: string };

export default function PdBlurbFetch({
  onFetched,
  fill,
  initialUrl = "",
  onUrlChange,
  accent = "#0fa392",
}: {
  // Called with the extracted blurb (may be "" if no heading found), the full
  // doc text, and the parsed Tech Stack cell — so the parent can fill the
  // textarea + tech tags for the admin to confirm.
  onFetched?: (blurb: string, fullText: string, tech?: TechParse) => void;
  // "Fill from PD" mode: instead of filling anything, show per-field
  // suggestions (current → from PD) against `current`, each with its own
  // "Use this" that calls onUse. Nothing is saved — the admin saves normally.
  fill?: {
    current: PdFillValues;
    onUse: <K extends PdFillField>(field: K, value: PdFillValues[K]) => void;
  };
  // Seed the input with the project's stored PD doc link (so the admin can
  // re-pull in one click), and lift any edits back so the link is saved.
  initialUrl?: string;
  onUrlChange?: (url: string) => void;
  accent?: string;
}) {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  const [url, setUrl] = useState(initialUrl);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [pd, setPd] = useState<PdFillValues | null>(null);
  const fillMode = !!fill;
  const fetchDoc = useCallback(async () => {
    const id = docIdFromUrl(url);
    if (!id) {
      setStatus({
        kind: "err",
        msg: "That doesn't look like a Google Doc URL. Paste the full docs.google.com/document/d/… link.",
      });
      return;
    }
    setStatus({ kind: "loading" });
    setPd(null);
    try {
      if (fillMode) {
        // One token, both exports at once: HTML for the red-note-aware blurb,
        // plain text for parsePd (what the PD importer is tuned on).
        const [html, text] = await Promise.all([
          exportDoc(clientId as string, id, "text/html"),
          exportDoc(clientId as string, id, "text/plain"),
        ]);
        const f = parsePd(text);
        // No full-text fallback here: only suggest a description the PD has.
        const blurb =
          extractPdBlurb(htmlToBlurbText(html, true)) ||
          extractPdBlurb(htmlToBlurbText(html, false)) ||
          f.blurb;
        setPd({ blurb, tech: f.tech, techNote: f.techNote, repoUrl: f.repoUrl });
        setStatus({ kind: "idle" });
        return;
      }
      // Export as HTML (not text/plain) so we can SEE color and drop red
      // editorial notes. Same drive.readonly consent.
      const html = await exportDoc(clientId as string, id, "text/html");
      // Reconstruct plain text two ways: with majority-red paragraphs dropped
      // (editorial notes), and without (fallback). Try the stripped version
      // first; if it yields no blurb — e.g. the doc colored its own heading red —
      // fall back to the un-stripped text so we're never worse than before.
      const stripped = htmlToBlurbText(html, true);
      const full = htmlToBlurbText(html, false);
      let blurb = extractPdBlurb(stripped);
      if (!blurb) blurb = extractPdBlurb(full);
      const text = stripped || full;
      const tech = parseTechStack(techCellFromHtml(html));
      onFetched?.(blurb || text.trim(), text, tech);
      setStatus(
        blurb
          ? { kind: "ok", msg: "Fetched — review and edit the description below, then save." }
          : {
              kind: "warn",
              msg: "Opened the doc but couldn't auto-find a “Project Description” section. The full text was pulled in — trim it down below.",
            }
      );
    } catch (e) {
      setStatus({
        kind: "err",
        msg: e instanceof Error ? e.message : "Something went wrong fetching the doc.",
      });
    }
  }, [url, clientId, onFetched, fillMode]);

  if (!clientId) {
    return (
      <div style={{ fontSize: 12.5, color: "#9a9a9a", marginBottom: 10 }}>
        Auto-fetch from a doc URL is unavailable — set{" "}
        <code style={{ fontFamily: "var(--mono)" }}>NEXT_PUBLIC_GOOGLE_CLIENT_ID</code>.
      </div>
    );
  }

  const statusColor =
    status.kind === "err"
      ? "#b3261e"
      : status.kind === "warn"
        ? "#a86700"
        : status.kind === "ok"
          ? `color-mix(in oklab, ${accent} 72%, #000)`
          : "#9a9a9a";

  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "stretch" }}>
        <input
          className="fld"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            onUrlChange?.(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              fetchDoc();
            }
          }}
          placeholder="Paste the Project Description doc URL to auto-fill…"
          style={{ flex: 1 }}
        />
        <button
          type="button"
          onClick={fetchDoc}
          disabled={status.kind === "loading" || !url.trim()}
          style={{
            whiteSpace: "nowrap",
            padding: "0 16px",
            border: "none",
            borderRadius: 7,
            cursor:
              status.kind === "loading" || !url.trim() ? "not-allowed" : "pointer",
            background:
              status.kind === "loading" || !url.trim()
                ? "#cfcfcf"
                : `color-mix(in oklab, ${accent} 88%, #000)`,
            color: "#fff",
            fontFamily: "var(--mono)",
            fontSize: 12.5,
            fontWeight: 600,
          }}
        >
          {status.kind === "loading" ? "Fetching…" : fillMode ? "Fill from PD" : "Fetch blurb"}
        </button>
      </div>
      {status.kind !== "idle" && status.kind !== "loading" && (
        <div style={{ fontSize: 12.5, color: statusColor, marginTop: 7 }}>
          {status.kind === "ok" ? "✓ " : status.kind === "warn" ? "⚠ " : "✕ "}
          {status.msg}
        </div>
      )}
      {fill && pd && <PdSuggestions pd={pd} fill={fill} accent={accent} />}
    </div>
  );
}

const show = (v: string | string[]) =>
  (Array.isArray(v) ? v.join(", ") : v).trim() || "(empty)";

function PdSuggestions({
  pd,
  fill,
  accent,
}: {
  pd: PdFillValues;
  fill: NonNullable<Parameters<typeof PdBlurbFetch>[0]["fill"]>;
  accent: string;
}) {
  const list = pdFillSuggestions(fill.current, pd);
  if (!list.length)
    return (
      <div style={{ fontSize: 12.5, color: "#a86700", marginTop: 7 }}>
        ⚠ Opened the doc but found no description, tech stack or GitHub repo to suggest.
      </div>
    );
  const box: React.CSSProperties = {
    fontSize: 12.5,
    lineHeight: 1.45,
    whiteSpace: "pre-line",
    maxHeight: 120,
    overflow: "auto",
    padding: "6px 8px",
    borderRadius: 6,
    background: "#fff",
    border: "1px solid var(--line, #e4e4e4)",
  };
  return (
    <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
      {list.map((s) => (
        <div key={s.field} style={{ borderLeft: `2px solid ${s.held.length ? "#a86700" : accent}`, paddingLeft: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 5 }}>
            <span style={{ fontFamily: "var(--mono)", fontSize: 10.5, letterSpacing: ".1em", textTransform: "uppercase", color: "var(--ink-4)" }}>
              {s.label}
            </span>
            {s.same ? (
              <span style={{ fontSize: 12, color: "#9a9a9a" }}>✓ Already matches</span>
            ) : s.held.length ? null : (
              <button
                type="button"
                onClick={() => fill.onUse(s.field, s.value)}
                style={{
                  padding: "3px 10px",
                  border: "none",
                  borderRadius: 6,
                  cursor: "pointer",
                  background: `color-mix(in oklab, ${accent} 88%, #000)`,
                  color: "#fff",
                  fontFamily: "var(--mono)",
                  fontSize: 11.5,
                  fontWeight: 600,
                }}
              >
                Use this
              </button>
            )}
          </div>
          {!s.same && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <div>
                <div style={{ fontSize: 11, color: "#9a9a9a", marginBottom: 3 }}>Current</div>
                <div style={{ ...box, color: "#9a9a9a" }}>{show(s.current)}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: "#9a9a9a", marginBottom: 3 }}>From PD</div>
                <div style={box}>{show(s.value)}</div>
              </div>
            </div>
          )}
          {s.held.length > 0 && (
            <div style={{ fontSize: 12.5, color: "#a86700", marginTop: 5 }}>
              ⚠ Not offered — fix the PD first: {s.held.join(" ")}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
