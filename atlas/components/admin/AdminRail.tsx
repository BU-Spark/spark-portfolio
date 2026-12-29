"use client";
// The admin rail (design: Rail.dc.html). 220px teal-ink column: logo tile +
// "Atlas", the semester card (wrap-up progress), five entries (Home with its badge, Projects, Wrap-ups, People,
// Settings), Tools (Topic one-pager) pinned above the footer, and the footer with
// name, team and role, and Sign out. The rail is the only navigation. At tablet
// widths it collapses to a 76px rail with short mono labels (spark-control.css).
//
// Badge = Needs you + Needs your team, from /api/approvals?count=1 (org-scoped
// server-side). Waiting on someone else is not counted.
import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { useActor, orgLabel, roleLabel } from "@/components/admin/ActorContext";
import { ENTRIES, TOOLS, activeEntry, type Entry } from "@/components/admin/railNav";
import { currentTerm } from "@/lib/semester";
import { semesterSummary, type BoardRow } from "@/lib/wrapups";

const STATES = [
  ["signed_off", "Signed off"],
  ["with_lead", "With lead"],
  ["with_pm", "With PM"],
  ["not_started", "Not started"],
] as const;

const dueLabel = (d: number) => (d < 0 ? "past due" : d === 0 ? "due today" : d === 1 ? "due tomorrow" : `due in ${d} days`);

// The semester card (rail options B): this semester's wrap-ups in one bar, linking
// to the board. Same rows the board shows (GET /api/closeout, org-scoped). Hidden
// when the semester has no projects, the fetch fails, or viewport is <=1100px.
function SemesterCard({ refresh, enabled }: { refresh: unknown; enabled: boolean }) {
  const term = currentTerm();
  const [rows, setRows] = useState<BoardRow[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const ac = new AbortController();
    fetch(`/api/closeout?term=${encodeURIComponent(term)}`, { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setRows(Array.isArray(d?.rows) ? d.rows : null))
      .catch(() => {});
    return () => ac.abort();
  }, [term, refresh, enabled]);
  if (!enabled || !rows?.length) return null;
  const { total, counts, days } = semesterSummary(rows);
  const summary = STATES.map(([k, l]) => `${l} ${counts[k]}`).join(", ");
  return (
    <Link href="/admin/closeout" className="rail-sem" aria-label={`${term} wrap-ups: ${counts.signed_off} of ${total} signed off. ${summary}. Open the Wrap-ups board`}>
      <span className="top">
        <span className="term">{term}</span>
        {days != null && <span className="due">{dueLabel(days)}</span>}
      </span>
      <span className="big"><b>{counts.signed_off}</b> of {total} signed off</span>
      <span className="bar" aria-hidden="true">
        {STATES.map(([k]) => counts[k] > 0 && <span key={k} className={`k-${k}`} style={{ flexGrow: counts[k] }} />)}
      </span>
      <span className="legend" aria-hidden="true">
        {STATES.map(([k, l]) => <span key={k}><i className={`k-${k}`} />{l}<em>{counts[k]}</em></span>)}
      </span>
    </Link>
  );
}

export default function AdminRail() {
  const pathname = usePathname() || "";
  const actor = useActor();
  const [tick, setTick] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [isWide, setIsWide] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1101px)");
    const sync = () => setIsWide(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    window.addEventListener("atlas:queue-changed", bump);
    return () => window.removeEventListener("atlas:queue-changed", bump);
  }, []);
  const [badge, setBadge] = useState(0);

  useEffect(() => {
    const ac = new AbortController();
    // The same sections Home shows, counted server-side (lib/queries/home.ts).
    // Fetched on all viewports since both desktop rail and mobile drawer show .rail-badge.
    fetch("/api/approvals?count=1", { signal: ac.signal }).then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (typeof d?.count === "number") setBadge(d.count);
    }).catch(() => {});
    return () => ac.abort();
    // Refetch on navigation: the rail stays mounted across admin pages, so without
    // this the badge keeps its first-load count after work is cleared. Home also
    // fires "atlas:queue-changed" after Not now, so the badge follows at once.
  }, [pathname, tick]);

  const active = activeEntry(pathname);
  const link = (e: Entry, extra?: React.ReactNode, className = "rail-link") => (
    <Link key={e.href} href={e.href} className={className} aria-current={active === e.href ? "page" : undefined} onClick={() => setMenuOpen(false)}>
      <span>{e.label}</span>
      {extra}
    </Link>
  );

  return (
    <nav aria-label="Atlas admin" className={`rail${menuOpen ? " open" : ""}`}>
      <div className="rail-bar">
        <Link href="/admin" className="rail-brand" aria-label="Atlas home" onClick={() => setMenuOpen(false)}>
          <span className="rail-logo">
            <Image src="/spark-logo.png" alt="BU Spark!" width={22} height={22} />
          </span>
          <span className="rail-word">Atlas</span>
        </Link>
        <button
          type="button"
          className="rail-menu-btn"
          aria-expanded={menuOpen}
          aria-controls="admin-rail-drawer"
          onClick={() => setMenuOpen((o) => !o)}
        >
          {menuOpen ? "✕ Close" : "☰ Menu"}
        </button>
      </div>
      <div id="admin-rail-drawer" className="rail-drawer">
        <SemesterCard refresh={`${pathname}|${tick}`} enabled={isWide} />
        {ENTRIES.map((e) =>
          link(
            e,
            e.href === "/admin" && badge > 0 ? (
              <span className="rail-badge" aria-label={`${badge} ${badge === 1 ? "row needs" : "rows need"} you or your team`}>
                {badge}
              </span>
            ) : null
          )
        )}
        {link(TOOLS, <span className="rail-sub">One-pager</span>, "rail-link rail-tools")}
        <div className="rail-foot">
          <span className="nm">{actor?.name || actor?.email || ""}</span>
          <span className="team">
            {orgLabel(actor?.org)} · {roleLabel(actor)}
          </span>
          <button type="button" className="rail-out" onClick={() => signOut({ callbackUrl: "/" })}>
            Sign out
          </button>
        </div>
      </div>
    </nav>
  );
}
