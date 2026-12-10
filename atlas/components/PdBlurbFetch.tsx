"use client";
// Admin-only "fill from the project brief (PD)" controls. Two shapes:
//   default export  — URL box + button, hands the summary to onFetched (new-project form)
//   usePdBriefFill  — the project page's "Fill from project brief" button and the
//                     fetched-text panels (Use this text / Discard); nothing changes
//                     until the admin picks a suggestion, nothing saves until Save.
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
import { useCallback, useState, type ReactNode } from "react";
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

/** Read the doc as the signed-in admin and parse what a project page can use. */
async function readBrief(clientId: string, id: string): Promise<PdFillValues> {
  // One token, both exports at once: HTML for the red-note-aware summary, plain
  // text for parsePd (what the PD importer is tuned on).
  const [html, text] = await Promise.all([
    exportDoc(clientId, id, "text/html"),
    exportDoc(clientId, id, "text/plain"),
  ]);
  const f = parsePd(text);
  // No full-text fallback: only suggest a summary the brief actually has.
  const blurb =
    extractPdBlurb(htmlToBlurbText(html, true)) ||
    extractPdBlurb(htmlToBlurbText(html, false)) ||
    f.blurb;
  return { blurb, tech: f.tech, techNote: f.techNote, repoUrl: f.repoUrl };
}

export default function PdBlurbFetch({
  onFetched,
  initialUrl = "",
  onUrlChange,
}: {
  // Called with the extracted summary (may be "" if no heading found), the full
  // doc text, and the parsed Tech Stack cell — so the parent can fill the
  // textarea + tech tags for the admin to confirm.
  onFetched?: (blurb: string, fullText: string, tech?: TechParse) => void;
  // Seed the input with the project's stored PD doc link (so the admin can
  // re-pull in one click), and lift any edits back so the link is saved.
  initialUrl?: string;
  onUrlChange?: (url: string) => void;
  /** @deprecated colours come from the design tokens now. */
  accent?: string;
}) {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  const [url, setUrl] = useState(initialUrl);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const fetchDoc = useCallback(async () => {
    const id = docIdFromUrl(url);
    if (!id) {
      setStatus({
        kind: "err",
        msg: "That doesn't look like a Google Doc link. Paste the full docs.google.com/document/d/… link.",
      });
      return;
    }
    setStatus({ kind: "loading" });
    try {
      // Export as HTML (not text/plain) so we can SEE color and drop red
      // editorial notes. Same drive.readonly consent.
      const html = await exportDoc(clientId as string, id, "text/html");
      // Try with majority-red paragraphs dropped (editorial notes) first; if that
      // yields nothing (the doc colored its own heading red), fall back to the
      // un-stripped text so we're never worse than before.
      const stripped = htmlToBlurbText(html, true);
      const full = htmlToBlurbText(html, false);
      let blurb = extractPdBlurb(stripped);
      if (!blurb) blurb = extractPdBlurb(full);
      const text = stripped || full;
      const tech = parseTechStack(techCellFromHtml(html));
      onFetched?.(blurb || text.trim(), text, tech);
      setStatus(
        blurb
          ? { kind: "ok", msg: "Filled in. Check the public summary below, then save." }
          : {
              kind: "warn",
              msg: "Opened the brief but couldn't find a “Project Description” section. The full text was pulled in: trim it below.",
            }
      );
    } catch (e) {
      setStatus({
        kind: "err",
        msg: e instanceof Error ? e.message : "Something went wrong reading the brief.",
      });
    }
  }, [url, clientId, onFetched]);

  if (!clientId) {
    return (
      <div style={{ fontSize: 13, color: "var(--ink-3)", marginBottom: 10 }}>
        Filling from the project brief isn&rsquo;t set up on this server.
      </div>
    );
  }

  const statusColor =
    status.kind === "err" ? "var(--red-ink)" : status.kind === "warn" ? "var(--amber-ink)" : "var(--teal-deep)";

  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "stretch" }}>
        <input
          className="fld"
          aria-label="Project brief (PD) link"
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
          placeholder="Paste the project brief (PD) link to fill the summary…"
          style={{ flex: 1 }}
        />
        <button
          type="button"
          className="btn btn-secondary"
          onClick={fetchDoc}
          disabled={status.kind === "loading" || !url.trim()}
        >
          {status.kind === "loading" ? "Reading…" : "Fill from project brief"}
        </button>
      </div>
      {status.kind !== "idle" && status.kind !== "loading" && (
        <div role={status.kind === "err" ? "alert" : "status"} style={{ fontSize: 13, color: statusColor, marginTop: 7 }}>
          {status.kind === "ok" ? "✓ " : status.kind === "warn" ? "Heads-up: " : "✕ "}
          {status.msg}
        </div>
      )}
    </div>
  );
}

