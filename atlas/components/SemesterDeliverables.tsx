// Per-semester final presentation / final report, one compact row per semester,
// newest first. Shared by the public project page and the admin Overview. Renders
// ONLY term, public course label and the two links — never anything admin-only,
// even when handed an admin-projection run. Server component.
import { courseLabel } from "@/lib/data";
import { deliverableRuns } from "@/lib/runs";
import type { Run } from "@/lib/types";

export interface DeliverablesPalette {
  ink: string;
  muted: string;
  line: string;
  bg: string;
}

export default function SemesterDeliverables({ runs, palette: c }: { runs: Run[]; palette: DeliverablesPalette }) {
  const rows = deliverableRuns(runs);
  if (!rows.length) return null;
  const link: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    padding: "7px 13px",
    border: `1px solid ${c.ink}`,
    borderRadius: 4,
    color: c.ink,
    textDecoration: "none",
    fontFamily: "var(--display)",
    fontSize: 13.5,
    fontWeight: 600,
    whiteSpace: "nowrap",
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 12 }}>
      {rows.map((r, i) => (
        <div
          key={`${r.term}-${r.course}-${i}`}
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "10px 16px",
            padding: "12px 14px",
            border: `1px solid ${c.line}`,
            borderRadius: 6,
            background: c.bg,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: "var(--mono)", fontSize: 12, color: c.ink }}>{r.term || "Semester"}</div>
            {r.course && (
              <div style={{ fontSize: 14, color: c.muted, marginTop: 2, overflowWrap: "anywhere" }}>
                {courseLabel(r.course)}
              </div>
            )}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {r.presentationUrl && (
              <a href={r.presentationUrl} target="_blank" rel="noopener noreferrer" style={link}>
                Final presentation →
              </a>
            )}
            {r.reportUrl && (
              <a href={r.reportUrl} target="_blank" rel="noopener noreferrer" style={link}>
                Final report →
              </a>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
