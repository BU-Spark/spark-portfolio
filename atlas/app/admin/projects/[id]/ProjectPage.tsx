"use client";
// The admin project page: one page for viewing and editing (it replaced the
// read-only Overview + ProjectEditor split). Header cells, Basics, Links,
// Semesters & team, Screenshots, Client contacts, Advanced, History, and a sticky
// save bar. Edits save explicitly (button or ⌘S) and stay on the page; visibility
// and Restricted apply at once after their confirmation. Another team's project
// renders read-only: every control disabled, no save bar.
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Visibility } from "@/lib/data";
import type { Contributor, Project, Run } from "@/lib/types";
import { missingFields, requiredToLeaveDraft, type MissingKey } from "@/lib/missing-info";
import type { CompletionCheckRow, ProjectRequestRow } from "@/lib/queries/project-page";
import { keyToUrl } from "@/lib/imageClient";
import { orgLabel } from "@/components/admin/ActorContext";
import { useUnsavedGuard } from "@/components/admin/useUnsavedGuard";
import ContactsEditor from "@/components/admin/ContactsEditor";
import { usePdBriefFill } from "@/components/PdBlurbFetch";
import { AdminOnly, Breadcrumb, CopyLinkButton, LockIcon, SaveBar, monoLabel } from "@/components/ui";
import { Advanced } from "./Advanced";
import { HeaderCells } from "./HeaderCells";
import { History } from "./History";
import { Screenshots } from "./Screenshots";
import { ContribInputs, SemesterCard } from "./SemesterCard";
import { Chips, Field, PAGE_CSS, Section, checkbox, help, labelText, monoUrl, textBtn, xBtn } from "./bits";
import {
  BLANK_RUN, MAX_SCREENSHOTS, buildPayload, changedLabels, latestRunIndex, remapContribTerm, runProblems,
  saveBarError, saveProblem, toContribRows, toEditState, urlOk, type ContribRow, type EditState,
} from "./form";
import { historyItems, latestByTerm, viewOf, type Lead } from "./wrapups";
import type { MergeRecord } from "@/lib/db";

export interface NextMissing {
  key: MissingKey;
  label: string;
  anchor: string;
  position: number;
  total: number;
  next: { id: string; title: string } | null;
}

const missingChip: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", minHeight: 22, padding: "0 8px", borderRadius: 4,
  background: "var(--amber-fill)", color: "var(--amber-ink)", font: "500 12px var(--body)", fontWeight: 500,
};
const BLANK_CONTRIB: Omit<ContribRow, "term"> = { firstName: "", lastName: "", githubUsername: "", email: "" };
const urlError = (v: string | null | undefined) => (urlOk(v) ? undefined : "Must start with http:// or https://.");

