"use client";
// Search picker: a combobox with a listbox (ARIA 1.2 pattern). ↑ ↓ move, Enter
// chooses, Esc closes. Filters `options` itself by default; pass filter={false}
// and drive `options` from onQueryChange for a server search.
import { useId, useMemo, useState } from "react";

export interface PickerOption {
  id: string;
  label: string;
  /** Muted text after the label, e.g. "· FA 25 · SP 26". */
  meta?: string;
}

export function SearchPicker({
  label,
  options,
  onSelect,
  placeholder,
  initialQuery = "",
  filter = true,
  onQueryChange,
  loading = false,
  limit = 8,
  id,
}: {
  label: string;
  options: readonly PickerOption[];
  onSelect: (o: PickerOption) => void;
  placeholder?: string;
  initialQuery?: string;
  /** false: show `options` as given (the caller filters, e.g. via onQueryChange). */
  filter?: boolean;
  onQueryChange?: (q: string) => void;
  loading?: boolean;
  /** Most options shown at once. */
  limit?: number;
  id?: string;
}) {
  const auto = useId();
  const inputId = id ?? `${auto}-in`;
  const listId = `${auto}-list`;
  const [q, setQ] = useState(initialQuery);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    const list = filter && n
      ? options.filter((o) => `${o.label} ${o.meta ?? ""}`.toLowerCase().includes(n))
      : options;
    return list.slice(0, limit);
  }, [options, q, filter, limit]);

  const choose = (o: PickerOption) => {
    setQ(o.label);
    setOpen(false);
    onSelect(o);
  };
  const expanded = open && (shown.length > 0 || q.trim() !== "" || loading);
  const optId = (i: number) => `${auto}-opt-${i}`;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, maxWidth: 380, position: "relative" }}>
      <label htmlFor={inputId} style={{ fontWeight: 500 }}>{label}</label>
      <input
        id={inputId}
        className="fld"
        role="combobox"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={expanded && shown[active] ? optId(active) : undefined}
        autoComplete="off"
        value={q}
        placeholder={placeholder}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
          setOpen(true);
          onQueryChange?.(e.target.value);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(i + 1, Math.max(shown.length - 1, 0)));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter") {
            if (expanded && shown[active]) {
              e.preventDefault();
              choose(shown[active]);
            }
          } else if (e.key === "Escape") {
            if (expanded) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
          }
        }}
      />
      {expanded && (
        <div
          style={{
            position: "absolute", top: "100%", left: 0, right: 0, marginTop: 4, zIndex: 20,
            background: "#fff", border: "1px solid var(--field)", borderRadius: 8, overflow: "hidden",
          }}
        >
          <div id={listId} role="listbox" aria-label={label}>
            {shown.map((o, i) => (
              <div
                key={o.id}
                id={optId(i)}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(o)}
                style={{ padding: "8px 12px", cursor: "pointer", background: i === active ? "var(--teal-tint)" : "#fff" }}
              >
                <span style={{ fontWeight: i === active ? 600 : 400 }}>{o.label}</span>
                {o.meta && <span style={{ color: "var(--ink-3)" }}> {o.meta}</span>}
              </div>
            ))}
          </div>
          {shown.length === 0 && (
            <div role="status" style={{ padding: "8px 12px", color: "var(--ink-2)" }}>
              {loading ? "Searching…" : "No matches."}
            </div>
          )}
          <div style={{ padding: "8px 12px", borderTop: "1px solid var(--line-soft)", fontSize: 13, color: "var(--ink-3)" }}>
            ↑ ↓ to move, Enter to choose, Esc to close
          </div>
        </div>
      )}
    </div>
  );
}
