"use client";
// Review wrap-up (/admin/closeout/[token]): read the PM's changes, fix a field
// inline, choose the screenshots, then Approve or Send back with a note. After
// Approve the same page asks "Who should see this project?" (AfterApprove.tsx).
//
// Only the named program lead (or a super admin) may approve: canApprove from the
// API, which enforces the same rule. Everyone else on the team sees "Only {lead}
// can approve" and may change the program lead.
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AdminOnly, Breadcrumb, ConfirmDialog, FieldDiff, FieldPill, LoadState, ResultCard, SearchPicker, StatePill,
  VisibilityLabel, monoLabel,
} from "@/components/ui";
import { ageLabel, wrapUpState } from "@/lib/labels";
import { LEAD_EDITABLE, type CloseoutContributor, type CloseoutDiff, type Problem } from "@/lib/closeout";
import { NEW_PROJECT_FIELDS, REVIEW_LABEL, SHOT_CAP, fieldLabel, sayWrapUp, sentAgo, summaryLines } from "@/lib/review";
import { Shots } from "./Shots";
import { AfterApprove, type NextUp } from "./AfterApprove";

type Val = string | string[];
interface Brief { id: string; title: string; terms: string[] }
interface Detail {
  request: {
    token: string;
    status: string;
    term: string | null;
    submittedAt: string | null;
    reviewNote: string | null;
    reviewedAt: string | null;
    from: string | null;
    fromName: string | null;
    emailedTo: string | null;
    expiresAt: string | null;
    startedBy: string | null;
    programLead: string | null;
    /** The current lead got the "waiting for you" email for this submission. */
    leadEmailed: boolean;
    images: string[];
  };
  project: { id: string; title: string; images: string[] } | null;
  proposed: { title: string; partner: string; course: string; pdUrl: string } | null;
  matches: Brief[];
  attachable: Brief[];
  /** The project the PM confirmed on "Is this it?" when they started. */
  confirmed?: Brief | null;
  leadName: string | null;
  leads: { name: string; email: string }[];
  canApprove: boolean;
  diff: CloseoutDiff;
  problems: Problem[];
  editable: Record<string, Val>;
  topicVocabulary: string[];
  unchanged: string[];
  next: NextUp | null;
}
type Target = null | { kind: "new" } | { kind: "attach"; id?: string; title?: string };
type Outcome =
  | { kind: "approved"; projectId: string; emailed: boolean; counts: { fields: number; contributors: number; shots: number }; created: boolean }
  | { kind: "sent-back"; emailed: boolean; to: string | null; url: string | null; reason: string | null };

const EDITABLE = new Set<string>(LEAD_EDITABLE);
const AREA = new Set(["blurb", "clientDesc"]);
const PER_SEMESTER = new Set(["presentationUrl", "reportUrl", "pdUrl"]);
const h2: CSSProperties = { margin: "0 0 4px", paddingBottom: 10, borderBottom: "2px solid var(--ink)", font: "600 18px var(--display)" };
const card: CSSProperties = { background: "#fff", border: "1px solid var(--line)", borderRadius: 8 };
const help: CSSProperties = { margin: 0, fontSize: 13, color: "var(--ink-3)" };
const ins: CSSProperties = { background: "var(--teal-tint-2)", color: "var(--teal-ink)", textDecoration: "none", padding: "1px 4px" };

const union = (a: string[], b: string[]) => [...new Set([...a, ...b])];
const nameOf = (c: CloseoutContributor) => `${c.firstName} ${c.lastName}`.trim() || c.githubUsername || c.email || "(no name)";
const same = (a: Val | undefined, b: Val | undefined) => JSON.stringify(a ?? "") === JSON.stringify(b ?? "");

async function post(url: string, body: unknown, method = "POST") {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, j };
}

