"use client";
// Admin-only client contacts: name, email and an optional role per row, a delete
// button per row and "+ Add a contact". Used by the project page and the
// new-project form. Never shown publicly.
import { useRef } from "react";
import type { ProjectContact } from "@/lib/types";

const xBtn: React.CSSProperties = {
  width: 36, height: 36, padding: 0, border: "1px solid var(--field)", borderRadius: 6, background: "#fff",
  color: "var(--ink)", fontSize: 16, cursor: "pointer",
};
const head: React.CSSProperties = {
  font: "500 11px var(--mono)", letterSpacing: ".08em", textTransform: "uppercase", color: "var(--ink-3)",
};

export default function ContactsEditor({
  value,
  onChange,
  disabled = false,
}: {
  value: ProjectContact[];
  onChange: (next: ProjectContact[]) => void;
  disabled?: boolean;
}) {
  const rows = value ?? [];

  // Stable React keys per row, so editing a row (which spreads a new object)
  // doesn't remount its input and drop focus on every keystroke. Not persisted.
  const keys = useRef<number[]>([]);
  const nextKey = useRef(0);
  if (keys.current.length < rows.length) {
    while (keys.current.length < rows.length) keys.current.push(nextKey.current++);
  } else if (keys.current.length > rows.length) {
    keys.current = keys.current.slice(0, rows.length);
  }

  const update = (i: number, patch: Partial<ProjectContact>) =>
    onChange(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const add = () => {
    keys.current.push(nextKey.current++);
    onChange([...rows, { name: "", email: "", role: "" }]);
  };
  const remove = (i: number) => {
    keys.current.splice(i, 1);
    onChange(rows.filter((_, idx) => idx !== i));
  };

  const grid: React.CSSProperties = {
    display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1.4fr) minmax(0,1fr) 36px", gap: "6px 8px",
    alignItems: "center", maxWidth: 760,
  };

  return (
    <div>
      {rows.length > 0 ? (
        <div style={grid}>
          <span style={head}>Name</span>
          <span style={head}>Email</span>
          <span style={head}>Role</span>
          <span />
          {rows.map((row, i) => (
            <Row key={keys.current[i]} i={i} row={row} disabled={disabled} update={update} remove={remove} />
          ))}
        </div>
      ) : (
        <p style={{ margin: 0, color: "var(--ink-3)" }}>No contacts yet.</p>
      )}
      {!disabled && <button
        type="button"
        onClick={add}
        style={{
          marginTop: 8, padding: 0, border: 0, background: "none", color: "var(--teal-deep)",
          font: "500 14px var(--body)", cursor: "pointer", minHeight: 24,
        }}
      >
        + Add a contact
      </button>}
    </div>
  );
}

function Row({ i, row, disabled, update, remove }: {
  i: number; row: ProjectContact; disabled: boolean;
  update: (i: number, p: Partial<ProjectContact>) => void; remove: (i: number) => void;
}) {
  const n = i + 1;
  return (
    <>
      <input className="fld" aria-label={`Contact ${n} name`} value={row.name} disabled={disabled}
        onChange={(e) => update(i, { name: e.target.value })} placeholder="Name" />
      <input className="fld" type="email" aria-label={`Contact ${n} email`} value={row.email} disabled={disabled}
        onChange={(e) => update(i, { email: e.target.value })} placeholder="name@organisation.org" />
      <input className="fld" aria-label={`Contact ${n} role`} value={row.role ?? ""} disabled={disabled}
        onChange={(e) => update(i, { role: e.target.value })} placeholder="e.g. Data lead" />
      <button type="button" style={xBtn} disabled={disabled} onClick={() => remove(i)}
        aria-label={`Delete ${row.name || `contact ${n}`}`}>
        ×
      </button>
    </>
  );
}
