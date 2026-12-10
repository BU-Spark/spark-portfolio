"use client";
// Recently deleted: projects deleted in the last 30 days, the admin's team only
// (supers see all). Restore brings everything back as it was; Delete forever drops
// it and any screenshots nothing else uses. Reached from the Projects list. Lives
// outside /admin/projects/ so it can never shadow a project id.
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Breadcrumb, ConfirmDialog, LoadState, PageTitle, ResultCard, Tag, VisibilityLabel } from "@/components/ui";
import { orgLabel, useActor } from "@/components/admin/ActorContext";
import { WORDS } from "@/lib/labels";
import type { Visibility } from "@/lib/data";
import type { TrashedProject } from "@/lib/db";

const DAY = 86_400_000;
const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

type Ask = { item: TrashedProject; action: "restore" | "forever" };
type Result = { tone: "success" | "neutral" | "error"; title: string; body?: React.ReactNode };

export default function DeletedProjectsPage() {
  const me = useActor();
  const [items, setItems] = useState<TrashedProject[]>([]);
  const [days, setDays] = useState(30);
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/projects/trash").catch(() => null);
    if (!res?.ok) return setStatus("error");
    const d = await res.json();
    setItems(d.items);
    setDays(d.days);
    setStatus("ready");
  }, []);
  useEffect(() => {
    document.title = "Recently deleted · Atlas";
    void load();
  }, [load]);

  const run = async () => {
    if (!ask) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/projects/trash/${ask.item.id}`, { method: ask.action === "restore" ? "POST" : "DELETE" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Nothing changed. Try again.");
      const t = ask.item.title;
      setResult(ask.action === "restore"
        ? { tone: "success", title: `Restored ${t}. ${WORDS.nobodyEmailed}`, body: <Link className="link" href={`/admin/projects/${encodeURIComponent(ask.item.projectId)}`}>Open {t}</Link> }
        : { tone: "neutral", title: `Deleted ${t} for good. ${WORDS.nobodyEmailed}` });
      setAsk(null);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Nothing changed. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const daysLeft = (it: TrashedProject) => Math.max(1, Math.ceil((Date.parse(it.deletedAt) + days * DAY - Date.now()) / DAY));
  const t = ask?.item;

  return (
    <div className="content">
      <Breadcrumb items={[{ label: "Projects", href: "/admin/projects" }, { label: "Recently deleted" }]} />
      <PageTitle
        title="Recently deleted"
        count={status === "ready" ? items.length : undefined}
        lead={`Deleted projects stay here for ${days} days, then they and their screenshots are gone for good.${me?.isSuper ? "" : " You see your team's."}`}
      />
      {result && (
        <div style={{ marginBottom: 16 }}>
          <ResultCard title={result.title} tone={result.tone}>{result.body}</ResultCard>
        </div>
      )}
      <LoadState
        status={status === "ready" && !items.length ? "empty" : status}
        what="recently deleted projects"
        onRetry={() => { setStatus("loading"); void load(); }}
        empty={{ title: "Nothing deleted recently.", body: `Projects you delete wait here for ${days} days in case you need them back.` }}
      >
        <ul role="list" style={{ listStyle: "none", margin: 0, padding: 0, background: "#fff", border: "1px solid var(--line)", borderRadius: 8 }}>
          {items.map((it, i) => (
            <li key={it.id} style={{
              display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap", padding: "14px 16px",
              borderBottom: i === items.length - 1 ? 0 : "1px solid var(--line-soft)",
            }}>
              <div style={{ flex: "1 1 260px", minWidth: 0 }}>
                <div style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{it.title}</div>
                <div style={{ fontSize: 13, color: "var(--ink-3)", display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <span>Deleted {shortDate(it.deletedAt)}{it.deletedBy ? ` by ${it.deletedBy}` : ""} · {daysLeft(it)} {daysLeft(it) === 1 ? "day" : "days"} left</span>
                  {me?.isSuper && <Tag tone="neutral">{orgLabel(it.ownerOrg)}</Tag>}
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button type="button" className="btn btn-secondary" onClick={() => { setErr(null); setResult(null); setAsk({ item: it, action: "restore" }); }}>
                  Restore…
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => { setErr(null); setResult(null); setAsk({ item: it, action: "forever" }); }}>
                  Delete forever…
                </button>
              </div>
            </li>
          ))}
        </ul>
      </LoadState>

      <ConfirmDialog
        open={!!ask}
        danger={ask?.action === "forever"}
        title={ask?.action === "restore" ? `Restore ${t?.title}?` : `Delete ${t?.title} forever?`}
        body={ask?.action === "restore" ? (
          <>
            It comes back as it was when deleted: semesters, team, contributors, wrap-ups and screenshot requests.
            {" "}It will be <VisibilityLabel value={(t?.visibility ?? "hidden") as Visibility} />
            {t?.visibility === "public" ? ", so it is back on the public gallery." : "."} Nobody is emailed.
          </>
        ) : "Its semesters, team, contributors, wrap-ups and screenshots are removed for good. Nobody is emailed. This can't be undone."}
        confirmLabel={ask?.action === "restore" ? "Restore" : "Delete forever"}
        busy={busy}
        error={err ?? undefined}
        onConfirm={run}
        onCancel={() => setAsk(null)}
      />
    </div>
  );
}
