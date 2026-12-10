"use client";
// Add projects (add.html, add-variants.html): one page, three steps.
//   1 Choose a source: tracker CSV, project briefs (PD), or type one in.
//   2 Preview what will change. Nothing is written until the submit.
//   3 Match the leftover rows (Needs matching): three answers each.
// The submit names what it will do and stays disabled until every row from the
// chosen source has an answer. It runs the source's import, then applies the
// step 3 answers through /api/inbox, and leaves the result on the page.
//
// Replaces /admin/import (CSV), /admin/import/pd, /admin/new and /admin/inbox;
// those URLs redirect here. Writes go only through the existing routes:
// /api/admin/import-csv, /api/admin/import-pd, /api/projects, /api/inbox.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { InboxRow } from "@/lib/db";
import type { Project } from "@/lib/types";
import { SPARK_TERMS } from "@/lib/data";
import { currentTerm } from "@/lib/semester";
import { useActor } from "@/components/admin/ActorContext";
import { useUnsavedGuard } from "@/components/admin/useUnsavedGuard";
import { Breadcrumb, PageTitle, PartialLoad, ResultCard } from "@/components/ui";
import { answered, attachInboxIds, combineRows, csvLeftovers, inboxRow, submitLabel, tally, type Answer, type MatchRow } from "./plan";
import { CSV_EMPTY, CsvPick, CsvPreview, csvDerived, sendCsv, type CsvState } from "./CsvSource";
import { PdPick, PdPreview, pdEmpty, pdMatchRows, pdPlan, sendPd, type PdState } from "./PdSource";
import { TypedPick, TypedPreview, andList, createTyped, typedEmpty, typedMissing, typedTouched, type TypedState } from "./TypeOneIn";
import { NeedsMatching, NotAProject, RememberedNames, type AliasEntry } from "./NeedsMatching";
import { Step, card, note, plural } from "./bits";

export type Source = "csv" | "pd" | "new";
type Status = "loading" | "error" | "ready";

const SOURCES: { id: Source; title: string; body: string }[] = [
  { id: "csv", title: "Tracker CSV", body: "The semester's project tracker, exported as CSV." },
  { id: "pd", title: "Project briefs (PD)", body: "One project per project brief document." },
  { id: "new", title: "Type one in", body: "A single project: name, client organisation, semester." },
];

interface Outcome {
  created: { id: string; title: string }[];
  updated: { id: string; title: string }[];
  updatedCount: number;
  unchanged: number;
  notAProject: number;
  failed: { name: string; why: string }[];
  /** Set when the source import itself failed; nothing after it ran. */
  stopped?: string;
  term: string;
}

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(String(r.status));
  return r.json() as Promise<T>;
}

async function answerRow(id: string, a: Answer): Promise<{ ok: true; projectId?: string } | { ok: false; why: string }> {
  const body = a.kind === "create" ? { action: "create", id } : a.kind === "merge" ? { action: "merge", id, projectId: a.projectId } : { action: "dismiss", id };
  try {
    const r = await fetch("/api/inbox", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => null);
    return r.ok ? { ok: true, projectId: d?.projectId } : { ok: false, why: d?.error || `The server said ${r.status}.` };
  } catch {
    return { ok: false, why: "Couldn't reach Atlas." };
  }
}

