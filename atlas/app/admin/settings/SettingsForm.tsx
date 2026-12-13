"use client";
// Settings → Lists and Settings → Public gallery: one form over the gallery
// settings row, saved together (PUT /api/settings, super-only). Renaming a list
// value renames it on every project that uses it, and deleting a used value can
// replace it on, or remove it from, those projects (POST /api/settings/lists,
// one transaction), after the lists themselves are saved.
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import type { FacetKey, GallerySettings } from "@/lib/types";
import { COURSE_NAMES, cleanCourseNames } from "@/lib/data";
import { useActor } from "@/components/admin/ActorContext";
import { useUnsavedGuard } from "@/components/admin/useUnsavedGuard";
import { ConfirmDialog, LoadState, SaveBar, monoLabel } from "@/components/ui";
import { plural, programEdits, programRows, sameNames, toItems, vocabEdits, type ProgramRow, type VocabChange, type VocabItem, type VocabRemoval } from "./model";

export type SettingsTab = "lists" | "gallery";
type ListKey = "disciplines" | "clientTypes" | "topics";
type Usage = Record<ListKey, Record<string, number>> & { publicProjects: number };

const OTHER = "Other";
const LISTS: { key: ListKey; title: string; noun: string }[] = [
  { key: "disciplines", title: "Disciplines", noun: "discipline" },
  { key: "clientTypes", title: "Client types", noun: "client type" },
  { key: "topics", title: "Topics", noun: "topic" },
];
const FACETS: Record<FacetKey, string> = {
  discipline: "Discipline", topic: "Topic", clientType: "Client type", program: "Program", term: "Semester",
};
const ALL_FACETS = Object.keys(FACETS) as FacetKey[];
const BADGES = [["discipline", "Discipline"], ["course", "Course code"], ["program", "Program"]] as const;

const card: CSSProperties = { background: "#fff", border: "1px solid var(--line)", borderRadius: 8 };
const itemRow: CSSProperties = {
  display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: 6, alignItems: "center",
  padding: "6px 10px", borderBottom: "1px solid var(--line-soft)",
};
const iconBtn: CSSProperties = {
  width: 28, height: 28, padding: 0, border: "1px solid var(--line)", borderRadius: 4,
  background: "#fff", color: "var(--ink-2)", cursor: "pointer",
};
const inlineInput: CSSProperties = {
  height: 32, padding: "0 6px", border: "1px solid transparent", borderRadius: 4,
  font: "14px var(--body)", background: "none", minWidth: 0, color: "var(--ink)",
};
const field: CSSProperties = { display: "flex", flexDirection: "column", gap: 6 };
const box: CSSProperties = { width: 16, height: 16, accentColor: "var(--teal-deep)", margin: 0, flex: "none" };
const addLink: CSSProperties = {
  padding: 0, border: 0, background: "none", color: "var(--teal-deep)", font: "500 14px var(--body)", cursor: "pointer", minHeight: 24,
};

type Items = Record<ListKey, VocabItem[]>;
type Removals = Record<ListKey, VocabRemoval[]>;
type ListChange = VocabChange & { list: ListKey };
type AskDelete = { list: ListKey; i: number; value: string; n: number; choice: "replace" | "remove" | "list"; to: string };
const NO_REMOVALS: Removals = { disciplines: [], clientTypes: [], topics: [] };
const itemsFrom = (s: GallerySettings): Items => ({
  disciplines: toItems(s.disciplines),
  clientTypes: toItems(s.clientTypes),
  topics: toItems((s.topics ?? []).filter((t) => t !== OTHER)),
});
const facetOrder = (s: GallerySettings): FacetKey[] => {
  const o = (s.facetOrder ?? []).filter((k) => k in FACETS);
  return [...o, ...ALL_FACETS.filter((k) => !o.includes(k))];
};

