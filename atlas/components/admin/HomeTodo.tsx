"use client";
// "To do" — everything waiting on an admin, in one list at the top of /admin.
// Read-only roll-up: approvals (/api/approvals), unmatched import-inbox rows
// (/api/inbox) and the standing data-gap counts. Acting happens on the linked
// pages; this never mutates. Unknown approval kinds render generically from the
// label/fields the API returns, so a new kind needs no change here.
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { GAP_FIELDS } from "@/lib/project";
import { useActor, orgLabel } from "@/components/admin/ActorContext";

interface Approval { kind: string; ref: string; title: string; detail: string; org: string; waitingSince: string }
interface InboxItem { id: string; rawName: string; term?: string | null; lastSeen: string }

const PER_GROUP = 5;
// Labels match /admin/approvals; anything else falls back to the raw kind.
const KIND_LABEL: Record<string, string> = {
  screenshots: "Screenshots to review",
  closeout: "Semester close-outs to sign off",
  publish: "Ready to publish",
  nudge: "Waiting on a PM",
  draft: "Drafts not yet published",
  suggestion: "Community suggestions",
};
const label = (k: string) => KIND_LABEL[k] ?? k.charAt(0).toUpperCase() + k.slice(1).replace(/[-_]/g, " ");

function age(iso: string): number {
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? Math.max(0, Math.floor((Date.now() - t) / 86_400_000)) : 0;
}
const ageText = (d: number) => (d === 0 ? "today" : d === 1 ? "1 day" : `${d} days`);
const ts = (iso: string) => new Date(iso).getTime() || 0;

function Group({ title, count, href, children }: { title: string; count: number; href: string; children: React.ReactNode }) {
  return (
    <div>
      <div style={{ padding: "11px 22px", background: "var(--bg2)", borderTop: "1px solid var(--rowsep)", display: "flex", alignItems: "center", gap: 10, fontFamily: "var(--mono)", fontSize: 11.5, color: "var(--ink-3)" }}>
        <span style={{ fontWeight: 600 }}>{title}</span>
        <span className="countpill">{count}</span>
        <Link href={href} style={{ marginLeft: "auto", color: "var(--teal-deep)", textDecoration: "none" }}>See all →</Link>
      </div>
      {children}
    </div>
  );
}

function Row({ title, meta, badge, href, cta }: { title: string; meta: string; badge?: React.ReactNode; href: string; cta: string }) {
  return (
    <div className="lrow" style={{ cursor: "default" }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="ttl">{title}</div>
        <div className="meta">{meta}</div>
      </div>
      {badge}
      <Link href={href} className="btn btn-sm" style={{ textDecoration: "none" }}>{cta}</Link>
    </div>
  );
}

export default function HomeTodo() {
  const actor = useActor();
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [backlog, setBacklog] = useState<Record<string, number>>({});
  const [inbox, setInbox] = useState<InboxItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const get = (u: string) => fetch(u).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
    Promise.allSettled([get("/api/approvals"), get("/api/inbox")]).then(([a, i]) => {
      if (a.status === "fulfilled") { setApprovals(a.value.items ?? []); setBacklog(a.value.backlog ?? {}); }
      if (i.status === "fulfilled") setInbox(i.value.rows ?? []);
      // A failed source must not read as "nothing waiting".
      setFailed(a.status === "rejected" || i.status === "rejected");
      setLoading(false);
    });
  }, []);

  const groups = useMemo(() => {
    const m = new Map<string, Approval[]>();
    // kind "inbox" is the same tracker rows the inbox section below lists — skip it here.
    for (const it of approvals) if (it.kind !== "inbox") m.set(it.kind, [...(m.get(it.kind) ?? []), it]);
    for (const l of m.values()) l.sort((x, y) => ts(y.waitingSince) - ts(x.waitingSince));
    return [...m.entries()];
  }, [approvals]);
  const inboxNewest = useMemo(() => [...inbox].sort((x, y) => ts(y.lastSeen) - ts(x.lastSeen)), [inbox]);
  const gaps = Object.entries(backlog).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const total = groups.reduce((n, [, l]) => n + l.length, 0) + inbox.length + gaps.length;

  return (
    <section className="card" style={{ overflow: "hidden", marginBottom: 22 }}>
      <div style={{ padding: "16px 22px 13px", display: "flex", alignItems: "center", gap: 10 }}>
        <div className="page-eyebrow" style={{ margin: 0 }}>Waiting on you</div>
        <div style={{ fontFamily: "var(--display)", fontWeight: 700, fontSize: 16 }}>To do</div>
        {!loading && total > 0 && <span className="countpill">{total}</span>}
        {actor && !actor.isSuper && <span style={{ fontFamily: "var(--mono)", fontSize: 12, opacity: 0.6 }}>your team</span>}
      </div>

      {loading ? (
        [0, 1, 2].map((i) => (
          <div key={i} className="lrow" style={{ cursor: "default" }}>
            <div style={{ flex: 1 }}>
              <div className="sk" style={{ height: 13, width: "50%" }} />
              <div className="sk" style={{ height: 10, width: "30%", marginTop: 8 }} />
            </div>
          </div>
        ))
      ) : (
        <>
          {failed && (
            <div className="meta" style={{ padding: "0 22px 12px", color: "var(--amber-ink)" }}>
              Couldn&rsquo;t load part of this list, so it may be incomplete.
            </div>
          )}
          {total === 0 && !failed && <div className="empty">Nothing waiting</div>}

          {groups.map(([kind, list]) => (
            <Group key={kind} title={label(kind)} count={list.length} href="/admin/approvals">
              {list.slice(0, PER_GROUP).map((it) => {
                const d = age(it.waitingSince);
                return (
                  <Row
                    key={`${it.kind}:${it.ref}:${it.waitingSince}`}
                    title={it.title}
                    meta={[actor?.isSuper ? orgLabel(it.org) : null, it.detail].filter(Boolean).join(" · ")}
                    badge={<span className={`badge ${d >= 14 ? "b-amber" : "b-draft"}`}>{ageText(d)}</span>}
                    href="/admin/approvals"
                    cta="Act"
                  />
                );
              })}
            </Group>
          ))}

          {inbox.length > 0 && (
            <Group title="Unmatched import rows" count={inbox.length} href="/admin/inbox">
              {inboxNewest.slice(0, PER_GROUP).map((r) => (
                <Row key={r.id} title={r.rawName} meta={`Not matched to a project${r.term ? ` · ${r.term}` : ""}`}
                  badge={<span className="badge b-draft">{ageText(age(r.lastSeen))}</span>} href="/admin/inbox" cta="Triage" />
              ))}
            </Group>
          )}

          {gaps.length > 0 && (
            <Group title="Data gaps" count={gaps.length} href="/admin/projects">
              {gaps.map(([gap, n]) => (
                <Row
                  key={gap}
                  title={`${n} project${n === 1 ? "" : "s"} with no ${gap.toLowerCase()}`}
                  meta="Standing count"
                  // No gap filter exists for labels outside GAP_FIELDS (e.g. PD link): plain list.
                  href={(GAP_FIELDS as readonly string[]).includes(gap) ? `/admin/projects?gap=${encodeURIComponent(gap)}` : "/admin/projects"}
                  cta="Fix"
                />
              ))}
            </Group>
          )}
        </>
      )}
    </section>
  );
}
