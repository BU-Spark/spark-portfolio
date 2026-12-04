// Discipline color coding — a PURE module (no "use client") so both client
// components (Gallery, via lib/shared) and server components (ProjectView) can
// call disciplineColor(). It used to live in the "use client" lib/shared.tsx,
// which broke once ProjectView became a server component ("can't call a client
// function from the server"). lib/shared re-exports these for existing importers.

// Harmonious set: fixed lightness/chroma in oklch, hue varied per discipline.
export const DISCIPLINE_COLORS: Record<string, string> = {
  UX: "oklch(0.64 0.15 25)",
  SWE: "oklch(0.62 0.14 255)",
  ML: "oklch(0.60 0.16 305)",
  "Data Visualization": "oklch(0.66 0.13 205)",
  "Data Science": "oklch(0.64 0.13 160)",
  "Data Science for Good": "oklch(0.64 0.13 135)",
  Innovation: "oklch(0.70 0.14 75)",
  "Justice Media Co-Lab": "oklch(0.62 0.15 350)",
  Misc: "oklch(0.62 0.03 260)",
};

// A combined live value like "UX, Software Engineering" takes its first part's colour.
export function disciplineColor(d: string): string {
  return DISCIPLINE_COLORS[d] || DISCIPLINE_COLORS[d.split(",")[0].trim()] || "oklch(0.6 0.03 260)";
}

// Short tag used on thumbnails
export const DISCIPLINE_ABBR: Record<string, string> = {
  UX: "UX",
  SWE: "SWE",
  ML: "ML",
  "Data Visualization": "DATAVIZ",
  "Data Science": "DATA SCI",
  "Data Science for Good": "DS4G",
  Innovation: "INNOV",
  "Justice Media Co-Lab": "JMC",
  Misc: "MISC",
};

/** Background for a project with no screenshot yet: a soft discipline tint with a
 *  faint dot grid. Replaces the old diagonal stripes, which read as a broken image. */
export function emptyCoverBackground(color: string): string {
  return [
    `radial-gradient(circle at 1px 1px, color-mix(in oklab, ${color} 26%, transparent) 1px, transparent 0) 0 0 / 18px 18px`,
    `radial-gradient(120% 110% at 85% 0%, color-mix(in oklab, ${color} 20%, #fff), transparent 62%)`,
    `linear-gradient(160deg, color-mix(in oklab, ${color} 8%, #fff), #fafbfa)`,
  ].join(", ");
}
