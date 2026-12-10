// Small pieces shared by the Add projects steps (add.html / add-variants.html).
import type { CSSProperties, ReactNode } from "react";
import { monoLabel } from "@/components/ui";

export const card: CSSProperties = {
  background: "#fff", border: "1px solid var(--line)", borderRadius: 8,
};
export const mono13: CSSProperties = { font: "400 13px var(--mono)" };
export const help: CSSProperties = { color: "var(--ink-2)", fontSize: 13 };
export const alertLine: CSSProperties = {
  margin: "12px 0 0", padding: "10px 14px", borderRadius: 6, background: "var(--red-fill)", color: "var(--red-ink)",
};
export const note: CSSProperties = { margin: 0, padding: "10px 14px", background: "var(--line-soft)", borderRadius: 6 };
export const tableHead: CSSProperties = { ...monoLabel, padding: "10px 16px", borderBottom: "1px solid var(--line)" };
// Change / Project / Field / Now / Will be. One grid for the table, subgrid rows (as
// closeout/parts.tsx), so the tag and field columns are only as wide as their cells.
// The minimums keep Now and Will be readable; below them the table scrolls sideways.
export const changeTable: CSSProperties = {
  overflowX: "auto", display: "grid",
  gridTemplateColumns: "auto minmax(220px,1.3fr) fit-content(140px) minmax(120px,1fr) minmax(120px,1fr)",
};
export const subRow: CSSProperties = { display: "grid", gridTemplateColumns: "subgrid", gridColumn: "1 / -1", gap: 12 };

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One numbered step: big teal number, heading, optional line under it. */
export function Step({
  n, title, sub, first, id, children,
}: { n: number; title: ReactNode; sub?: ReactNode; first?: boolean; id?: string; children: ReactNode }) {
  return (
    <section
      id={id}
      aria-labelledby={`step-${n}`}
      style={{
        display: "grid", gridTemplateColumns: "56px minmax(0,1fr)", gap: 8, padding: "28px 0",
        borderTop: first ? "2px solid var(--ink)" : "1px solid var(--line)", scrollMarginTop: 16,
      }}
    >
      <span aria-hidden="true" style={{ font: "500 28px var(--display)", color: "var(--teal-deep)" }}>{n}</span>
      <div style={{ minWidth: 0 }}>
        <h2 id={`step-${n}`} style={{ margin: sub ? "4px 0 4px" : "4px 0 16px", font: "600 20px var(--display)" }}>
          <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)" }}>
            Step {n}:{" "}
          </span>
          {title}
        </h2>
        {sub && <p style={{ margin: "0 0 16px", color: "var(--ink-2)" }}>{sub}</p>}
        {children}
      </div>
    </section>
  );
}

/** A labelled list of names under a heading, for the preview's heads-ups. */
export function NameList({ label, names, tone = "amber" }: { label: string; names: string[]; tone?: "amber" | "neutral" }) {
  if (!names.length) return null;
  return (
    <div
      style={{
        padding: "10px 14px", borderRadius: 6,
        background: tone === "amber" ? "var(--amber-fill)" : "var(--line-soft)",
        color: tone === "amber" ? "var(--amber-ink)" : "var(--ink)",
      }}
    >
      <div style={{ fontWeight: 600 }}>{label}</div>
      <div style={{ ...mono13, marginTop: 4, overflowWrap: "anywhere" }}>{names.join(", ")}</div>
    </div>
  );
}
