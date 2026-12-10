"use client";
// Small inline marks from the component sheet (components.html): visibility label,
// wrap-up state pill, tags, Required/Heads-up pills, missing-info chips, the
// admin-only lock. Inline styles + CSS variables only.
import type { CSSProperties, ReactNode } from "react";
import type { Visibility } from "@/lib/data";
import { VISIBILITY_LABEL, WRAP_UP_TAG_LABEL, type WrapUpKey, type WrapUpState, type WrapUpTag } from "@/lib/labels";
import type { MissingField } from "@/lib/missing-info";

export const monoLabel: CSSProperties = {
  font: "500 11px var(--mono)",
  letterSpacing: ".08em",
  textTransform: "uppercase",
  color: "var(--ink-3)",
};

/** The 10×12 lock drawn on admin-only fields and other teams' rows. */
export function LockIcon({ color = "var(--ink-3)", style }: { color?: string; style?: CSSProperties }) {
  return (
    <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true" style={{ fill: color, flex: "none", ...style }}>
      <rect y="5" width="10" height="7" rx="1" />
      <rect x="2" y="1" width="1.5" height="5" />
      <rect x="6.5" y="1" width="1.5" height="5" />
      <rect x="2" y="0" width="6" height="1.5" rx=".75" />
    </svg>
  );
}

// ── Visibility label ────────────────────────────────────────────────────────
const VIS_STYLE: Record<Visibility, CSSProperties> = {
  hidden: { border: "1px dashed var(--ink-4)", color: "var(--ink-2)" },
  internal: { border: "1px solid var(--teal-deep)", color: "var(--teal-deep)" },
  public: { border: "1px solid var(--teal-ink)", background: "var(--teal-ink)", color: "#fff" },
  restricted: { border: "1px solid var(--ink)", color: "var(--ink)" },
};

/** Draft / BU-visible / Public / Restricted. 22px, mono 11px uppercase. */
export function VisibilityLabel({ value }: { value: Visibility }) {
  return (
    <span
      style={{
        display: "inline-flex", alignItems: "center", height: 22, padding: "0 8px", borderRadius: 4,
        font: "500 11px var(--mono)", letterSpacing: ".06em", textTransform: "uppercase",
        whiteSpace: "nowrap", boxSizing: "border-box", ...VIS_STYLE[value],
      }}
    >
      {value === "restricted" && <LockIcon color="var(--ink)" style={{ marginRight: 5 }} />}
      {VISIBILITY_LABEL[value]}
    </span>
  );
}

// ── Wrap-up state pill ──────────────────────────────────────────────────────
const PILL_STYLE: Record<WrapUpKey, CSSProperties> = {
  not_started: { border: "1px solid var(--line)", color: "var(--ink-3)" },
  with_pm: { border: "1px solid var(--ink)", color: "var(--ink)" },
  with_lead: { border: "1px solid var(--teal-tint-2)", background: "var(--teal-tint-2)", color: "var(--teal-ink)" },
  signed_off: { border: "1px solid var(--ink)", background: "var(--ink)", color: "#fff" },
};

