// CSV parsing and header mapping for the admin CSV import. Pure, so it is tested
// (csv.test.ts) — the header map is the contract between the PM tracker export and
// lib/import.ts, and it silently drifted from both once already.
import type { IncomingRow } from "../../../lib/import-match";
import { courseCode } from "../../../lib/project";

// ---------------------------------------------------------------------------
// RFC 4180 CSV parser (no npm packages)
// Returns string[][] — outer array = rows, inner array = fields.
// Handles: quoted fields, commas inside quotes, newlines inside quotes,
// "" as escaped quote, CRLF and LF endings, trailing newline.
// ---------------------------------------------------------------------------
export function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        // Peek: two double-quotes = escaped literal quote
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          // End of quoted field
          inQuotes = false;
          i++;
        }
      } else {
        field += ch;
        i++;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
        i++;
      } else if (ch === ",") {
        row.push(field);
        field = "";
        i++;
      } else if (ch === "\r" || ch === "\n") {
        // Handle CRLF as single line ending
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(field);
        field = "";
        rows.push(row);
        row = [];
        i++;
      } else {
        field += ch;
        i++;
      }
    }
  }

  // Push the last field and row (no trailing newline case)
  row.push(field);
  // Don't push an empty trailing row
  if (row.some((f) => f.trim() !== "")) {
    rows.push(row);
  }

  return rows;
}

// ---------------------------------------------------------------------------
// Column header → IncomingRow field (case-insensitive, whitespace collapsed).
//
// The keys MUST be IncomingRow fields: runImport reads `github` and `gfolder`, so a
// column mapped to anything else (the old `repoUrl`, `driveUrl`, `blurb`, `prodUrl`,
// `clientType`, `discipline`) was shown as accepted and then thrown away. A column the
// importer cannot use is left out on purpose, so the page lists it as unrecognised.
//
// Synonyms mirror FIELD_SYNONYMS in scripts/pd-sync.gs, which reads the same tracker
// tabs — the tracker's own export must import here. "Project description" / "PD links"
// hold the PD Google Doc link (a smart chip), never description text.
// ---------------------------------------------------------------------------
export type FieldKey = Exclude<keyof IncomingRow, "pdText" | "techText">;

const SYNONYMS: Record<FieldKey, string[]> = {
  project: ["project", "project name", "project title", "title"],
  semester: ["semester", "term"],
  course: ["course/track", "course", "course code", "class"],
  client: [
    "organization", "organisation", "client(s) name & email", "client", "client name",
    "client email", "client (with email)", "client with email", "partner", "client / partner",
  ],
  pdUrl: ["project description", "pd links", "pd link", "pd url", "portfolio doc"],
  github: ["github", "github url", "repo", "repo url", "repository"],
  gfolder: [
    "gfolder", "google drive folder", "drive folder", "project folder", "folder",
    "drive", "drive url", "google drive",
  ],
  programLead: [
    "spark! program lead", "spark program lead", "program lead", "post bacc", "post-bacc", "postbacc",
  ],
  pm: ["pm", "project manager"],
  tpm: ["tpm", "technical project manager"],
  seniorAdvisor: ["senior spark! advisor", "senior advisor"],
  techAdvisor: ["spark! tech advisor", "tech advisor", "spark! mentor"],
  eir: ["eir", "eir or external mentor", "entrepreneur in residence"],
};

/** Preview column order. */
export const COLUMN_ORDER = Object.keys(SYNONYMS) as FieldKey[];

/** The Atlas field each column lands in, in the app's words. */
export const FIELD_LABEL: Record<FieldKey, string> = {
  project: "Title",
  semester: "Semester",
  course: "Course",
  client: "Client organisation",
  pdUrl: "Project brief (PD) link",
  github: "Repository",
  gfolder: "Drive folder",
  programLead: "Program lead",
  pm: "PM",
  tpm: "TPM",
  seniorAdvisor: "Senior advisor",
  techAdvisor: "Tech advisor",
  eir: "EIR",
};

