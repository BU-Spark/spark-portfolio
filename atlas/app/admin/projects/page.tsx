"use client";
// Projects list (design #projects, #projects-states, #projects-tablet). Views All /
// Mine / Missing info, five filters plus "More filters", one row per project that
// opens it, a row menu, and a bulk bar whose "Set visibility…" names the projects
// that cannot leave Draft before anything changes. Filters persist in the URL and
// sessionStorage. Pure logic lives in ./list-logic.ts (tested).
//
// Another team's rows stay VISIBLE (lock, no checkbox, no edits) rather than being
// filtered out: a project mis-filed to the wrong team would otherwise be invisible
// to exactly the people who'd recognise the mistake.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import type { Project } from "@/lib/types";
import type { MissingField } from "@/lib/missing-info";
import { MISSING_FIELDS, missingFields } from "@/lib/missing-info";
import { VISIBILITY_LABEL, visibilityNeedsConfirm, WORDS } from "@/lib/labels";
import { projectProgramLabels } from "@/lib/project";
import { semesterRank } from "@/lib/semester";
import { normalizeName } from "@/lib/gdocs";
import { useActor, orgLabel, canEditHere } from "@/components/admin/ActorContext";
import MergeProjectsModal from "@/components/admin/MergeProjectsModal";
import FilterBar from "@/components/admin/FilterBar";
import {
  ConfirmDialog, LoadState, LockIcon, MissingChips, PageTitle, PartialLoad, ResultCard, StatePill, Tag,
  VisibilityLabel, copyText, monoLabel, returnFocus,
} from "@/components/ui";
import type { ListWrapUp } from "@/app/api/projects/wrapups/route";
import {
  DEFAULT_FILTERS, coerceFilters, describeFilters, filtersFromParams, filtersKey, filtersToParams, hasFilters,
  matchesFilters, moreFilterCount, planVisibility, plural, projectHref, semestersLabel, visOf,
  type Filters, type View, type VisPlan, type VisTarget,
} from "./list-logic";

const PAGE_SIZE = 50;
// Filters live in sessionStorage, not localStorage: a narrow filter shouldn't silently
// survive into next week's session, where an empty list looks like missing data. The
// key is per admin (filtersKey), so a sign-in on the same tab starts fresh.
const NOT_STARTED: ListWrapUp = { key: "not_started", label: "Not started", tags: [], href: null, leadIsMe: false };
const DONE: Record<VisTarget, string> = {
  public: "added to the public gallery",
  internal: "made BU-visible",
  hidden: "moved back to draft",
};

type Result = { title: ReactNode; body?: ReactNode; tone: "success" | "neutral" | "error" } | null;

// ── Styles (from projects.html) ─────────────────────────────────────────────
// One grid for the whole table; each row is a subgrid of it (as closeout/parts.tsx),
// so Semesters, Who can see it and Wrap-up are as wide as their widest cell. The
// first and last tracks carry the row's 16px side padding (a subgrid's padding
// sits in its edge tracks): 36px = 16 + 20 checkbox, 52px = 36 menu + 16. The
// title and Missing info mins keep them readable at 901-1100px, where the auto
// columns take their content width first.
const GRID = "36px 24px minmax(180px,1.6fr) fit-content(190px) auto fit-content(260px) minmax(110px,1fr) 52px";
const rowBase: CSSProperties = {
  display: "grid", gridTemplateColumns: "subgrid", gridColumn: "1 / -1", gap: 12, alignItems: "center", padding: "11px 16px",
  borderBottom: "1px solid var(--line-soft)",
};
const check: CSSProperties = { width: 16, height: 16, accentColor: "var(--teal-deep)", margin: 0, flex: "none" };
const fieldCol: CSSProperties = { display: "flex", flexDirection: "column", gap: 6, minWidth: 0 };
const sub: CSSProperties = { display: "block", fontSize: 13, color: "var(--ink-3)" };
const semStyle: CSSProperties = { font: "400 12px var(--mono)", color: "var(--ink-2)" };
const card: CSSProperties = { background: "#fff", border: "1px solid var(--line)", borderRadius: 8 };
const menuStyle: CSSProperties = {
  position: "absolute", right: 0, top: "calc(100% + 4px)", zIndex: 20, width: 230, padding: 6, background: "#fff",
  border: "1px solid var(--ink)", borderRadius: 8, boxShadow: "0 8px 24px rgba(16,32,29,.16)",
  display: "flex", flexDirection: "column",
};
const menuItem: CSSProperties = {
  display: "block", width: "100%", padding: "8px 10px", border: 0, borderRadius: 4, background: "none",
  textAlign: "left", font: "14px var(--body)", color: "var(--ink)", textDecoration: "none", cursor: "pointer",
};
const srOnly: CSSProperties = { position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)", whiteSpace: "nowrap" };
const onTeal: CSSProperties = { background: "transparent", color: "#fff", borderColor: "rgba(255,255,255,.4)" };

/** Tablet and below (README: 834): rows become two-line cards, filters one button. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 900px)");
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return narrow;
}

/** A small role=menu popover: closes on Esc (focus back to its button) and on an
 *  outside click; ↑ ↓ move between items. Choosing an item also returns focus to
 *  the button. */
