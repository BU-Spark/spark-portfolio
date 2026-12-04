// Line-art motif for a project with no screenshot yet, one per discipline, so an
// empty cover reads as a deliberate placeholder rather than a broken image.
// No "use client": rendered by both the client Thumb/ProjectGallery and server
// pages. Decorative only (aria-hidden); the surrounding label carries meaning.
import type { CSSProperties, ReactNode } from "react";

// All motifs share a 64x48 box. .discipline-art (globals.css) sets
// non-scaling-stroke so the line weight is identical on a small gallery card and on the big project hero.
// `F` marks a shape filled with the discipline tint.
const F = "var(--art-tint)";

// Scatter plot with trend line (Data Science, and the base of DS4G)
const SCATTER = (
  <>
    <path d="M8 6v34h50" />
    <path d="M12 36L56 10" strokeDasharray="3 2.5" />
    {[
      [15, 31],
      [19, 34],
      [23, 27],
      [28, 29],
      [31, 22],
      [36, 24],
      [40, 17],
      [45, 19],
      [49, 12],
      [53, 15],
    ].map(([cx, cy]) => (
      <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.8" fill={F} />
    ))}
  </>
);

const ART: Record<string, ReactNode> = {
  // Code window with </> inside
  SWE: (
    <>
      <rect x="6" y="6" width="52" height="36" rx="3" fill={F} />
      <path d="M6 13h52" />
      <circle cx="11" cy="9.5" r="0.6" />
      <circle cx="14.5" cy="9.5" r="0.6" />
      <circle cx="18" cy="9.5" r="0.6" />
      <path d="M25 22l-5 5 5 5M39 22l5 5-5 5M34 20l-4 14" />
    </>
  ),
  // Three-layer node graph
  ML: (
    <>
      <path d="M12 14l20-4M12 14l20 14M12 14l20 24M12 34l20-24M12 34l20-6M12 34l20 4M32 10l20 14M32 28l20-4M32 38l20-14" />
      {[
        [12, 14],
        [12, 34],
        [32, 10],
        [32, 28],
        [32, 38],
        [52, 24],
      ].map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="3.2" fill={F} />
      ))}
    </>
  ),
  "Data Science": SCATTER,
  // The scatter plus a small heart top-left
  "Data Science for Good": (
    <>
      {SCATTER}
      <path d="M17 13.5c-1.2-1.6-4.5-1-4.5 1.6 0 2 2.5 3.6 4.5 5 2-1.4 4.5-3 4.5-5 0-2.6-3.3-3.2-4.5-1.6z" fill={F} />
    </>
  ),
  // Folded newspaper: masthead rules, image block, text columns
  "Justice Media Co-Lab": (
    <>
      <path d="M12 6h44v34a3 3 0 0 1-3 3H11a3 3 0 0 1-3-3V16h4z" fill={F} />
      <path d="M12 16v24a3 3 0 0 1-3 3M17 11h34M17 16h34" />
      <rect x="17" y="21" width="14" height="10" />
      <path d="M36 22h15M36 26h15M36 30h15M17 36h34" />
    </>
  ),
  // Bar chart with a line over it
  "Data Visualization": (
    <>
      <path d="M8 6v34h50" />
      <rect x="13" y="26" width="7" height="14" fill={F} />
      <rect x="24" y="18" width="7" height="22" fill={F} />
      <rect x="35" y="22" width="7" height="18" fill={F} />
      <rect x="46" y="12" width="7" height="28" fill={F} />
      <path d="M16.5 20l11-8 11 4 11-9" />
    </>
  ),
  // Phone mockup with a wireframe layout
  UX: (
    <>
      <rect x="18" y="1" width="28" height="46" rx="4" fill={F} />
      <path d="M29 5h6" />
      <rect x="22" y="9" width="20" height="12" rx="1" />
      <path d="M22 25h20M22 29h14M22 33h17" />
      <rect x="22" y="38" width="10" height="5" rx="1" />
    </>
  ),
  // Lightbulb with rays
  Innovation: (
    <>
      <path
        d="M26 32c0-4-6-6.5-6-13a12 12 0 0 1 24 0c0 6.5-6 9-6 13z"
        fill={F}
      />
      <path d="M26.5 36h11M28 40h8M30 28v-6l2 2 2-2v6" />
      <path d="M32 2v2.5M15 7l2 2M49 7l-2 2M10 19h3M51 19h3" />
    </>
  ),
};

// Anything else (Misc, empty, unknown): a folder.
const FALLBACK = (
  <>
    <path d="M8 12a2 2 0 0 1 2-2h13l4 4h27a2 2 0 0 1 2 2v22a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2z" fill={F} />
    <path d="M8 19h48" />
    <path d="M16 26h14M16 31h20" />
  </>
);

export default function DisciplineArt({
  discipline,
  color,
  width,
}: {
  discipline: string;
  color: string;
  /** Any CSS width, e.g. "36%" or "min(22%, 170px)". */
  width: string;
}) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 64 48"
      fill="none"
      stroke={`color-mix(in oklab, ${color} 78%, #fff)`}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={
        {
          display: "block",
          width,
          height: "auto",
          overflow: "visible",
          "--art-tint": `color-mix(in oklab, ${color} 14%, #fff)`,
        } as CSSProperties
      }
      className="discipline-art"
    >
      {/* A combined value like "UX, Software Engineering" uses its first part. */}
      {ART[discipline] ?? ART[discipline.split(",")[0].trim()] ?? FALLBACK}
    </svg>
  );
}
