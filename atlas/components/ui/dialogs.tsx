"use client";
// Modal dialogs: ConfirmDialog (anything public, permanent, or emailing more than
// one person) and UnsavedDialog (leaving with unsaved edits). Both are
// role="alertdialog" over a dim backdrop; Esc cancels, focus moves to the primary
// button on open, Tab stays inside, and focus returns to where it was on close.
import { useEffect, useId, useRef, type ReactNode } from "react";

/**
 * Put focus back on `to` (the control that opened a menu or confirmation) when it
 * has fallen to <body> because the element holding it unmounted. Leaves it alone
 * when the user has already moved it somewhere real.
 */
export function returnFocus(to: { focus(): void } | null | undefined, doc: Pick<Document, "activeElement" | "body"> = document) {
  if (!doc.activeElement || doc.activeElement === doc.body) to?.focus();
}

function DialogShell({
  open,
  title,
  children,
  onCancel,
}: {
  open: boolean;
  title: ReactNode;
  children: ReactNode;
  onCancel: () => void;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;

  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    // The first button is always the primary action.
    panel.current?.querySelector<HTMLElement>("button:not([disabled])")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); cancelRef.current(); return; }
      if (e.key !== "Tab" || !panel.current) return;
      const f = [...panel.current.querySelectorAll<HTMLElement>(
        "button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled])"
      )];
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div
      onClick={onCancel}
      style={{
        position: "fixed", inset: 0, zIndex: 1000, display: "grid", placeItems: "center",
        padding: 24, background: "rgba(16,32,29,.45)",
      }}
    >
      <div
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={id}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%", maxWidth: 520, boxSizing: "border-box", background: "#fff",
          border: "1px solid var(--ink)", borderRadius: 10, padding: 28,
          boxShadow: "var(--shadow-dialog)", color: "var(--ink)", font: "400 14px/1.45 var(--body)",
        }}
      >
        <h2 id={id} style={{ margin: "0 0 8px", font: "600 18px var(--display)" }}>{title}</h2>
        {children}
      </div>
    </div>
  );
}

const bodyStyle = { margin: "0 0 16px", color: "var(--ink-2)" } as const;
const actionsStyle = { display: "flex", gap: 8, flexWrap: "wrap" } as const;

/**
 * Confirmation dialog. The title states the action and its size ("Send to all not
 * started? 3 emails will go out."); the body says who is affected and what can't be
 * undone; the primary button repeats the verb and number ("Send 3 emails"); Cancel
 * is always second. Props match the old components/admin/ConfirmModal, which now
 * re-exports this.
 */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
  busy = false,
  error,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: ReactNode;
  body?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red primary button: for "Delete (permanent)" and other irreversible actions. */
  danger?: boolean;
  /** Disables both buttons while the action runs. */
  busy?: boolean;
  /** Shown in red under the body (role=alert) when the action failed; keep the dialog open. */
  error?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <DialogShell open={open} title={title} onCancel={busy ? () => {} : onCancel}>
      {body != null && <div style={bodyStyle}>{body}</div>}
      {error != null && (
        <p role="alert" style={{ margin: "0 0 16px", color: "var(--red-ink)" }}>{error}</p>
      )}
      <div style={actionsStyle}>
        <button type="button" className={`btn ${danger ? "btn-danger" : "btn-primary"}`} disabled={busy} onClick={onConfirm}>
          {confirmLabel}
        </button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={onCancel}>
          {cancelLabel}
        </button>
      </div>
    </DialogShell>
  );
}

/** "You changed Public summary and Repository on City of Boston: Bus Equity." */
export function changedSentence(changed: readonly string[], subject?: string): string {
  const list =
    changed.length <= 1 ? changed.join("")
      : `${changed.slice(0, -1).join(", ")} and ${changed[changed.length - 1]}`;
  if (!list) return subject ? `You have unsaved changes on ${subject}.` : "You have unsaved changes.";
  return `You changed ${list}${subject ? ` on ${subject}` : ""}.`;
}

/**
 * Leave without saving? Save and leave / Leave without saving / Keep editing.
 * Usually driven by useUnsavedGuard (components/admin/useUnsavedGuard), which
 * opens it when a link is clicked with unsaved edits.
 */
export function UnsavedDialog({
  open,
  changed = [],
  subject,
  saving = false,
  error,
  onSave,
  onDiscard,
  onKeepEditing,
}: {
  open: boolean;
  /** Field labels that changed, for the sentence. */
  changed?: readonly string[];
  /** The thing being edited, e.g. the project title. */
  subject?: string;
  saving?: boolean;
  /** Save failed: say so and keep the dialog (and the edits). */
  error?: ReactNode;
  onSave: () => void;
  onDiscard: () => void;
  onKeepEditing: () => void;
}) {
  return (
    <DialogShell open={open} title="Leave without saving?" onCancel={saving ? () => {} : onKeepEditing}>
      <p style={bodyStyle}>{changedSentence(changed, subject)}</p>
      {error != null && (
        <p role="alert" style={{ margin: "0 0 16px", color: "var(--red-ink)" }}>{error}</p>
      )}
      <div style={actionsStyle}>
        <button type="button" className="btn btn-primary" disabled={saving} onClick={onSave}>
          {saving ? "Saving…" : "Save and leave"}
        </button>
        <button type="button" className="btn btn-secondary" disabled={saving} onClick={onDiscard}>
          Leave without saving
        </button>
        <button type="button" className="btn btn-secondary" disabled={saving} onClick={onKeepEditing}>
          Keep editing
        </button>
      </div>
    </DialogShell>
  );
}
