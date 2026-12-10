"use client";
// Sticky save bar for admin edit screens: Save, the ⌘S / Ctrl+S hint, and one
// status line that stays on the page — "✓ Saved at 10:42." or the failed-save
// message (the edits are kept; the page owns them). ⌘S / Ctrl+S calls onSave.
import type { ReactNode } from "react";
import { useHotkey } from "@/components/admin/useHotkey";

const time = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function SaveBar({
  onSave,
  saving = false,
  dirty = false,
  savedAt,
  savedNote = "Nobody was emailed.",
  error,
  disabledReason,
  children,
}: {
  onSave: () => void;
  saving?: boolean;
  /** Unsaved edits exist. Shown as "Unsaved changes" when there is no newer status. */
  dirty?: boolean;
  /** Last successful save; shows "✓ Saved at HH:MM. {savedNote}" until the next edit. */
  savedAt?: Date | null;
  savedNote?: string;
  /** Why the last save failed, e.g. "the connection dropped". Kept until the next save. */
  error?: string | null;
  /** Set to block Save (e.g. "A semester card has no semester."); shown beside it. */
  disabledReason?: string | null;
  /** Right-hand extras, e.g. "Next project missing Tech: GBH: Beach Equity →". */
  children?: ReactNode;
}) {
  const blocked = !!disabledReason;
  useHotkey("mod+s", () => {
    if (!saving && !blocked) onSave();
  });

  let status: ReactNode = null;
  if (error) {
    status = (
      <span role="alert" style={{ color: "var(--red-ink)" }}>
        ✕ Not saved: {error}. Your edits are still here. Press Save to try again.
      </span>
    );
  } else if (blocked) {
    status = <span style={{ color: "var(--ink-2)" }}>{disabledReason}</span>;
  } else if (saving) {
    status = <span style={{ color: "var(--ink-2)" }}>Saving…</span>;
  } else if (dirty) {
    status = <span style={{ color: "var(--ink-2)" }}>Unsaved changes</span>;
  } else if (savedAt) {
    status = <span style={{ color: "var(--ink-2)" }}>✓ Saved at {time(savedAt)}. {savedNote}</span>;
  }

  return (
    <div
      style={{
        position: "sticky", bottom: 0, zIndex: 50, display: "flex", alignItems: "center", gap: 12,
        flexWrap: "wrap", padding: "12px 0", marginTop: 32, background: "var(--page)",
        borderTop: "1px solid var(--line)",
      }}
    >
      <button type="button" className="btn btn-primary" onClick={onSave} disabled={saving || blocked}>
        {saving ? "Saving…" : "Save"}
      </button>
      <span style={{ font: "400 12px var(--mono)", color: "var(--ink-2)" }}>⌘S / CTRL+S</span>
      {/* The status region stays mounted so changes to its text are announced; a
          failure goes in its own role=alert line instead. */}
      <span role="status" style={{ flex: error ? undefined : 1, minWidth: error ? 0 : 200 }}>{error ? null : status}</span>
      {error ? <span style={{ flex: 1, minWidth: 200 }}>{status}</span> : null}
      {children}
    </div>
  );
}
