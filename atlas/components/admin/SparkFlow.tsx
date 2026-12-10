// Roles over time (person page): rows are roles, columns semesters, each filled
// cell the number of projects that semester. Replaces the old streamgraph; the
// grid in words is the accessible name.
import { monoLabel } from "@/components/ui";
import { roleLabel, rolesGrid, rolesSentence, type RoleDetail } from "./rolesGrid";

const FILLS = [
  { background: "var(--teal-ink)", color: "#fff" },
  { background: "var(--teal)", color: "var(--teal-ink)" },
];
const cell = { height: 28, borderRadius: 3, background: "var(--line-soft)" } as const;

export default function RolesOverTime({ detail }: { detail: RoleDetail }) {
  const g = rolesGrid(detail);
  if (!g.rows.length) {
    return <p style={{ margin: 0, padding: "16px 0 28px", color: "var(--ink-3)" }}>No roles with a semester yet.</p>;
  }
  return (
    <div style={{ overflowX: "auto", padding: "16px 0 28px" }}>
      <div
        role="img"
        aria-label={rolesSentence(g)}
        style={{
          display: "grid", gridTemplateColumns: `120px repeat(${g.terms.length}, minmax(84px, 1fr))`,
          gap: 4, alignItems: "center",
        }}
      >
        <span />
        {g.terms.map((t) => <span key={t} style={monoLabel}>{t}</span>)}
        {g.rows.map((r, i) => (
          <Row key={r.role} role={r.role} cells={r.cells} fill={FILLS[i % 2]} />
        ))}
      </div>
    </div>
  );
}

function Row({ role, cells, fill }: { role: string; cells: number[]; fill: (typeof FILLS)[number] }) {
  return (
    <>
      <span>{roleLabel(role)}</span>
      {cells.map((n, i) => (
        <span
          key={i}
          style={n ? { ...cell, ...fill, font: "500 12px/28px var(--mono)", paddingLeft: 8 } : cell}
        >
          {n || null}
        </span>
      ))}
    </>
  );
}
