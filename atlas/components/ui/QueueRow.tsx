"use client";
// Home queue row: "{Verb} {object} from {who}, {age}". The whole row is a link to
// the exact item. A "waiting" row (pass `state`) puts the link on the text and adds
// the state pill and one secondary action (Remind / Resend) on the right.
import Link from "next/link";
import type { ReactNode } from "react";
import { StatePill } from "./marks";
import type { WrapUpState } from "@/lib/labels";

export function QueueRow({
  href,
  verb,
  children,
  age,
  state,
  action,
}: {
  href: string;
  /** Bold lead-in: "Review wrap-up", "Decide who sees", "Waiting 9 days". */
  verb: string;
  /** The rest of the sentence: object, who, muted suffix, tags. */
  children?: ReactNode;
  /** Mono age on the right ("3 days"); see ageLabel() in lib/labels. Ignored on waiting rows. */
  age?: string;
  /** Waiting variant: the wrap-up state pill shown on the right. */
  state?: WrapUpState;
  /** Waiting variant: one secondary button, e.g. <button className="btn">Remind</button>. */
  action?: ReactNode;
}) {
  if (state) {
    return (
      <div
        style={{
          display: "grid", gridTemplateColumns: "minmax(0,1fr) auto auto", alignItems: "center",
          gap: 16, padding: "12px 4px", borderBottom: "1px solid var(--line)",
        }}
      >
        <Link href={href} className="row-hover" style={{ fontSize: 16, color: "var(--ink)", textDecoration: "none" }}>
          <strong style={{ fontWeight: 600 }}>{verb}</strong> {children}
        </Link>
        <StatePill state={state} withTags />
        {action ?? <span />}
      </div>
    );
  }
  return (
    <Link
      href={href}
      className="row-hover"
      style={{
        display: "grid", gridTemplateColumns: "minmax(0,1fr) 80px 16px", alignItems: "center", gap: 16,
        padding: "16px 4px", borderBottom: "1px solid var(--line)", textDecoration: "none",
        color: "var(--ink)", fontSize: 16,
      }}
    >
      <span style={{ minWidth: 0 }}>
        <strong style={{ fontWeight: 600 }}>{verb}</strong> {children}
      </span>
      <span
        style={{
          font: "500 12px var(--mono)", letterSpacing: ".06em", textTransform: "uppercase",
          color: "var(--ink-2)", textAlign: "right",
        }}
      >
        {age}
      </span>
      <span style={{ color: "var(--teal-deep)" }} aria-hidden="true">→</span>
    </Link>
  );
}

/** Section heading over a list: 18px/600 with a mono count, a note on the right,
 *  and the 2px ink rule. Used for Home's three sections and any ruled list. */
export function SectionHeading({
  children,
  count,
  note,
  id,
}: {
  children: ReactNode;
  count?: number | string;
  note?: ReactNode;
  id?: string;
}) {
  return (
    <div
      style={{
        display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 16,
        paddingBottom: 10, borderBottom: "2px solid var(--ink)",
      }}
    >
      <h2 id={id} style={{ margin: 0, font: "600 18px var(--display)" }}>
        {children}
        {count != null && (
          <span style={{ font: "400 12px var(--mono)", color: "var(--ink-2)", marginLeft: 6 }}>{count}</span>
        )}
      </h2>
      {note != null && <span style={{ fontSize: 13, color: "var(--ink-3)" }}>{note}</span>}
    </div>
  );
}