export default function ProjectPage(props: {
  project: Project;
  contributors: Contributor[];
  requests: ProjectRequestRow[];
  checks: CompletionCheckRow[];
  merges: MergeRecord[];
  historyFailed: boolean;
  leads: Lead[];
  clientTypes: string[];
  topicOptions: string[];
  courseOptions: string[];
  courseNames?: Record<string, string>;
  terms: string[];
  emails: Record<string, string>;
  emailReady: boolean;
  nextMissing: NextMissing | null;
  editable: boolean;
  isSuper: boolean;
}) {
  const { project, editable, isSuper, leads, emails, nextMissing } = props;
  const id = project.id;
  const router = useRouter();

  const [base, setBase] = useState<EditState>(() => toEditState(project));
  const [form, setForm] = useState<EditState>(base);
  const [contribBase, setContribBase] = useState<ContribRow[]>(() => toContribRows(props.contributors));
  const [contribs, setContribs] = useState<ContribRow[]>(contribBase);
  const [saving, setSaving] = useState(false);
  // Only a failed request's message; a blocked save's reason is derived live (saveBarError).
  const [saveError, setSaveError] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);

  // Stable card keys, so deleting a card doesn't hand its open/closed state to the next.
  const runKeys = useRef<number[]>([]);
  const nextKey = useRef(0);
  while (runKeys.current.length < form.runs.length) runKeys.current.push(nextKey.current++);

  const formDirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(base), [form, base]);
  const contribDirty = useMemo(() => JSON.stringify(contribs) !== JSON.stringify(contribBase), [contribs, contribBase]);
  const dirty = editable && (formDirty || contribDirty);
  const barError = saveBarError(form, { dirty, attempted, requestError: saveError });

  useEffect(() => {
    document.title = `${base.title || "Project"} · Atlas`;
  }, [base.title]);

  const set = <K extends keyof EditState>(k: K, v: EditState[K]) => setForm((f) => ({ ...f, [k]: v }));

  const latestIdx = latestRunIndex(form.runs);
  const latestRun: Run | undefined = form.runs[latestIdx];
  const pm = latestRun?.pm?.trim() || null;
  const pmEmail = latestRun?.pm ? emails[latestRun.pm] ?? null : null;
  // A wrap-up is asked for a SAVED semester (the server looks the run up).
  const savedLatestTerm = base.runs[latestRunIndex(base.runs)]?.term.trim() || null;

  const setRun = (i: number, patch: Partial<Run>) => {
    if (patch.term !== undefined && patch.term !== form.runs[i].term) {
      const from = form.runs[i].term;
      setContribs((rows) => remapContribTerm(rows, form.runs, i, from, patch.term!));
    }
    setForm((f) => ({ ...f, runs: f.runs.map((r, k) => (k === i ? { ...r, ...patch } : r)) }));
  };
  const addRun = () => setForm((f) => ({ ...f, runs: [...f.runs, { ...BLANK_RUN }] }));
  const deleteRun = (i: number) => {
    runKeys.current.splice(i, 1);
    setForm((f) => ({ ...f, runs: f.runs.filter((_, k) => k !== i) }));
  };
  const setContrib = (at: number, patch: Partial<ContribRow>) =>
    setContribs((rows) => rows.map((r, k) => (k === at ? { ...r, ...patch } : r)));

  // ── Save ──────────────────────────────────────────────────────────────────
  const save = async (): Promise<boolean> => {
    if (!editable || saving) return false;
    if (!formDirty && !contribDirty) return true;
    setAttempted(true);
    setSaveError(null);
    if (saveProblem(form)) return false;
    setSaving(true);
    const sent = form;
    const sentContribs = contribs;
    try {
      if (formDirty) {
        const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(buildPayload(sent, base, isSuper)),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          setSaveError(String(d.error || `the server said ${res.status}`).replace(/\.$/, ""));
          return false;
        }
        setBase(sent);
      }
      if (contribDirty) {
        const res = await fetch("/api/contributors", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ projectId: id, contributors: sentContribs }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
          setSaveError(`${formDirty ? "the project saved, but " : ""}the contributors did not (${d.error || res.status})`);
          return false;
        }
        const rows = toContribRows(d.contributors ?? []);
        setContribBase(rows);
        // Keep anything typed while the save was in flight.
        setContribs((now) => (now === sentContribs ? rows : now));
      }
      setAttempted(false);
      setSavedAt(new Date());
      router.refresh();
      return true;
    } catch {
      setSaveError("the connection dropped");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const { dialog } = useUnsavedGuard(dirty, {
    onSave: save,
    changed: changedLabels(form, base, contribDirty),
    subject: base.title,
  });

  // ── Visibility (applies at once, after the header's confirmation) ──────────
  const lockedReason = !editable
    ? `Only ${orgLabel(base.ownerOrg)} admins and super admins can change this.`
    : dirty
      ? "Save your changes first, then change who can see it."
      : null;
  const patchVisibility = async (visibility: Visibility) => {
    const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ visibility }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d.error ? `Not changed: ${d.error}` : "Not changed. Try again.");
    }
    setForm((f) => ({ ...f, visibility }));
    setBase((b) => ({ ...b, visibility }));
    router.refresh();
  };

  const deleteProject = async () => {
    const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d.error ? `Not deleted: ${d.error}` : "Not deleted. Try again.");
    }
    // Nothing left to guard: let the redirect through.
    setBase(form);
    setContribBase(contribs);
    router.push("/admin/deleted-projects"); // where it can be restored
  };

  // ── Derived ───────────────────────────────────────────────────────────────
  const visibility = (form.visibility as Visibility) ?? "hidden";
  const missing = missingFields({ ...form, contributorCount: contribs.length });
  const closeouts = props.requests.filter((r) => r.kind === "closeout");
  const latest = closeouts[0] ? viewOf(closeouts[0], base.runs, leads) : null;
  const byTerm = latestByTerm(closeouts);
  const problems = runProblems(form.runs);
  const history = historyItems(props.requests, props.checks, base.runs, leads, origin, Date.now(), props.merges);
  const visibleToBu = base.visibility === "internal" || base.visibility === "public";
  const publicUrl = origin ? `${origin}/projects/${encodeURIComponent(id)}` : `/projects/${encodeURIComponent(id)}`;
  const orphans = contribs
    .map((row, at) => ({ row, at }))
    .filter(({ row }) => !form.runs.some((r) => r.term.trim() && r.term === row.term));

  const pd = usePdBriefFill({
    url: latestRun?.pdUrl ?? "",
    current: { blurb: form.blurb, tech: form.tech, techNote: form.techNote, repoUrl: form.repoUrl },
    onUse: (field, value) => setForm((f) => ({ ...f, [field]: value })),
    disabled: !editable,
  });

  const nextHref = nextMissing?.next
    ? `/admin/projects/${encodeURIComponent(nextMissing.next.id)}?missing=${nextMissing.key}#${nextMissing.anchor}`
    : null;
  const nextLink = (short: boolean) =>
    nextHref && nextMissing?.next ? (
      <Link href={nextHref} className="link" style={{ fontWeight: 600 }}>
        {short
          ? `Next missing ${nextMissing.label.toLowerCase()} →`
          : `Next project missing ${nextMissing.label.toLowerCase()}: ${nextMissing.next.title} →`}
      </Link>
    ) : null;

  const cover = form.images[0] ? keyToUrl(form.images[0]) : null;
  const preview = (
    <div aria-label="Public preview" style={{ border: "1px solid var(--line)", borderRadius: 6, overflow: "hidden", background: "#fff" }}>
      <div
        style={{
          height: 84, display: "flex", alignItems: "flex-end", padding: 8,
          background: cover ? `center / cover no-repeat url("${cover}")` : "repeating-linear-gradient(135deg,var(--line-soft) 0 8px,var(--line) 8px 16px)",
        }}
      >
        <span style={{ font: "400 10px var(--mono)", background: "#fff", color: "var(--ink)", padding: "2px 5px" }}>
          {form.images.length ? `screenshot 1 of ${form.images.length}` : "no screenshots"}
        </span>
      </div>
      <div style={{ padding: "12px 14px" }}>
        <div style={{ ...monoLabel, fontSize: 10 }}>As the public sees it</div>
        <div style={{ font: "600 15px var(--display)", margin: "4px 0" }}>{base.title}</div>
        <div style={{ fontSize: 12, color: "var(--ink-2)" }}>{base.blurb.split(/(?<=[.?!])\s/)[0]}</div>
      </div>
    </div>
  );

  return (
    <div className="content pp-shell">
      <style>{PAGE_CSS}</style>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
        <Breadcrumb
          items={
            nextMissing
              ? [
                  { label: "Projects", href: "/admin/projects" },
                  { label: "Missing info", href: "/admin/projects?view=missing" },
                  { label: nextMissing.position ? `${nextMissing.position} of ${nextMissing.total}` : `${nextMissing.total} left` },
                ]
              : [{ label: "Projects", href: "/admin/projects" }, { label: "All" }]
          }
        />
        <span className="pp-desk">{nextLink(false)}</span>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 24, margin: "10px 0 24px", flexWrap: "wrap" }}>
        <h1 className="pp-h1" style={{ margin: 0, font: "600 40px/1.1 var(--display)", letterSpacing: "-.02em", overflowWrap: "anywhere" }}>
          {base.title || "Untitled project"}
        </h1>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button type="button" className="btn btn-secondary" aria-pressed={form.featured} disabled={!editable}
            onClick={() => set("featured", !form.featured)}>
            {form.featured ? "★ Featured" : "☆ Featured"}
          </button>
          {visibleToBu && <CopyLinkButton value={publicUrl} label="Copy public link" />}
        </div>
      </div>

      {!editable && (
        <p style={{ margin: "0 0 24px", padding: "10px 14px", background: "var(--line-soft)", borderRadius: 6, display: "flex", gap: 8, alignItems: "center" }}>
          <span title="Admin-only" style={{ display: "inline-flex" }}><LockIcon /></span>
          This is a {orgLabel(base.ownerOrg)} project. You can read it; only {orgLabel(base.ownerOrg)} admins and super admins can change it.
        </p>
      )}

      <HeaderCells
        projectId={id}
        title={base.title}
        visibility={visibility}
        blockers={requiredToLeaveDraft(base)}
        lockedReason={lockedReason}
        onVisibility={patchVisibility}
        previewHref={visibleToBu ? `/projects/${encodeURIComponent(id)}` : null}
        preview={preview}
        shots={form.images.length}
        latest={latest}
        latestTerm={savedLatestTerm}
        pm={pm}
        pmEmail={pmEmail}
        emailReady={props.emailReady}
        editable={editable}
        missing={visibility === "restricted" ? [] : missing}
      />

      {/* Read-only disables every control in one place. */}
      <fieldset disabled={!editable} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <Section first id="basics" title="Basics">
          <div className="pp-g2">
            <Field id="p-name" label="Title" error={form.title.trim() ? undefined : "A project needs a title."}>
              <input id="p-name" className="fld" value={form.title} aria-invalid={form.title.trim() ? undefined : "true"}
                onChange={(e) => set("title", e.target.value)} />
            </Field>
            <Field id="p-client" anchor="field-client" label="Client organisation"
              extra={!form.partner.trim() ? <span style={missingChip}>Missing</span> : undefined}
              hint={!form.partner.trim() ? "Required to leave Draft. The organisation, not your contact person." : undefined}>
              <input id="p-client" className="fld" value={form.partner} onChange={(e) => set("partner", e.target.value)}
                style={!form.partner.trim() ? { borderColor: "var(--amber-ink)" } : undefined} />
            </Field>
            <Field id="p-ct" label="Client type">
              <select id="p-ct" className="fld" value={form.clientType} onChange={(e) => set("clientType", e.target.value)}>
                <option value="">Choose…</option>
                {form.clientType && !props.clientTypes.includes(form.clientType) && <option value={form.clientType}>{form.clientType}</option>}
                {props.clientTypes.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
            <Field label={<>Topics <span style={{ fontWeight: 400, color: "var(--ink-3)" }}>from the list</span></>}>
              <Chips label="Topics" values={form.topics} disabled={!editable} options={[...new Set([...props.topicOptions, ...form.topics])]}
                onChange={(v) => set("topics", v)} />
            </Field>

            <div id="field-summary" className="pp-span" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                <label htmlFor="p-sum" style={labelText}>
                  Public summary <span style={{ fontWeight: 400, color: "var(--ink-3)" }}>2 to 4 sentences</span>
                  {!form.blurb.trim() && <span style={missingChip}>Missing</span>}
                </label>
                <span style={{ flex: 1 }} />
                <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
                  <input type="checkbox" style={checkbox} checked={form.blurbLocked} onChange={(e) => set("blurbLocked", e.target.checked)} />
                  Locked: imports won&rsquo;t overwrite this
                </label>
                {pd.button}
              </div>
              <textarea id="p-sum" className="fld" rows={3} value={form.blurb} onChange={(e) => set("blurb", e.target.value)}
                style={{ lineHeight: 1.5, minHeight: 0, ...(!form.blurb.trim() ? { borderColor: "var(--amber-ink)" } : {}) }} />
              {!form.blurb.trim() && <span style={help}>Required to leave Draft.</span>}
              {pd.panel}
            </div>

            <Field anchor="field-tech" label="Tech" span>
              <Chips label="Tech" values={form.tech} disabled={!editable} onChange={(v) => set("tech", v)} />
            </Field>
            <Field id="p-technote" label="Tech note" extra={<AdminOnly />} span
              hint="The project brief's raw tech-stack cell. Use it to choose the Tech tags above.">
              <textarea id="p-technote" className="fld" rows={2} value={form.techNote} style={{ minHeight: 0 }}
                onChange={(e) => set("techNote", e.target.value)} />
            </Field>
          </div>
        </Section>

        <Section id="links" title="Links">
          <div className="pp-g2">
            <Field id="p-repo" anchor="field-repo" label="Repository" error={urlError(form.repoUrl)}>
              <input id="p-repo" className="fld" value={form.repoUrl} placeholder="https://github.com/…"
                aria-invalid={urlOk(form.repoUrl) ? undefined : "true"} style={monoUrl} onChange={(e) => set("repoUrl", e.target.value)} />
              <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
                <input type="checkbox" style={checkbox} checked={form.codePrivate} onChange={(e) => set("codePrivate", e.target.checked)} />
                Code is private, available on request
              </label>
            </Field>
            <Field id="p-live" label="Live site or demo" error={urlError(form.prodUrl)}>
              <input id="p-live" className="fld" value={form.prodUrl} placeholder="https://…" style={monoUrl}
                aria-invalid={urlOk(form.prodUrl) ? undefined : "true"} onChange={(e) => set("prodUrl", e.target.value)} />
            </Field>
            <Field id="p-cw" label="Client website" error={urlError(form.clientUrl)}>
              <input id="p-cw" className="fld" value={form.clientUrl} placeholder="https://…" style={monoUrl}
                aria-invalid={urlOk(form.clientUrl) ? undefined : "true"} onChange={(e) => set("clientUrl", e.target.value)} />
            </Field>
            <Field id="p-pd" label="Project brief (PD)" extra={<AdminOnly iconOnly />}
              error={urlError(latestRun?.pdUrl)}
              hint={latestRun ? `The ${latestRun.term || "newest"} semester's brief. Each semester card has its own.` : "Add a semester first."}>
              <input id="p-pd" className="fld" value={latestRun?.pdUrl ?? ""} disabled={!latestRun} placeholder="https://docs.google.com/document/d/…"
                style={monoUrl} aria-invalid={urlOk(latestRun?.pdUrl) ? undefined : "true"}
                onChange={(e) => setRun(latestIdx, { pdUrl: e.target.value || null })} />
            </Field>
            <Field id="p-about" label="About the client" span hint="Shown on the public page under the client organisation.">
              <textarea id="p-about" className="fld" rows={2} value={form.clientDesc} style={{ minHeight: 0 }}
                onChange={(e) => set("clientDesc", e.target.value)} />
            </Field>
            <Field id="p-drive" label="Drive folder" extra={<AdminOnly />} error={urlError(form.driveUrl)}>
              <input id="p-drive" className="fld" value={form.driveUrl} placeholder="https://drive.google.com/…" style={monoUrl}
                aria-invalid={urlOk(form.driveUrl) ? undefined : "true"} onChange={(e) => set("driveUrl", e.target.value)} />
            </Field>
            <Field label="Datasets">
              <Datasets value={form.datasets} onChange={(v) => set("datasets", v)} />
            </Field>
          </div>
        </Section>

        <Section
          id="semesters"
          title="Semesters & team"
          aside={
            <button type="button" className="btn btn-secondary" style={{ marginTop: 12 }} onClick={addRun}>
              Add a semester
            </button>
          }
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {form.runs.map((run, i) => {
              const w = run.term.trim() ? byTerm.get(run.term.trim().toLowerCase()) : undefined;
              return (
                <SemesterCard
                  key={runKeys.current[i]}
                  run={run}
                  index={i}
                  isLatest={i === latestIdx}
                  problem={problems.get(i)}
                  attempted={attempted}
                  defaultOpen={!editable || i === latestIdx || !run.term.trim()}
                  terms={props.terms}
                  courseOptions={props.courseOptions}
                  courseNames={props.courseNames}
                  leads={leads}
                  emails={emails}
                  wrapUp={w ? viewOf(w, base.runs, leads) : null}
                  contribs={contribs.map((row, at) => ({ row, at })).filter(({ row }) => run.term.trim() && row.term === run.term)}
                  disabled={!editable}
                  onChange={(p) => setRun(i, p)}
                  onDelete={() => deleteRun(i)}
                  onContrib={setContrib}
                  onContribAdd={() => setContribs((rows) => [...rows, { term: run.term, ...BLANK_CONTRIB }])}
                  onContribDelete={(at) => setContribs((rows) => rows.filter((_, k) => k !== at))}
                />
              );
            })}
            {form.runs.length === 0 && (
              <p style={{ margin: 0, color: "var(--ink-2)" }}>No semesters. Add one: a project needs a semester with a course to leave Draft.</p>
            )}
            {orphans.length > 0 && (
              <div style={{ background: "#fff", border: "1px solid var(--line)", borderRadius: 8, padding: "16px 20px" }}>
                <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 4, flexWrap: "wrap" }}>
                  <span style={{ fontWeight: 500 }}>Contributors without a semester card</span>
                  <AdminOnly />
                </div>
                <p style={{ ...help, margin: "0 0 10px" }}>Their semester has no card on this project. Choose one, or delete them.</p>
                <div style={{ display: "grid", gridTemplateColumns: "160px minmax(0,1fr)", gap: "6px 8px", alignItems: "center" }}>
                  {orphans.map(({ row, at }, n) => (
                    <OrphanRow key={at} n={n + 1} row={row} terms={form.runs.map((r) => r.term).filter(Boolean)}
                      onChange={(p) => setContrib(at, p)} onDelete={() => setContribs((rows) => rows.filter((_, k) => k !== at))} />
                  ))}
                </div>
              </div>
            )}
          </div>
        </Section>

        <Section
          id="field-screenshots"
          title="Screenshots"
          aside={<p style={{ margin: "8px 0 0", ...help }}>Up to {MAX_SCREENSHOTS}. Drag to order. The first is the cover.</p>}
        >
          <Screenshots
            projectId={id}
            images={form.images}
            onSet={(next) => set("images", next)}
            onAdd={(key) => setForm((f) => ({ ...f, images: [...f.images, key].slice(0, MAX_SCREENSHOTS) }))}
            editable={editable}
            pm={pm}
            pmEmail={pmEmail}
            emailReady={props.emailReady}
            onRequested={() => router.refresh()}
          />
        </Section>

        <Section id="contacts" title="Client contacts" aside={<div style={{ marginTop: 8 }}><AdminOnly /></div>}>
          <ContactsEditor value={form.contacts} onChange={(v) => set("contacts", v)} disabled={!editable} />
        </Section>

        <Advanced
          title={base.title}
          aliases={form.aliases}
          surfaces={form.surfaces}
          ownerOrg={form.ownerOrg}
          status={form.status}
          featured={form.featured}
          restricted={visibility === "restricted"}
          isSuper={isSuper}
          editable={editable}
          lockedReason={editable && dirty ? "Save your changes first, then change this." : null}
          counts={{ semesters: base.runs.filter((r) => r.term).length, screenshots: base.images.length, wrapUps: closeouts.length }}
          isPublic={base.visibility === "public"}
          set={(k, v) => setForm((f) => ({ ...f, [k]: v }))}
          onRestrict={(on) => patchVisibility(on ? "restricted" : "hidden")}
          onDelete={deleteProject}
        />

        <Section id="history" title="History">
          <History items={history} failed={props.historyFailed} editable={editable} title={base.title}
            onRetry={() => router.refresh()} onChanged={() => router.refresh()} />
        </Section>
      </fieldset>

      {editable && (
        <SaveBar onSave={() => void save()} saving={saving} dirty={dirty} savedAt={savedAt} error={barError?.message}>
          {barError?.anchor && (
            <a href={`#${barError.anchor}`} className="link" style={{ color: "var(--red-ink)" }}>Go to it</a>
          )}
          <span className="pp-tab">{nextLink(true)}</span>
        </SaveBar>
      )}
      {dialog}
    </div>
  );
}

