"use client";
// The PM's end-of-semester close-out form (a kind='closeout' magic link).
//
// Everything here edits a DRAFT stored on the link — the project itself changes
// only when the chosen program lead signs off in Atlas. The server re-validates on
// every save and submit (lib/closeout.ts); problems shown here are the server's,
// so the browser never decides what is allowed. Screenshots reuse the token
// upload endpoint and <ImageSlot>, exactly like the screenshot-only page.
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import ImageSlot from "@/components/ImageSlot";
import { keyToUrl } from "@/lib/imageClient";
import { clientTitle } from "@/lib/project-title";
import type { CloseoutClientContact, CloseoutContributor, CloseoutDraft, Problem } from "@/lib/closeout";

const CAP = 4; // screenshots per link (UPLOAD_REQ_CAP)
const MAX_TEAM = 40; // LIMITS.contributors
const MAX_CLIENTS = 10; // LIMITS.clientContacts

const SEV = {
  blocker: { label: "Fix", color: "var(--danger)" },
  warning: { label: "Check", color: "var(--amber-ink)" },
} as const;

const blankRow = (): CloseoutContributor => ({ firstName: "", lastName: "", githubUsername: "", email: "" });
const blankClient = (): CloseoutClientContact => ({ name: "", email: "", role: "" });

// ── "Where is this in the PD?" ──────────────────────────────────────────────
// Look-alikes of the Project Description Google Doc, in HTML/CSS. Every name,
// organisation and address here is INVENTED placeholder text; the team table's
// person cells are blurred and hidden from screen readers, so only the Role
// column reads.

function PdHint({ children, note }: { children: React.ReactNode; note: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="co-pdhint">
      <button type="button" className="co-pdhint-btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        <span aria-hidden>{open ? "▾" : "▸"}</span> Where is this in the PD?
      </button>
      <div id={id} hidden={!open}>
        <figure className="co-pd-fig">
          <div className="co-pd">{children}</div>
          <figcaption className="co-pd-note">{note}</figcaption>
        </figure>
      </div>
    </div>
  );
}

const PD_ABOUT = (
  <>
    <p className="co-pd-h">Project Description:</p>
    <p>
      Example City collects thousands of street-maintenance requests each year, but staff sort them by hand. This
      project builds a small web tool that groups similar requests, maps where they cluster, and shows a weekly
      summary, so the maintenance team can plan routes and spot recurring problems sooner.
    </p>
  </>
);

const PD_CLIENT = (
  <>
    <p className="co-pd-h">Client Name and Description:</p>
    <p>
      Sample Neighborhood Network is a volunteer-run group that connects residents with local food, housing and
      transport resources. It runs weekly drop-in hours and an online directory, and wants a clearer picture of
      which services people search for most.
    </p>
  </>
);

const PD_TECH = (
  <table>
    <tbody>
      <tr><th colSpan={2}>Additional Details</th></tr>
      <tr>
        <td>Preferred Tech Stack</td>
        <td>- Python<br />- PostgreSQL<br />- React</td>
      </tr>
    </tbody>
  </table>
);