function Menu({ label, open, onClose, style, children }: {
  label: string; open: boolean; onClose: () => void; style?: CSSProperties; children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const trigger = ref.current?.parentElement?.querySelector<HTMLElement>("[aria-haspopup]");
    ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.parentElement?.contains(e.target as Node)) close.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { close.current(); trigger?.focus(); }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      // The chosen item just unmounted and took focus with it. This cleanup runs
      // before a ConfirmDialog opened in the same render mounts, so the dialog
      // records the trigger as its opener and Esc/Cancel lands back on it.
      returnFocus(trigger);
    };
  }, [open]);
  if (!open) return null;
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      style={{ ...menuStyle, ...style }}
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const items = [...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
        const i = items.indexOf(document.activeElement as HTMLElement);
        items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
      }}
    >
      {children}
    </div>
  );
}

function MenuItem({ onClick, href, danger, children }: { onClick?: () => void; href?: string; danger?: boolean; children: ReactNode }) {
  const style = { ...menuItem, ...(danger ? { color: "var(--danger)" } : null) };
  if (href) return <Link role="menuitem" href={href} className="row-hover" style={style}>{children}</Link>;
  return <button role="menuitem" type="button" className="row-hover" style={style} onClick={onClick}>{children}</button>;
}

function Select({ id, label, value, onChange, children, style }: {
  id: string; label: string; value: string; onChange: (v: string) => void; children: ReactNode; style?: CSSProperties;
}) {
  return (
    <div style={fieldCol}>
      <label htmlFor={id} style={monoLabel}>{label}</label>
      <select id={id} className="fld" value={value} onChange={(e) => onChange(e.target.value)} style={{ minWidth: 0, ...style }}>
        {children}
      </select>
    </div>
  );
}

const opts = (xs: readonly string[]) => xs.map((x) => <option key={x} value={x}>{x}</option>);

async function serverError(res: Response | null): Promise<string> {
  if (!res) return "the connection failed";
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error || `the server said ${res.status}`;
}

