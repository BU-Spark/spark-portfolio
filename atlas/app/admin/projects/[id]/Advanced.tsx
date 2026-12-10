"use client";
// Advanced (collapsed): Other names, galleries, owning team (super only), pipeline
// status (read-only below super), featured, Restricted (confirmed, applied at
// once like any visibility change) and Delete (to Recently deleted, restorable for
// 30 days) with type-the-title.
import { useEffect, useId, useRef, useState } from "react";
import { ORGS } from "@/lib/authz";
import { PROJECT_STATUSES, PROJECT_STATUS_SHORT, SURFACES, type ProjectStatus } from "@/lib/data";
import { ConfirmDialog, Tag, VisibilityLabel } from "@/components/ui";
import { orgLabel } from "@/components/admin/ActorContext";
import { Chips, checkbox, help } from "./bits";

const lab: React.CSSProperties = { fontWeight: 500, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" };

export function Advanced({
  title, aliases, surfaces, ownerOrg, status, featured, restricted, isSuper, editable, lockedReason, counts, isPublic,
  set, onRestrict, onDelete,
}: {
  title: string;
  aliases: string[];
  surfaces: string[];
  ownerOrg: string;
  status: string;
  featured: boolean;
  restricted: boolean;
  isSuper: boolean;
  editable: boolean;
  /** Why Restricted can't change right now (unsaved edits). */
  lockedReason: string | null;
  counts: { semesters: number; screenshots: number; wrapUps: number };
  isPublic: boolean;
  set: (k: "aliases" | "surfaces" | "ownerOrg" | "status" | "featured", v: unknown) => void;
  onRestrict: (on: boolean) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [asking, setAsking] = useState<null | boolean>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const restrict = async () => {
    if (asking === null) return;
    setBusy(true);
    setError(null);
    try {
      await onRestrict(asking);
      setAsking(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Not changed. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <details style={{ padding: "24px 0", borderTop: "1px solid var(--line)" }}>
      <summary style={{ font: "600 18px var(--display)", cursor: "pointer" }}>
        Advanced{" "}
        <span style={{ font: "400 14px var(--body)", color: "var(--ink-3)", marginLeft: 12 }}>
          Other names, galleries, owning team, pipeline status, Restricted, Delete
        </span>
      </summary>
      <div className="pp-adv">
        <span style={lab}>Other names</span>
        <div>
          <Chips label="Other names" values={aliases} disabled={!editable} onChange={(v) => set("aliases", v)} />
          <span style={help}>Imports with any of these names match this project. Shown on the public page.</span>
        </div>

        <span style={lab}>Galleries it appears on</span>
        <div>
          <div style={{ display: "flex", gap: 20, flexWrap: "wrap" }}>
            {SURFACES.map((s) => {
              const on = surfaces.includes(s.key);
              return (
                <label key={s.key} style={{ display: "flex", gap: 6, alignItems: "center" }} title={s.hint}>
                  <input type="checkbox" style={checkbox} checked={on} disabled={!editable || (on && surfaces.length === 1)}
                    onChange={() => set("surfaces", on ? surfaces.filter((x) => x !== s.key) : [...surfaces, s.key])} />
                  {s.key === "spark" ? "Spark!" : s.key === "cds" ? "CDS" : s.label}
                </label>
              );
            })}
          </div>
          <span style={help}>At least one. This decides where it can appear, not who can see it.</span>
        </div>

        <label htmlFor="ad-team" style={lab}>Owning team <Tag tone="neutral">Super only</Tag></label>
        <div>
          <select id="ad-team" className="fld" style={{ maxWidth: 240 }} value={ownerOrg} disabled={!isSuper || !editable}
            onChange={(e) => set("ownerOrg", e.target.value)}>
            {ORGS.map((o) => <option key={o} value={o}>{orgLabel(o)}</option>)}
            {!(ORGS as readonly string[]).includes(ownerOrg) && <option value={ownerOrg}>{ownerOrg}</option>}
          </select>
          <span style={{ ...help, display: "block", marginTop: 6 }}>
            {isSuper
              ? "Which team's admins may edit it. Moving it also takes it out of the other team's project brief sync."
              : "Only a super admin can move a project to another team."}
          </span>
        </div>

        <label htmlFor="ad-status" style={lab}>Pipeline status</label>
        {isSuper && editable ? (
          <div>
            <select id="ad-status" className="fld" style={{ maxWidth: 240 }} value={status} onChange={(e) => set("status", e.target.value)}>
              {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{PROJECT_STATUS_SHORT[s]}</option>)}
            </select>
            <span style={{ ...help, display: "block", marginTop: 6 }}>Follows the wrap-up. You are overriding it as a super admin.</span>
          </div>
        ) : (
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <Tag tone="neutral">{PROJECT_STATUS_SHORT[status as ProjectStatus] ?? status}</Tag>
            <span style={help}>Read-only. Follows the wrap-up. Super admins can override.</span>
          </div>
        )}

        <span style={lab}>Featured</span>
        <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input type="checkbox" style={checkbox} checked={featured} disabled={!editable} onChange={(e) => set("featured", e.target.checked)} />
          Show first in the public gallery
        </label>

        <span style={lab}>Restricted</span>
        <div>
          <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input type="checkbox" style={checkbox} checked={restricted} disabled={!editable || !!lockedReason || busy}
              onChange={(e) => { setError(null); setAsking(e.target.checked); }} />
            Admins only, on purpose
          </label>
          <span style={help}>
            Replaces the visibility label with <VisibilityLabel value="restricted" /> and takes the project out of
            &ldquo;Missing info&rdquo;. Asks you to confirm.
          </span>
          {lockedReason && <span style={{ ...help, display: "block", marginTop: 6 }}>{lockedReason}</span>}
        </div>

        {editable && (
          <>
            <span style={lab}>Delete</span>
            <div>
              <button type="button" className="btn btn-danger" onClick={() => setDeleting(true)}>Delete…</button>
            </div>
          </>
        )}
      </div>

      <ConfirmDialog
        open={asking !== null}
        title={asking ? `Restrict ${title}?` : `Lift the restriction on ${title}?`}
        body={asking
          ? `Only admins will see it, on purpose. It comes off the public gallery and BU-visible lists, and out of Missing info. Nobody is emailed.`
          : "It goes back to Draft: still only admins, but it shows in Missing info again and can be made BU-visible. Nobody is emailed."}
        confirmLabel={asking ? "Restrict" : "Back to draft"}
        busy={busy}
        error={error}
        onConfirm={restrict}
        onCancel={() => setAsking(null)}
      />
      <DeleteDialog open={deleting} title={title} counts={counts} isPublic={isPublic} onDelete={onDelete} onCancel={() => setDeleting(false)} />
    </details>
  );
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Type-the-title confirmation; the button stays off until the title matches. */
function DeleteDialog({ open, title, counts, isPublic, onDelete, onCancel }: {
  open: boolean; title: string; counts: { semesters: number; screenshots: number; wrapUps: number }; isPublic: boolean;
  onDelete: () => Promise<void>; onCancel: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const headId = useId();
  const inputId = useId();
  const cancel = useRef(onCancel);
  cancel.current = onCancel;

  useEffect(() => {
    if (!open) return;
    setTyped("");
    setError(null);
    const before = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") cancel.current(); };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  const ok = typed.trim() === title.trim();
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await onDelete();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Not deleted. Try again.");
      setBusy(false);
    }
  };
  return (
    <div onClick={busy ? undefined : onCancel}
      style={{ position: "fixed", inset: 0, zIndex: 1000, display: "grid", placeItems: "center", padding: 24, background: "rgba(16,32,29,.45)" }}>
      <div role="alertdialog" aria-modal="true" aria-labelledby={headId} onClick={(e) => e.stopPropagation()}
        style={{ width: "100%", maxWidth: 520, boxSizing: "border-box", background: "#fff", border: "1px solid var(--ink)", borderRadius: 10, padding: 28, boxShadow: "var(--shadow-dialog)" }}>
        <h2 id={headId} style={{ margin: "0 0 8px", font: "600 18px var(--display)" }}>Delete {title}?</h2>
        <p style={{ margin: "0 0 12px", color: "var(--ink-2)" }}>
          {plural(counts.semesters, "semester")}, {plural(counts.screenshots, "screenshot")} and{" "}
          {plural(counts.wrapUps, "wrap-up")} go with it.{isPublic ? " It is Public now, so its gallery page will stop working." : ""}{" "}
          You can restore it from Recently deleted under Projects for 30 days; after that it is gone for good. Nobody is emailed.
        </p>
        <label htmlFor={inputId} style={{ fontWeight: 500, display: "block", marginBottom: 6 }}>Type the project title to confirm</label>
        <input ref={inputRef} id={inputId} className="fld" value={typed} onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && ok && !busy) go(); }} style={{ marginBottom: 14 }} autoComplete="off" />
        {error && <p role="alert" style={{ margin: "0 0 14px", color: "var(--red-ink)" }}>{error}</p>}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" className="btn btn-danger" disabled={!ok || busy} onClick={go}>
            {busy ? "Deleting…" : "Delete"}
          </button>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onCancel}>Cancel</button>
          {!ok && <span style={help}>Type the title exactly as shown to turn this on.</span>}
        </div>
      </div>
    </div>
  );
}
