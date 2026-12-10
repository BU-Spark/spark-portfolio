// Page title block (mono eyebrow, 44px display title with an optional count, a
// lead line, actions on the right) and the breadcrumb used on detail pages.
// No hooks, so it works in server and client components alike.
import Link from "next/link";
import type { ReactNode } from "react";

export function PageTitle({
  eyebrow,
  title,
  count,
  lead,
  actions,
  size = "page",
}: {
  /** Mono line above the title, e.g. "390 projects" or "Wednesday 9 December · Fall 2026". */
  eyebrow?: ReactNode;
  title: ReactNode;
  /** Mono count after the title. */
  count?: number | string;
  /** One sentence under the title, e.g. "7 things are waiting on you or your team." */
  lead?: ReactNode;
  /** Buttons/links on the right, aligned to the title's baseline. */
  actions?: ReactNode;
  /** "page" 44px (lists, Home); "detail" 40px (a project, a review, a person). */
  size?: "page" | "detail";
}) {
  const px = size === "detail" ? "var(--fs-title-detail)" : "var(--fs-title)";
  return (
    <div
      style={{
        display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 24,
        flexWrap: "wrap", marginBottom: lead ? 36 : 24,
      }}
    >
      <div style={{ minWidth: 0 }}>
        {eyebrow != null && (
          <div style={{ font: "500 11px var(--mono)", letterSpacing: ".08em", textTransform: "uppercase", color: "var(--ink-3)" }}>
            {eyebrow}
          </div>
        )}
        <h1
          style={{
            margin: eyebrow != null ? "8px 0 0" : 0, font: `600 ${px}/1.05 var(--display)`,
            letterSpacing: "-.02em", color: "var(--ink)", overflowWrap: "anywhere",
          }}
        >
          {title}
          {count != null && (
            <span style={{ font: "400 14px var(--mono)", color: "var(--ink-2)", marginLeft: 10, letterSpacing: 0 }}>{count}</span>
          )}
        </h1>
        {lead != null && <p style={{ margin: "6px 0 0", color: "var(--ink-2)", fontSize: 16 }}>{lead}</p>}
      </div>
      {actions != null && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>{actions}</div>}
    </div>
  );
}

/** Home / Review wrap-up. The last item is the current page (no link). */
export function Breadcrumb({ items }: { items: { label: string; href?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" style={{ fontSize: 13, color: "var(--ink-3)" }}>
      <ol style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: 0, padding: 0, listStyle: "none" }}>
        {items.map((it, i) => {
          const last = i === items.length - 1;
          return (
            <li key={i} style={{ display: "flex", gap: 8 }}>
              {it.href && !last ? (
                <Link href={it.href} className="link" style={{ fontWeight: 400 }}>{it.label}</Link>
              ) : (
                <span aria-current={last ? "page" : undefined}>{it.label}</span>
              )}
              {!last && <span aria-hidden="true">/</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