export default function AddProjects({ initialSource, view }: { initialSource: Source; view: string }) {
  const actor = useActor();
  const org = actor?.org ?? "spark";
  const [source, setSource] = useState<Source>(initialSource);
  const [csv, setCsv] = useState<CsvState>(CSV_EMPTY);
  const [pd, setPd] = useState<PdState>(() => pdEmpty(currentTerm()));
  const [typed, setTyped] = useState<TypedState>(() => typedEmpty(currentTerm()));
  const [answers, setAnswers] = useState<Record<string, Answer | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  // ── Data: Needs matching, Not a project, remembered names, projects, semesters ──
  const [pending, setPending] = useState<InboxRow[]>([]);
  const [aliases, setAliases] = useState<AliasEntry[]>([]);
  const [pendingStatus, setPendingStatus] = useState<Status>("loading");
  const [dismissed, setDismissed] = useState<InboxRow[]>([]);
  const [dismissedStatus, setDismissedStatus] = useState<Status>("loading");
  const [projects, setProjects] = useState<Project[]>([]);
  const [terms, setTerms] = useState<string[]>(SPARK_TERMS);

  const loadInbox = useCallback(async () => {
    setPendingStatus("loading");
    setDismissedStatus("loading");
    // Separately, so one list failing doesn't blank the other.
    await Promise.all([
      getJson<{ rows: InboxRow[]; aliases: AliasEntry[] }>("/api/inbox")
        .then((d) => { setPending(d.rows ?? []); setAliases(d.aliases ?? []); setPendingStatus("ready"); })
        .catch(() => setPendingStatus("error")),
      getJson<{ rows: InboxRow[] }>("/api/inbox?status=dismissed")
        .then((d) => { setDismissed(d.rows ?? []); setDismissedStatus("ready"); })
        .catch(() => setDismissedStatus("error")),
    ]);
  }, []);
  const [projectsFailed, setProjectsFailed] = useState(false);
  const loadProjects = useCallback(() => {
    // Feeds the "This is…" picker, titles, the course list and the duplicate check.
    setProjectsFailed(false);
    getJson<{ projects: Project[] }>("/api/projects").then((d) => setProjects(d.projects ?? [])).catch(() => setProjectsFailed(true));
  }, []);
  useEffect(() => {
    loadInbox();
    loadProjects();
    getJson<{ terms?: string[] }>("/api/admin/terms").then((d) => { if (d.terms?.length) setTerms(d.terms); }).catch(() => {});
  }, [loadInbox, loadProjects]);

  const titleOf = useCallback((id: string) => projects.find((p) => p.id === id)?.title, [projects]);
  const courses = useMemo(
    () => [...new Set(projects.flatMap((p) => p.runs.map((r) => r.course)).filter(Boolean))].sort(),
    [projects]
  );

  // ── Step 3 rows: this source's leftovers first, then the rest of Needs matching ──
  const csvD = useMemo(() => csvDerived(csv), [csv]);
  const left = useMemo(
    () => source === "csv" && csv.preview
      ? csvLeftovers(csv.preview, csvD.lines, pending, dismissed, org)
      : { rows: [] as MatchRow[], stillNotAProject: [] as string[] },
    [source, csv.preview, csvD.lines, pending, dismissed, org]
  );
  const sourceRows = source === "csv" ? left.rows : source === "pd" ? pdMatchRows(pd) : [];
  const rows = combineRows(sourceRows, pending.map((r) => inboxRow(r)));
  const t = tally(rows, answers);
  const plan = pdPlan(pd, answers);

  // ── What the submit will do ──
  const csvUpdate = source === "csv" ? csv.preview?.updated ?? 0 : 0;
  const typedReady = source === "new" && typedTouched(typed) && !typedMissing(typed).length;
  const counts = {
    create: t.create + (source === "pd" ? plan.create : 0) + (typedReady ? 1 : 0),
    update: t.update + csvUpdate + (source === "pd" ? plan.update : 0),
    dismiss: t.dismiss,
  };
  const reasons: string[] = [];
  if (source === "csv" && csv.raw.length > 1 && !csv.error) {
    if (csvD.noProject) reasons.push("Map a column to Title in step 1.");
    else if (!csv.preview) reasons.push("Preview the changes in step 2 first.");
  }
  if (source === "pd" && plan.stale) reasons.push("Check the briefs in step 2 first.");
  if (source === "new" && typedTouched(typed) && typedMissing(typed).length) reasons.push(`Add ${andList(typedMissing(typed))} in step 1.`);
  if (t.unanswered) reasons.push(`${plural(t.unanswered, "row")} still ${t.unanswered === 1 ? "needs" : "need"} an answer.`);
  const total = counts.create + counts.update + counts.dismiss;
  const canSubmit = !busy && !reasons.length && total > 0;
  const idle = source === "csv" && csv.preview && !csvUpdate && !left.rows.length
    ? "This file changes nothing: every row already matches its project."
    : "Choose a source in step 1, or answer a row in step 3.";

  const dirty = !busy && (Object.values(answers).some(Boolean) || (source === "csv" && !!csv.preview) || pd.docs.length > 0 || typedTouched(typed));
  useUnsavedGuard(dirty);

  const pick = (s: Source) => {
    setSource(s);
    setOutcome(null);
    try { window.history.replaceState(null, "", `?source=${s}${window.location.hash}`); } catch {}
  };
  const setAnswer = (key: string, a: Answer | undefined) => {
    setOutcome(null);
    setAnswers((m) => ({ ...m, [key]: a }));
  };

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setOutcome(null);
    const term = source === "csv" ? csvD.terms[0] ?? "" : source === "pd" ? pd.term : typed.term;
    const out: Outcome = { created: [], updated: [], updatedCount: 0, unchanged: 0, notAProject: 0, failed: [], term };
    const finish = () => {
      setOutcome(out);
      setBusy(false);
      loadInbox();
      loadProjects();
      requestAnimationFrame(() => resultRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
    };

    // 1. The source's own import.
    try {
      if (source === "csv" && csv.preview && (csvUpdate || left.rows.length)) {
        const r = await sendCsv(csvD.rows, false);
        const ids = [...new Map((csv.preview.changes ?? []).map((c) => [c.project, c.tracker])).entries()];
        out.updated.push(...ids.map(([id, tracker]) => ({ id, title: titleOf(id) ?? tracker })));
        out.updatedCount += r.updated ?? 0;
        setCsv(CSV_EMPTY);
      }
      if (source === "pd" && plan.send.length) {
        const rs = await sendPd(pd.term, plan.send, false);
        const done = new Set<string>();
        for (const r of rs) {
          const title = r.fields?.title || plan.send.find((d) => d.key === r.key)?.name || "A brief";
          if (r.outcome === "created" && r.projectId) { out.created.push({ id: r.projectId, title }); done.add(r.key); }
          else if (r.outcome === "updated" && r.projectId) { out.updated.push({ id: r.projectId, title: titleOf(r.projectId) ?? title }); out.updatedCount++; done.add(r.key); }
          else if (r.outcome === "unchanged") { out.unchanged++; done.add(r.key); }
          else out.failed.push({ name: title, why: r.error || "It wasn't imported. Check it again in step 2." });
        }
        setPd((p) => ({
          ...p,
          docs: p.docs.filter((d) => !done.has(d.key)),
          results: Object.fromEntries(Object.entries(p.results).filter(([k]) => !done.has(k) && !rs.some((r) => r.key === k))),
        }));
      }
      if (typedReady) {
        const id = await createTyped(typed);
        out.created.push({ id, title: typed.partner.trim() ? `${typed.partner.trim()}: ${typed.title.trim()}` : typed.title.trim() });
        setTyped(typedEmpty(typed.term));
      }
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      out.stopped = source === "csv"
        ? `The import didn't finish: ${why} Some rows may already be written. Preview again to see what is left.`
        : `The import didn't run: ${why} Your answers in step 3 were not applied either.`;
      return finish();
    }

    // 2. Step 3 answers on Needs matching rows (project-brief rows went with the import above).
    let todo = rows.filter((r) => !r.candidate && answered(answers[r.key]));
    if (todo.some((r) => !r.inboxId)) {
      try {
        todo = attachInboxIds(todo, (await getJson<{ rows: InboxRow[] }>("/api/inbox")).rows ?? []);
      } catch { /* rows still without an id are reported below */ }
    }
    // One at a time: creates derive ids from titles, and the order of results should read like the list.
    for (const r of todo) {
      const a = answers[r.key] as Answer;
      if (!r.inboxId) {
        out.failed.push({ name: r.name, why: "It isn't in Needs matching yet, so this answer wasn't applied. Answer it again below." });
        continue;
      }
      const res = await answerRow(r.inboxId, a);
      if (!res.ok) out.failed.push({ name: r.name, why: res.why });
      else if (a.kind === "create") out.created.push({ id: res.projectId ?? "", title: r.name });
      else if (a.kind === "merge") { out.updated.push({ id: a.projectId, title: a.title }); out.updatedCount++; }
      else out.notAProject++;
    }
    setAnswers({});
    finish();
  };

  const links = outcome ? [...outcome.created.map((x) => ({ ...x, note: "" })), ...outcome.updated.map((x) => ({ ...x, note: " (updated)" }))].filter((x) => x.id) : [];
  const headline = outcome && [
    outcome.created.length && `${plural(outcome.created.length, "project")} created`,
    outcome.updatedCount && `${outcome.updatedCount} updated`,
    outcome.unchanged && `${outcome.unchanged} had nothing new`,
    outcome.notAProject && `${outcome.notAProject} marked not a project`,
  ].filter(Boolean).join(", ");

  return (
    <div className="content" style={{ maxWidth: 1100, paddingBottom: 0 }}>
      <Breadcrumb items={[{ label: "Projects", href: "/admin/projects" }, { label: "Add projects" }]} />
      <div style={{ marginTop: 10 }}>
        <PageTitle title="Add projects" size="detail" />
      </div>

      <div ref={resultRef} style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: outcome ? 20 : 0, scrollMarginTop: 16 }}>
        {outcome?.stopped && <ResultCard tone="error" title="Not imported.">{outcome.stopped}</ResultCard>}
        {outcome && headline && (
          <ResultCard title={`${headline[0].toUpperCase()}${headline.slice(1)}. Nobody was emailed.`}>
            {links.length > 0 && (
              <div style={{ display: "flex", gap: "6px 16px", flexWrap: "wrap", marginTop: 6 }}>
                {links.slice(0, 6).map((x, i) => (
                  <Link key={`${x.id}-${i}`} href={`/admin/projects/${x.id}`} className="link" style={{ color: "inherit", textDecoration: "underline" }}>{x.title}{x.note}</Link>
                ))}
                <Link href="/admin/projects" className="link" style={{ color: "inherit" }}>See all {links.length} in Projects →</Link>
              </div>
            )}
            {(outcome.created.length > 0 || outcome.updatedCount > 0) && outcome.term && (
              <div style={{ marginTop: 6 }}>
                Next: <Link href="/admin/closeout" className="link" style={{ color: "inherit", textDecoration: "underline" }}>send wrap-ups for {outcome.term}</Link>.
              </div>
            )}
          </ResultCard>
        )}
        {outcome && outcome.failed.length > 0 && (
          <ResultCard tone="error" title={`${plural(outcome.failed.length, "row")} didn't go through. The rest did.`}>
            <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
              {outcome.failed.map((f, i) => <li key={i}><strong style={{ fontWeight: 600 }}>{f.name}</strong>: {f.why}</li>)}
            </ul>
          </ResultCard>
        )}
      </div>

      {projectsFailed && (
        <PartialLoad what="the project list (used by “This is…”, the course list and the duplicate check)" onRetry={loadProjects} />
      )}

      <p style={{ ...note, marginBottom: 24 }}>
        The tracker sync also adds projects on its own every night. Rows it can&apos;t match arrive in step 3, under Needs matching.
      </p>

      <Step n={1} first title="Choose a source">
        <fieldset style={{ margin: 0, padding: 0, border: 0, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
          <legend style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)" }}>Source</legend>
          {SOURCES.map((s) => (
            <label key={s.id} style={{
              ...card, display: "grid", gridTemplateColumns: "20px minmax(0,1fr)", gap: 10, padding: "14px 16px", cursor: "pointer",
              borderColor: source === s.id ? "var(--ink)" : "var(--field)",
            }}>
              <input type="radio" name="src" checked={source === s.id} onChange={() => pick(s.id)} disabled={busy}
                style={{ margin: "3px 0 0", width: 16, height: 16, accentColor: "var(--teal-deep)" }} />
              <span>
                <span style={{ display: "block", fontWeight: 600 }}>{s.title}</span>
                <span style={{ color: "var(--ink-2)", fontSize: 13 }}>{s.body}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {source === "csv" && <CsvPick s={csv} set={setCsv} disabled={busy} />}
        {source === "pd" && <PdPick s={pd} set={setPd} terms={terms} disabled={busy} />}
        {source === "new" && <TypedPick t={typed} set={setTyped} terms={terms} courses={courses} disabled={busy} />}
      </Step>

      <Step n={2} title="Preview what will change" sub="Nothing has been written yet. Nobody will be emailed.">
        {source === "csv" && (
          <CsvPreview s={csv} set={setCsv} leftovers={left.rows.length} stillNotAProject={left.stillNotAProject}
            createCount={t.create} titleOf={titleOf} />
        )}
        {source === "pd" && <PdPreview s={pd} set={setPd} />}
        {source === "new" && <TypedPreview t={typed} projects={projects} />}
      </Step>

      <Step
        n={3}
        id="match"
        title={<>Match the leftover rows <span style={{ font: "500 12px var(--mono)", color: "var(--ink-3)", marginLeft: 6 }}>NEEDS MATCHING · {rows.length}</span></>}
        sub={sourceRows.length && rows.length > sourceRows.length
          ? `Atlas could not tell whether these are new. Choose one answer for each of the ${plural(sourceRows.length, "row")} from this ${source === "pd" ? "batch" : "file"}; the tracker sync's rows can wait.`
          : "Atlas could not tell whether these are new. Choose one answer for each."}
      >
        <NeedsMatching rows={rows} answers={answers} setAnswer={setAnswer} status={pendingStatus} onRetry={loadInbox}
          projects={projects} isSuper={!!actor?.isSuper} disabled={busy} />
        <NotAProject rows={dismissed} status={dismissedStatus} onRetry={loadInbox} onChanged={loadInbox} open={view === "not-a-project"} />
        <RememberedNames aliases={aliases} projects={projects} status={pendingStatus} onChanged={loadInbox} />
      </Step>

      <div style={{
        position: "sticky", bottom: 0, zIndex: 2, display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap",
        padding: "14px 16px", background: "#fff", borderTop: "1px solid var(--line)",
      }}>
        <button type="button" className="btn btn-primary" disabled={!canSubmit} onClick={submit}>
          {busy ? "Working…" : submitLabel(counts)}
        </button>
        <span style={{ color: "var(--ink-2)" }}>
          {busy
            ? "Writing. Keep this page open."
            : `${reasons.length ? reasons.join(" ") : total ? "" : idle} Nothing is written until you press this.`.trim()}
        </span>
      </div>
    </div>
  );
}
