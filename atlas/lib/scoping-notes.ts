// Parses the Scoping Engine's "Notes from Claude" text into fields for the UI.
//
// The text is written by the engine's code, not by Claude (spark-scoping-engine,
// apps-script/Main.gs finishOne_), so its shape is fixed. If the engine rewords a
// line, the field it fed comes back empty and the raw text is still shown, so a
// mismatch degrades to "less tidy", never to wrong numbers. Pure: no imports.

export interface DraftNotes {
  template: string | null;
  /** Friendly model name, e.g. "Sonnet 5.5". */
  model: string | null;
  toConfirm: number | null;
  cost: number | null;
  searches: number | null;
  inputTokens: number | null;
  cachedTokens: number | null;
  outputTokens: number | null;
  /** From "Missing inputs: a; b." */
  missing: string[];
  /** Length-limit / long-research warnings and any line we didn't recognise. */
  warnings: string[];
}

const num = (s: string | undefined) => (s == null ? null : Number(s.replace(/,/g, "")));

export function modelName(id: string): string {
  const m = id.match(/claude-(opus|sonnet|haiku|fable)-(\d+)-(\d+)/i);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}.${m[3]}` : id;
}

export function parseDraftNotes(text: string): DraftNotes {
  const out: DraftNotes = {
    template: null, model: null, toConfirm: null, cost: null, searches: null,
    inputTokens: null, cachedTokens: null, outputTokens: null, missing: [], warnings: [],
  };
  for (const raw of (text || "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^Draft created .* from the (\w+) template, written by ([\w.-]+)\.?$/))) {
      out.template = m[1].toUpperCase();
      out.model = modelName(m[2]);
    } else if ((m = line.match(/^(\d+) item\(s\) marked \[To confirm\]/))) {
      out.toConfirm = Number(m[1]);
    } else if ((m = line.match(/^(?:Cost about \$([\d.]+)|Usage): ([\d,]+) input tokens \(([\d,]+) from cache\), ([\d,]+) output tokens, (\d+) web search/))) {
      out.cost = m[1] != null ? Number(m[1]) : null;
      out.inputTokens = num(m[2]);
      out.cachedTokens = num(m[3]);
      out.outputTokens = num(m[4]);
      out.searches = Number(m[5]);
    } else if ((m = line.match(/^Missing inputs: (.*?)\.?$/))) {
      out.missing = m[1].split(";").map((s) => s.trim()).filter(Boolean);
    } else {
      out.warnings.push(line);
    }
  }
  return out;
}

/** True when the text looked like a finished draft's notes. */
export function hasDraftFields(n: DraftNotes): boolean {
  return n.toConfirm != null || n.cost != null || n.template != null;
}
