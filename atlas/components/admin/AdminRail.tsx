"use client";
// The admin rail (design: Rail.dc.html). 220px teal-ink column: logo tile +
// "Atlas", five entries (Home with its badge, Projects, Wrap-ups, People,
// Settings), Tools (Topic one-pager) pinned above the footer, and the footer with
// name, team and role, and Sign out. The rail is the only navigation. At tablet
// widths it collapses to a 76px rail with short mono labels (spark-control.css).
//
// Badge = Needs you + Needs your team: the approvals the actor can act on plus the
// tracker rows waiting to be matched. Both endpoints are org-scoped server-side.
import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { useActor, orgLabel, roleLabel } from "@/components/admin/ActorContext";
import { ENTRIES, TOOLS, activeEntry, type Entry } from "@/components/admin/railNav";

export default function AdminRail() {
  const pathname = usePathname() || "";
  const actor = useActor();
  const [inboxCount, setInboxCount] = useState(0);
  const [approvalCount, setApprovalCount] = useState(0);

  useEffect(() => {
    const ac = new AbortController();
    fetch("/api/inbox", { signal: ac.signal }).then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (d?.count != null) setInboxCount(d.count);
    }).catch(() => {});
    fetch("/api/approvals?items=1", { signal: ac.signal }).then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (Array.isArray(d?.items)) setApprovalCount(d.items.length);
    }).catch(() => {});
    return () => ac.abort();
    // Refetch on navigation: the rail stays mounted across admin pages, so without
    // this the badge keeps its first-load count after work is cleared.
  }, [pathname]);

  const active = activeEntry(pathname);
  const badge = approvalCount + inboxCount;
  const link = (e: Entry, extra?: React.ReactNode, className = "rail-link") => (
    <Link key={e.href} href={e.href} className={className} aria-current={active === e.href ? "page" : undefined}>
      <span>{e.label}</span>
      {extra}
    </Link>
  );

  return (
    <nav aria-label="Atlas admin" className="rail">
      <Link href="/admin" className="rail-brand" aria-label="Atlas home">
        <span className="rail-logo">
          <Image src="/spark-logo.png" alt="BU Spark!" width={22} height={22} />
        </span>
        <span className="rail-word">Atlas</span>
      </Link>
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
    </nav>
  );
}