const PD_TEAM = (
  <>
    <p className="co-pd-h">Contact Information:</p>
    <table>
      <thead>
        <tr><th>Role</th><th>First Name</th><th>Last Name</th><th>Email</th></tr>
      </thead>
      <tbody>
        {["Client", "EIR", "PM", "TPM", "Teammate", "Teammate"].map((role, i) => (
          <tr key={i}>
            <td>{role}</td>
            <td><span className="co-pd-blur" aria-hidden>Firstname</span></td>
            <td><span className="co-pd-blur" aria-hidden>Lastname</span></td>
            <td><span className="co-pd-blur" aria-hidden>name@example.org</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  </>
);

function Issues({ list }: { list: Problem[] }) {
  if (!list.length) return null;
  return (
    <ul style={{ listStyle: "none", padding: 0, margin: "8px 0 0", display: "grid", gap: 4 }}>
      {list.map((p, i) => (
        <li
          key={i}
          role={p.severity === "blocker" ? "alert" : undefined}
          style={{ borderLeft: `2px solid ${SEV[p.severity].color}`, paddingLeft: 10, fontSize: 13, color: "var(--ink)" }}
        >
          <span className="mono" style={{ fontSize: 10.5, letterSpacing: "0.1em", textTransform: "uppercase", color: SEV[p.severity].color, marginRight: 8 }}>
            {SEV[p.severity].label}
          </span>
          {p.message}
        </li>
      ))}
    </ul>
  );
}

function Card({ id, title, sub, children }: { id: string; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="card co-card" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`}>{title}</h2>
      {sub ? <p className="co-sub">{sub}</p> : <div style={{ height: 14 }} />}
      {children}
    </section>
  );
}

export default function CloseoutClient({
  token,
  projectTitle,
  term,
  initialDraft,
  initialProblems,
  initialImages,
  topicVocabulary,
  leads,
  reviewNote,
  initialSubmitted,
  expiresAt,
  replyTo,
  newProject = false,
}: {
  token: string;
  projectTitle: string;
  /** A PM-started close-out for a project not in Atlas yet: also asks for its
   *  name, client/partner, course and PD link. The project is created only when
   *  the program lead approves. */
  newProject?: boolean;
  term: string;
  initialDraft: CloseoutDraft;
  initialProblems: Problem[];
  initialImages: string[];
  topicVocabulary: string[];
  leads: { name: string; email: string }[];
  reviewNote: string | null;
  initialSubmitted: boolean;
  expiresAt: string;
  replyTo: string;
}) {
  const endpoint = `/api/contribute/${token}`;
  const [draft, setDraft] = useState<CloseoutDraft>(initialDraft);
  const [problems, setProblems] = useState<Problem[]>(initialProblems);
  const [images, setImages] = useState<string[]>(initialImages);
  const [techInput, setTechInput] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(initialSubmitted);
  const [reopening, setReopening] = useState(false);
  const [imgBusy, setImgBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  // The lead the server last confirmed, sent with each save so an admin's change
  // on the Wrap-ups board isn't overwritten by this form's older copy.
  const leadBase = useRef(initialDraft.programLead);
  const [leadNotice, setLeadNotice] = useState<string | null>(null);

  // Leaving with unsaved edits loses them; the browser's own prompt is enough.
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  // Editing a field clears ITS stale problems; the rest stay until the next save.
  const set = useCallback(<K extends keyof CloseoutDraft>(k: K, v: CloseoutDraft[K], clear: string = k) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setProblems((ps) => ps.filter((p) => !(p.field === clear || p.field.startsWith(`${clear}.`))));
    setDirty(true);
  }, []);

  const byField = useMemo(() => {
    const m = new Map<string, Problem[]>();
    for (const p of problems) m.set(p.field, [...(m.get(p.field) ?? []), p]);
    return m;
  }, [problems]);
  const at = (f: string) => byField.get(f) ?? [];
  const bad = (f: string) => at(f).some((p) => p.severity === "blocker");
  const blockers = problems.filter((p) => p.severity === "blocker").length;

  const send = useCallback(
    async (path: "draft" | "submit") => {
      const res = await fetch(`${endpoint}/${path}`, {
        method: path === "draft" ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draft, leadBase: leadBase.current }),
      });
      const data = await res.json().catch(() => ({}));
      // The server's lead is now what this form has seen. leadChanged: an admin
      // picked another lead on the Wrap-ups board; show theirs, don't overwrite it.
      if (typeof data.lead === "string") leadBase.current = data.lead;
      if (data.leadChanged && typeof data.lead === "string") {
        const lead = data.lead as string;
        setDraft((d) => ({ ...d, programLead: lead }));
        setLeadNotice(`Spark staff changed your program lead to ${leads.find((l) => l.email === lead)?.name ?? "someone else"}.`);
      }
      // A 410 mid-edit keeps the form mounted (the banner explains); unmounting it
      // would throw away everything typed since the last save.
      setGone(res.status === 410);
      if (Array.isArray(data.problems)) setProblems(data.problems);
      return { ok: res.ok, error: data.error as string | undefined, status: res.status };
    },
    [endpoint, draft, leads]
  );

  const save = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      const r = await send("draft");
      if (!r.ok) throw new Error(r.error || "Could not save.");
      setDirty(false);
      setSavedAt(new Date());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  }, [send]);

  const submit = useCallback(async () => {
    setSubmitting(true);
    setError(null);
    try {
      const r = await send("submit");
      if (r.status === 422) {
        setError(r.error || "Fix the highlighted problems first.");
        // Bring the first problem into view — on a phone it is usually off-screen.
        requestAnimationFrame(() => document.querySelector("[data-bad='1']")?.scrollIntoView({ behavior: "smooth", block: "center" }));
        return;
      }
      if (!r.ok) throw new Error(r.error || "Could not submit.");
      setDirty(false);
      setSubmitted(true);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not submit.");
    } finally {
      setSubmitting(false);
    }
  }, [send]);

  const reopen = useCallback(async () => {
    setReopening(true);
    setError(null);
    try {
      const res = await fetch(`${endpoint}/reopen`, { method: "POST" });
      if (!res.ok) {
        const { error } = await res.json().catch(() => ({ error: "" }));
        throw new Error(error || "Could not reopen.");
      }
      setSubmitted(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reopen.");
    } finally {
      setReopening(false);
    }
  }, [endpoint]);

  // Screenshots live on the link, not in the draft: the server's array is truth.
  const refetchImages = useCallback(async () => {
    const res = await fetch(endpoint);
    if (res.status === 410 || res.status === 404) return setGone(true);
    setGone(false);
    const data = await res.json().catch(() => null);
    if (data?.images) setImages(data.images as string[]);
  }, [endpoint]);

  const removeImage = useCallback(
    async (key: string) => {
      setImgBusy(true);
      try {
        const res = await fetch(endpoint, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key }),
        });
        if (!res.ok && res.status !== 410) throw new Error("Could not remove that image.");
        await refetchImages();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not remove that image.");
      } finally {
        setImgBusy(false);
      }
    },
    [endpoint, refetchImages]
  );

  const leadName = leads.find((l) => l.email === draft.programLead)?.name;
  const expires = new Date(expiresAt).toLocaleDateString("en-US", { month: "long", day: "numeric" });

  // ── Terminal-ish states ───────────────────────────────────────────────────
  // (An expired or invalid link on first load is handled by page.tsx.)
  if (submitted) {
    return (
      <>
        <div className="page-eyebrow">Semester close-out · {term}</div>
        <h1 className="page" style={{ fontSize: 26 }}>Sent for sign-off</h1>
        <p className="subcopy">
          Thanks — the close-out for <strong>{newProject ? draft.title || projectTitle : projectTitle}</strong> is with{" "}
          <strong>{leadName ?? "your program lead"}</strong>. Nothing on the project page changes until
          they approve it. If they ask for changes, you&rsquo;ll get an email with this same link.
        </p>
        <ol className="co-steps" aria-label="Progress">
          <li><b>✓</b>Review</li>
          <li><b>✓</b>Submit</li>
          <li className="on"><b>3</b>Program lead signs off</li>
        </ol>
        <div className="card inset" style={{ padding: "16px 18px", marginTop: 24 }}>
          <div style={{ fontSize: 14, color: "var(--ink)", fontWeight: 600 }}>Need to change something?</div>
          <p style={{ fontSize: 13.5, color: "var(--sec)", margin: "4px 0 12px", lineHeight: 1.5 }}>
            You can pull it back while it&rsquo;s waiting, edit, and submit again.
          </p>
          <button type="button" className="btn btn-ghost" onClick={reopen} disabled={reopening} style={{ padding: "10px 16px", fontSize: 14 }}>
            {reopening ? "Reopening…" : "Edit my submission"}
          </button>
          {error && <div role="alert" style={{ color: "var(--danger)", fontSize: 13.5, marginTop: 10 }}>{error}</div>}
        </div>
      </>
    );
  }

  // ── The form ──────────────────────────────────────────────────────────────
  const addTech = (raw: string) => {
    const next = raw.split(",").map((t) => t.trim()).filter(Boolean);
    if (!next.length) return;
    set("tech", [...new Set([...draft.tech, ...next])]);
    setTechInput("");
  };
  const setRow = (i: number, k: keyof CloseoutContributor, v: string) =>
    set("contributors", draft.contributors.map((c, j) => (j === i ? { ...c, [k]: v } : c)), `contributors.${i}.${k === "firstName" || k === "lastName" ? "name" : k}`);
  const removeRow = (i: number) =>
    // Row indexes shift, so every per-row problem is stale after a removal.
    set("contributors", draft.contributors.filter((_, j) => j !== i), "contributors");

  return (
    <>
      <div className="page-eyebrow">Semester close-out · {term}</div>
      <h1 className="page" style={{ fontSize: 26, overflowWrap: "anywhere" }}>{newProject ? draft.title || projectTitle : projectTitle}</h1>
      <p className="subcopy">
        Check what we have on file, fix anything that&rsquo;s off, and send it to your program lead.
        Nothing on the project page changes until they sign off. You can save and come back any time
        before {expires}, and share this link with a teammate.
      </p>
      <ol className="co-steps" aria-label="Progress">
        <li className="on"><b>1</b>Review</li>
        <li><b>2</b>Submit</li>
        <li><b>3</b>Program lead signs off</li>
      </ol>

      {reviewNote && (
        <div role="status" style={{ marginTop: 22, background: "var(--amber-bg)", border: "1px solid var(--amber-line)", borderRadius: 10, padding: "14px 16px" }}>
          <div className="mono" style={{ fontSize: 10.5, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--amber-ink)" }}>
            Changes requested
          </div>
          <div style={{ fontSize: 14, color: "var(--ink)", marginTop: 4, lineHeight: 1.5, whiteSpace: "pre-wrap" }}>{reviewNote}</div>
        </div>
      )}

      <Issues list={at("project")} />

      {newProject && (
        <Card id="project" title="The project" sub="This project isn't in Atlas yet. Your program lead adds it when they sign off.">
          <div className="co-grid2">
            {(
              [
                ["title", "Project name (without the client)", "e.g. Christian Supremacy Tracker", true, 200],
                ["partner", "Client organisation (not your contact person)", "e.g. [GOSPEL], City of Boston, BU CFA", true, 200],
                ["course", "Course", "e.g. DS519", true, 40],
              ] as const
            ).map(([k, lab, ph, req, max]) => (
              <div key={k} style={{ minWidth: 0 }}>
                <label className="lab" htmlFor={`co-${k}`}>
                  {lab} {req ? <span className="req">*</span> : null}
                </label>
                <input
                  id={`co-${k}`}
                  type="text"
                  maxLength={max}
                  className={`fld${bad(k) ? " co-bad" : ""}`}
                  data-bad={bad(k) ? "1" : undefined}
                  value={draft[k]}
                  onChange={(e) => set(k, e.target.value)}
                  placeholder={ph}
                />
                <Issues list={at(k)} />
              </div>
            ))}
          </div>
          <p className="hint" style={{ marginTop: 10 }}>
            Atlas names new projects <strong>Client: Project</strong>.{" "}
            {draft.title.trim() && draft.partner.trim() ? (
              <>This one will appear as <strong>{clientTitle(draft.title, draft.partner)}</strong>.</>
            ) : (
              <>For example, [GOSPEL]: Christian Supremacy Tracker.</>
            )}
          </p>
        </Card>
      )}

      <Card id="pd" title="Project description (PD)" sub="The Google Doc your team worked from this semester. BU Spark! keeps it on file with the project.">
        <label className="lab" htmlFor="co-pdUrl">PD link <span className="req">*</span></label>
        <input
          id="co-pdUrl"
          type="url"
          inputMode="url"
          maxLength={500}
          className={`fld${bad("pdUrl") ? " co-bad" : ""}`}
          data-bad={bad("pdUrl") ? "1" : undefined}
          value={draft.pdUrl}
          onChange={(e) => set("pdUrl", e.target.value)}
          placeholder="https://docs.google.com/document/d/…"
        />
        <div className="hint">We check the sharing setting when you save.</div>
        <Issues list={at("pdUrl")} />
        <label data-bad={bad("pdPublic") ? "1" : undefined} style={{ color: bad("pdPublic") ? "var(--danger)" : undefined, display: "flex", gap: 10, alignItems: "flex-start", marginTop: 14, fontSize: 14, lineHeight: 1.45, cursor: "pointer" }}>
          <input type="checkbox" checked={draft.pdPublic} onChange={(e) => set("pdPublic", e.target.checked)} style={{ marginTop: 3 }} />
          <span>
            I confirm the PD&rsquo;s General access is set to <strong>Anyone with the link</strong> &middot; <em>Anyone on the internet with the link can view</em>.
            <span className="hint" style={{ display: "block", marginTop: 2 }}>In the doc: Share &rarr; General access &rarr; Anyone with the link &rarr; Viewer.</span>
          </span>
        </label>
        <Issues list={at("pdPublic")} />
      </Card>

      <Card id="about" title="About the project" sub="Shown on the public project page once published.">
        <label className="lab" htmlFor="co-blurb">Description <span className="req">*</span></label>
        <textarea
          id="co-blurb"
          className={`fld${bad("blurb") ? " co-bad" : ""}`}
          data-bad={bad("blurb") ? "1" : undefined}
          rows={6}
          value={draft.blurb}
          onChange={(e) => set("blurb", e.target.value)}
          placeholder="What the project does, who it is for, and what the team built."
        />
        <div className="hint" style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
          <span>Two to four sentences, third person. No emails or meeting logistics.</span>
        </div>
        <Issues list={at("blurb")} />
        <PdHint note="Copy the description paragraph under this heading.">{PD_ABOUT}</PdHint>

        <div style={{ marginTop: 20 }}>
          <label className="lab" htmlFor="co-tech">Tech stack</label>
          <div className={`taginput${bad("tech") ? " co-bad" : ""}`} data-bad={bad("tech") ? "1" : undefined}>
            {draft.tech.map((t) => (
              <span key={t} className="tag">
                {t}
                <button type="button" aria-label={`Remove ${t}`} onClick={() => set("tech", draft.tech.filter((x) => x !== t))}>×</button>
              </span>
            ))}
            <input
              id="co-tech"
              value={techInput}
              onChange={(e) => setTechInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === ",") {
                  e.preventDefault();
                  addTech(techInput);
                } else if (e.key === "Backspace" && !techInput && draft.tech.length) {
                  set("tech", draft.tech.slice(0, -1));
                }
              }}
              onBlur={() => addTech(techInput)}
              placeholder={draft.tech.length ? "Add another…" : "React, PostgreSQL, …"}
            />
          </div>
          <div className="hint">Press Enter or comma after each one.</div>
          <Issues list={at("tech")} />
          <PdHint note="The tools listed here.">{PD_TECH}</PdHint>
        </div>

        <div style={{ marginTop: 20 }}>
          <span className="lab" id="co-topics-l">Topics</span>
          <div className="co-topics" role="group" aria-labelledby="co-topics-l" data-bad={bad("topics") ? "1" : undefined}>
            {topicVocabulary.map((t) => {
              const on = draft.topics.includes(t);
              return (
                <button
                  key={t}
                  type="button"
                  className="co-topic"
                  aria-pressed={on}
                  onClick={() => set("topics", on ? draft.topics.filter((x) => x !== t) : [...draft.topics, t])}
                >
                  {t}
                </button>
              );
            })}
            {/* A topic dropped from the list since it was saved blocks submit, so it
                must stay visible and removable here. */}
            {draft.topics
              .filter((t) => !topicVocabulary.includes(t))
              .map((t) => (
                <button
                  key={`stale-${t}`}
                  type="button"
                  className="co-topic"
                  aria-pressed
                  aria-label={`Remove ${t}, no longer listed`}
                  onClick={() => set("topics", draft.topics.filter((x) => x !== t))}
                >
                  {t} (no longer listed) ×
                </button>
              ))}
          </div>
          <Issues list={at("topics")} />
        </div>
      </Card>

      <Card id="links" title="Links" sub="Full addresses, starting with https://. All optional, and shown on the public project page.">
        <div className="co-grid2">
          {(
            [
              ["repoUrl", "Repository", "https://github.com/…"],
              ["prodUrl", "Live site or demo", "https://…"],
              ["presentationUrl", `Final presentation${term ? ` (${term})` : ""}`, "https://docs.google.com/presentation/…"],
              ["reportUrl", `Final report${term ? ` (${term})` : ""}`, "https://…"],
            ] as const
          ).map(([k, lab, ph]) => (
            <div key={k} style={{ minWidth: 0 }}>
              <label className="lab" htmlFor={`co-${k}`}>{lab}</label>
              <input
                id={`co-${k}`}
                type="url"
                inputMode="url"
                className={`fld${bad(k) ? " co-bad" : ""}`}
                data-bad={bad(k) ? "1" : undefined}
                value={draft[k]}
                onChange={(e) => set(k, e.target.value)}
                placeholder={ph}
              />
              <Issues list={at(k)} />
            </div>
          ))}
        </div>
        <fieldset className="co-radios" style={{ marginTop: 20 }}>
          <legend className="lab">Is the code public?</legend>
          {(
            [
              ["yes", "Yes"],
              ["no", "No — private repo"],
            ] as const
          ).map(([v, lab]) => (
            <label key={v}>
              <input type="radio" name="co-codePublic" checked={draft.codePublic === v} onChange={() => set("codePublic", v)} />
              {lab}
            </label>
          ))}
          <div className="hint">If it&rsquo;s private, the project page says &ldquo;code available on request&rdquo; instead of linking the repo.</div>
        </fieldset>
      </Card>

      <Card
        id="team"
        title="Team & contributors"
        sub={`Students on the team in ${term || "this semester"}. Emails stay private to BU Spark! staff.`}
      >
        {draft.contributors.length > 0 && (
          <table className="co-team">
            <thead>
              <tr>
                <th className="lab">First name</th>
                <th className="lab">Last name</th>
                <th className="lab">GitHub</th>
                <th className="lab">BU email</th>
                <th className="x" aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {draft.contributors.map((c, i) => {
                const f = `contributors.${i}`;
                const rowIssues = [...at(`${f}.name`), ...at(`${f}.githubUsername`), ...at(`${f}.email`)];
                const cell = (k: keyof CloseoutContributor, field: string, ph: string, type = "text") => (
                  <td>
                    <input
                      className={`fld${bad(field) ? " co-bad" : ""}`}
                      data-bad={bad(field) ? "1" : undefined}
                      type={type}
                      aria-label={`${ph}, row ${i + 1}`}
                      placeholder={ph}
                      value={c[k]}
                      onChange={(e) => setRow(i, k, e.target.value)}
                    />
                  </td>
                );
                return (
                  <Fragment key={i}>
                  <tr>
                    {cell("firstName", `${f}.name`, "First name")}
                    {cell("lastName", `${f}.name`, "Last name")}
                    {cell("githubUsername", `${f}.githubUsername`, "GitHub username")}
                    {cell("email", `${f}.email`, "name@bu.edu", "email")}
                    <td className="x">
                      <button type="button" className="xbtn" aria-label={`Remove row ${i + 1}`} onClick={() => removeRow(i)}>×</button>
                    </td>
                  </tr>
                  {rowIssues.length > 0 && (
                    <tr>
                      <td colSpan={5} style={{ gridColumn: "1 / -1", paddingTop: 0 }}>
                        <Issues list={rowIssues} />
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
        <button
          type="button"
          className="btn-sm teal-out"
          style={{ marginTop: draft.contributors.length ? 6 : 0 }}
          disabled={draft.contributors.length >= MAX_TEAM}
          onClick={() => set("contributors", [...draft.contributors, blankRow()], "contributors")}
        >
          + Add contributor
        </button>
        <span className="hint" style={{ marginLeft: 10 }}>{draft.contributors.length}/{MAX_TEAM}</span>
        <Issues list={at("contributors")} />
        <PdHint note="Your teammates are the Teammate rows; the Client row goes in Client contacts below.">{PD_TEAM}</PdHint>
      </Card>

      <Card
        id="clients"
        title="Client contacts"
        sub="The people you worked with on the client side. Kept on file for BU Spark! staff; never shown publicly."
      >
        {draft.clientContacts.length > 0 && (
          <table className="co-team">
            <thead>
              <tr>
                <th className="lab">Name</th>
                <th className="lab">Email</th>
                <th className="lab">Role or title</th>
                <th className="x" aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {draft.clientContacts.map((c, i) => {
                const f = `clientContacts.${i}`;
                const rowIssues = [...at(`${f}.name`), ...at(`${f}.email`), ...at(`${f}.role`)];
                const cell = (k: keyof CloseoutClientContact, ph: string, type = "text") => (
                  <td>
                    <input
                      className={`fld${bad(`${f}.${k}`) ? " co-bad" : ""}`}
                      data-bad={bad(`${f}.${k}`) ? "1" : undefined}
                      type={type}
                      aria-label={`${ph}, client contact ${i + 1}`}
                      placeholder={ph}
                      value={c[k]}
                      onChange={(e) =>
                        set("clientContacts", draft.clientContacts.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)), `${f}.${k}`)
                      }
                    />
                  </td>
                );
                return (
                  <Fragment key={i}>
                    <tr>
                      {cell("name", "Full name")}
                      {cell("email", "name@organization.org", "email")}
                      {cell("role", "Role (optional)")}
                      <td className="x">
                        <button
                          type="button"
                          className="xbtn"
                          aria-label={`Remove client contact ${i + 1}`}
                          onClick={() => set("clientContacts", draft.clientContacts.filter((_, j) => j !== i), "clientContacts")}
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                    {rowIssues.length > 0 && (
                      <tr>
                        <td colSpan={4} style={{ gridColumn: "1 / -1", paddingTop: 0 }}>
                          <Issues list={rowIssues} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
        <button
          type="button"
          className="btn-sm teal-out"
          style={{ marginTop: draft.clientContacts.length ? 6 : 0 }}
          disabled={draft.clientContacts.length >= MAX_CLIENTS}
          onClick={() => set("clientContacts", [...draft.clientContacts, blankClient()], "clientContacts")}
        >
          + Add client contact
        </button>
        <span className="hint" style={{ marginLeft: 10 }}>{draft.clientContacts.length}/{MAX_CLIENTS}</span>
        <Issues list={at("clientContacts")} />
      </Card>

      <Card id="client" title="About the client" sub="The organisation you built this for.">
        <label className="lab" htmlFor="co-clientUrl">Client website</label>
        <input
          id="co-clientUrl"
          type="url"
          inputMode="url"
          className={`fld${bad("clientUrl") ? " co-bad" : ""}`}
          data-bad={bad("clientUrl") ? "1" : undefined}
          value={draft.clientUrl}
          onChange={(e) => set("clientUrl", e.target.value)}
          placeholder="https://organization.org"
        />
        <Issues list={at("clientUrl")} />

        <div style={{ marginTop: 20 }}>
          <label className="lab" htmlFor="co-clientDesc">About the client</label>
          <p className="co-warn" id="co-clientDesc-w">
            Shown publicly. Describe the organisation and its work in one or two sentences — leave out personal
            details about individuals.
          </p>
          <textarea
            id="co-clientDesc"
            aria-describedby="co-clientDesc-w"
            className={`fld${bad("clientDesc") ? " co-bad" : ""}`}
            data-bad={bad("clientDesc") ? "1" : undefined}
            rows={3}
            value={draft.clientDesc}
            onChange={(e) => set("clientDesc", e.target.value)}
            placeholder="What the organisation does and who it serves."
          />
          <Issues list={at("clientDesc")} />
          <PdHint note="Start from the paragraph under this heading.">{PD_CLIENT}</PdHint>
        </div>
      </Card>

      <Card id="shots" title="Screenshots" sub={`Up to ${CAP}. PNG, JPEG or WebP.`}>
        <div className="co-shotguide">
          <p>Good screenshots show:</p>
          <ul>
            <li><b>The final product</b> — the app, website or dashboard interface, if the project has a frontend</li>
            <li><b>Data visualisations</b> — charts, maps or dashboards the team made</li>
            <li><b>Analysis results</b> — a notebook output, model results or a key table</li>
            <li><b>Design work</b> — Figma wireframes or mockups</li>
          </ul>
          <p>Full-window, at least 1600px wide. No personal data, logins or client-confidential numbers.</p>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 12 }}>
          {images.map((key) => (
            <div key={key} style={{ position: "relative", aspectRatio: "4 / 3", borderRadius: 8, overflow: "hidden", background: "#000" }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={keyToUrl(key)} alt="Screenshot" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
              <button
                type="button"
                onClick={() => removeImage(key)}
                disabled={imgBusy}
                style={{
                  position: "absolute", top: 8, right: 8, border: 0, borderRadius: 6, padding: "5px 10px",
                  cursor: imgBusy ? "not-allowed" : "pointer", background: "rgba(0,0,0,0.65)", color: "#fff", font: "11px/1 var(--body)",
                }}
              >
                Remove
              </button>
            </div>
          ))}
          {images.length < CAP && (
            <ImageSlot
              value={null}
              endpoint={endpoint}
              max={CAP - images.length}
              onChange={(key) => { if (key) refetchImages(); }}
              placeholder={images.length ? "Add more" : "Add screenshots"}
              aspectRatio="4 / 3"
            />
          )}
        </div>
        <div className="hint">Screenshots save as soon as they upload. Your lead chooses which ones go on the page.</div>
      </Card>

      <Card id="signoff" title="Sign-off" sub="Your program lead reviews this close-out and approves it.">
        <label className="lab" htmlFor="co-lead">Program lead <span className="req">*</span></label>
        <select
          id="co-lead"
          className={`fld${bad("programLead") ? " co-bad" : ""}`}
          data-bad={bad("programLead") ? "1" : undefined}
          value={draft.programLead}
          onChange={(e) => set("programLead", e.target.value)}
          style={{ maxWidth: 360 }}
        >
          <option value="">Choose your program lead…</option>
          {leads.map((l) => (
            <option key={l.email} value={l.email}>{l.name}</option>
          ))}
        </select>
        <Issues list={at("programLead")} />
        {leadNotice && (
          <p role="status" style={{ fontSize: 13.5, color: "var(--ink)", margin: "8px 0 0" }}>{leadNotice}</p>
        )}
      </Card>

      <div className="co-foot">
        {gone && (
          <div role="alert" style={{ flexBasis: "100%", fontSize: 13.5, lineHeight: 1.5, color: "var(--ink)", background: "var(--amber-bg)", border: "1px solid var(--amber-line)", borderRadius: 8, padding: "10px 12px" }}>
            <strong>This wrap-up link is no longer open, so your latest changes were not saved.</strong>{" "}
            It may have expired, or a teammate already submitted it. Your edits are still in the form below: copy
            anything you need, then <button type="button" className="co-pdhint-btn" style={{ display: "inline", padding: 0, font: "inherit" }} onClick={() => window.location.reload()}>reload this page</button>{" "}
            to see where it stands, or start again at <Link href="/wrap-up">/wrap-up</Link>. Questions? Email{" "}
            <a href={`mailto:${replyTo}`}>{replyTo}</a>.
          </div>
        )}
        <div className="status" aria-live="polite">
          {error ? (
            <span style={{ color: "var(--danger)" }}>{error}</span>
          ) : saving ? (
            "Saving…"
          ) : dirty ? (
            <span style={{ color: "var(--amber-ink)" }}>● Unsaved changes</span>
          ) : savedAt ? (
            `Draft saved ${savedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
          ) : blockers ? (
            `${blockers} thing${blockers === 1 ? "" : "s"} to fix before submitting`
          ) : (
            "Ready to submit"
          )}
        </div>
        <button type="button" className="btn btn-ghost" onClick={save} disabled={saving || submitting || !dirty} style={{ padding: "11px 18px", fontSize: 14 }}>
          Save draft
        </button>
        <button type="button" className="btn btn-dark" onClick={submit} disabled={saving || submitting} style={{ padding: "11px 18px", fontSize: 14 }}>
          {submitting ? "Submitting…" : "Submit for sign-off"}
        </button>
      </div>
    </>
  );
}
