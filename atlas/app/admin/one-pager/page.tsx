"use client";
// Topic one-pager: type a topic ("E-waste"), get a printable page with three
// case studies from Atlas, each linking to its full project page, plus a link to
// every project on that topic. Print → "Save as PDF" makes the handout.
//
// Only public fields appear on the sheet (title, client, terms, blurb, tech,
// first image). Never students, contacts or team roles. Projects that aren't on
// the public gallery are flagged: their link only opens for BU sign-ins, and
// publishing stays the program lead's decision, so this page never changes it.
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import PageHeader from "@/components/admin/PageHeader";
import type { Project } from "@/lib/types";
import { rankForTopic, excerpt, termSpan } from "@/lib/one-pager";
import type { AiDraft } from "@/lib/one-pager-ai";
import { SITE_URL } from "@/lib/site";

const PICKS = 3;
const SHOWN = 12;
const host = SITE_URL.replace(/^https?:\/\//, "");

function OnePager() {
  const router = useRouter();
  const sp = useSearchParams();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState("");
  const [topic, setTopic] = useState(sp.get("topic") ?? "");
  const [picked, setPicked] = useState<string[] | null>(sp.get("ids")?.split(",").filter(Boolean) ?? null);
  const [intro, setIntro] = useState<Record<string, string>>({});
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [clientEdits, setClientEdits] = useState<Record<string, string>>({});
  const [ai, setAi] = useState<Record<string, AiDraft>>({});
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");

  useEffect(() => {
    fetch("/api/projects")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => setProjects(d.projects ?? []))
      .catch((e) => setError(`Couldn't load projects (${e.message}). Reload to try again.`));
  }, []);

  const q = sp.get("topic") ?? "";
  const ranked = useMemo(() => (projects ? rankForTopic(projects, q) : []), [projects, q]);
  const draft = ai[q];
  const why = new Map((draft?.picks ?? []).map((x) => [x.id, x.why]));
  // Default picks: the top three. An explicit ?ids= (shared link) wins.
  const ids = picked ?? ranked.slice(0, PICKS).map((s) => s.project.id);
  const byId = useMemo(() => new Map((projects ?? []).map((p) => [p.id, p])), [projects]);
  const chosen = ids.map((id) => byId.get(id)).filter((p): p is Project => !!p);
  const introText = intro[q] ?? `BU Spark! is Boston University’s experiential learning lab, where student teams build data and software projects with real clients. ${chosen.length === 1 ? "This is one project" : `These are ${chosen.length} projects`} we have done on ${q.trim() || "this topic"}.`;

  const go = (topicValue: string, idList: string[] | null) => {
    const u = new URLSearchParams();
    if (topicValue.trim()) u.set("topic", topicValue.trim());
    if (idList) u.set("ids", idList.join(","));
    router.replace(`/admin/one-pager${u.size ? `?${u}` : ""}`);
  };
  // AI draft: Claude picks the projects and writes the wording; everything lands in
  // the same editable boxes, so a person still reads it before printing.
  const draftWithAi = async () => {
    const t = topic.trim();
    if (!t) return;
    setAiBusy(true); setAiError("");
    try {
      const r = await fetch("/api/one-pager", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ topic: t }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
      const dr = d as AiDraft;
      setAi((a) => ({ ...a, [t]: dr }));
      setIntro((x) => ({ ...x, [t]: dr.intro }));
      setEdits((x) => ({ ...x, ...Object.fromEntries(dr.picks.map((p) => [p.id, p.project])) }));
      setClientEdits((x) => ({ ...x, ...Object.fromEntries(dr.picks.map((p) => [p.id, p.client])) }));
      const next = dr.picks.map((p) => p.id);
      setPicked(next);
      go(t, next);
    } catch (e) {
      setAiError(`AI draft failed: ${(e as Error).message}`);
    } finally {
      setAiBusy(false);
    }
  };
  // AI picks first (they may not contain the keyword), then keyword matches.
  const candidates = [
    ...(draft?.picks ?? []).map((x) => byId.get(x.id)).filter((p): p is Project => !!p),
    ...ranked.map((s) => s.project).filter((p) => !why.has(p.id)),
  ];
  const toggle = (id: string) => {
    const next = ids.includes(id) ? ids.filter((x) => x !== id) : ids.length < PICKS ? [...ids, id] : ids;
    setPicked(next);
    go(q, next);
  };

  return (
    <>
      <style>{`
        @media print {
          @page { size: letter; margin: 0.5in 0.6in; }
          .rail, .no-print, .sc-topbar { display: none !important; }
          .canvas, .op-wrap { padding: 0 !important; margin: 0 !important; }
          .app { display: block !important; background: #fff !important; }
          .op-sheet { box-shadow: none !important; border: none !important; margin: 0 !important; padding: 0 !important; max-width: none !important; }
        }
        /* Layout after the Hack4Impact one-pagers, in Spark! colours and Atlas fonts. */
        .op-sheet { background: #fff; color: #2b3532; max-width: 8.5in; margin: 0 auto 40px; padding: 0.5in 0.6in; border: 1px solid var(--line); border-radius: 14px;
          box-shadow: 0 6px 30px rgba(16,32,29,.06); font-family: var(--body); font-size: 9.6pt; line-height: 1.45; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .op-sheet a { color: #0a8576; text-decoration: none; }
        .op-top { display: flex; align-items: center; gap: 16px; margin-bottom: 12px; }
        .op-logo { width: .8in; height: .8in; border-radius: 12px; background: #063e37; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
        .op-logo img { width: .62in; height: .62in; border-radius: 8px; }
        .op-sheet h1 { font-family: var(--display); font-weight: 700; font-size: 21pt; line-height: 1.1; margin: 0 0 3px; color: #10201d; }
        .op-sheet h1 span { color: #0a8576; }
        .op-sub { color: #677470; font-size: 10pt; margin: 0; }
        .op-sec { font-family: var(--display); font-weight: 600; font-size: 12.5pt; color: #10201d; margin: 14px 0 6px; padding-bottom: 2px; border-bottom: 2px solid #8fe3d6; }
        .op-sheet p { margin: 0 0 6px; }
        .op-sheet table { border-collapse: collapse; width: 100%; font-size: 8.8pt; }
        .op-sheet th { background: #063e37; color: #fff; text-align: left; padding: 4px 7px; font-family: var(--display); font-weight: 600; }
        .op-sheet td { padding: 4px 7px; border-bottom: 1px solid #e3e7e3; vertical-align: top; }
        .op-sheet tr:nth-child(even) td { background: #f4fbf9; }
        .op-proj { border-left: 4px solid #0fb6a0; background: #f4fbf9; border-radius: 6px; padding: 10px 14px; margin: 0 0 11px; break-inside: avoid; display: flex; gap: 14px; }
        .op-proj img { width: 1.5in; height: 1.05in; object-fit: cover; border-radius: 6px; flex-shrink: 0; }
        .op-proj h2 { font-family: var(--display); font-weight: 600; font-size: 12pt; margin: 0 0 1px; color: #0a8576; }
        .op-tag { display: inline-block; font-size: 7.8pt; font-weight: 600; padding: 1px 7px; border-radius: 10px; margin-left: 6px; vertical-align: 1px; background: #d6f5ef; color: #0a6b5f; }
        .op-meta { font-size: 8.8pt; color: #677470; margin: 0 0 5px; }
        .op-sheet dt { font-family: var(--display); font-weight: 600; color: #063e37; font-size: 9pt; margin-top: 4px; }
        .op-sheet dd { margin: 0; }
        .op-more { margin-top: 6px; padding: 4px 8px; background: #fff; border: 1px solid #cfe7e2; border-radius: 5px; font-size: 8.8pt; }
        .op-foot { margin-top: 10px; color: #677470; font-size: 8.8pt; border-top: 1px solid #e3e7e3; padding-top: 8px; }
      `}</style>

      <div className="no-print">
        <PageHeader eyebrow="Showcase" title="Topic one-pager">
          <button className="btn btn-teal" disabled={!chosen.length} onClick={() => window.print()}>
            Print / save as PDF
          </button>
        </PageHeader>
      </div>

      <div style={{ padding: "18px 28px", display: "grid", gap: 18 }}>
        <form
          className="no-print card"
          style={{ padding: 18, display: "flex", gap: 10, alignItems: "center" }}
          onSubmit={(e) => { e.preventDefault(); setPicked(null); go(topic, null); }}
        >
          <label htmlFor="op-topic" style={{ fontWeight: 600, whiteSpace: "nowrap" }}>Topic</label>
          <div className="search" style={{ flex: 1 }}>
            <input id="op-topic" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. E-waste, housing, public health" autoFocus />
          </div>
          <button className="btn btn-sm" type="submit" disabled={!topic.trim()}>Find projects</button>
          <button className="btn btn-sm btn-teal" type="button" disabled={!topic.trim() || aiBusy || !projects} onClick={draftWithAi}>
            {aiBusy ? "Drafting… (about 20s)" : "Draft with AI"}
          </button>
        </form>
        {aiError && <div className="no-print card" style={{ padding: 14, color: "var(--amber-ink)" }}>{aiError}</div>}

        {error && <div className="no-print card" style={{ padding: 18, color: "var(--amber-ink)" }}>{error}</div>}
        {!error && !projects && q && <div className="no-print card" style={{ padding: 18 }}>Loading projects…</div>}

        {projects && q && (
          <div className="no-print card" style={{ padding: 18 }}>
            {candidates.length === 0 ? (
              <p style={{ margin: 0 }}>No project mentions “{q}” in its title, topics, client or description. Try a broader word, or <b>Draft with AI</b>, which matches by meaning.</p>
            ) : (
              <>
                <p style={{ margin: "0 0 10px" }}>
                  {draft ? `AI picked ${draft.picks.length}; ` : ""}{ranked.length} project{ranked.length === 1 ? "" : "s"} mention “{q}”. Pick up to {PICKS} for the page ({ids.length} picked).
                  {candidates.length > SHOWN && ` Showing the best ${SHOWN}.`}
                </p>
                {candidates.slice(0, SHOWN).map((p) => {
                  const on = ids.includes(p.id);
                  return (
                    <label key={p.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "7px 0", borderTop: "1px solid var(--line-2)", cursor: "pointer" }}>
                      <input type="checkbox" checked={on} disabled={!on && ids.length >= PICKS} onChange={() => toggle(p.id)} />
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <strong>{p.title}</strong>
                        <span style={{ color: "var(--ink-3)", fontSize: 12.5 }}> · {termSpan(p) || "no term"}{p.blurb ? "" : " · no description"}</span>
                        {why.has(p.id) && <span style={{ display: "block", fontSize: 12.5, color: "var(--teal-deep)" }}>AI: {why.get(p.id)}</span>}
                      </span>
                      {p.visibility !== "public" && <span className="badge b-amber" title="Not on the public gallery">not public</span>}
                      <Link href={`/admin/projects/${encodeURIComponent(p.id)}`} target="_blank" style={{ fontSize: 12.5, color: "var(--teal-deep)" }}>open ↗</Link>
                    </label>
                  );
                })}
              </>
            )}
          </div>
        )}

        {chosen.length > 0 && (
          <div className="no-print card" style={{ padding: 18, display: "grid", gap: 12 }}>
            <strong>Edit the wording (changes the page below, not the projects)</strong>
            <label style={{ display: "grid", gap: 4 }}>
              <span style={{ fontSize: 12.5, color: "var(--ink-3)" }}>Intro</span>
              <textarea rows={2} value={introText} onChange={(e) => setIntro({ ...intro, [q]: e.target.value })} />
            </label>
            {chosen.map((p) => (
              <label key={p.id} style={{ display: "grid", gap: 4 }}>
                <span style={{ fontSize: 12.5, color: "var(--ink-3)" }}>
                  {p.title}
                  {p.visibility !== "public" && " · not on the public gallery, so its link only opens for BU sign-ins"}
                </span>
                <textarea rows={2} value={clientEdits[p.id] ?? (p.clientDesc ? excerpt(p.clientDesc, 220) : "")} onChange={(e) => setClientEdits({ ...clientEdits, [p.id]: e.target.value })}
                  placeholder="About the client (optional)" />
                <textarea rows={3} value={edits[p.id] ?? excerpt(p.blurb)} onChange={(e) => setEdits({ ...edits, [p.id]: e.target.value })}
                  placeholder="This project has no description yet. Write two sentences about it here." />
              </label>
            ))}
          </div>
        )}

        {chosen.length > 0 && (
          <article className="op-sheet">
            <div className="op-top">
              <div className="op-logo"><img src="/spark-logo.png" alt="BU Spark!" /></div>
              <div>
                <h1>{q} <span>at BU Spark!</span></h1>
                <p className="op-sub">Selected projects from Atlas, the BU Spark! project portfolio · {host}</p>
              </div>
            </div>
            <div className="op-sec">About this page</div>
            <p>{introText}</p>
            <div className="op-sec">Overview</div>
            <table>
              <thead><tr><th>Project</th><th>Client</th><th>When</th></tr></thead>
              <tbody>
                {chosen.map((p) => <tr key={p.id}><td>{p.title}</td><td>{p.partner}</td><td>{termSpan(p)}</td></tr>)}
              </tbody>
            </table>
            <div className="op-sec">Case studies</div>
            {chosen.map((p, i) => {
              const img = p.images?.find(Boolean);
              const path = `/projects/${encodeURIComponent(p.id)}`;
              const about = clientEdits[p.id] ?? (p.clientDesc ? excerpt(p.clientDesc, 220) : "");
              return (
                <section key={p.id} className="op-proj">
                  {img && <img src={img} alt="" />}
                  <div style={{ minWidth: 0 }}>
                    <h2>{i + 1}. {p.title}{p.clientType && <span className="op-tag">{p.clientType}</span>}</h2>
                    <p className="op-meta">{[p.partner, termSpan(p)].filter(Boolean).join(" · ")}</p>
                    <dl style={{ margin: 0 }}>
                      {about && <><dt>The client</dt><dd>{about}</dd></>}
                      <dt>The project</dt><dd>{edits[p.id] ?? excerpt(p.blurb)}</dd>
                      {p.tech?.length > 0 && <><dt>Built with</dt><dd>{p.tech.slice(0, 6).join(", ")}</dd></>}
                    </dl>
                    <div className="op-more"><b>Learn more and see the full project:</b> <a href={`${SITE_URL}${path}`}>{host}{path}</a></div>
                  </div>
                </section>
              );
            })}
            <p className="op-foot">
              See every {q} project on Atlas: <a href={`${SITE_URL}/?q=${encodeURIComponent(q)}`}>{host}/?q={encodeURIComponent(q)}</a>
            </p>
          </article>
        )}
      </div>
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