/** What the admin chose for a column the map didn't recognise: a field, or "skip". */
export type ColumnChoice = FieldKey | "skip";

/**
 * mapHeaders plus the admin's choices for unrecognised columns. A choice naming a
 * field another column already holds is ignored, so two columns never write the
 * same field cell by cell (the earliest-synonym rule above, kept for hand mapping).
 */
export function applyChoices(
  auto: (FieldKey | null)[],
  choices: Record<number, ColumnChoice>
): (FieldKey | null)[] {
  const out = [...auto];
  for (const [i, c] of Object.entries(choices)) {
    const at = Number(i);
    if (out[at] !== null || c === "skip" || out.includes(c)) continue;
    out[at] = c;
  }
  return out;
}

export type CsvRow = Partial<Record<FieldKey, string>>;

const norm = (h: string) => h.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * Each header's field, or null when the importer cannot use it. Same rule as
 * mapColumns in pd-sync.gs: a field takes the column matching its EARLIEST synonym,
 * so a tab with both "Organization" and "Client(s) Name & Email" reads the
 * organisation, and a second column for a taken field shows as unrecognised
 * instead of overwriting the first cell by cell.
 */
export function mapHeaders(headers: string[]): (FieldKey | null)[] {
  const n = headers.map(norm);
  const out: (FieldKey | null)[] = headers.map(() => null);
  for (const [field, syns] of Object.entries(SYNONYMS) as [FieldKey, string[]][]) {
    const at = syns.map((s) => n.indexOf(s)).find((i) => i >= 0);
    if (at !== undefined) out[at] = field;
  }
  return out;
}

/** Whether rows can carry a project name: a Project column, or (as in tabs like
 *  SP DS519) a PD-link column whose chip text is the name. Without either, every
 *  row would be dropped by the server. */
export function hasProjectColumn(keys: (FieldKey | null)[]): boolean {
  return keys.includes("project") || keys.includes("pdUrl");
}

/** "D4 Constituent App: UX/SE SP'25 Project Description" → "D4 Constituent App"
 *  (extractNameFromChip in pd-sync.gs). */
function nameFromChip(text: string): string {
  const colon = text.indexOf(":");
  return /project description/i.test(text) && colon > 0 ? text.slice(0, colon).trim() : text;
}

const isUrl = (v: string) => /^https?:\/\//i.test(v);

export function parseRows(raw: string[][], keys?: (FieldKey | null)[]): CsvRow[] {
  return parseLines(raw, keys).map((l) => l.row);
}

/** parseRows, keeping each row's line in the file (the header is line 1), so a
 *  leftover row can say where it came from. `keys` overrides the header map. */
export function parseLines(raw: string[][], keys?: (FieldKey | null)[]): { row: CsvRow; line: number }[] {
  if (raw.length < 2) return [];
  const [headerRow, ...dataRows] = raw;
  const fieldKeys = keys ?? mapHeaders(headerRow);
  const nameFromPd = !fieldKeys.includes("project");

  return dataRows
    .map((row, i) => {
      const obj: CsvRow = {};
      row.forEach((cell, i) => {
        const key = fieldKeys[i];
        const v = cell.trim();
        if (!key || v === "") return;
        if (key === "pdUrl") {
          // A smart chip exports as its label, not its link. With no Project column
          // that label is the name; a label is never passed on as the PD link.
          if (isUrl(v)) obj.pdUrl = v;
          else if (nameFromPd) obj.project = nameFromChip(v);
          return;
        }
        // "DS539: DS Practicum" → "DS539", as the Apps Script sync does, so a CSV
        // import and a scheduled sync write the same run course.
        obj[key] = key === "course" ? courseCode(v) : v;
      });
      return { row: obj, line: i + 2 };
    })
    .filter((l) => Object.keys(l.row).length > 0);
}