// The project page's words for each suggestion (lib/pd-fill keeps the importer's).
const FIELD_LABEL: Record<PdFillField, string> = {
  blurb: "Public summary",
  tech: "Tech",
  techNote: "Tech note",
  repoUrl: "Repository",
};

const show = (v: string | string[]) => (Array.isArray(v) ? v.join(", ") : v).trim();

/**
 * "Fill from project brief" for the project page. Returns the button (for the
 * Public summary label row) and the panel of fetched suggestions (for under the
 * field): each shows the brief's text with Use this text / Discard. Nothing is
 * written until onUse, and nothing is saved until the page saves.
 */
export function usePdBriefFill({
  url,
  current,
  onUse,
  disabled,
}: {
  url: string;
  current: PdFillValues;
  onUse: <K extends PdFillField>(field: K, value: PdFillValues[K]) => void;
  disabled?: boolean;
}): { button: ReactNode; panel: ReactNode } {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [pd, setPd] = useState<PdFillValues | null>(null);
  const [dropped, setDropped] = useState<PdFillField[]>([]);
  const id = docIdFromUrl(url);
  const why = !clientId
    ? "Filling from the project brief isn't set up on this server."
    : !url.trim()
      ? "Add the project brief (PD) link under Links first."
      : !id
        ? "The project brief (PD) link isn't a Google Doc link."
        : null;

  const run = async () => {
    if (!id || !clientId) return;
    setStatus({ kind: "loading" });
    setPd(null);
    setDropped([]);
    try {
      setPd(await readBrief(clientId, id));
      setStatus({ kind: "idle" });
    } catch (e) {
      setStatus({ kind: "err", msg: e instanceof Error ? e.message : "Couldn't read the project brief. Try again." });
    }
  };

  const button = (
    <button
      type="button"
      className="btn btn-secondary"
      disabled={disabled || !!why || status.kind === "loading"}
      title={why ?? undefined}
      onClick={run}
    >
      {status.kind === "loading" ? "Reading the brief…" : "Fill from project brief"}
    </button>
  );

  const list = pd ? pdFillSuggestions(current, pd).filter((s) => !s.same && !dropped.includes(s.field)) : [];
  let panel: ReactNode = null;
  if (status.kind === "err") {
    panel = <p role="alert" style={{ margin: 0, color: "var(--red-ink)" }}>✕ {status.msg}</p>;
  } else if (why && !disabled) {
    panel = <span style={{ fontSize: 13, color: "var(--ink-3)" }}>{why}</span>;
  } else if (pd && list.length === 0) {
    panel = (
      <p role="status" style={{ margin: 0, color: "var(--ink-2)" }}>
        {dropped.length ? "Done with the project brief." : "The project brief has nothing new for this page."}
      </p>
    );
  } else if (pd) {
    panel = (
      <div role="status" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {list.map((s) => (
          <div
            key={s.field}
            style={{
              padding: "12px 14px",
              border: `1px dashed ${s.held.length ? "var(--amber-ink)" : "var(--teal-deep)"}`,
              borderRadius: 6,
              background: "#fff",
              display: "grid",
              gridTemplateColumns: "minmax(0,1fr) auto",
              gap: 16,
              alignItems: "center",
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  font: "500 11px var(--mono)", letterSpacing: ".08em", textTransform: "uppercase",
                  color: "var(--ink-3)", marginBottom: 4,
                }}
              >
                {FIELD_LABEL[s.field]} from the project brief (PD) · not saved yet
              </div>
              <span style={{ color: "var(--ink-2)", whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{show(s.value)}</span>
              {s.held.length > 0 && (
                <div style={{ marginTop: 6, fontSize: 13, color: "var(--amber-ink)" }}>
                  Heads-up: not offered until the brief is fixed. {s.held.join(" ")}
                </div>
              )}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              {s.held.length === 0 && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    onUse(s.field, s.value);
                    setDropped((d) => [...d, s.field]);
                  }}
                >
                  {s.field === "blurb" ? "Use this text" : "Use this"}
                </button>
              )}
              <button type="button" className="btn btn-secondary" onClick={() => setDropped((d) => [...d, s.field])}>
                Discard
              </button>
            </div>
          </div>
        ))}
      </div>
    );
  }
  return { button, panel };
}
