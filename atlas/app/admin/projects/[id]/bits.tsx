"use client";
// Layout pieces for the project page: section rows, labelled fields, chip lists,
// and the page's responsive rules (inline styles can't hold media queries, so they
// live in one scoped <style>, every class prefixed pp-).
import { useState, type CSSProperties, type ReactNode } from "react";

export const PAGE_CSS = `
.pp-sec{display:grid;grid-template-columns:200px minmax(0,1fr);gap:32px;padding:32px 0;border-top:1px solid var(--line);scroll-margin-top:24px}
.pp-sec.pp-first{border-top:2px solid var(--ink);margin-top:24px}
.pp-g2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 20px}
.pp-g3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px 16px}
.pp-span{grid-column:1/-1}
.pp-head{display:grid;grid-template-columns:1.3fr 1fr 1fr;background:#fff;border:1px solid var(--line);border-radius:8px}
.pp-cell{padding:18px 20px;display:flex;flex-direction:column;gap:10px;min-width:0}
.pp-cell+.pp-cell{border-left:1px solid var(--line)}
.pp-confirm{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:28px}
.pp-shots{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.pp-people{display:grid;grid-template-columns:1fr 1fr 1fr 1.3fr 36px;gap:6px 8px;align-items:center}
.pp-adv{display:grid;grid-template-columns:200px minmax(0,1fr);gap:18px 24px;padding-top:18px;align-items:start}
.pp-tab{display:none}
[id^="field-"],[id^="run-"],[id^="p-"]{scroll-margin-top:24px}
.pp-shell .fld:disabled{background:var(--line-soft);color:var(--ink-2);cursor:not-allowed}
.pp-shell fieldset:disabled button:not(.btn){opacity:.5;cursor:not-allowed}
@media (max-width:1100px){
  .pp-sec{grid-template-columns:minmax(0,1fr);gap:14px;padding:24px 0}
  .pp-head{grid-template-columns:minmax(0,1fr)}
  .pp-cell{flex-direction:row;flex-wrap:wrap;align-items:center;padding:16px 18px}
  .pp-cell>.pp-lab{flex:0 0 150px}
  .pp-cell+.pp-cell{border-left:0;border-top:1px solid var(--line)}
  .pp-g3{grid-template-columns:repeat(2,minmax(0,1fr))}
  .pp-shots{grid-template-columns:repeat(2,minmax(0,1fr))}
  .pp-confirm{grid-template-columns:minmax(0,1fr)}
  .pp-adv{grid-template-columns:minmax(0,1fr);gap:8px}
  .pp-desk{display:none!important}
  .pp-tab{display:inline}
  .pp-h1{font-size:32px!important}
  .pp-shell input.fld,.pp-shell select.fld{height:44px}
}
@media (max-width:600px){
  .pp-g2,.pp-g3,.pp-people{grid-template-columns:minmax(0,1fr)}
  .pp-colhead{display:none}
  .pp-people>button{margin-bottom:10px}
}
`;