/** One wrap-up state, from wrapUpState(). Pass `withTags` to draw its tags after it. */
export function StatePill({ state, withTags = false }: { state: Pick<WrapUpState, "key" | "label"> & { tags?: WrapUpTag[] }; withTags?: boolean }) {
  const pill = (
    <span
      style={{
        display: "inline-flex", alignItems: "center", height: 24, padding: "0 10px", borderRadius: 999,
        font: "500 13px var(--body)", whiteSpace: "nowrap", boxSizing: "border-box", ...PILL_STYLE[state.key],
      }}
    >
      {state.key === "signed_off" ? `✓ ${state.label}` : state.label}
    </span>
  );
  if (!withTags || !state.tags?.length) return pill;
  return (
    <span style={{ display: "inline-flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
      {pill}
      {state.tags.map((t) => <Tag key={t} kind={t} />)}
    </span>
  );
}

// ── Tags ────────────────────────────────────────────────────────────────────
const TAG_COLOURS: Record<"amber" | "red" | "neutral", CSSProperties> = {
  amber: { background: "var(--amber-fill)", color: "var(--amber-ink)" },
  red: { background: "var(--red-fill)", color: "var(--red-ink)" },
  neutral: { background: "var(--line-soft)", color: "var(--ink-2)" },
};
const TAG_TONE: Record<WrapUpTag, keyof typeof TAG_COLOURS> = {
  sent_back: "amber",
  link_expired: "red",
  started_by_pm: "neutral",
};

/** 20px mono tag. `kind` = a wrap-up tag (label + colour come from it), or give
 *  `tone` + children for any other ("Super admins only", "Super", "not public"). */
export function Tag({ kind, tone, children }: { kind?: WrapUpTag; tone?: keyof typeof TAG_COLOURS; children?: ReactNode }) {
  const t = tone ?? (kind ? TAG_TONE[kind] : "neutral");
  return (
    <span
      style={{
        display: "inline-flex", alignItems: "center", height: 20, padding: "0 6px", borderRadius: 3,
        font: "500 10px var(--mono)", letterSpacing: ".08em", textTransform: "uppercase",
        whiteSpace: "nowrap", boxSizing: "border-box", ...TAG_COLOURS[t],
      }}
    >
      {children ?? (kind ? WRAP_UP_TAG_LABEL[kind] : null)}
    </span>
  );
}

// ── Required / Heads-up ─────────────────────────────────────────────────────
/** Pill beside a field label. Required blocks submit; Heads-up does not. Pair the
 *  field with `aria-invalid` and help text in --red-ink / --amber-ink. */
export function FieldPill({ kind }: { kind: "required" | "heads-up" }) {
  const req = kind === "required";
  return (
    <span
      style={{
        display: "inline-block", height: 22, padding: "0 8px", borderRadius: 4,
        background: req ? "var(--red-fill)" : "var(--amber-fill)",
        color: req ? "var(--red-ink)" : "var(--amber-ink)",
        font: "500 12px/22px var(--body)", whiteSpace: "nowrap",
      }}
    >
      {req ? "Required" : "Heads-up"}
    </span>
  );
}

// ── Missing-info chips ──────────────────────────────────────────────────────
/** Amber chips, each a link to its field. Empty list reads "Complete". */
export function MissingChips({
  fields,
  hrefFor = (f) => `#${f.anchor}`,
  compact = false,
}: {
  fields: readonly MissingField[];
  /** Where a chip goes. Default: the field's anchor on the current page. */
  hrefFor?: (f: MissingField) => string;
  /** Drop "· required to leave Draft" (tight table cells); the border still marks it. */
  compact?: boolean;
}) {
  if (fields.length === 0) {
    return <span style={{ color: "var(--ink-3)", fontSize: 13 }}>Complete</span>;
  }
  return (
    <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>
      {fields.map((f) => (
        <a
          key={f.key}
          href={hrefFor(f)}
          style={{
            display: "inline-flex", alignItems: "center", minHeight: 22, padding: "0 8px", borderRadius: 4,
            background: "var(--amber-fill)", color: "var(--amber-ink)", font: "500 12px var(--body)",
            textDecoration: "none", boxSizing: "border-box",
            border: f.requiredToLeaveDraft ? "1px solid var(--amber-ink)" : "1px solid var(--amber-fill)",
          }}
        >
          {f.requiredToLeaveDraft && !compact ? `${f.label} · required to leave Draft` : f.label}
        </a>
      ))}
    </span>
  );
}

// ── Admin-only marker ───────────────────────────────────────────────────────
/** Lock + "Admin-only" beside every field that is never shown publicly. `iconOnly`
 *  draws just the lock (with a tooltip) for tight rows. */
export function AdminOnly({ iconOnly = false, label = "Admin-only" }: { iconOnly?: boolean; label?: string }) {
  if (iconOnly) {
    return (
      <span title={label} aria-label={label} role="img" style={{ display: "inline-flex" }}>
        <LockIcon />
      </span>
    );
  }
  return (
    <span
      style={{
        display: "inline-flex", alignItems: "center", gap: 4, font: "500 10px var(--mono)",
        letterSpacing: ".08em", textTransform: "uppercase", color: "var(--ink-3)", whiteSpace: "nowrap",
      }}
    >
      <LockIcon />
      {label}
    </span>
  );
}