export default function ReviewClient({ token }: { token: string }) {
  const api = `/api/closeout/${encodeURIComponent(token)}`;
  const [d, setD] = useState<Detail | null>(null);
  const [loadErr, setLoadErr] = useState<{ status: number; text: string } | null>(null);
  const [keep, setKeep] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<null | "approve" | "send-back" | "edit" | "lead" | "delete" | "reopen">(null);
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);
  const [deleteErr, setDeleteErr] = useState<string | null>(null);
  const [reopening, setReopening] = useState(false);
  const [reopenErr, setReopenErr] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [target, setTarget] = useState<Target>(null);
  const [editing, setEditing] = useState<{ field: string; value: Val } | null>(null);
  const [editErr, setEditErr] = useState<string | null>(null);
  // What the PM wrote before this lead's first edit, per field. Session-only:
  // ponytail: Undo edit works until the page is reloaded; persist originals if leads ask.
  const [originals, setOriginals] = useState<Record<string, Val>>({});
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [showChanges, setShowChanges] = useState(false);
  const [leadPick, setLeadPick] = useState("");
  const [leadAsk, setLeadAsk] = useState(false);
  const [leadResult, setLeadResult] = useState<{ name: string; emailed: boolean; url: string } | null>(null);
  const [leadErr, setLeadErr] = useState<string | null>(null);

  const load = useCallback(async (keepPicks = false) => {
    try {
      const res = await fetch(api);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return setLoadErr({ status: res.status, text: sayWrapUp(j.error || `HTTP ${res.status}`) });
      setLoadErr(null);
      setD(j);
      setLeadPick((j.request.programLead ?? "").toLowerCase());
      // The PM confirmed which project this is: start on attaching to it (Change is
      // one click), so accepting the default never creates a duplicate.
      if (!j.project && j.confirmed) setTarget((t) => t ?? { kind: "attach", id: j.confirmed.id, title: j.confirmed.title });
      const all = union(j.request.images, j.project?.images ?? []);
      // Default: the PM's new screenshots first, then the project's current ones.
      setKeep((k) => (keepPicks ? k.filter((x) => all.includes(x)) : all.slice(0, SHOT_CAP)));
    } catch {
      setLoadErr({ status: 0, text: "The network request failed. Nothing was changed." });
    }
  }, [api]);
  useEffect(() => { void load(); }, [load]);

  // A PM can pull the wrap-up back while this page is open. Coming back to the tab
  // re-reads its state, and only replaces the page when that state moved, so the
  // lead's screenshot picks and note survive an ordinary tab switch.
  const ref = useRef({ d, outcome });
  ref.current = { d, outcome };
  useEffect(() => {
    const check = async () => {
      const { d: cur, outcome: done } = ref.current;
      if (document.visibilityState !== "visible" || !cur || done) return;
      const res = await fetch(api).catch(() => null);
      if (!res?.ok) return;
      const j = (await res.json().catch(() => null)) as Detail | null;
      if (j && (j.request.status !== cur.request.status || j.request.submittedAt !== cur.request.submittedAt)) {
        setD(j);
        setEditing(null);
      }
    };
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [api]);

  if (!d) {
    const notFound = loadErr?.status === 404;
    return (
      <div className="content" style={{ maxWidth: 1100 }}>
        <Breadcrumb items={[{ label: "Home", href: "/admin" }, { label: "Review wrap-up" }]} />
        <div style={{ marginTop: 16 }}>
          {notFound ? (
            <LoadState status="empty" empty={{
              title: "This wrap-up isn't here.",
              body: "The link may be wrong, or the wrap-up belongs to another team. Open it from Home or Wrap-ups.",
              action: <Link href="/admin" className="btn btn-secondary">Back to Home</Link>,
            }} />
          ) : (
            <LoadState status={loadErr ? "error" : "loading"} what="this wrap-up" errorText={loadErr?.text} onRetry={() => { setLoadErr(null); void load(); }} />
          )}
        </div>
      </div>
    );
  }

  const r = d.request;
  const pm = r.fromName || r.from || "the PM";
  const lead = d.leadName || "the program lead";
  const state = wrapUpState({ ...r, emailedAt: r.emailedTo }, { pm, lead });
  const title = d.project?.title ?? (d.proposed?.title || "Untitled project");
  const isNew = !d.project;
  const pending = r.status === "submitted" && !outcome;
  const mayAct = pending && d.canApprove;
  const blockers = d.problems.filter((p) => p.severity === "blocker");
  const headsUps = d.problems.filter((p) => p.severity === "warning");
  const allShots = union(r.images, d.project?.images ?? []);
  const { added, removed, changed } = d.diff.contributors;
  const term = r.term || "this semester";

  // ── Inline edit (the signing lead only) ──
  const startEdit = (field: string) => {
    setEditErr(null);
    const v = d.editable[field] ?? "";
    setEditing({ field, value: field === "tech" && Array.isArray(v) ? v.join(", ") : v });
  };
  const saveField = async (field: string, value: Val, undo = false) => {
    setBusy("edit");
    setEditErr(null);
    const res = await post(api, { fields: { [field]: value }, submittedAt: r.submittedAt }, "PATCH").catch(() => null);
    setBusy(null);
    if (!res?.ok) {
      setEditErr(sayWrapUp(res?.j.error || "Not saved. Check your connection and try again."));
      if (res?.status === 409) void load(true);
      return;
    }
    setOriginals((o) => {
      const next = { ...o };
      if (undo) delete next[field];
      else if (!(field in next)) next[field] = d.editable[field] ?? "";
      return next;
    });
    setEditing(null);
    await load(true);
  };
  const doneEdit = () => {
    if (!editing) return;
    const v = editing.field === "tech" && typeof editing.value === "string"
      ? editing.value.split(",").map((t) => t.trim()).filter(Boolean)
      : editing.value;
    if (same(v, d.editable[editing.field])) return setEditing(null);
    void saveField(editing.field, v);
  };

  // ── Approve / Send back ──
  const approveBlock: string | null =
    editing ? "Press Done on your edit first."
    : isNew && !target ? "Choose above: create it as a new project, or attach it to an existing one."
    : isNew && target?.kind === "attach" && !target.id ? "Pick the project to attach it to."
    : blockers.length ? "Fix the Required items first (Edit them here), or send it back."
    : null;

  const approve = async () => {
    setBusy("approve");
    setActionErr(null);
    const body = {
      images: keep,
      submittedAt: r.submittedAt,
      ...(isNew ? (target?.kind === "attach" ? { as: "attach", attachTo: target.id } : { as: "new" }) : {}),
    };
    const res = await post(`${api}/approve`, body).catch(() => null);
    setBusy(null);
    if (!res?.ok) {
      setActionErr(sayWrapUp(res?.j.error || "Not approved. Check your connection and try again."));
      if (res?.status === 409) void load(true);
      return;
    }
    setOutcome({
      kind: "approved",
      projectId: res.j.projectId,
      emailed: !!res.j.emailed,
      // A created project also got its name, client and course from the new-project rows.
      counts: {
        fields: d.diff.fields.length + (isNew && target?.kind === "new" ? NEW_PROJECT_FIELDS.length : 0),
        contributors: added.length + changed.length,
        shots: keep.length,
      },
      created: isNew && target?.kind === "new",
    });
    setD({ ...d, request: { ...r, status: "approved" } });
    window.scrollTo({ top: 0 });
  };

  const sendBack = async () => {
    setBusy("send-back");
    setActionErr(null);
    const res = await post(`${api}/send-back`, { note }).catch(() => null);
    setBusy(null);
    if (!res?.ok) {
      setActionErr(sayWrapUp(res?.j.error || "Not sent back. Check your connection and try again."));
      if (res?.status === 409) void load(true);
      return;
    }
    setOutcome({ kind: "sent-back", emailed: !!res.j.emailed, to: res.j.to ?? null, url: res.j.url ?? null, reason: res.j.reason ?? null });
    setD({ ...d, request: { ...r, status: "open", reviewNote: note.trim() } });
    setNote("");
    window.scrollTo({ top: 0 });
  };

  const changeLead = async () => {
    setLeadAsk(false);
    setBusy("lead");
    setLeadErr(null);
    setLeadResult(null);
    const res = await post(`${api}/lead`, { lead: leadPick }).catch(() => null);
    setBusy(null);
    if (!res?.ok) {
      setLeadErr(sayWrapUp(res?.j.error || "Not changed. Check your connection and try again."));
      if (res?.status === 409) void load(true);
      return;
    }
    // The route answers { programLead, leadName, emailed, to }. When the new lead
    // wasn't emailed, the link to hand them is this review page.
    setLeadResult({ name: res.j.leadName ?? res.j.programLead, emailed: !!res.j.emailed, url: window.location.href.split("#")[0] });
    await load(true);
  };

  // ── Delete (not signed off; one waiting on sign-off is the lead's call) ──
  const mayDelete = r.status === "open" || (r.status === "submitted" && d.canApprove);
  const doDelete = async () => {
    setBusy("delete");
    setDeleteErr(null);
    const res = await fetch(api, { method: "DELETE" }).then(async (x) => ({ ok: x.ok, j: await x.json().catch(() => ({})) })).catch(() => null);
    setBusy(null);
    if (!res?.ok) return setDeleteErr(res?.j.error || "Not deleted. Check your connection and try again.");
    router.push(r.term ? `/admin/closeout?term=${encodeURIComponent(r.term)}` : "/admin/closeout");
  };
  const deleteBlock = r.status !== "approved" && (
    <div style={{ marginTop: 44, paddingTop: 20, borderTop: "1px solid var(--line-soft)" }}>
      {mayDelete ? (
        <button type="button" className="btn btn-secondary" style={{ color: "var(--red-ink)" }} onClick={() => { setDeleteErr(null); setDeleting(true); }}>
          Delete this wrap-up…
        </button>
      ) : (
        <p style={{ margin: 0, color: "var(--ink-3)", fontSize: 13 }}>Only {lead} or a super admin can delete a wrap-up that is waiting on sign-off.</p>
      )}
      <ConfirmDialog
        open={deleting}
        danger
        title={`Delete the ${r.term ? `${r.term} ` : ""}wrap-up for ${title}?`}
        body={
          (r.status === "submitted" ? `${pm}'s submitted answers and screenshots are deleted. ` : `${pm}'s draft and any screenshots are deleted, and their link stops working. `) +
          (isNew ? "No project is created. " : "The project itself is not changed. ") +
          "Nobody is emailed. This can't be undone."
        }
        confirmLabel="Delete wrap-up"
        busy={busy === "delete"}
        error={deleteErr ?? undefined}
        onConfirm={doDelete}
        onCancel={() => setDeleting(false)}
      />
    </div>
  );

  // ── Reopen (signed off; the chosen lead or a super, like Approve) ──
  const doReopen = async () => {
    setBusy("reopen");
    setReopenErr(null);
    const res = await post(`${api}/reopen`, {}).catch(() => null);
    setBusy(null);
    if (!res?.ok) return setReopenErr(sayWrapUp(res?.j.error || "Not reopened. Check your connection and try again."));
    setReopening(false);
    setOutcome(null);
    setShowChanges(false);
    await load();
    window.scrollTo({ top: 0 });
  };
  const reopenBlock = r.status === "approved" && (
    <div style={{ marginTop: 44, paddingTop: 20, borderTop: "1px solid var(--line-soft)" }}>
      {d.canApprove ? (
        <button type="button" className="btn btn-secondary" onClick={() => { setReopenErr(null); setReopening(true); }}>
          Reopen this wrap-up…
        </button>
      ) : (
        <p style={{ margin: 0, color: "var(--ink-3)", fontSize: 13 }}>Only {lead} or a super admin can reopen a signed-off wrap-up.</p>
      )}
      <ConfirmDialog
        open={reopening}
        title={`Reopen the ${r.term ? `${r.term} ` : ""}wrap-up for ${title}?`}
        body={
          `It goes back to waiting on ${lead}'s sign-off, so it can be edited, sent back to ${pm} or approved again. ` +
          "What the approval already wrote to the project stays as it is until it is approved again. " +
          `Nobody is emailed now; approving it again emails ${pm} as the first approval did. ` +
          "To undo, approve it again."
        }
        confirmLabel="Reopen wrap-up"
        busy={busy === "reopen"}
        error={reopenErr ?? undefined}
        onConfirm={doReopen}
        onCancel={() => setReopening(false)}
      />
    </div>
  );

  // ── Pieces ──
  const header = (
    <>
      <Breadcrumb items={[{ label: "Home", href: "/admin" }, { label: "Review wrap-up" }]} />
      <h1 style={{ margin: "10px 0 6px", font: "600 var(--fs-title-detail)/1.1 var(--display)", letterSpacing: "-.02em", overflowWrap: "anywhere" }}>{title}</h1>
      <p style={{ margin: "0 0 24px", color: "var(--ink-2)", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <span>
          {r.term ? `${r.term} wrap-up` : "Wrap-up"} from {pm}
          {pending && r.submittedAt ? `, ${sentAgo(ageLabel(r.submittedAt))}` : ""}
        </span>
        <StatePill state={state} withTags />
        {d.project && <Link href={`/admin/projects/${encodeURIComponent(d.project.id)}`} className="link">Open the project</Link>}
      </p>
    </>
  );

  const editRow = (field: string, label: string, before: Val, after: Val, last = false) => {
    const canEditField = mayAct && EDITABLE.has(field);
    const isEditing = editing?.field === field;
    const edited = field in originals;
    const lab = (
      <span style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-start" }}>
        <span>{label}{PER_SEMESTER.has(field) ? ` · ${term}` : ""}</span>
        {field === "contacts" && <AdminOnly />}
        {edited && <EditedTag />}
      </span>
    );
    const rule = last ? "none" : "1px solid var(--line)";
    if (isEditing) {
      const v = editing.value;
      const id = `rv-e-${field}`;
      const vocab = d.topicVocabulary;
      return (
        <div key={field} className="rv-edit" style={{ display: "grid", gap: 16, padding: "16px 0", borderBottom: rule, alignItems: "start" }}>
          {/* Phones (a PM opens this from an email) stack label, input and buttons. */}
          <style>{".rv-edit { grid-template-columns: 180px minmax(0,1fr) auto; } @media (max-width: 640px) { .rv-edit { grid-template-columns: minmax(0,1fr); } }"}</style>
          <label htmlFor={field === "topics" ? undefined : id} style={{ fontWeight: 600 }}>{lab}</label>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
            {field === "topics" ? (
              <fieldset style={{ border: 0, padding: 0, margin: 0, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 6 }}>
                <legend style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)" }}>Topics</legend>
                {vocab.map((t) => {
                  const cur = Array.isArray(v) ? v : [];
                  return (
                    <label key={t} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <input type="checkbox" checked={cur.includes(t)} style={{ accentColor: "var(--teal-deep)" }}
                        onChange={() => setEditing({ field, value: cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t] })} />
                      {t}
                    </label>
                  );
                })}
              </fieldset>
            ) : AREA.has(field) ? (
              <textarea id={id} className="fld" rows={5} value={String(v)} onChange={(e) => setEditing({ field, value: e.target.value })} style={{ height: "auto", padding: "8px 10px", lineHeight: 1.5 }} />
            ) : (
              <input id={id} className="fld" value={String(v)} onChange={(e) => setEditing({ field, value: e.target.value })} />
            )}
            <span style={help}>
              {field === "tech" ? "Separate with commas. " : ""}
              {pm} wrote: &ldquo;{show(originals[field] ?? d.editable[field])}&rdquo;. Your edit is saved with the sign-off.
            </span>
            {editErr && <span role="alert" style={{ fontSize: 13, color: "var(--red-ink)" }}>{editErr}</span>}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn btn-secondary" disabled={busy === "edit"} onClick={doneEdit}>{busy === "edit" ? "Saving…" : "Done"}</button>
            <button type="button" className="btn btn-secondary" disabled={busy === "edit"} onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </div>
      );
    }
    return (
      <div key={field} style={{ display: "grid", gridTemplateColumns: canEditField ? "minmax(0,1fr) auto" : "minmax(0,1fr)", gap: 16, borderBottom: rule, alignItems: "center" }}>
        <FieldDiff label={lab} before={before} after={after} last />
        {canEditField && (
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn btn-secondary" disabled={!!editing || !!busy} aria-label={`Edit ${label}`} onClick={() => startEdit(field)}>Edit</button>
            {edited && (
              <button type="button" className="btn btn-secondary" disabled={!!editing || !!busy} aria-label={`Undo edit to ${label}`} onClick={() => saveField(field, originals[field], true)}>Undo edit</button>
            )}
          </div>
        )}
      </div>
    );
  };

  const newRows = isNew
    ? NEW_PROJECT_FIELDS.map((k) => editRow(k, REVIEW_LABEL[k], "", d.editable[k] ?? ""))
    : [];
  const fieldRows = d.diff.fields.map((f, i) => editRow(f.field, REVIEW_LABEL[f.field] ?? f.field, f.before, f.after, i === d.diff.fields.length - 1));

  const changes = (
    <>
      <h2 id="rv-fields" style={h2}>{summaryLines(d.diff, r.images.length, isNew)[0].text}</h2>
      <div style={{ paddingBottom: 36 }}>
        {newRows}
        {fieldRows}
        {!fieldRows.length && !newRows.length && <p style={{ ...help, padding: "16px 0" }}>The PM kept every field as it is on the project.</p>}
      </div>

      <h2 id="rv-team" style={{ ...h2, display: "flex", alignItems: "center", gap: 12 }}>
        {summaryLines(d.diff, r.images.length)[1].text} <AdminOnly />
      </h2>
      <div style={{ padding: "16px 0 36px", display: "flex", gap: "10px 28px", flexWrap: "wrap", alignItems: "baseline" }}>
        {added.map((c, i) => (
          <span key={`a${i}`}><ins style={ins}>{nameOf(c)}</ins> <span style={{ color: "var(--ink-3)" }}>{c.email}</span></span>
        ))}
        {changed.map((c, i) => (
          <span key={`c${i}`}>
            <del style={{ color: "var(--red-ink)" }}>{nameOf(c.before)}</del> → <ins style={ins}>{nameOf(c.after)}</ins>{" "}
            <span style={{ color: "var(--ink-3)" }}>{c.after.email}</span>
          </span>
        ))}
        {removed.map((c, i) => (
          <span key={`r${i}`}>
            <del style={{ background: "var(--red-fill)", color: "var(--red-ink)", padding: "1px 4px" }}>{nameOf(c)}</del>{" "}
            <span style={{ color: "var(--ink-3)" }}>removed</span>
          </span>
        ))}
        <span style={{ color: "var(--ink-3)" }}>
          {d.unchanged.length ? `${d.unchanged.length} unchanged: ${d.unchanged.join(", ")}. ` : ""}Never shown publicly.
        </span>
      </div>

      <h2 id="rv-shots" style={h2}>
        {allShots.length === 1 ? "1 screenshot" : `${allShots.length} screenshots`}
        {allShots.length > 0 && (
          <span style={{ font: "400 14px var(--body)", color: "var(--ink-3)", marginLeft: 10 }}>
            {mayAct ? "Untick to leave one out. The first is the gallery cover." : "The first is the gallery cover."}
          </span>
        )}
      </h2>
      {allShots.length ? (
        <Shots all={allShots} keep={keep} onKeep={setKeep} fresh={new Set(r.images)} disabled={!mayAct} idPrefix="rv-sh" />
      ) : (
        <p style={{ ...help, paddingTop: 16 }}>No screenshots yet. The project can be approved without them; ask the PM for some later from Wrap-ups.</p>
      )}
    </>
  );

  // ── After Approve, or a signed-off wrap-up opened later ──
  if (r.status === "approved") {
    const projectId = outcome?.kind === "approved" ? outcome.projectId : d.project?.id;
    return (
      <div className="content" style={{ maxWidth: 1060 }}>
        {header}
        {projectId ? (
          <AfterApprove
            projectId={projectId}
            pm={pm}
            outcome={outcome?.kind === "approved" ? outcome : null}
            reviewedAt={r.reviewedAt}
            next={d.next}
            showChanges={showChanges}
            onToggleChanges={() => setShowChanges((s) => !s)}
          />
        ) : (
          <p>This wrap-up was signed off.</p>
        )}
        {showChanges && outcome && <div style={{ marginTop: 44 }}>{changes}</div>}
        {reopenBlock}
      </div>
    );
  }

  const leadCard = r.status === "submitted" && d.leads.length > 0 && (
    <div id="rv-lead" style={{ ...card, padding: "16px 20px", marginTop: 36, display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <label htmlFor="rv-l" style={{ fontWeight: 500 }}>Program lead for this wrap-up</label>
        <select id="rv-l" className="fld" style={{ width: 220 }} value={leadPick} onChange={(e) => { setLeadPick(e.target.value); setLeadResult(null); }}>
          {!d.leads.some((l) => l.email === leadPick) && <option value={leadPick}>{d.leadName || leadPick || "No lead chosen"}</option>}
          {d.leads.map((l) => <option key={l.email} value={l.email}>{l.name}</option>)}
        </select>
      </div>
      <button type="button" className="btn btn-secondary" disabled={busy === "lead" || leadPick === (r.programLead ?? "").toLowerCase()} onClick={() => setLeadAsk(true)}>
        {busy === "lead" ? "Changing…" : "Change program lead"}
      </button>
      {leadPick === (r.programLead ?? "").toLowerCase() && !leadResult && (
        <span style={help}>Pick someone else to hand it over. They are emailed.</span>
      )}
      {leadErr && <span role="alert" style={{ fontSize: 13, color: "var(--red-ink)", flexBasis: "100%" }}>{leadErr}</span>}
      {leadResult && (
        <div style={{ flex: "1 1 100%" }}>
          <ResultCard
            title={leadResult.emailed ? `Now With ${leadResult.name}. ${leadResult.name} was emailed.` : `Now With ${leadResult.name}. Nobody was emailed.`}
            link={leadResult.emailed ? undefined : leadResult.url}
          >
            {leadResult.emailed ? "They were sent a link to this page to review and sign off." : undefined}
          </ResultCard>
        </div>
      )}
      <ConfirmDialog
        open={leadAsk}
        title={`Hand this wrap-up to ${d.leads.find((l) => l.email === leadPick)?.name ?? leadPick}?`}
        body={`They become the only program lead who can approve it, and they are emailed a link to this page. ${lead} can no longer approve it.`}
        confirmLabel="Change program lead"
        onConfirm={changeLead}
        onCancel={() => setLeadAsk(false)}
      />
    </div>
  );

  const aside = (
    <aside aria-label="Decision" style={{ ...card, flex: "1 1 340px", position: "sticky", top: 24, padding: 24, display: "flex", flexDirection: "column", gap: 14, marginTop: 44, alignSelf: "flex-start" }}>
      <span style={monoLabel}>Your decision</span>
      {mayAct ? (
        <>
          <button type="button" className="btn btn-primary" disabled={!!approveBlock || !!busy} onClick={approve}>
            {busy === "approve" ? "Approving…" : "Approve"}
          </button>
          <p style={{ margin: 0, fontSize: 13, color: "var(--ink-2)" }}>
            {approveBlock ? <strong style={{ fontWeight: 600 }}>{approveBlock} </strong> : null}
            Approving signs off the wrap-up and emails {pm}. It does not make the project public; you choose who sees it next.
          </p>
          <div style={{ borderTop: "1px solid var(--line)", paddingTop: 14, display: "flex", flexDirection: "column", gap: 8 }}>
            <label htmlFor="rv-note" style={{ fontWeight: 500 }}>Or send back with a note</label>
            <textarea id="rv-note" className="fld" rows={4} maxLength={2000} value={note} placeholder={`What should ${pm} fix?`}
              onChange={(e) => setNote(e.target.value)} style={{ height: "auto", padding: "8px 10px", lineHeight: 1.5, resize: "vertical" }} />
            <button type="button" className="btn btn-secondary" disabled={!note.trim() || !!busy} onClick={sendBack}>
              {busy === "send-back" ? "Sending back…" : "Send back with a note"}
            </button>
            <span style={help}>
              {note.trim() ? "" : "Write a note first. "}
              {pm} is emailed the note and the wrap-up becomes &ldquo;With {pm}&rdquo;.
            </span>
          </div>
          {actionErr && <p role="alert" style={{ margin: 0, color: "var(--red-ink)" }}>{actionErr}</p>}
        </>
      ) : r.status === "submitted" ? (
        <>
          <p style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Only {lead} can approve.</p>
          <p style={{ margin: 0, color: "var(--ink-2)" }}>
            {r.leadEmailed ? "They were emailed a link to this page." : "Nobody emailed them about it, so send them the link to this page."}{" "}
            If it should go to someone else,{" "}
            {d.leads.length ? <a href="#rv-lead" className="link">change the program lead</a> : "a program lead can be added in Settings"}.
          </p>
        </>
      ) : (
        <p style={{ margin: 0, color: "var(--ink-2)" }}>Approve and Send back come back when {pm} submits again.</p>
      )}
    </aside>
  );

  // ── Waiting for sign-off (or with the PM) ──
  return (
    <div className="content" style={{ display: "flex", flexWrap: "wrap", gap: 48, alignItems: "flex-start" }}>
      <div style={{ flex: "999 1 480px", minWidth: 0 }}>
        {header}

        {outcome?.kind === "sent-back" && (
          <div style={{ marginBottom: 28 }}>
            {outcome.emailed ? (
              <ResultCard title={`Sent back. ${pm} was emailed.`}>
                Your note went to {outcome.to}. The wrap-up is now With {pm}.
              </ResultCard>
            ) : (
              <ResultCard title={`Sent back. ${pm} was not emailed${outcome.reason ? ` (${outcome.reason})` : ""}.`} link={outcome.url ?? undefined}>
                The wrap-up is now With {pm}, with your note.
              </ResultCard>
            )}
            <p style={{ margin: "10px 0 0" }}><Link href="/admin" className="link">Back to Home</Link></p>
          </div>
        )}

        {r.status !== "submitted" && !outcome && (
          <div role="status" style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: 12, alignItems: "center", padding: "14px 18px", background: "var(--amber-fill)", borderRadius: 8, marginBottom: 28 }}>
            <span>
              {state.key === "not_started" ? (
                <><strong style={{ fontWeight: 600 }}>Nothing to review yet.</strong> {pm} hasn&rsquo;t sent this wrap-up.</>
              ) : (
                <>
                  <strong style={{ fontWeight: 600 }}>{pm} is editing this.</strong>{" "}
                  {r.reviewNote ? <>It was sent back with the note &ldquo;{r.reviewNote}&rdquo;. </> : "They pulled it back. "}
                  Approve and Send back are off until they submit again. The wrap-up is now <StatePill state={state} />
                </>
              )}
            </span>
            <Link href="/admin" className="btn btn-secondary">Back to Home</Link>
          </div>
        )}

        {isNew && pending && (
          <NewProjectChoice
            title={title}
            term={term}
            matches={d.matches}
            attachable={d.attachable}
            confirmed={d.confirmed ?? null}
            target={target}
            setTarget={setTarget}
            disabled={!mayAct}
          />
        )}

        <div style={{ ...card, padding: "20px 24px", marginBottom: 36 }}>
          <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6, font: "500 20px/1.3 var(--display)" }}>
            {summaryLines(d.diff, r.images.length, isNew).map((l) => (
              <li key={l.anchor}><a href={`#${l.anchor}`} style={{ color: "var(--ink)" }}>{l.text}</a></li>
            ))}
          </ul>
          <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--line-soft)", display: "flex", flexDirection: "column", gap: 8 }}>
            {!d.problems.length && <span>No required fixes and no heads-ups.</span>}
            {blockers.map((p, i) => (
              <span key={`b${i}`} style={{ display: "flex", gap: 10, alignItems: "baseline" }}>
                <FieldPill kind="required" /><span><strong style={{ fontWeight: 600 }}>{fieldLabel(p.field)}:</strong> {p.message}</span>
              </span>
            ))}
            {headsUps.map((p, i) => (
              <span key={`w${i}`} style={{ display: "flex", gap: 10, alignItems: "baseline" }}>
                <FieldPill kind="heads-up" />
                <span>{!blockers.length && i === 0 ? "No required fixes. " : ""}<strong style={{ fontWeight: 600 }}>{fieldLabel(p.field)}:</strong> {p.message}</span>
              </span>
            ))}
          </div>
        </div>

        {changes}
        {leadCard}
        {deleteBlock}
      </div>
      {aside}
    </div>
  );
}

