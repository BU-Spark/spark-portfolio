// "Fill from PD" suggestions for the project editor. PURE: takes what the PD
// parsed to and what the form holds now, returns one suggestion per field the
// PD actually has a value for. The editor shows each as current → from PD with
// its own "Use this"; nothing is applied or saved here.
import { syncHolds } from "./pd-check";

export type PdFillField = "blurb" | "tech" | "techNote" | "repoUrl";

export interface PdFillValues {
  blurb: string;
  tech: string[];
  techNote: string;
  repoUrl: string;
}

export interface PdFillSuggestion<K extends PdFillField = PdFillField> {
  field: K;
  label: string;
  current: PdFillValues[K];
  value: PdFillValues[K];
  /** syncHolds reasons. Non-empty = show as a warning, offer no "Use". */
  held: string[];
  /** The form already holds this value. */
  same: boolean;
}

const GITHUB = /^https?:\/\/(?:www\.)?github\.com\/[\w.-]+\/[\w.-]+\/?$/i;
const LABELS: Record<PdFillField, string> = {
  blurb: "Description",
  tech: "Tech tags",
  techNote: "Tech note",
  repoUrl: "Repo URL",
};

const eq = (a: string | string[], b: string | string[]) =>
  Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((x, i) => x === b[i])
    : String(a).trim() === String(b).trim();

export function pdFillSuggestions(current: PdFillValues, pd: PdFillValues): PdFillSuggestion[] {
  const holds = syncHolds(pd.blurb.trim(), pd.techNote.trim());
  const has: Record<PdFillField, boolean> = {
    blurb: !!pd.blurb.trim(),
    // Tags only as parsePd/parseTechStack extracted them — no extra guessing.
    tech: pd.tech.length > 0,
    techNote: !!pd.techNote.trim(),
    repoUrl: GITHUB.test(pd.repoUrl.trim()),
  };
  const held: Record<PdFillField, string[]> = {
    blurb: holds.blurb,
    // Tags come from the same cell as the note, so a held note holds them too.
    tech: holds.tech,
    techNote: holds.tech,
    repoUrl: [],
  };
  return (Object.keys(LABELS) as PdFillField[])
    .filter((k) => has[k])
    .map((k) => ({
      field: k,
      label: LABELS[k],
      current: current[k],
      value: k === "repoUrl" ? pd.repoUrl.trim() : pd[k],
      held: held[k],
      same: eq(current[k], pd[k]),
    }));
}
