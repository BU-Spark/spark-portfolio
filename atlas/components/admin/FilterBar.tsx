"use client";
// A disclosure for filters: a secondary button ("More filters · 2", or "Filters" by
// default) that opens a white card holding `children`. The wrapper is
// display:contents, so inside a CSS grid the button takes one cell and the card
// spans the full row underneath (the Projects list puts it at the end of its
// filter row); anywhere else they simply stack.
import { useEffect, useId, useState, type ReactNode } from "react";

export default function FilterBar({
  activeCount = 0,
  defaultOpen = false,
  label = "Filters",
  children,
}: {
  activeCount?: number;
  defaultOpen?: boolean;
  /** Button text before the count. */
  label?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();

  // `defaultOpen` can arrive late — a page restoring saved filters starts with a
  // count of 0 and only knows it should be open a render later. Force-open only:
  // never auto-collapse, or manually closing the bar would fight the caller.
  useEffect(() => {
    if (defaultOpen) setOpen(true);
  }, [defaultOpen]);

  return (
    <div style={{ display: "contents" }}>
      <button
        type="button"
        className="btn btn-secondary"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        style={open ? { borderColor: "var(--ink)" } : undefined}
      >
        {label}
        {activeCount > 0 && ` · ${activeCount}`}
      </button>
      <div
        id={id}
        hidden={!open}
        style={{
          gridColumn: "1 / -1", background: "#fff", border: "1px solid var(--line)",
          borderRadius: 8, padding: 16, marginBottom: 8,
        }}
      >
        {children}
      </div>
    </div>
  );
}