function Datasets({ value, onChange }: { value: EditState["datasets"]; onChange: (v: EditState["datasets"]) => void }) {
  const patch = (i: number, p: Partial<EditState["datasets"][number]>) => onChange(value.map((d, k) => (k === i ? { ...d, ...p } : d)));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {value.map((d, i) => (
        <div key={i} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0,160px) minmax(0,1fr) 36px", gap: 6 }}>
            <input className="fld" aria-label={`Dataset ${i + 1} label`} value={d.label} placeholder="Label"
              onChange={(e) => patch(i, { label: e.target.value })} />
            <input id={`ds-${i}-url`} className="fld" aria-label={`Dataset ${i + 1} link`} value={d.url} placeholder="https://…"
              aria-invalid={urlOk(d.url) ? undefined : "true"}
              style={{ ...monoUrl, ...(d.uncertain ? { borderColor: "var(--amber-ink)" } : {}) }}
              onChange={(e) => patch(i, { url: e.target.value })} />
            <button type="button" style={xBtn} aria-label={`Delete dataset ${d.label || i + 1}`}
              onClick={() => onChange(value.filter((_, k) => k !== i))}>×</button>
          </div>
          {!urlOk(d.url) && <span style={{ fontSize: 13, color: "var(--red-ink)" }}>Must start with http:// or https://.</span>}
          {d.uncertain && (
            <div style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: "var(--amber-ink)", flexWrap: "wrap" }}>
              <span style={missingChip}>Heads-up</span>
              Found automatically in the report. Check the link.
              <button type="button" style={textBtn} onClick={() => patch(i, { uncertain: undefined })}>Looks right</button>
            </div>
          )}
        </div>
      ))}
      {value.length === 0 && <span style={{ color: "var(--ink-3)" }}>None yet.</span>}
      <button type="button" style={{ ...textBtn, alignSelf: "flex-start" }} onClick={() => onChange([...value, { label: "", url: "" }])}>
        + Add a dataset
      </button>
      <span style={help}>A dataset without a label is dropped on save.</span>
    </div>
  );
}

function OrphanRow({ n, row, terms, onChange, onDelete }: {
  n: number; row: ContribRow; terms: string[]; onChange: (p: Partial<ContribRow>) => void; onDelete: () => void;
}) {
  return (
    <>
      <select className="fld" aria-label={`Contributor ${n} semester`} value={row.term} onChange={(e) => onChange({ term: e.target.value })}>
        <option value={row.term}>{row.term || "No semester"}</option>
        {terms.filter((t) => t !== row.term).map((t) => <option key={t} value={t}>{t}</option>)}
      </select>
      <div className="pp-people">
        <ContribInputs n={n} row={row} disabled={false} onChange={onChange} onDelete={onDelete} />
      </div>
    </>
  );
}