const show = (v: Val | undefined) => (Array.isArray(v) ? v.join(", ") : v) || "nothing";

function EditedTag() {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", height: 20, padding: "0 6px", borderRadius: 3, font: "500 10px var(--mono)", letterSpacing: ".08em", textTransform: "uppercase", background: "var(--line-soft)", color: "var(--ink-2)" }}>
      Edited by you
    </span>
  );
}

/** A wrap-up for a project not in Atlas: create it, or attach it. Decided before Approve. */
function NewProjectChoice({
  title, term, matches, attachable, confirmed, target, setTarget, disabled,
}: {
  title: string; term: string; matches: Brief[]; attachable: Brief[]; confirmed: Brief | null; target: Target;
  setTarget: (t: Target) => void; disabled: boolean;
}) {
  const box: CSSProperties = { padding: "14px 16px", border: "1px solid var(--field)", borderRadius: 8 };
  const radio: CSSProperties = { width: 16, height: 16, accentColor: "var(--teal-deep)", margin: "3px 0 0" };
  const seen = new Set(matches.map((m) => m.id));
  const options = [...matches, ...attachable.filter((p) => !seen.has(p.id))].map((p) => ({
    id: p.id, label: p.title, meta: p.terms.length ? `· ${p.terms.join(" · ")}` : undefined,
  }));
  const attach = target?.kind === "attach";
  return (
    <fieldset style={{ ...card, margin: "0 0 28px", padding: 20, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 12 }}>
      <legend style={{ float: "left", width: "100%", padding: 0, margin: "0 0 4px", gridColumn: "1 / -1", font: "600 18px var(--display)" }}>
        &ldquo;{title}&rdquo; is new to Atlas <span style={{ marginLeft: 8 }}><FieldPill kind="required" /></span>
      </legend>
      <label style={{ ...box, display: "grid", gridTemplateColumns: "20px minmax(0,1fr)", gap: 10, cursor: disabled ? "default" : "pointer", borderColor: target?.kind === "new" ? "var(--ink)" : "var(--field)" }}>
        <input type="radio" name="rv-newp" style={radio} disabled={disabled} checked={target?.kind === "new"} onChange={() => setTarget({ kind: "new" })} />
        <span>
          <span style={{ display: "block", fontWeight: 600 }}>Create as a new project</span>
          <span style={{ fontSize: 13, color: "var(--ink-2)" }}>Created as <VisibilityLabel value="hidden" /> when you approve.</span>
        </span>
      </label>
      <div style={{ ...box, borderColor: attach ? "var(--ink)" : "var(--field)" }}>
        <label style={{ display: "grid", gridTemplateColumns: "20px minmax(0,1fr)", gap: 10, cursor: disabled ? "default" : "pointer" }}>
          <input type="radio" name="rv-newp" style={radio} disabled={disabled} checked={attach} onChange={() => setTarget({ kind: "attach" })} />
          <span>
            <span style={{ display: "block", fontWeight: 600 }}>Attach to an existing project</span>
            <span style={{ fontSize: 13, color: "var(--ink-2)" }}>Adds a {term} semester to it and fills in what it is missing.</span>
          </span>
        </label>
        {target?.kind === "attach" && (
          <div style={{ margin: "10px 0 0 30px" }}>
            {target.id ? (
              <span style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <strong style={{ fontWeight: 600 }}>{target.title}</strong>
                {confirmed?.id === target.id && <span style={{ fontSize: 13, color: "var(--ink-2)" }}>The PM confirmed this is their project.</span>}
                <button type="button" className="tlink" onClick={() => setTarget({ kind: "attach" })}>Change</button>
              </span>
            ) : options.length ? (
              <>
                {matches.length > 0 && (
                  <span style={{ display: "flex", gap: 10, flexWrap: "wrap", margin: "0 0 8px", fontSize: 13 }}>
                    <span style={{ color: "var(--ink-2)" }}>Possible matches:</span>
                    {matches.slice(0, 3).map((m) => (
                      <button key={m.id} type="button" className="tlink" onClick={() => setTarget({ kind: "attach", id: m.id, title: m.title })}>{m.title}</button>
                    ))}
                  </span>
                )}
                <SearchPicker label="Find an existing project" placeholder="Find an existing project" options={options}
                  onSelect={(o) => setTarget({ kind: "attach", id: o.id, title: o.label })} />
              </>
            ) : (
              <span style={help}>Your team has no projects to attach it to. Create it as a new project.</span>
            )}
          </div>
        )}
      </div>
    </fieldset>
  );
}
