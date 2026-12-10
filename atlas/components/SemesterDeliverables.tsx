// "By semester": one row per semester with its final presentation and final report,
// newest first (design: public-project.html). Shared by the public project page and
// the admin Overview. Renders ONLY term, public course label and the two links —
// never anything admin-only, even when handed an admin-projection run. Server component.
import { courseLabel } from "@/lib/data";
import { deliverableRuns } from "@/lib/runs";
import type { Run } from "@/lib/types";

export interface DeliverablesPalette {
  ink: string;
  muted: string;
  line: string;
  bg: string;
}

export default function SemesterDeliverables({
  runs,
  courseNames,
}: {
  runs: Run[];
  /** GallerySettings.courseNames (Settings → Lists → Programs). */
  courseNames?: Record<string, string>;
  // ponytail: still accepted so the admin page's existing call compiles; the
  // redesign has one look, drawn from the CSS tokens.
  palette?: DeliverablesPalette;
}) {
  const rows = deliverableRuns(runs);
  if (!rows.length) return null;
  // Two courses in one semester would read as a duplicated row; name the course then.
  const perTerm = new Map<string, number>();
  for (const r of rows) perTerm.set(r.term, (perTerm.get(r.term) ?? 0) + 1);
  const missing = { color: "var(--ink-3)" } as const;
  return (
    <div>
      {rows.map((r, i) => (
        <div
          key={`${r.term}-${r.course}-${i}`}
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 160px) minmax(0, 1fr)",
            gap: 16,
            padding: "14px 0",
            borderBottom: "1px solid var(--line)",
          }}
        >
          <strong style={{ fontWeight: 600 }}>
            {r.term || "Semester"}
            {r.course && (perTerm.get(r.term) ?? 0) > 1 && (
              <span style={{ display: "block", fontWeight: 400, fontSize: 13, color: "var(--ink-3)" }}>
                {courseLabel(r.course, courseNames)}
              </span>
            )}
          </strong>
          <span style={{ display: "flex", flexWrap: "wrap", gap: "6px 20px" }}>
            {r.presentationUrl ? (
              <a className="link" href={r.presentationUrl} target="_blank" rel="noopener noreferrer">
                Final presentation ↗
              </a>
            ) : (
              <span style={missing}>Final presentation: not yet</span>
            )}
            {r.reportUrl ? (
              <a className="link" href={r.reportUrl} target="_blank" rel="noopener noreferrer">
                Final report ↗
              </a>
            ) : (
              <span style={missing}>Final report: not yet</span>
            )}
          </span>
        </div>
      ))}
    </div>
  );
}