export default function ProjectsPage() {
  const actor = useActor();
  const storeKey = filtersKey(actor?.email);
  const narrow = useNarrow();
  const [projects, setProjects] = useState<Project[]>([]);
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");
  const [wrapUps, setWrapUps] = useState<Record<string, ListWrapUp>>({});
  const [wrapFailed, setWrapFailed] = useState(false);
  const [people, setPeople] = useState<{ name: string; aliases: string[] }[]>([]);
  const [courseNames, setCourseNames] = useState<Record<string, string> | undefined>(undefined);
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  // State, not a ref: the save effect must first run with the restored values in
  // hand, or it would write the defaults over what was just read.
  const [restored, setRestored] = useState(false);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [visMenu, setVisMenu] = useState(false);
  const [visPlan, setVisPlan] = useState<VisPlan | null>(null);
  const [deleting, setDeleting] = useState<Project[] | null>(null);
  const [merge, setMerge] = useState<{ a: Project; b: Project | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [starBusy, setStarBusy] = useState<string | null>(null);
  const [result, setResult] = useState<Result>(null);

  const load = useCallback(async () => {
    const [pr, wr] = await Promise.all([
      fetch("/api/projects").catch(() => null),
      fetch("/api/projects/wrapups").catch(() => null),
    ]);
    const pd = pr?.ok ? ((await pr.json().catch(() => null)) as { projects?: Project[] } | null) : null;
    if (pd?.projects) {
      setProjects(pd.projects);
      setStatus("ready");
    } else setStatus("error");
    const wd = wr?.ok ? ((await wr.json().catch(() => null)) as { wrapUps?: Record<string, ListWrapUp> } | null) : null;
    setWrapUps(wd?.wrapUps ?? {});
    setWrapFailed(!wd?.wrapUps);
  }, []);
  const retry = () => { setStatus("loading"); void load(); };

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    fetch("/api/people")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.people) setPeople(d.people); })
      .catch(() => {});
    // Program names edited in Settings → Lists; without them the codes' defaults show.
    fetch("/api/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.courseNames) setCourseNames(d.courseNames); })
      .catch(() => {});
  }, []);

  // Restore: the URL wins (shared links, Home's deep links incl. the old ?tab= /
  // ?gap=), else what this tab last had.
  useEffect(() => {
    let f = filtersFromParams(new URLSearchParams(window.location.search));
    if (!f) {
      try {
        const raw = sessionStorage.getItem(storeKey);
        if (raw) f = coerceFilters(JSON.parse(raw));
      } catch {
        // Corrupt or unavailable storage: start unfiltered.
      }
    }
    if (f) setFilters(f);
    setRestored(true);
  }, [storeKey]);
  useEffect(() => {
    if (!restored) return;
    try { sessionStorage.setItem(storeKey, JSON.stringify(filters)); } catch { /* not persisted; fine */ }
    const qs = filtersToParams(filters);
    const next = `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`;
    if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      window.history.replaceState(null, "", next);
    }
  }, [filters, restored, storeKey]);

  const set = (patch: Partial<Filters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(0);
  };
  const clearFilters = () => set({ ...DEFAULT_FILTERS, fields: [], view: filters.view });

  // People directory: a stored role name → its canonical person, so "Abby" and
  // "Abby Gualda" filter as one.
  const keyToName = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of people) {
      m.set(normalizeName(p.name), p.name);
      for (const a of p.aliases ?? []) m.set(a, p.name);
    }
    return m;
  }, [people]);
  const canonical = useCallback(
    (raw?: string | null) => {
      const v = (raw ?? "").trim();
      return v ? keyToName.get(normalizeName(v)) ?? v : "";
    },
    [keyToName]
  );
  const me = canonical(actor?.name);
  const editable = useCallback((p: Project) => canEditHere(actor, p.ownerOrg ?? "spark"), [actor]);
  const isMine = useCallback(
    (p: Project) =>
      !!wrapUps[p.id]?.leadIsMe ||
      (!!me && p.runs.some((r) => [r.sparkProgramLead, r.pm, r.tpm].some((n) => canonical(n) === me))),
    [wrapUps, me, canonical]
  );
  const missingById = useMemo(() => new Map(projects.map((p) => [p.id, missingFields(p)])), [projects]);
  const ctx = useMemo(
    () => ({
      canonical,
      isMine,
      isTeam: (p: Project) => (p.ownerOrg ?? "spark") === actor?.org,
      missing: (p: Project): readonly MissingField[] => missingById.get(p.id) ?? [],
      courseNames,
    }),
    [canonical, isMine, actor?.org, missingById, courseNames]
  );

  const options = useMemo(() => {
    const s = {
      term: new Set<string>(), disc: new Set<string>(), prog: new Set<string>(), ctype: new Set<string>(),
      topic: new Set<string>(), org: new Set<string>(), lead: new Set<string>(), pm: new Set<string>(), tpm: new Set<string>(),
    };
    for (const p of projects) {
      if (p.clientType) s.ctype.add(p.clientType);
      for (const t of p.topics ?? []) s.topic.add(t);
      s.org.add(p.ownerOrg ?? "spark");
      for (const l of projectProgramLabels(p, courseNames)) s.prog.add(l);
      for (const r of p.runs) {
        if (r.term) s.term.add(r.term);
        s.disc.add(r.discipline || "Misc");
        for (const [k, v] of [["lead", r.sparkProgramLead], ["pm", r.pm], ["tpm", r.tpm]] as const) {
          const c = canonical(v);
          if (c) s[k].add(c);
        }
      }
    }
    const sorted = (x: Set<string>) => [...x].sort((a, b) => a.localeCompare(b));
    return {
      term: [...s.term].sort((a, b) => semesterRank(b) - semesterRank(a) || a.localeCompare(b)),
      disc: sorted(s.disc), prog: sorted(s.prog), ctype: sorted(s.ctype), topic: sorted(s.topic),
      org: sorted(s.org), lead: sorted(s.lead), pm: sorted(s.pm), tpm: sorted(s.tpm),
    };
  }, [projects, canonical, courseNames]);

  const filtered = useMemo(() => projects.filter((p) => matchesFilters(p, filters, ctx)), [projects, filters, ctx]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageIdx = Math.min(page, pages - 1);
  const pageRows = filtered.slice(pageIdx * PAGE_SIZE, (pageIdx + 1) * PAGE_SIZE);
  const counts: Record<View, number> = {
    all: projects.length,
    mine: projects.filter(isMine).length,
    missing: projects.filter((p) => (missingById.get(p.id) ?? []).length > 0).length,
  };

  // Selection only ever holds rows this admin may edit, and drops rows that vanished.
  useEffect(() => {
    setSelected((s) => {
      const ok = new Set(projects.filter(editable).map((p) => p.id));
      const next = new Set([...s].filter((id) => ok.has(id)));
      return next.size === s.size ? s : next;
    });
  }, [projects, editable]);
  const selectedProjects = useMemo(() => projects.filter((p) => selected.has(p.id)), [projects, selected]);
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const selectableOnPage = pageRows.filter(editable);
  const allOnPage = selectableOnPage.length > 0 && selectableOnPage.every((p) => selected.has(p.id));
  const toggleAllOnPage = () =>
    setSelected((s) => {
      const n = new Set(s);
      for (const p of selectableOnPage) {
        if (allOnPage) n.delete(p.id);
        else n.add(p.id);
      }
      return n;
    });

  // ── Actions ─────────────────────────────────────────────────────────────
  const toggleFeatured = async (p: Project) => {
    setStarBusy(p.id);
    setResult(null);
    const res = await fetch(`/api/projects/${p.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ featured: !p.featured }),
    }).catch(() => null);
    if (res?.ok) setProjects((ps) => ps.map((x) => (x.id === p.id ? { ...x, featured: !p.featured } : x)));
    else setResult({ tone: "error", title: `${p.title} was not ${p.featured ? "unfeatured" : "featured"}: ${await serverError(res)}.` });
    setStarBusy(null);
  };

  const copyPublicLink = async (p: Project) => {
    setMenuFor(null);
    const url = `${window.location.origin}/projects/${p.id}`;
    const ok = await copyText(url);
    const note = visOf(p) === "public" ? "" : ` It is ${VISIBILITY_LABEL[visOf(p)]}, so the public sees nothing there until it is added to the public gallery.`;
    setResult({
      tone: ok ? "neutral" : "error",
      title: ok ? `Copied the public link to ${p.title}.` : "Couldn't copy the link. Select it here:",
      body: <><span style={{ font: "400 12px var(--mono)", overflowWrap: "anywhere" }}>{url}</span>{note}</>,
    });
  };

  const runVisibility = async (plan: VisPlan) => {
    setBusy(true);
    const results = await Promise.all(
      plan.move.map(async (p) => {
        const res = await fetch(`/api/projects/${p.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ visibility: plan.target }),
        }).catch(() => null);
        return { p, ok: !!res?.ok, error: res?.ok ? "" : await serverError(res) };
      })
    );
    const ok = results.filter((r) => r.ok).length;
    const failed = results.filter((r) => !r.ok);
    setBusy(false);
    setVisPlan(null);
    setSelected(new Set());
    setResult({
      tone: failed.length ? "error" : "neutral",
      title: ok ? `${plural(ok, "project")} ${DONE[plan.target]}. ${WORDS.nobodyEmailed}` : `Nothing changed. ${WORDS.nobodyEmailed}`,
      body: (plan.skip.length > 0 || failed.length > 0) && (
        <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
          {plan.skip.map((s) => <li key={s.project.id}><strong>{s.project.title}</strong> {s.reason}</li>)}
          {failed.map((f) => <li key={f.p.id}><strong>{f.p.title}</strong> was not changed: {f.error}.</li>)}
        </ul>
      ),
    });
    await load();
  };

  const chooseVisibility = (target: VisTarget) => {
    setVisMenu(false);
    setResult(null);
    const plan = planVisibility(selectedProjects, target);
    if (plan.move.length === 0) {
      setResult({
        tone: "neutral",
        title: `Nothing changed. ${WORDS.nobodyEmailed}`,
        body: (
          <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
            {plan.skip.map((s) => <li key={s.project.id}><strong>{s.project.title}</strong> {s.reason}</li>)}
          </ul>
        ),
      });
    } else if (visibilityNeedsConfirm(target)) setVisPlan(plan);
    else void runVisibility(plan);
  };

  const runDelete = async (list: Project[]) => {
    setBusy(true);
    const results = await Promise.all(
      list.map(async (p) => {
        const res = await fetch(`/api/projects/${p.id}`, { method: "DELETE" }).catch(() => null);
        return { p, ok: !!res?.ok, error: res?.ok ? "" : await serverError(res) };
      })
    );
    const ok = results.filter((r) => r.ok);
    const failed = results.filter((r) => !r.ok);
    setBusy(false);
    setDeleting(null);
    setSelected(new Set());
    setResult({
      tone: failed.length ? "error" : "neutral",
      title: ok.length
        ? `Deleted ${ok.length === 1 ? ok[0].p.title : plural(ok.length, "project")}. ${WORDS.nobodyEmailed}`
        : "Nothing was deleted.",
      body: (
        <>
          {ok.length > 0 && <>You can restore {ok.length === 1 ? "it" : "them"} from <Link className="link" href="/admin/deleted-projects">Recently deleted</Link> for 30 days.</>}
          {failed.length > 0 && (
            <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
              {failed.map((f) => <li key={f.p.id}><strong>{f.p.title}</strong> was not deleted: {f.error}.</li>)}
            </ul>
          )}
        </>
      ),
    });
    await load();
  };

  // ── Pieces ──────────────────────────────────────────────────────────────
  const wrapCell = (p: Project) => {
    const w = wrapUps[p.id] ?? (wrapFailed ? null : NOT_STARTED);
    if (!w) return <span style={{ color: "var(--ink-4)", fontSize: 13 }}>Didn&rsquo;t load</span>;
    const pill = <StatePill state={w} />;
    return (
      <span style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
        {w.href ? <Link href={w.href} style={{ textDecoration: "none", borderRadius: 999 }}>{pill}</Link> : pill}
        {w.tags.map((t) => <Tag key={t} kind={t} />)}
      </span>
    );
  };

  const clientLine = (p: Project) => {
    const client = p.partner?.trim() || <span style={{ color: "var(--ink-4)" }}>No client organisation</span>;
    if (editable(p)) return <span style={sub}>{client}</span>;
    return (
      <span style={{ ...sub, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        {client} · <span title="Admin-only" style={{ display: "inline-flex" }}><LockIcon /></span> Another team&rsquo;s project ({orgLabel(p.ownerOrg ?? "spark")})
      </span>
    );
  };

  const rowMenu = (p: Project) => {
    const open = menuFor === p.id;
    const can = editable(p);
    return (
      <div style={{ position: "relative" }}>
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`More actions for ${p.title}`}
          onClick={() => setMenuFor(open ? null : p.id)}
          style={{
            width: narrow ? 44 : 36, height: narrow ? 44 : 36, padding: 0, border: `1px solid ${open ? "var(--ink)" : "var(--field)"}`,
            borderRadius: 6, background: "#fff", color: "var(--ink)", fontSize: 16, cursor: "pointer",
          }}
        >
          ⋯
        </button>
        <Menu label={`Actions for ${p.title}`} open={open} onClose={() => setMenuFor(null)}>
          {narrow && can && (
            <MenuItem onClick={() => { toggle(p.id); setMenuFor(null); }}>{selected.has(p.id) ? "Deselect" : "Select"}</MenuItem>
          )}
          <MenuItem href={projectHref(p.id, filters, missingById.get(p.id) ?? [])}>Open</MenuItem>
          <MenuItem onClick={() => copyPublicLink(p)}>Copy public link</MenuItem>
          {can ? (
            <>
              <MenuItem onClick={() => { setMenuFor(null); setResult(null); setMerge({ a: p, b: null }); }}>Merge with…</MenuItem>
              <MenuItem danger onClick={() => { setMenuFor(null); setResult(null); setDeleting([p]); }}>{WORDS.deletePermanent}…</MenuItem>
            </>
          ) : (
            <p style={{ margin: 0, padding: "8px 10px", fontSize: 13, color: "var(--ink-3)" }}>
              Owned by {orgLabel(p.ownerOrg ?? "spark")}. Ask one of their admins to merge or delete it.
            </p>
          )}
        </Menu>
      </div>
    );
  };

  const chips = (p: Project) => (
    <MissingChips
      fields={missingById.get(p.id) ?? []}
      hrefFor={(f) => projectHref(p.id, filters, missingById.get(p.id) ?? [], f)}
      compact={narrow}
    />
  );

  const desktopRow = (p: Project, last: boolean) => {
    const can = editable(p);
    const on = selected.has(p.id);
    return (
      <div
        key={p.id}
        role="row"
        className={on ? undefined : "row-hover"}
        style={{ ...rowBase, ...(on ? { background: "var(--teal-tint)" } : null), ...(last ? { borderBottom: 0 } : null) }}
      >
        <span role="cell">
          {can && <input type="checkbox" checked={on} onChange={() => toggle(p.id)} aria-label={`Select ${p.title}`} style={check} />}
        </span>
        <span role="cell">
          {can && (
            <button
              type="button"
              aria-pressed={!!p.featured}
              aria-label={`Featured: ${p.title}`}
              title={p.featured ? "Featured. Click to unfeature." : "Not featured. Click to feature."}
              disabled={starBusy === p.id}
              onClick={() => toggleFeatured(p)}
              style={{ width: 24, height: 24, padding: 0, border: 0, background: "none", fontSize: 16, cursor: "pointer", color: p.featured ? "var(--teal-deep)" : "var(--ink-4)" }}
            >
              {p.featured ? "★" : "☆"}
            </button>
          )}
        </span>
        <span role="cell" style={{ minWidth: 0 }}>
          <Link href={projectHref(p.id, filters, missingById.get(p.id) ?? [])} style={{ fontWeight: 600, color: "var(--ink)", textDecoration: "none", overflowWrap: "anywhere" }}>
            {p.title}
          </Link>
          {clientLine(p)}
        </span>
        <span role="cell" style={semStyle}>{semestersLabel(p)}</span>
        <span role="cell"><VisibilityLabel value={visOf(p)} /></span>
        <span role="cell">{wrapCell(p)}</span>
        <span role="cell" style={{ minWidth: 0 }}>{chips(p)}</span>
        <span role="cell">{rowMenu(p)}</span>
      </div>
    );
  };

  const narrowRow = (p: Project, last: boolean) => {
    const on = selected.has(p.id);
    return (
      <div
        key={p.id}
        role="listitem"
        style={{
          display: "grid", gridTemplateColumns: "minmax(0,1fr) auto 44px", gap: "6px 16px", alignItems: "center",
          padding: "14px 16px", borderBottom: last ? 0 : "1px solid var(--line-soft)", ...(on ? { background: "var(--teal-tint)" } : null),
        }}
      >
        <Link href={projectHref(p.id, filters, missingById.get(p.id) ?? [])} className="row-hover" style={{ color: "var(--ink)", textDecoration: "none", minHeight: 44, minWidth: 0 }}>
          <span style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{on && <span style={srOnly}>Selected: </span>}{p.title}</span>
          {editable(p) ? (
            <span style={sub}>{p.partner?.trim() || "No client organisation"}{semestersLabel(p) && ` · ${semestersLabel(p)}`}</span>
          ) : (
            <span style={{ ...sub, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              {p.partner} · <LockIcon /> Another team&rsquo;s project
            </span>
          )}
        </Link>
        <VisibilityLabel value={visOf(p)} />
        {rowMenu(p)}
        {/* Its own line under the title (not inside the Link: the pill can be a link). */}
        <span style={{ gridColumn: 1 }}>{wrapCell(p)}</span>
        {(missingById.get(p.id) ?? []).length > 0 && <span style={{ gridColumn: "1 / -1" }}>{chips(p)}</span>}
      </div>
    );
  };

  // ── Filters ─────────────────────────────────────────────────────────────
  const moreCount = moreFilterCount(filters);
  const mainFilters = (
    <>
      <Select id="pf-s" label="Semester" value={filters.term} onChange={(v) => set({ term: v })}>
        <option value="">Any semester</option>
        {opts(options.term)}
      </Select>
      <Select id="pf-v" label="Who can see it" value={filters.vis} onChange={(v) => set({ vis: v as Filters["vis"] })}>
        <option value="">Any</option>
        {(["hidden", "internal", "public", "restricted"] as const).map((v) => <option key={v} value={v}>{VISIBILITY_LABEL[v]}</option>)}
      </Select>
      <Select id="pf-m" label="Missing info" value={filters.miss} onChange={(v) => set({ miss: v as Filters["miss"] })}>
        <option value="">Any</option>
        {MISSING_FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
      </Select>
      <Select id="pf-o" label="Whose" value={filters.whose} onChange={(v) => set({ whose: v as Filters["whose"] })}>
        <option value="team">My team</option>
        <option value="mine">Mine</option>
        <option value="all">Everyone&rsquo;s</option>
      </Select>
    </>
  );
  const moreFilters = (
    <div style={{ display: "grid", gridTemplateColumns: narrow ? "repeat(2,minmax(0,1fr))" : "repeat(4,minmax(0,1fr))", gap: 12 }}>
      {narrow && mainFilters}
      <Select id="mf-1" label="Discipline" value={filters.disc} onChange={(v) => set({ disc: v })}><option value="">Any</option>{opts(options.disc)}</Select>
      <Select id="mf-2" label="Program" value={filters.prog} onChange={(v) => set({ prog: v })}><option value="">Any</option>{opts(options.prog)}</Select>
      <Select id="mf-3" label="Client type" value={filters.ctype} onChange={(v) => set({ ctype: v })}><option value="">Any</option>{opts(options.ctype)}</Select>
      <Select id="mf-4" label="Topic" value={filters.topic} onChange={(v) => set({ topic: v })}><option value="">Any</option>{opts(options.topic)}</Select>
      <Select id="mf-5" label="Owning team" value={filters.org} onChange={(v) => set({ org: v })}>
        <option value="">Any</option>
        {options.org.map((o) => <option key={o} value={o}>{orgLabel(o)}</option>)}
      </Select>
      <Select id="mf-6" label="Program lead" value={filters.lead} onChange={(v) => set({ lead: v })}><option value="">Any</option>{opts(options.lead)}</Select>
      <Select id="mf-7" label="PM" value={filters.pm} onChange={(v) => set({ pm: v })}><option value="">Any</option>{opts(options.pm)}</Select>
      <Select id="mf-8" label="TPM" value={filters.tpm} onChange={(v) => set({ tpm: v })}><option value="">Any</option>{opts(options.tpm)}</Select>
      <fieldset style={{ gridColumn: "1 / -1", margin: 0, padding: 0, border: 0, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <legend style={{ float: "left", padding: 0, marginRight: 8, ...monoLabel }}>Missing fields</legend>
        {(["any", "all"] as const).map((m) => (
          <label key={m} style={{ display: "flex", gap: 6, alignItems: "center", marginRight: m === "all" ? 8 : 0, minHeight: narrow ? 44 : undefined }}>
            <input type="radio" name="pf-anyall" checked={filters.mode === m} onChange={() => set({ mode: m })} style={check} />
            {m === "any" ? "any of" : "all of"}
          </label>
        ))}
        {MISSING_FIELDS.map((f) => {
          const on = filters.fields.includes(f.key);
          return (
            <button
              key={f.key}
              type="button"
              aria-pressed={on}
              onClick={() => set({ fields: on ? filters.fields.filter((k) => k !== f.key) : [...filters.fields, f.key] })}
              style={{
                display: "inline-flex", alignItems: "center", minHeight: narrow ? 44 : 22, padding: "0 8px", borderRadius: 4,
                font: "500 12px var(--body)", cursor: "pointer",
                background: on ? "var(--amber-ink)" : "var(--amber-fill)", color: on ? "#fff" : "var(--amber-ink)",
                border: "1px solid var(--amber-ink)", borderColor: on ? "var(--amber-ink)" : "var(--amber-fill)",
              }}
            >
              {on && "✓ "}{f.label}
            </button>
          );
        })}
      </fieldset>
    </div>
  );
  const searchBox = (
    <input
      id="pf-q"
      type="search"
      className="fld"
      aria-label={narrow ? "Search projects" : undefined}
      placeholder="Project or client organisation"
      value={filters.q}
      onChange={(e) => set({ q: e.target.value })}
      style={{ minWidth: 0, ...(narrow ? { height: 44 } : null) }}
    />
  );
  const summary = describeFilters({ ...filters, q: "" }).join(", ");

  // ── Body ────────────────────────────────────────────────────────────────
  let body: ReactNode;
  if (status !== "ready") {
    body = <LoadState status={status} what="projects" errorText="Nothing was changed. Your filters are kept." onRetry={retry} />;
  } else if (projects.length === 0) {
    body = (
      <LoadState
        status="empty"
        empty={{
          title: "No projects yet.",
          body: "Add this semester's projects from the tracker CSV, from project briefs (PD), or type one in.",
          action: <Link href="/admin/import" className="btn btn-primary">Add projects</Link>,
        }}
      />
    );
  } else if (filtered.length === 0) {
    const words = describeFilters(filters);
    body = hasFilters(filters) ? (
      <LoadState
        status="empty"
        empty={{
          title: "No projects match these filters.",
          body: `${words.join(" · ")}. Try fewer filters.`,
          action: <button type="button" className="btn btn-secondary" onClick={clearFilters}>Clear filters</button>,
        }}
      />
    ) : filters.view === "mine" ? (
      <LoadState
        status="empty"
        empty={{
          title: "No projects are yours yet.",
          body: "Projects where you are the program lead, PM or TPM, or whose wrap-up is waiting on you, show here.",
          action: <button type="button" className="btn btn-secondary" onClick={() => set({ view: "all" })}>See all projects</button>,
        }}
      />
    ) : (
      <LoadState
        status="empty"
        empty={{
          title: "No project is missing info.",
          body: "Every project has all seven fields.",
          action: <button type="button" className="btn btn-secondary" onClick={() => set({ view: "all" })}>See all projects</button>,
        }}
      />
    );
  } else if (narrow) {
    body = (
      <>
        <div role="list" aria-label="Projects" style={card}>
          {pageRows.map((p, i) => narrowRow(p, i === pageRows.length - 1))}
        </div>
        <p style={{ margin: "14px 0 0", fontSize: 13, color: "var(--ink-3)" }}>
          Select and bulk actions are in each row&rsquo;s ⋯ menu at this width.
        </p>
      </>
    );
  } else {
    body = (
      <div role="table" aria-label="Projects" style={{ ...card, display: "grid", gridTemplateColumns: GRID }}>
        <div role="row" style={{ ...rowBase, padding: "10px 16px", borderBottom: "1px solid var(--line)", ...monoLabel }}>
          <span role="columnheader">
            {selectableOnPage.length > 0 && (
              <input type="checkbox" checked={allOnPage} onChange={toggleAllOnPage} aria-label="Select all on this page" style={check} />
            )}
          </span>
          <span role="columnheader"><span style={srOnly}>Featured</span></span>
          <span role="columnheader">Project · client organisation</span>
          <span role="columnheader">Semesters</span>
          <span role="columnheader">Who can see it</span>
          <span role="columnheader">Wrap-up</span>
          <span role="columnheader">Missing info</span>
          <span role="columnheader"><span style={srOnly}>Actions</span></span>
        </div>
        {pageRows.map((p, i) => desktopRow(p, i === pageRows.length - 1))}
      </div>
    );
  }

  const n = selected.size;
  const visTitle = (plan: VisPlan) => {
    const total = plan.move.length + plan.skip.length;
    const k = plan.move.length;
    const of = plan.skip.length ? `${k} of ${total} projects` : plural(k, "project");
    return plan.target === "public" ? `Add ${of} to the public gallery?` : `Move ${of} back to draft?`;
  };

  return (
    <div className="content">
      <PageTitle
        eyebrow={status === "ready" ? plural(projects.length, "project") : "Projects"}
        title="Projects"
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Link href="/admin/deleted-projects" className="btn btn-secondary">Recently deleted</Link>
            <Link href="/admin/import" className="btn btn-primary">Add projects</Link>
          </div>
        }
      />

      <div role="tablist" aria-label="Views" style={{ display: "flex", gap: 28, borderBottom: "1px solid var(--line)", marginBottom: 20, flexWrap: "wrap" }}>
        {([["all", "All"], ["mine", "Mine"], ["missing", WORDS.missingInfo]] as [View, string][]).map(([v, label]) => {
          const on = filters.view === v;
          return (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => set({ view: v })}
              style={{
                padding: "0 0 10px", minHeight: narrow ? 44 : undefined, border: 0, borderBottom: `2px solid ${on ? "var(--ink)" : "transparent"}`,
                background: "none", font: `${on ? 600 : 500} 15px var(--body)`, color: on ? "var(--ink)" : "var(--ink-2)", cursor: "pointer",
              }}
            >
              {label}{" "}
              {status === "ready" && <span style={{ font: "400 12px var(--mono)", color: "var(--ink-2)" }}>{counts[v]}</span>}
            </button>
          );
        })}
      </div>

      {narrow ? (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: 10, marginBottom: 16 }}>
          {searchBox}
          <FilterBar
            label={
              <span style={{ maxWidth: 300, overflow: "hidden", textOverflow: "ellipsis" }}>
                Filters{summary && ` · ${summary}`}
              </span>
            }
          >
            {moreFilters}
          </FilterBar>
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1.5fr) repeat(4,minmax(0,1fr)) auto", gap: 12, alignItems: "end", marginBottom: 12 }}>
          <div style={fieldCol}>
            <label htmlFor="pf-q" style={monoLabel}>Search</label>
            {searchBox}
          </div>
          {mainFilters}
          <FilterBar label="More filters" activeCount={moreCount} defaultOpen={moreCount > 0}>
            {moreFilters}
          </FilterBar>
        </div>
      )}
      {!narrow && (
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--ink-3)" }}>
          Filters stay as you left them when you come back.{" "}
          {hasFilters(filters) && <button type="button" className="tlink" onClick={clearFilters}>Clear filters</button>}
        </p>
      )}

      {result && (
        <div style={{ marginBottom: 16 }}>
          <ResultCard title={result.title} tone={result.tone}>{result.body}</ResultCard>
        </div>
      )}
      {status === "ready" && wrapFailed && <PartialLoad what="the wrap-up column" onRetry={retry} />}

      {body}

      {n > 0 && (
        <div
          role="region"
          aria-label="Bulk actions"
          style={{
            position: "sticky", bottom: 16, zIndex: 10, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap",
            marginTop: 16, padding: "10px 12px 10px 20px", background: "var(--teal-ink)", borderRadius: 8, color: "#fff",
          }}
        >
          <span style={{ fontWeight: 600 }}>{plural(n, "project")} selected</span>
          <span style={{ flex: 1 }} />
          <div style={{ position: "relative" }}>
            <button
              type="button"
              className="btn btn-secondary"
              aria-haspopup="menu"
              aria-expanded={visMenu}
              disabled={busy}
              onClick={() => setVisMenu((o) => !o)}
              style={onTeal}
            >
              Set visibility…
            </button>
            <Menu label="Set visibility" open={visMenu} onClose={() => setVisMenu(false)} style={{ top: "auto", bottom: "calc(100% + 6px)", left: 0, right: "auto", width: 220 }}>
              <MenuItem onClick={() => chooseVisibility("internal")}>Make BU-visible</MenuItem>
              <MenuItem onClick={() => chooseVisibility("public")}>Add to public gallery…</MenuItem>
              <MenuItem onClick={() => chooseVisibility("hidden")}>Back to draft…</MenuItem>
            </Menu>
          </div>
          {n === 2 && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => { setResult(null); setMerge({ a: selectedProjects[0], b: selectedProjects[1] }); }}
              style={onTeal}
            >
              Merge
            </button>
          )}
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => { setResult(null); setDeleting(selectedProjects); }}>
            Delete {n}…
          </button>
          <button
            type="button"
            onClick={() => setSelected(new Set())}
            style={{ height: "var(--btn-h)", padding: "0 10px", border: 0, background: "none", color: "var(--rail-text)", font: "500 14px var(--body)", textDecoration: "underline", cursor: "pointer" }}
          >
            Clear selection
          </button>
        </div>
      )}

      {status === "ready" && filtered.length > 0 && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginTop: 16, color: "var(--ink-3)", fontSize: 13 }}>
          <span>
            Showing {pageIdx * PAGE_SIZE + 1} to {pageIdx * PAGE_SIZE + pageRows.length} of {filtered.length}
            {filters.term && ` in ${filters.term}`}
          </span>
          {pages > 1 && (
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="btn btn-secondary" disabled={pageIdx === 0} onClick={() => setPage(pageIdx - 1)}>Previous</button>
              <button type="button" className="btn btn-secondary" disabled={pageIdx >= pages - 1} onClick={() => setPage(pageIdx + 1)}>Next</button>
            </div>
          )}
        </div>
      )}

      {visPlan && (
        <ConfirmDialog
          open
          title={visTitle(visPlan)}
          busy={busy}
          confirmLabel={visPlan.target === "public" ? `Add ${visPlan.move.length} to public gallery` : `Move ${visPlan.move.length} back to draft`}
          onCancel={() => setVisPlan(null)}
          onConfirm={() => runVisibility(visPlan)}
          body={
            <div style={{ maxHeight: 280, overflowY: "auto" }}>
              {visPlan.move.map((p) => (
                <p key={p.id} style={{ margin: "0 0 6px" }}>
                  <strong style={{ fontWeight: 600, color: "var(--ink)" }}>{p.title}</strong>{" "}
                  {visPlan.target === "public"
                    ? "will be visible to everyone."
                    : visOf(p) === "public"
                      ? "leaves the public gallery and will be visible only to admins."
                      : "will be visible only to admins."}
                </p>
              ))}
              {visPlan.skip.map((s) => (
                <p key={s.project.id} style={{ margin: "0 0 6px" }}>
                  <strong style={{ fontWeight: 600, color: "var(--ink)" }}>{s.project.title}</strong> {s.reason}
                </p>
              ))}
              <p style={{ margin: "8px 0 0" }}>
                Nobody is emailed.
                {visPlan.target === "public" && (
                  <>
                    {" "}
                    <a href={`/projects/${visPlan.move[0].id}`} target="_blank" rel="noopener noreferrer" className="link">
                      Preview as the public ↗
                    </a>
                  </>
                )}
              </p>
            </div>
          }
        />
      )}

      {deleting && (
        <ConfirmDialog
          open
          danger
          busy={busy}
          title={deleting.length === 1 ? `Delete ${deleting[0].title}?` : `Delete ${deleting.length} projects?`}
          confirmLabel={`Delete ${deleting.length}`}
          onCancel={() => setDeleting(null)}
          onConfirm={() => runDelete(deleting)}
          body={
            <>
              {deleting.length > 1 && (
                <ul style={{ margin: "0 0 10px", paddingLeft: 18, maxHeight: 200, overflowY: "auto" }}>
                  {deleting.map((p) => <li key={p.id}>{p.title}</li>)}
                </ul>
              )}
              <p style={{ margin: 0 }}>
                {deleting.length === 1 ? "Its" : "Their"} semesters, screenshots and wrap-ups go with {deleting.length === 1 ? "it" : "them"}. You can restore {deleting.length === 1 ? "it" : "them"} from Recently deleted for 30 days; after that {deleting.length === 1 ? "it is" : "they are"} gone for good. Nobody is emailed.
              </p>
            </>
          }
        />
      )}

      {merge && (
        <MergeProjectsModal
          a={merge.a}
          b={merge.b}
          candidates={projects.filter((p) => editable(p) && p.id !== merge.a.id)}
          onClose={() => setMerge(null)}
          onMerged={(survivor, absorbed) => {
            setMerge(null);
            setSelected(new Set());
            setResult({
              tone: "neutral",
              title: `Merged into ${survivor.title}. ${WORDS.nobodyEmailed}`,
              body: <>&ldquo;{absorbed.title}&rdquo; was folded in and is saved under Other names. To take it back out, use Undo merge in the History of <Link className="link" href={`/admin/projects/${survivor.id}#history`}>{survivor.title}</Link>: for 30 days, and only until {survivor.title} is edited.</>,
            });
            void load();
          }}
        />
      )}
    </div>
  );
}
