"use client";
// Topic one-pager (design: onepager.html, onepager-states.html, onepager-print.html).
// Type a topic, pick up to 3 projects (word match, or "Draft with AI" for a meaning
// match that also writes the wording), edit the wording, print a Letter page.
// Save keeps the wording (/api/one-pager/saved): ?saved=<id> reopens it exactly for
// any admin of the saving team. Find projects / Draft with AI start a new one.
//
// Only public fields appear on the sheet (title, client, semesters, summary, tech).
// Never students, contacts or team roles. Projects that aren't on the public
// gallery are flagged: their link only opens for BU sign-ins, and going public
// stays the program lead's decision, so this page never changes it.
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import type { Project } from "@/lib/types";
import { rankForTopic, excerpt, ONE_PAGER_PICKS as PICKS, type SavedOnePager } from "@/lib/one-pager";
import { ageLabel } from "@/lib/labels";
import type { AiDraft } from "@/lib/one-pager-ai";
import { SITE_URL } from "@/lib/site";
import { semesterRank } from "@/lib/semester";
import { VISIBILITIES, type Visibility } from "@/lib/data";
import { ConfirmDialog, FieldPill, LoadState, ResultCard, Tag, VisibilityLabel, monoLabel } from "@/components/ui";

const SHOWN = 12;
const host = SITE_URL.replace(/^https?:\/\//, "");

const card: CSSProperties = { background: "#fff", border: "1px solid var(--line)", borderRadius: 8, padding: 20 };
const sectionHead: CSSProperties = {
  display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12,
  paddingBottom: 10, borderBottom: "2px solid var(--ink)",
};
const h2: CSSProperties = { margin: 0, font: "600 18px var(--display)" };
const count: CSSProperties = { font: "400 12px var(--mono)", color: "var(--ink-2)", marginLeft: 6 };
const field: CSSProperties = { display: "flex", flexDirection: "column", gap: 6 };
const box: CSSProperties = { width: 16, height: 16, accentColor: "var(--teal-deep)", margin: "3px 0 0", flex: "none" };
const sheetMono: CSSProperties = { ...monoLabel, fontSize: 9 };

const termsOf = (p: Project) =>
  [...new Set(p.runs.map((r) => r.term).filter(Boolean))].sort((a, b) => semesterRank(a) - semesterRank(b));
const overviewTerms = (t: string[]) => (t.length > 2 ? `${t[0]} to ${t[t.length - 1]}` : t.join(", "));
/** "City of Boston: Bus Equity" → "Bus Equity" (titles are "Client: Project"). */
const projectPart = (title: string) => (title.includes(": ") ? title.slice(title.indexOf(": ") + 2) : title);

type Ai = { s: "idle" } | { s: "drafting"; topic: string } | { s: "failed"; topic: string; error: string } | { s: "unavailable" };
type SavedRow = Omit<SavedOnePager, "content">;
type SaveNote = { s: "saving" } | { s: "saved"; url: string; again: boolean } | { s: "error"; text: string } | { s: "deleted"; topic: string };

async function call(url: string, init?: RequestInit) {
  const r = await fetch(url, init);
  return { ok: r.ok, d: await r.json().catch(() => ({})) };
}

function OnePager() {
  const router = useRouter();
  const sp = useSearchParams();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [topic, setTopic] = useState(sp.get("topic") ?? "");
  const [picked, setPicked] = useState<string[] | null>(sp.get("ids")?.split(",").filter(Boolean) ?? null);
  const [intro, setIntro] = useState<Record<string, string>>({});
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [clientEdits, setClientEdits] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState<Record<string, AiDraft>>({});
  const [ai, setAi] = useState<Ai>({ s: "idle" });
  const abort = useRef<AbortController | null>(null);
  // The saved one-pager on screen: Save overwrites it (only if nobody saved since updatedAt).
  const [saved, setSaved] = useState<{ id: string; updatedAt: string } | null>(null);
  const [savedList, setSavedList] = useState<SavedRow[] | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [note, setNote] = useState<SaveNote | null>(null);
  const [openErr, setOpenErr] = useState<string | null>(null);
  const [del, setDel] = useState<SavedRow | null>(null);
  const [delErr, setDelErr] = useState<string | null>(null);
  const [delBusy, setDelBusy] = useState(false);
  // Open on the one-pager already on screen: refetch it (a teammate may have saved since).
  const [reopen, setReopen] = useState(0);
  const forceOpen = useRef(false);

  const load = useCallback(() => {
    setLoadFailed(false);
    fetch("/api/projects")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((d) => setProjects(d.projects ?? []))
      .catch(() => setLoadFailed(true));
  }, []);
  useEffect(() => { load(); return () => abort.current?.abort(); }, [load]);

  const loadSaved = useCallback(() => {
    setListFailed(false);
    call("/api/one-pager/saved")
      .then(({ ok, d }) => (ok ? setSavedList(d.saved ?? []) : setListFailed(true)))
      .catch(() => setListFailed(true));
  }, []);
  useEffect(() => { loadSaved(); }, [loadSaved]);

  const q = sp.get("topic") ?? "";
  const ranked = useMemo(() => (projects ? rankForTopic(projects, q) : []), [projects, q]);
  const draft = drafts[q];
  const why = new Map((draft?.picks ?? []).map((x) => [x.id, x.why]));
  // Default picks: the top three. An explicit ?ids= (shared link) wins.
  const ids = picked ?? ranked.slice(0, PICKS).map((s) => s.project.id);
  const byId = useMemo(() => new Map((projects ?? []).map((p) => [p.id, p])), [projects]);
  const chosen = ids.map((id) => byId.get(id)).filter((p): p is Project => !!p);
  const introText = intro[q] ?? `BU Spark! is Boston University’s experiential learning lab, where student teams build data and software projects with real clients. ${chosen.length === 1 ? "This is one project" : `These are ${chosen.length} projects`} we have done on ${q.trim() || "this topic"}.`;
  // AI picks first (they may not contain the word), then word matches.
  const fromAi = (draft?.picks ?? []).map((x) => byId.get(x.id)).filter((p): p is Project => !!p);
  const ranks = ranked.map((s) => s.project).filter((p) => !why.has(p.id));
  // Picks that match neither (a reopened saved AI draft) still list first, so they can be unticked.
  const listed = new Set([...fromAi, ...ranks].map((p) => p.id));
  const candidates = [...chosen.filter((p) => !listed.has(p.id)), ...fromAi, ...ranks];
  const notPublic = chosen.filter((p) => p.visibility !== "public").length;

  const go = (topicValue: string, idList: string[] | null, savedId: string | null = saved?.id ?? null) => {
    const u = new URLSearchParams();
    if (topicValue.trim()) u.set("topic", topicValue.trim());
    if (idList) u.set("ids", idList.join(","));
    if (savedId) u.set("saved", savedId);
    router.replace(`/admin/one-pager${u.size ? `?${u}` : ""}`);
  };
  const toggle = (id: string) => {
    const next = ids.includes(id) ? ids.filter((x) => x !== id) : ids.length < PICKS ? [...ids, id] : ids;
    setPicked(next);
    go(q, next);
  };
  const startNew = () => { setSaved(null); setNote(null); setOpenErr(null); };

  // ?saved=<id> (a shared link, or Open below): load that wording into the boxes.
  const savedParam = sp.get("saved");
  useEffect(() => {
    if (!savedParam || (savedParam === saved?.id && !forceOpen.current)) return;
    forceOpen.current = false;
    let live = true;
    setOpenErr(null);
    call(`/api/one-pager/saved?id=${encodeURIComponent(savedParam)}`)
      .then(({ ok, d }) => {
        if (!live) return;
        if (!ok) return setOpenErr(d.error ?? "That saved one-pager didn't open.");
        const s = d.saved as SavedOnePager;
        setSaved({ id: s.id, updatedAt: s.updatedAt });
        setNote(null);
        setTopic(s.topic);
        setPicked(s.projectIds);
        setIntro((x) => ({ ...x, [s.topic]: s.content.intro }));
        setEdits((x) => ({ ...x, ...s.content.projects }));
        setClientEdits((x) => ({ ...x, ...s.content.clients }));
        go(s.topic, s.projectIds, s.id);
      })
      .catch(() => live && setOpenErr("That saved one-pager didn't open: the connection dropped. Reload to try again."));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs per ?saved= value; go() is stable enough
  }, [savedParam, reopen]);

  // Save stores exactly what the sheet prints, so a reopen matches even if a
  // project's summary changes later.
  const save = async (asNew: boolean) => {
    const over = saved && !asNew ? saved : null;
    setNote({ s: "saving" });
    try {
      const { ok, d } = await call("/api/one-pager/saved", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(over ? { id: over.id, updatedAt: over.updatedAt } : {}),
          topic: q,
          projectIds: chosen.map((p) => p.id),
          content: {
            intro: introText,
            projects: Object.fromEntries(chosen.map((p) => [p.id, edits[p.id] ?? excerpt(p.blurb)])),
            clients: Object.fromEntries(chosen.map((p) => [p.id, clientEdits[p.id] ?? (p.clientDesc ? excerpt(p.clientDesc, 220) : "")])),
          },
        }),
      });
      if (!ok) return setNote({ s: "error", text: d.error ?? "something went wrong" });
      const s = d.saved as SavedRow;
      setSaved({ id: s.id, updatedAt: s.updatedAt });
      go(q, chosen.map((p) => p.id), s.id);
      setNote({ s: "saved", url: `${window.location.origin}/admin/one-pager?saved=${s.id}`, again: !!over });
      loadSaved();
    } catch {
      setNote({ s: "error", text: "the connection dropped. Try again." });
    }
  };

  const doDelete = async () => {
    if (!del) return;
    setDelBusy(true);
    setDelErr(null);
    try {
      const { ok, d } = await call(`/api/one-pager/saved?id=${encodeURIComponent(del.id)}`, { method: "DELETE" });
      if (!ok) {
        setDelErr(d.error ?? "Not deleted: something went wrong.");
        if (d.error && /gone/.test(d.error)) loadSaved();
      } else {
        // The wording stays on screen; it is just no longer saved.
        if (saved?.id === del.id) { setSaved(null); go(q, ids, null); }
        setSavedList((l) => l?.filter((x) => x.id !== del.id) ?? l);
        setNote({ s: "deleted", topic: del.topic });
        setDel(null);
      }
    } catch {
      setDelErr("Not deleted: the connection dropped. Try again.");
    }
    setDelBusy(false);
  };

  // AI draft: Claude picks the projects and writes the wording; everything lands in
  // the same editable boxes, so a person still reads it before printing.
  const draftWithAi = async (t = topic.trim()) => {
    if (!t) return;
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setAi({ s: "drafting", topic: t });
    try {
      const r = await fetch("/api/one-pager", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ topic: t }), signal: ctl.signal,
      });
      const d = await r.json().catch(() => ({}));
      if (r.status === 501) return setAi({ s: "unavailable" });
      if (!r.ok) throw new Error(d.error ?? `The server answered ${r.status}.`);
      const dr = d as AiDraft;
      setDrafts((a) => ({ ...a, [t]: dr }));
      setIntro((x) => ({ ...x, [t]: dr.intro }));
      setEdits((x) => ({ ...x, ...Object.fromEntries(dr.picks.map((p) => [p.id, p.project])) }));
      setClientEdits((x) => ({ ...x, ...Object.fromEntries(dr.picks.map((p) => [p.id, p.client])) }));
      const next = dr.picks.map((p) => p.id);
      startNew();
      setPicked(next);
      go(t, next, null);
      setAi({ s: "idle" });
    } catch (e) {
      if (ctl.signal.aborted) return setAi({ s: "idle" });
      setAi({ s: "failed", topic: t, error: e instanceof Error ? e.message : "Drafting failed." });
    }
  };
  const cancel = () => { abort.current?.abort(); setAi({ s: "idle" }); };
  const aiOff = ai.s === "unavailable";

  const month = new Date().toLocaleDateString("en-US", { month: "long", year: "numeric" });

  return (
    <>
      <style>{`
        @media print {
          @page { size: letter; margin: 0; }
          .rail, .no-print { display: none !important; }
          .app { display: block !important; background: #fff !important; }
          .canvas, .content { padding: 0 !important; margin: 0 !important; }
          .op-sheet { box-shadow: none !important; margin: 0 !important; }
        }
        .op-sheet { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .op-sheet a { color: var(--teal-deep); text-decoration: none; }
        .op-cols { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1.1fr); gap: 40px; align-items: start; }
        @media (max-width: 1100px) { .op-cols { grid-template-columns: minmax(0,1fr); } }
      `}</style>

      <div className="content">
        <div className="no-print">
          <div style={monoLabel}>Tools</div>
          <h1 style={{ margin: "8px 0 0", font: "600 var(--fs-title)/1.05 var(--display)", letterSpacing: "-.02em" }}>Topic one-pager</h1>
          <p style={{ margin: "6px 0 24px", color: "var(--ink-2)", fontSize: 16, maxWidth: 680 }}>
            A printable Letter page of up to 3 projects on one topic, for a client or funder.
          </p>

          <form
            style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 28 }}
            onSubmit={(e) => { e.preventDefault(); startNew(); setPicked(null); go(topic, null, null); }}
          >
            <div style={{ ...field, width: 360, maxWidth: "100%" }}>
              <label htmlFor="op-t" style={{ fontWeight: 500 }}>Topic</label>
              <input id="op-t" className="fld" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. Transit, housing, public health" autoFocus />
            </div>
            <button className="btn btn-secondary" type="submit" disabled={!topic.trim()}>Find projects</button>
            <button className="btn btn-primary" type="button" disabled={!topic.trim() || ai.s === "drafting" || !projects || aiOff} onClick={() => draftWithAi()}>
              Draft with AI
            </button>
            <span style={{ color: "var(--ink-3)", fontSize: 13, alignSelf: "center", maxWidth: 380 }}>
              &ldquo;Find projects&rdquo; matches the word. &ldquo;Draft with AI&rdquo; matches the meaning, picks up to 3, says why, and writes the wording.
            </span>
          </form>

          {ai.s === "unavailable" && (
            <div style={{ ...card, marginBottom: 24, maxWidth: 640 }}>
              <p style={{ margin: "0 0 4px", fontSize: 16, fontWeight: 500 }}>&ldquo;Draft with AI&rdquo; isn&rsquo;t set up for this site.</p>
              <p style={{ margin: 0, color: "var(--ink-2)" }}>You can still use &ldquo;Find projects&rdquo; and write the wording yourself. A super admin can turn AI drafting on.</p>
            </div>
          )}
          {ai.s === "drafting" && (
            <div role="status" style={{ ...card, marginBottom: 24, maxWidth: 640 }}>
              <p style={{ margin: "0 0 4px", fontSize: 16, fontWeight: 500 }}>Drafting &ldquo;{ai.topic}&rdquo;… about 20 seconds.</p>
              <p style={{ margin: "0 0 12px", color: "var(--ink-2)" }}>
                Reading {(projects?.length ?? 0).toLocaleString()} projects, picking up to 3, writing the wording. You can keep this tab open and wait.
              </p>
              <div className="sk" style={{ height: 6, background: "var(--teal)", borderRadius: 3 }} />
              <button type="button" className="btn btn-secondary" style={{ marginTop: 14 }} onClick={cancel}>Cancel</button>
            </div>
          )}
          {ai.s === "failed" && (
            <div role="alert" style={{ ...card, borderColor: "var(--danger)", marginBottom: 24, maxWidth: 640 }}>
              <p style={{ margin: "0 0 4px", fontSize: 16, fontWeight: 500 }}>The draft didn&rsquo;t finish.</p>
              <p style={{ margin: "0 0 12px", color: "var(--ink-2)" }}>Nothing was changed. Your topic is kept. {ai.error}</p>
              <button type="button" className="btn btn-secondary" onClick={() => draftWithAi(ai.topic)}>Retry</button>
            </div>
          )}

          {openErr && (
            <div role="alert" style={{ ...card, borderColor: "var(--danger)", marginBottom: 24, maxWidth: 640 }}>
              <p style={{ margin: 0 }}>{openErr}</p>
            </div>
          )}

          {note?.s === "deleted" && (
            <div style={{ marginBottom: 16, maxWidth: 680 }}>
              <ResultCard tone="neutral" title={`Deleted the saved one-pager "${note.topic}".`}>The projects were not changed. Nobody was emailed.</ResultCard>
            </div>
          )}
          {(listFailed || (savedList && savedList.length > 0)) && (
            <details style={{ marginBottom: 28, maxWidth: 680 }} open={!q}>
              <summary style={{ cursor: "pointer", font: "600 16px var(--display)" }}>
                Saved one-pagers {savedList && <span style={count}>{savedList.length}</span>}
              </summary>
              {listFailed ? (
                <p style={{ margin: "10px 0 0", color: "var(--ink-2)" }}>
                  The saved list didn&rsquo;t load.{" "}
                  <button type="button" className="btn btn-secondary" onClick={loadSaved}>Retry</button>
                </p>
              ) : (
                savedList!.map((x) => (
                  <div key={x.id} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", alignItems: "center", gap: 12, padding: "10px 4px", borderBottom: "1px solid var(--line)" }}>
                    <span style={{ minWidth: 0, overflowWrap: "break-word" }}>
                      <strong style={{ fontWeight: 600 }}>{x.topic}</strong>
                      <span style={{ color: "var(--ink-3)", fontSize: 13 }}>
                        {" "}· {x.projectIds.length} project{x.projectIds.length === 1 ? "" : "s"} · saved {ageLabel(x.updatedAt).toLowerCase()}{ageLabel(x.updatedAt) === "Today" ? "" : " ago"}
                        {saved?.id === x.id && " · open now"}
                      </span>
                    </span>
                    <span style={{ display: "flex", gap: 8 }}>
                      <Link href={`/admin/one-pager?saved=${x.id}`} className="btn btn-secondary"
                        onClick={(e) => {
                          // Same ?saved= wouldn't rerun the load, and the bare link drops topic/ids.
                          if (saved?.id !== x.id) return;
                          e.preventDefault();
                          forceOpen.current = true;
                          setReopen((n) => n + 1);
                        }}>Open</Link>
                      <button type="button" className="btn btn-secondary" onClick={() => { setDelErr(null); setDel(x); }}
                        aria-label={`Delete the saved one-pager ${x.topic}`}>Delete</button>
                    </span>
                  </div>
                ))
              )}
            </details>
          )}
          <ConfirmDialog
            open={!!del}
            danger
            title={del ? `Delete the saved one-pager "${del.topic}"?` : ""}
            body="Its saved wording is deleted for everyone on your team, and its link stops working. Anything you have open on this page stays until you leave. The projects are not changed. Nobody is emailed. This can't be undone."
            confirmLabel="Delete one-pager"
            busy={delBusy}
            error={delErr ?? undefined}
            onConfirm={doDelete}
            onCancel={() => setDel(null)}
          />

          {(q || loadFailed) && (
            <div className="op-cols">
              <div>
                <div style={sectionHead}>
                  <h2 style={h2}>Candidates {projects && <span style={count}>{candidates.length}</span>}</h2>
                  {projects && candidates.length > 0 && <span style={{ fontSize: 13, color: "var(--ink-3)" }}>{ids.length} of {PICKS} picked</span>}
                </div>
                <div style={{ marginTop: projects && candidates.length ? 0 : 14 }}>
                  <LoadState
                    status={loadFailed ? "error" : !projects ? "loading" : candidates.length === 0 ? "empty" : "ready"}
                    what="projects" onRetry={load}
                    empty={{
                      title: <>No projects match &ldquo;{q}&rdquo;.</>,
                      body: <>Try a broader topic, or try &ldquo;Draft with AI&rdquo;, which matches meaning and not just the word.</>,
                      action: aiOff ? undefined : (
                        <button type="button" className="btn btn-secondary" disabled={ai.s === "drafting"} onClick={() => draftWithAi(q)}>Draft with AI</button>
                      ),
                    }}
                  >
                    <Candidates
                      list={candidates.slice(0, SHOWN)} ids={ids} why={why} onToggle={toggle}
                    />
                    {candidates.length > SHOWN && (
                      <p style={{ margin: "10px 0 0", fontSize: 13, color: "var(--ink-3)" }}>Showing the best {SHOWN} of {candidates.length}.</p>
                    )}
                    {notPublic > 0 && (
                      <p style={{ margin: "12px 0 0", padding: "10px 14px", background: "var(--amber-fill)", color: "var(--amber-ink)", borderRadius: 6, display: "flex", gap: 8, alignItems: "flex-start" }}>
                        <FieldPill kind="heads-up" />
                        {notPublic === 1 ? "1 pick is" : `${notPublic} picks are`} not public. Their &ldquo;Learn more&rdquo; links will only work for signed-in BU people.
                      </p>
                    )}
                  </LoadState>
                </div>
              </div>

              <div>
                <div style={sectionHead}>
                  <h2 style={h2}>Wording</h2>
                  <span style={{ display: "flex", gap: 10, alignItems: "center" }}>
                    {!chosen.length && <span style={{ fontSize: 13, color: "var(--ink-3)" }}>Pick a project first.</span>}
                    <button type="button" className="btn btn-secondary" disabled={!chosen.length || !q.trim() || note?.s === "saving"} onClick={() => save(false)}>
                      {note?.s === "saving" ? "Saving…" : "Save"}
                    </button>
                    {saved && (
                      <button type="button" className="btn btn-secondary" disabled={!chosen.length || note?.s === "saving"} onClick={() => save(true)}>Save as new</button>
                    )}
                    <button type="button" className="btn btn-primary" disabled={!chosen.length} onClick={() => window.print()}>Print / save as PDF</button>
                  </span>
                </div>
                {note && (note.s === "saved" || note.s === "error") && (
                  <div style={{ marginTop: 14 }}>
                    {note.s === "saved" && (
                      <ResultCard tone="success" link={note.url}
                        title={note.again ? "Saved over the earlier wording. Nobody was emailed." : "Saved. Nobody was emailed."}>
                        Admins on your team can reopen this exact wording from the link or the Saved list. The projects were not changed.
                      </ResultCard>
                    )}
                    {note.s === "error" && <ResultCard tone="error" title={`Not saved: ${note.text}`} />}
                  </div>
                )}
                {chosen.length > 0 && (
                  <>
                    <div style={{ ...field, paddingTop: 14 }}>
                      <label htmlFor="op-i" style={{ fontWeight: 500 }}>Intro</label>
                      <textarea id="op-i" className="fld" rows={3} value={introText} onChange={(e) => setIntro({ ...intro, [q]: e.target.value })} />
                    </div>
                    {chosen.map((p, i) => (
                      <details key={p.id} open={i === 0} style={{ marginTop: i === 0 ? 16 : 10, padding: "14px 16px", background: "#fff", border: "1px solid var(--line)", borderRadius: 8 }}>
                        <summary style={{ cursor: "pointer", fontWeight: 600 }}>{i + 1} · {p.title}</summary>
                        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
                          <div style={field}>
                            <label htmlFor={`op-a${i}`} style={{ fontWeight: 500 }}>About the client</label>
                            <textarea id={`op-a${i}`} className="fld" rows={2} placeholder="Optional"
                              value={clientEdits[p.id] ?? (p.clientDesc ? excerpt(p.clientDesc, 220) : "")}
                              onChange={(e) => setClientEdits({ ...clientEdits, [p.id]: e.target.value })} />
                          </div>
                          <div style={field}>
                            <label htmlFor={`op-p${i}`} style={{ fontWeight: 500 }}>The project</label>
                            <textarea id={`op-p${i}`} className="fld" rows={3}
                              placeholder="This project has no Public summary yet. Write two sentences about it here."
                              value={edits[p.id] ?? excerpt(p.blurb)}
                              onChange={(e) => setEdits({ ...edits, [p.id]: e.target.value })} />
                          </div>
                          <span style={{ fontSize: 13, color: "var(--ink-3)" }}>Changes the printed page only, not the project.</span>
                        </div>
                      </details>
                    ))}
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {chosen.length > 0 && (
          <div style={{ marginTop: 40, overflowX: "auto" }}>
            <div className="no-print" style={{ ...monoLabel, marginBottom: 8 }}>The printed page</div>
            <article
              className="op-sheet"
              style={{
                width: "8.5in", minHeight: "11in", boxSizing: "border-box", padding: "56px 64px", background: "#fff",
                boxShadow: "0 1px 3px rgba(16,32,29,.12)", display: "flex", flexDirection: "column",
                fontSize: 12, lineHeight: 1.45, color: "var(--ink)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 22 }}>
                <span style={{ padding: "5px 7px", background: "var(--teal-ink)", borderRadius: 8, display: "inline-flex" }}>
                  <img src="/spark-logo.png" alt="BU Spark!" style={{ height: 22, width: "auto", display: "block" }} />
                </span>
                <span style={monoLabel}>Boston University · BU Spark!</span>
              </div>
              <h1 style={{ margin: "0 0 8px", font: "600 34px/1.05 var(--display)", letterSpacing: "-.02em" }}>{q} at BU Spark!</h1>
              <p style={{ margin: "0 0 18px", fontSize: 13, color: "var(--ink-2)", maxWidth: 560 }}>{introText}</p>

              {/* One grid, subgrid rows (as closeout/parts.tsx): each column fits its widest cell. */}
              <div style={{
                display: "grid", gridTemplateColumns: "24px minmax(220px,1.4fr) fit-content(220px) auto minmax(0,1.2fr)",
                borderTop: "2px solid var(--ink)", borderBottom: "1px solid var(--line)", marginBottom: 18,
              }}>
                {[null, ...chosen].map((p, i) => (
                  <div key={p?.id ?? "head"} style={{
                    display: "grid", gridTemplateColumns: "subgrid", gridColumn: "1 / -1", gap: 10, padding: "6px 0",
                    ...(p ? { borderTop: "1px solid var(--line-soft)" } : sheetMono),
                  }}>
                    {p ? (
                      <>
                        <span style={{ font: "400 12px var(--mono)", color: "var(--ink-2)" }}>{i}</span>
                        <strong>{projectPart(p.title)}</strong>
                        <span>{p.partner}</span>
                        <span>{overviewTerms(termsOf(p))}</span>
                        <span>{p.tech.slice(0, 4).join(", ")}</span>
                      </>
                    ) : (
                      <><span /><span>Project</span><span>Client</span><span>Semesters</span><span>Built with</span></>
                    )}
                  </div>
                ))}
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 12, flex: 1 }}>
                {chosen.map((p, i) => {
                  const path = `/projects/${encodeURIComponent(p.id)}`;
                  const about = clientEdits[p.id] ?? (p.clientDesc ? excerpt(p.clientDesc, 220) : "");
                  return (
                    <section key={p.id} style={{ display: "grid", gridTemplateColumns: "40px minmax(0,1fr)", gap: 8, padding: "14px 16px", border: "1px solid var(--line)", borderRadius: 6, breakInside: "avoid" }}>
                      <span style={{ font: "600 28px var(--display)", color: "var(--teal-deep)" }}>{i + 1}</span>
                      <div>
                        <div style={{ font: "600 16px var(--display)" }}>{p.title}</div>
                        <div style={{ ...sheetMono, margin: "2px 0 8px" }}>{termsOf(p).join(" · ")}</div>
                        {about && <p style={{ margin: "0 0 4px" }}><strong>The client.</strong> {about}</p>}
                        <p style={{ margin: "0 0 4px" }}><strong>The project.</strong> {edits[p.id] ?? excerpt(p.blurb)}</p>
                        <p style={{ margin: 0 }}>
                          {p.tech.length > 0 && <><strong>Built with</strong> {p.tech.slice(0, 6).join(", ")} · </>}
                          <a href={`${SITE_URL}${path}`}>Learn more: {host}{path}</a>
                        </p>
                      </div>
                    </section>
                  );
                })}
              </div>
              <div style={{ paddingTop: 12, marginTop: 12, borderTop: "1px solid var(--line)", display: "flex", justifyContent: "space-between", gap: 12 }}>
                <a href={`${SITE_URL}/?q=${encodeURIComponent(q)}`}>Every {q} project: {host}/?q={encodeURIComponent(q)}</a>
                <span style={{ font: "400 12px var(--mono)", color: "var(--ink-2)", textTransform: "uppercase" }}>{month}</span>
              </div>
            </article>
          </div>
        )}
      </div>
    </>
  );
}

function Candidates({ list, ids, why, onToggle }: {
  list: Project[]; ids: string[]; why: Map<string, string>; onToggle: (id: string) => void;
}) {
  const firstBlocked = list.find((p) => !ids.includes(p.id) && ids.length >= PICKS)?.id;
  return (
    <>
      {list.map((p) => {
        const on = ids.includes(p.id);
        const off = !on && ids.length >= PICKS;
        return (
          <label key={p.id} style={{ display: "grid", gridTemplateColumns: "20px minmax(0,1fr) auto", alignItems: "start", gap: "4px 12px", padding: "12px 4px", borderBottom: "1px solid var(--line)", cursor: off ? "default" : "pointer", color: off ? "var(--ink-3)" : undefined }}>
            <input type="checkbox" style={{ ...box, marginTop: 3 }} checked={on} disabled={off} onChange={() => onToggle(p.id)} />
            <span style={{ minWidth: 0 }}>
              <span style={{ fontWeight: 600, color: off ? "var(--ink-2)" : undefined }}>{p.title}</span>
              {!p.blurb && <span style={{ display: "block", marginTop: 4 }}><Tag>no description</Tag></span>}
              {why.has(p.id) && <span style={{ display: "block", fontSize: 13, color: "var(--ink-2)" }}>Why: {why.get(p.id)}</span>}
              {p.id === firstBlocked && (
                <span style={{ display: "block", fontSize: 13 }}>
                  Untick one above to pick this.{!p.blurb && " It has no Public summary to draw on."}
                </span>
              )}
            </span>
            {/* Visibility already says "not public" for Draft and BU-visible; the note
                under the picks explains what that means for the links. */}
            <span style={{ display: "flex", gap: 12, alignItems: "center", whiteSpace: "nowrap" }}>
              <VisibilityLabel value={(VISIBILITIES as readonly string[]).includes(p.visibility ?? "") ? (p.visibility as Visibility) : "hidden"} />
              <Link href={`/admin/projects/${encodeURIComponent(p.id)}`} target="_blank" className="link" style={{ fontSize: 13 }} aria-label={`Open ${p.title} in a new tab`}>Open ↗</Link>
            </span>
          </label>
        );
      })}
    </>
  );
}

export default function OnePagerPage() {
  return (
    <Suspense>
      <OnePager />
    </Suspense>
  );
}