function UpDown({ i, n, onMove, onDelete, what }: { i: number; n: number; onMove: (d: -1 | 1) => void; onDelete: () => void; what: string }) {
  return (
    <span style={{ display: "flex", gap: 2 }}>
      <button type="button" style={iconBtn} aria-label={`Move ${what} up`} disabled={i === 0} onClick={() => onMove(-1)}>↑</button>
      <button type="button" style={iconBtn} aria-label={`Move ${what} down`} disabled={i === n - 1} onClick={() => onMove(1)}>↓</button>
      <button type="button" style={iconBtn} aria-label={`Delete ${what} (permanent)`} onClick={onDelete}>×</button>
    </span>
  );
}
const swap = <T,>(xs: T[], i: number, d: number): T[] => {
  const j = i + d;
  if (j < 0 || j >= xs.length) return xs;
  const next = [...xs];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
};

export default function SettingsForm({ tab }: { tab: SettingsTab }) {
  const canEdit = !!useActor()?.isSuper;
  const [saved, setSaved] = useState<GallerySettings | null>(null);
  const [s, setS] = useState<GallerySettings | null>(null);
  const [items, setItems] = useState<Items | null>(null);
  const [programs, setPrograms] = useState<ProgramRow[] | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [savedNote, setSavedNote] = useState("");
  const [pendingChanges, setPendingChanges] = useState<ListChange[]>([]);
  const [removals, setRemovals] = useState<Removals>(NO_REMOVALS);
  const [askDelete, setAskDelete] = useState<AskDelete | null>(null);
  const [focusNew, setFocusNew] = useState<string | null>(null);

  const loadUsage = useCallback(() => {
    fetch("/api/settings/lists").then((r) => (r.ok ? r.json() : null)).then((u) => u && setUsage(u)).catch(() => {});
  }, []);
  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await fetch("/api/settings");
      if (!r.ok) throw new Error();
      const got: GallerySettings = await r.json();
      const norm = { ...got, programs: got.programs ?? [], facetOrder: facetOrder(got) };
      setSaved(norm); setS(norm); setItems(itemsFrom(norm)); setPrograms(programRows(COURSE_NAMES, norm.courseNames)); setRemovals(NO_REMOVALS);
    } catch {
      setFailed(true);
    }
    loadUsage();
  }, [loadUsage]);
  useEffect(() => { load(); }, [load]);

  // What a save would write, and what blocks it.
  const edits = useMemo(
    () => (items ? LISTS.map((l) => ({ ...l, ...vocabEdits(items[l.key], l.noun, removals[l.key], l.key === "topics" ? [OTHER] : []) })) : []),
    [items, removals]
  );
  const progEdit = useMemo(() => programEdits(programs ?? [], COURSE_NAMES), [programs]);
  const next: GallerySettings | null = s && items
    ? {
        ...s,
        courseNames: progEdit.courseNames,
        disciplines: edits[0].values,
        clientTypes: edits[1].values,
        topics: [...edits[2].values.filter((t) => t.toLowerCase() !== OTHER.toLowerCase()), OTHER],
      }
    : null;
  const savedTopics = saved ? [...(saved.topics ?? []).filter((t) => t !== OTHER), OTHER] : [];
  const programsChanged = !!next && !!saved && !sameNames(next.courseNames, cleanCourseNames(saved.courseNames));
  const listsChanged = programsChanged || (!!next && !!saved &&
    JSON.stringify([next.disciplines, next.clientTypes, next.topics]) !== JSON.stringify([saved.disciplines, saved.clientTypes, savedTopics]));
  const galleryChanged = !!next && !!saved &&
    JSON.stringify([next.intro, next.heroStats, next.facetOrder, next.showFacets, next.thumbBadge]) !==
    JSON.stringify([saved.intro, saved.heroStats, saved.facetOrder, saved.showFacets, saved.thumbBadge]);
  const dirty = canEdit && (listsChanged || galleryChanged);
  const blocked =
    edits.find((e) => e.error)?.error ??
    progEdit.error ??
    (edits.find((e) => e.values.length === 0 && e.key !== "topics") ? `Keep at least one ${edits.find((e) => !e.values.length)!.noun}.` : null);

  // Renames, replacements and removals on the projects: one request, one transaction.
  const applyChanges = async (changes: ListChange[]): Promise<string> => {
    if (!changes.length) return "";
    const r = await fetch("/api/settings/lists", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ changes }),
    });
    if (r.status === 409) {
      // Someone changed the lists in between; retrying the same changes can't work.
      setPendingChanges([]);
      throw new Error("the lists were saved, but someone changed them meanwhile, so no projects were changed. Reload the page and rename or delete again");
    }
    if (!r.ok) {
      setPendingChanges(changes);
      throw new Error("the lists were saved, but no projects were changed yet. Press Retry updating projects");
    }
    setPendingChanges([]);
    const d: { changed: (VocabChange & { projects: number })[] } = await r.json();
    return d.changed
      .map((x) => x.to === null
        ? `"${x.from}" was removed from ${plural(x.projects, "project")}.`
        : `"${x.from}" became "${x.to}" on ${plural(x.projects, "project")}.`)
      .join(" ") + " ";
  };

  const save = async (): Promise<boolean> => {
    if (!next || !canEdit || blocked) return false;
    setSaving(true);
    setSaveError(null);
    const changes: ListChange[] = edits.flatMap((e) => e.changes.map((c) => ({ list: e.key, ...c })));
    try {
      const r = await fetch("/api/settings", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error ?? "the server said no");
      const norm = { ...d.settings, programs: d.settings.programs ?? [], facetOrder: facetOrder(d.settings) } as GallerySettings;
      setSaved(norm); setS(norm); setItems(itemsFrom(norm)); setPrograms(programRows(COURSE_NAMES, norm.courseNames)); setRemovals(NO_REMOVALS);
      const note = await applyChanges(changes);
      setSavedNote(`${note}${listsChanged && !galleryChanged && !programsChanged ? "Nobody was emailed." : "The public gallery shows this now. Nobody was emailed."}`);
      setSavedAt(new Date());
      loadUsage();
      return true;
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "the connection dropped");
      return false;
    } finally {
      setSaving(false);
    }
  };
  const retryChanges = async () => {
    setSaving(true);
    try {
      const note = await applyChanges(pendingChanges);
      setSaveError(null);
      setSavedNote(`${note}Nobody was emailed.`);
      setSavedAt(new Date());
      loadUsage();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "the connection dropped");
    } finally {
      setSaving(false);
    }
  };

  const changed = [listsChanged && "Lists", galleryChanged && "Public gallery"].filter((x): x is string => !!x);
  const { dialog } = useUnsavedGuard(dirty, { onSave: save, changed });

  if (!s || !items || !programs || !next) {
    return <LoadState status={failed ? "error" : "loading"} what="settings" onRetry={load} />;
  }

  const setList = (k: ListKey, xs: VocabItem[]) => setItems({ ...items, [k]: xs });
  const remove = (k: ListKey, i: number) => {
    const it = items[k][i];
    const n = it.orig ? usage?.[k]?.[it.orig] ?? 0 : 0;
    if (n > 0) setAskDelete({ list: k, i, value: it.orig!, n, choice: "list", to: "" });
    else setList(k, items[k].filter((_, j) => j !== i));
  };
  // What a deleted value can be replaced with: the other saved values (by saved
  // name, shown as currently typed), and "Other" for topics.
  const targets = (a: AskDelete) => [
    ...items[a.list].flatMap((x, j) => (j !== a.i && x.orig !== null && x.value.trim() ? [{ orig: x.orig, label: x.value.trim() }] : [])),
    ...(a.list === "topics" ? [{ orig: OTHER, label: OTHER }] : []),
  ];
  const labelOf = (k: ListKey, orig: string) => items[k].find((x) => x.orig === orig)?.value.trim() || orig;
  const confirmDelete = (a: AskDelete) => {
    const to = a.choice === "replace" ? a.to || targets(a)[0]?.orig : null;
    setList(a.list, items[a.list].filter((_, j) => j !== a.i));
    if (a.choice !== "list" && to !== undefined) {
      setRemovals({ ...removals, [a.list]: [...removals[a.list].filter((r) => r.from !== a.value), { from: a.value, to, at: a.i }] });
    }
    setAskDelete(null);
  };
  const undoRemoval = (k: ListKey, r: VocabRemoval) => {
    setRemovals({ ...removals, [k]: removals[k].filter((x) => x !== r) });
    if (items[k].some((x) => x.value.trim() === r.from)) return;
    const at = Math.min(r.at ?? items[k].length, items[k].length);
    setList(k, [...items[k].slice(0, at), { orig: r.from, value: r.from }, ...items[k].slice(at)]);
  };
  const queued = LISTS.flatMap(({ key }) =>
    removals[key].filter((r) => !items[key].some((x) => x.value.trim() === r.from)).map((r) => ({ key, r }))
  );
  const order = s.facetOrder ?? ALL_FACETS;
  const shown = order.filter((k) => s.showFacets[k]);
  const hiddenFacets = order.filter((k) => !s.showFacets[k]);
  const setFacets = (shownKeys: FacetKey[], show: Record<FacetKey, boolean>) =>
    setS({ ...s, facetOrder: [...shownKeys, ...ALL_FACETS.filter((k) => !shownKeys.includes(k))], showFacets: show });
  const intro = s.intro ?? { eyebrow: "", heading: "", body: "" };

  const lists = (
    <>
      <p style={{ margin: "0 0 20px", color: "var(--ink-2)", maxWidth: 680 }}>
        These lists are shared by both teams and feed the pickers on project pages, the wrap-up form and the gallery filters. Super admins edit them.
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 16, alignItems: "start" }}>
        {LISTS.map(({ key, title, noun }, li) => {
          const xs = items[key];
          const count = xs.filter((x) => x.orig !== null || x.value.trim()).length + (key === "topics" ? 1 : 0);
          const card_ = (
            <section key={key} style={card} aria-labelledby={`ls-${key}`}>
              <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)", display: "flex", justifyContent: "space-between" }}>
                <h2 id={`ls-${key}`} style={{ margin: 0, font: "600 16px var(--display)" }}>{title}</h2>
                <span style={{ font: "400 12px var(--mono)", color: "var(--ink-2)" }}>{count}</span>
              </div>
              {xs.map((it, i) => {
                const n = it.orig ? usage?.[key]?.[it.orig] : undefined;
                const id = `${key}-${i}`;
                return (
                  <div key={i} style={itemRow}>
                    <input
                      aria-label={`${title.replace(/s$/, "")} ${i + 1}`} style={inlineInput} value={it.value}
                      autoFocus={focusNew === id} title={n != null ? `${plural(n, "project")} use this` : undefined}
                      onChange={(e) => setList(key, xs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
                    />
                    <UpDown i={i} n={xs.length} what={it.value || noun}
                      onMove={(d) => setList(key, swap(xs, i, d))} onDelete={() => remove(key, i)} />
                  </div>
                );
              })}
              {key === "topics" && (
                <div style={itemRow}>
                  <span style={{ padding: "0 6px", lineHeight: "32px" }}>
                    {OTHER} <span style={{ color: "var(--ink-3)", fontSize: 13 }}>always last, can&rsquo;t be deleted</span>
                  </span>
                  <span />
                </div>
              )}
              <div style={{ padding: "8px 16px" }}>
                <button type="button" style={addLink} onClick={() => { setFocusNew(`${key}-${xs.length}`); setList(key, [...xs, { orig: null, value: "" }]); }}>
                  + Add a {noun}
                </button>
              </div>
            </section>
          );
          // Programs sit second, as in the design.
          return li === 0 ? [card_, <ProgramsCard key="programs" rows={programs} onChange={setPrograms} />] : card_;
        })}
      </div>
      {queued.length > 0 && (
        <div role="status" style={{ ...card, margin: "16px 0 0", padding: "12px 16px", maxWidth: 680 }}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>When you save, these projects change too</div>
          {queued.map(({ key, r }) => (
            <div key={`${key}-${r.from}`} style={{ display: "flex", gap: 12, alignItems: "baseline", flexWrap: "wrap" }}>
              <span>
                {r.to === null ? `Remove "${r.from}" from` : `Replace "${r.from}" with "${labelOf(key, r.to)}" on`}{" "}
                {plural(usage?.[key]?.[r.from] ?? 0, "project")}
              </span>
              <button type="button" className="tlink" onClick={() => undoRemoval(key, r)} aria-label={`Undo deleting ${r.from}`}>Undo</button>
            </div>
          ))}
        </div>
      )}
      <p style={{ margin: "12px 0 0", color: "var(--ink-3)", fontSize: 13 }}>
        Renaming an item renames it on every project that uses it when you save. Deleting an item that projects use asks whether to replace it on those projects with another item, remove it from them, or only take it off the list.
      </p>
    </>
  );

  const gallery = (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 40, alignItems: "start" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <div style={field}>
          <label htmlFor="pg-eb" style={{ fontWeight: 500 }}>Eyebrow</label>
          <input id="pg-eb" className="fld" value={intro.eyebrow} onChange={(e) => setS({ ...s, intro: { ...intro, eyebrow: e.target.value } })} />
        </div>
        <div style={field}>
          <label htmlFor="pg-h" style={{ fontWeight: 500 }}>Headline</label>
          <input id="pg-h" className="fld" value={intro.heading} onChange={(e) => setS({ ...s, intro: { ...intro, heading: e.target.value } })} />
        </div>
        <div style={field}>
          <label htmlFor="pg-i" style={{ fontWeight: 500 }}>Intro copy</label>
          <textarea id="pg-i" className="fld" rows={3} value={intro.body} onChange={(e) => setS({ ...s, intro: { ...intro, body: e.target.value } })} />
        </div>

        <fieldset style={{ margin: 0, padding: 0, border: 0 }}>
          <legend style={{ fontWeight: 500, padding: 0, marginBottom: 8 }}>Hero stats</legend>
          <div style={card}>
            {(s.heroStats ?? []).map((h, i, all) => {
              const set = (patch: Partial<typeof h>) => setS({ ...s, heroStats: all.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
              const live = h.metric === "projects" ? `${(usage?.publicProjects ?? 0).toLocaleString()} public` : "live count";
              return (
                <div key={h.metric} style={{ padding: "10px 16px", borderBottom: i < all.length - 1 ? "1px solid var(--line-soft)" : 0, display: "grid", gap: 8 }}>
                  <label style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: 6, alignItems: "center" }}>
                    <span>{h.metric === "projects" ? "Projects" : "Students"} <span style={{ font: "400 12px var(--mono)", color: "var(--ink-2)", textTransform: "uppercase" }}>{live}</span></span>
                    <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <input type="checkbox" style={box} checked={h.show} onChange={(e) => set({ show: e.target.checked })} />Show
                    </span>
                  </label>
                  <div style={{ display: "grid", gridTemplateColumns: "110px minmax(0,1fr)", gap: 8 }}>
                    <input className="fld" type="number" min={0} aria-label={`${h.metric} number (blank uses the live count)`} placeholder="Live count"
                      value={h.value ?? ""} onChange={(e) => set({ value: e.target.value === "" ? undefined : Number(e.target.value) })} />
                    <input className="fld" aria-label={`${h.metric} wording`} value={h.text} onChange={(e) => set({ text: e.target.value })}
                      placeholder={h.metric === "students" ? "student experiences" : "projects since 2019"} />
                  </div>
                </div>
              );
            })}
          </div>
        </fieldset>

        <div>
          <div id="pg-fo" style={{ fontWeight: 500, marginBottom: 8 }}>Filter order</div>
          <div style={card} role="list" aria-labelledby="pg-fo">
            {shown.map((k, i) => (
              <div key={k} role="listitem" style={{ ...itemRow, paddingLeft: 16 }}>
                <span>{i + 1} · {FACETS[k]}</span>
                <UpDown i={i} n={shown.length} what={`the ${FACETS[k]} filter`}
                  onMove={(d) => setFacets(swap(shown, i, d), s.showFacets)}
                  onDelete={() => setFacets(shown.filter((x) => x !== k), { ...s.showFacets, [k]: false })} />
              </div>
            ))}
            {!shown.length && <p style={{ margin: 0, padding: "10px 16px", color: "var(--ink-3)" }}>No filters are shown on the gallery.</p>}
          </div>
          {hiddenFacets.length > 0 && (
            <p style={{ margin: "8px 0 0", fontSize: 13, color: "var(--ink-3)", display: "flex", gap: 10, flexWrap: "wrap" }}>
              Not shown:
              {hiddenFacets.map((k) => (
                <button key={k} type="button" className="tlink" onClick={() => setFacets([...shown, k], { ...s.showFacets, [k]: true })}>+ {FACETS[k]}</button>
              ))}
            </p>
          )}
        </div>

        <fieldset style={{ margin: 0, padding: 0, border: 0, display: "flex", gap: 20, flexWrap: "wrap" }}>
          <legend style={{ fontWeight: 500, padding: 0, marginBottom: 8 }}>Badge on thumbnails</legend>
          {BADGES.map(([v, l]) => (
            <label key={v} style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input type="radio" name="badge" style={box} checked={(s.thumbBadge ?? "discipline") === v} onChange={() => setS({ ...s, thumbBadge: v })} />{l}
            </label>
          ))}
        </fieldset>
      </div>

      <div>
        <div style={{ ...monoLabel, marginBottom: 8 }}>Live preview · gallery header</div>
        <div style={{ ...card, overflow: "hidden" }} aria-label="Preview of the public gallery header">
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 24px", borderBottom: "1px solid var(--line-soft)" }}>
            <span style={{ padding: "5px 7px", background: "var(--teal-ink)", borderRadius: 8, display: "inline-flex" }}>
              <img src="/spark-logo.png" alt="BU Spark!" style={{ height: 22, width: "auto", display: "block" }} />
            </span>
            <span style={monoLabel}>{intro.eyebrow || "Project gallery"}</span>
          </div>
          <div style={{ padding: "32px 24px" }}>
            <div style={{ font: "600 34px/1.05 var(--display)", letterSpacing: "-.02em", marginBottom: 10 }}>{intro.heading}</div>
            <p style={{ margin: "0 0 20px", color: "var(--ink-2)" }}>{intro.body}</p>
            {(s.heroStats ?? []).some((h) => h.show) && (
              <div style={{ display: "flex", gap: 32, flexWrap: "wrap" }}>
                {(s.heroStats ?? []).filter((h) => h.show).map((h) => (
                  <div key={h.metric}>
                    <div style={{ font: "600 28px var(--display)" }}>
                      {(h.value ?? (h.metric === "projects" ? usage?.publicProjects : undefined))?.toLocaleString() ?? "—"}
                    </div>
                    <div style={monoLabel}>{h.text || h.metric}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div style={{ display: "flex", gap: 8, padding: "12px 24px", borderTop: "1px solid var(--line-soft)", flexWrap: "wrap" }}>
            {shown.map((k) => (
              <span key={k} style={{ display: "inline-flex", alignItems: "center", padding: "3px 9px", border: "1px solid var(--field)", borderRadius: 4, background: "#fff", font: "400 12px var(--mono)" }}>
                {FACETS[k]} ▾
              </span>
            ))}
          </div>
        </div>
        <p style={{ margin: "10px 0 0", fontSize: 13 }}><a className="link" href="/" target="_blank" rel="noreferrer">Open the public gallery ↗</a></p>
      </div>
    </div>
  );

  return (
    <>
      {!canEdit && (
        <p style={{ margin: "0 0 16px", color: "var(--ink-3)", fontSize: 13 }}>
          Only super admins can change these. You can see them; ask a super admin for a change.
        </p>
      )}
      <fieldset disabled={!canEdit} style={{ margin: 0, padding: 0, border: 0, minWidth: 0 }}>
        {tab === "lists" ? lists : gallery}
      </fieldset>
      {canEdit && (
        <SaveBar
          onSave={save} saving={saving} dirty={dirty} savedAt={savedAt} savedNote={savedNote}
          error={saveError} disabledReason={blocked}
        >
          {pendingChanges.length > 0 && !saving && (
            <button type="button" className="btn btn-secondary" onClick={retryChanges}>Retry updating projects</button>
          )}
        </SaveBar>
      )}
      {askDelete && (() => {
        const a = askDelete;
        const opts = targets(a);
        const those = `those ${plural(a.n, "project")}`;
        const radio = (choice: AskDelete["choice"], label: ReactNode, disabled = false) => (
          <label style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", color: "var(--ink)", opacity: disabled ? 0.5 : 1 }}>
            <input type="radio" name="vocab-delete" style={box} checked={a.choice === choice} disabled={disabled}
              onChange={() => setAskDelete({ ...a, choice })} />
            {label}
          </label>
        );
        return (
          <ConfirmDialog
            open
            title={`Delete "${a.value}"? ${a.n === 1 ? "1 project uses" : `${a.n.toLocaleString()} projects use`} it.`}
            body={
              <>
                <div style={{ display: "grid", gap: 10, margin: "4px 0 14px" }}>
                  {radio("replace", (
                    <>
                      Replace it with
                      <select className="fld" aria-label={`Replace "${a.value}" with`} style={{ height: 32, width: "auto" }}
                        value={a.to || opts[0]?.orig || ""} disabled={!opts.length}
                        onChange={(e) => setAskDelete({ ...a, choice: "replace", to: e.target.value })}>
                        {opts.map((o) => <option key={o.orig} value={o.orig}>{o.label}</option>)}
                      </select>
                      on {those}
                    </>
                  ), !opts.length)}
                  {radio("remove", `Remove it from ${those}`)}
                  {radio("list", `Only remove it from the list (${those} keep it)`)}
                </div>
                {a.choice === "list"
                  ? "Pickers and the gallery filters stop offering it. Nothing changes until you save."
                  : "Nothing changes until you save. Then only that field changes on those projects (never who can see them), all at once, and nobody is emailed. It can't be undone afterwards: the projects don't record that they had it."}
              </>
            }
            confirmLabel={a.choice === "replace" ? `Replace on ${plural(a.n, "project")}` : a.choice === "remove" ? `Remove from ${plural(a.n, "project")}` : "Only remove from the list"}
            danger={a.choice === "remove"}
            onConfirm={() => confirmDelete(a)}
            onCancel={() => setAskDelete(null)}
          />
        );
      })()}
      {dialog}
    </>
  );
}

// Course code → program name. Built-in names (COURSE_NAMES) can be renamed and
// reset; added codes can be deleted. Saved as settings.courseNames with the rest.
function ProgramsCard({ rows, onChange }: { rows: ProgramRow[]; onChange: (rows: ProgramRow[]) => void }) {
  const set = (i: number, patch: Partial<ProgramRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const codeLabel: CSSProperties = { font: "400 12px var(--mono)", color: "var(--ink-2)", padding: "0 6px", overflowWrap: "anywhere" };
  return (
    <section style={card} aria-labelledby="ls-programs">
      <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)", display: "flex", justifyContent: "space-between" }}>
        <h2 id="ls-programs" style={{ margin: 0, font: "600 16px var(--display)" }}>Programs</h2>
        <span style={{ font: "400 12px var(--mono)", color: "var(--ink-2)" }}>{new Set(rows.map((r) => r.name.trim()).filter(Boolean)).size}</span>
      </div>
      {rows.map((r, i) => {
        const builtIn = r.isDefault ? COURSE_NAMES[r.code] : undefined;
        return (
          <div key={i} style={itemRow}>
            <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
              {r.isDefault ? (
                <span style={codeLabel}>{r.code}</span>
              ) : (
                <input aria-label={`Course code ${i + 1}`} placeholder="Course code" style={{ ...inlineInput, height: 24, font: "400 12px var(--mono)" }}
                  value={r.code} onChange={(e) => set(i, { code: e.target.value })} />
              )}
              <input aria-label={`Program name for ${r.code || `row ${i + 1}`}`} placeholder="Program name" style={inlineInput}
                value={r.name} onChange={(e) => set(i, { name: e.target.value })} />
            </div>
            {builtIn !== undefined ? (
              r.name !== builtIn ? (
                <button type="button" className="tlink" style={{ fontSize: 13 }} aria-label={`Reset ${r.code} to ${builtIn}`}
                  onClick={() => set(i, { name: builtIn })}>Reset</button>
              ) : <span />
            ) : (
              <button type="button" style={iconBtn} aria-label={`Delete ${r.code || "this program"}`}
                onClick={() => onChange(rows.filter((_, j) => j !== i))}>×</button>
            )}
          </div>
        );
      })}
      <div style={{ padding: "8px 16px" }}>
        <button type="button" style={addLink} onClick={() => onChange([...rows, { code: "", name: "", isDefault: false }])}>
          + Add a program
        </button>
      </div>
      <p style={{ margin: 0, padding: "0 16px 8px", fontSize: 13, color: "var(--ink-3)" }}>
        Each semester&rsquo;s course code shows as its program name on the gallery filters, cards and project pages. Projects keep their codes; a code with no name here shows as itself.
      </p>
    </section>
  );
}