export const h2: CSSProperties = { margin: 0, font: "600 18px var(--display)" };
export const labelText: CSSProperties = { fontWeight: 500, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" };
export const help: CSSProperties = { fontSize: 13, color: "var(--ink-3)" };
export const errText: CSSProperties = { fontSize: 13, color: "var(--red-ink)" };
export const monoUrl: CSSProperties = { font: "13px var(--mono)" };
export const col: CSSProperties = { display: "flex", flexDirection: "column", gap: 6, minWidth: 0 };
export const textBtn: CSSProperties = {
  padding: 0, border: 0, background: "none", color: "var(--teal-deep)", font: "500 14px var(--body)",
  cursor: "pointer", minHeight: 24,
};
export const xBtn: CSSProperties = {
  width: 36, height: 36, padding: 0, border: "1px solid var(--field)", borderRadius: 6, background: "#fff",
  color: "var(--ink)", fontSize: 16, cursor: "pointer",
};
export const checkbox: CSSProperties = { width: 16, height: 16, accentColor: "var(--teal-deep)", margin: 0, flex: "none" };
export const card: CSSProperties = { background: "#fff", border: "1px solid var(--line)", borderRadius: 8 };

/** One page section: heading (and aside) left, content right; stacks at tablet. */
export function Section({ id, title, aside, first, children }: {
  id?: string; title: ReactNode; aside?: ReactNode; first?: boolean; children: ReactNode;
}) {
  return (
    <section id={id} className={first ? "pp-sec pp-first" : "pp-sec"} aria-labelledby={id ? `${id}-h` : undefined}>
      <div>
        <h2 id={id ? `${id}-h` : undefined} style={h2}>{title}</h2>
        {aside}
      </div>
      <div style={{ minWidth: 0 }}>{children}</div>
    </section>
  );
}

/** Label + control + optional help/error. `anchor` is the wrapper id chips jump to. */
export function Field({ id, anchor, label, extra, hint, error, span, children }: {
  id?: string; anchor?: string; label: ReactNode; extra?: ReactNode; hint?: ReactNode; error?: ReactNode;
  span?: boolean; children: ReactNode;
}) {
  return (
    <div id={anchor} className={span ? "pp-span" : undefined} style={col}>
      {id ? (
        <label htmlFor={id} style={labelText}>{label}{extra}</label>
      ) : (
        <span style={labelText}>{label}{extra}</span>
      )}
      {children}
      {error ? <span style={errText}>{error}</span> : hint ? <span style={help}>{hint}</span> : null}
    </div>
  );
}

const chip: CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: 6, padding: "3px 9px", border: "1px solid var(--field)",
  borderRadius: 4, background: "#fff", font: "400 12px var(--mono)", color: "var(--ink)", cursor: "pointer",
};

/**
 * Chip list with "× to delete" and "+ add". With `options` the add step is a select
 * from that list (topics come from Settings); without, a text box (Enter or comma
 * adds, Esc cancels).
 */
export function Chips({ label, values, onChange, options, disabled }: {
  label: string; values: string[]; onChange: (next: string[]) => void; options?: string[]; disabled?: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const add = (v: string) => {
    const t = v.trim();
    if (t && !values.some((x) => x.toLowerCase() === t.toLowerCase())) onChange([...values, t]);
    setDraft("");
  };
  const left = options?.filter((o) => !values.includes(o)) ?? [];
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
      {values.map((v) => (
        <button key={v} type="button" style={chip} disabled={disabled} aria-label={`Delete ${v} from ${label}`}
          onClick={() => onChange(values.filter((x) => x !== v))}>
          {v} <span aria-hidden="true">×</span>
        </button>
      ))}
      {disabled ? (
        values.length === 0 ? <span style={{ color: "var(--ink-3)" }}>None</span> : null
      ) : !adding ? (
        <button type="button" disabled={disabled || (!!options && left.length === 0)}
          style={{ ...chip, borderStyle: "dashed", color: "var(--teal-deep)" }}
          aria-label={`Add to ${label}`} onClick={() => setAdding(true)}>
          + add
        </button>
      ) : options ? (
        <select autoFocus className="fld" aria-label={`Add to ${label}`} style={{ width: "auto", height: 30 }}
          defaultValue="" onBlur={() => setAdding(false)}
          onKeyDown={(e) => { if (e.key === "Escape") setAdding(false); }}
          onChange={(e) => { add(e.target.value); setAdding(false); }}>
          <option value="" disabled>Choose…</option>
          {left.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      ) : (
        <input autoFocus className="fld" aria-label={`Add to ${label}`} value={draft} style={{ width: 200, height: 30 }}
          placeholder="Type, then Enter"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => { add(draft); setAdding(false); }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(draft); }
            else if (e.key === "Escape") { setDraft(""); setAdding(false); }
          }} />
      )}
    </div>
  );
}

/** "3 days ago" / "today", from ageLabel. */
export function ago(label: string): string {
  return label === "Today" ? "today" : label ? `${label} ago` : "";
}

/** "6 DEC 2026" */
export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }).toUpperCase();
}
