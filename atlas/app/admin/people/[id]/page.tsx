"use client";
// Person page (design: person.html). Name, email, other names and the internal
// note save explicitly (Save / ⌘S). "Merge with…" folds a duplicate INTO this
// person, and "Undo merge" (30 days, while this person is unchanged) splits it
// back out. Delete stays off while the person has roles; "Remove from this project"
// on each project row takes them off it (needs that project's team). Admin-only data.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  Breadcrumb, ConfirmDialog, LoadState, ResultCard, SaveBar, SearchPicker, SectionHeading, monoLabel,
  type PickerOption,
} from "@/components/ui";
import RolesOverTime from "@/components/admin/SparkFlow";
import { roleLabel } from "@/components/admin/rolesGrid";
import { useUnsavedGuard } from "@/components/admin/useUnsavedGuard";
import { canEditHere, useActor } from "@/components/admin/ActorContext";
import { plural } from "@/app/admin/settings/model";
import { semesterRank } from "@/lib/semester";

interface Profile {
  id: string; name: string; email: string | null; aliases: string[]; notes: string | null;
  detail: Record<string, { byTerm: Record<string, string[]> }>;
  projects: { id: string; title: string; term: string; role: string; ownerOrg: string | null }[];
}
interface UndoableMerge { id: string; sourceName: string; mergedAt: string }
interface Person { id: string; name: string; email: string | null; roles: string[]; projectCount: number }

const field = { display: "flex", flexDirection: "column", gap: 6 } as const;
const chip = {
  display: "inline-flex", alignItems: "center", gap: 6, padding: "3px 9px", border: "1px solid var(--field)",
  borderRadius: 4, background: "#fff", font: "400 12px var(--mono)", color: "var(--ink)",
} as const;

/** Every "Role, Project, Semester" this person holds. */
function roleLines(p: Profile): string[] {
  return Object.entries(p.detail).flatMap(([role, { byTerm }]) =>
    Object.entries(byTerm).flatMap(([term, titles]) => titles.map((t) => `${roleLabel(role)}, ${t}, ${term}`))
  );
}

export default function PersonPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const actor = useActor();
  const [p, setP] = useState<Profile | null>(null);
  const [state, setState] = useState<"loading" | "error" | "missing" | "ready">("loading");
  const [people, setPeople] = useState<Person[]>([]);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [aliases, setAliases] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const [aliasDraft, setAliasDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);

  const [mergeOpen, setMergeOpen] = useState(false);
  const [dup, setDup] = useState<{ person: Person; profile: Profile | null; error?: string } | null>(null);
  const [merging, setMerging] = useState(false);
  const [mergeError, setMergeError] = useState("");
  const [merged, setMerged] = useState<{ title: string; mergeId: string } | null>(null);
  const [merges, setMerges] = useState<UndoableMerge[]>([]);
  const [askUndo, setAskUndo] = useState<UndoableMerge | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [undoError, setUndoError] = useState("");
  const [undone, setUndone] = useState<{ id: string; name: string } | null>(null);

  const [askDelete, setAskDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  const [askRemove, setAskRemove] = useState<{ id: string; title: string } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const [removedFrom, setRemovedFrom] = useState<string | null>(null);

  const reset = (x: Profile) => {
    setName(x.name); setEmail(x.email ?? ""); setAliases(x.aliases); setNotes(x.notes ?? "");
  };
  const load = useCallback(async () => {
    // People ids are integers; anything else (/admin/people/abc) is "not here",
    // not a failed load to retry.
    if (!/^\d+$/.test(id)) return setState("missing");
    setState("loading");
    try {
      const [r, l] = await Promise.all([fetch(`/api/people/${id}`), fetch("/api/people")]);
      if (r.status === 404) return setState("missing");
      if (!r.ok) throw new Error();
      const j = await r.json();
      const prof: Profile = j.profile;
      setP(prof);
      setMerges(j.merges ?? []);
      reset(prof);
      if (l.ok) setPeople((await l.json()).people ?? []);
      setState("ready");
    } catch {
      setState("error");
    }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const changed = p
    ? [
        name.trim() !== p.name && "Name",
        email.trim() !== (p.email ?? "") && "Email",
        aliases.join("|") !== p.aliases.join("|") && "Other names",
        notes.trim() !== (p.notes ?? "") && "Internal note",
      ].filter((x): x is string => !!x)
    : [];
  const dirty = changed.length > 0;

  const save = async (): Promise<boolean> => {
    if (!p || !name.trim()) return false;
    const fields = { name: name.trim(), email: email.trim() || null, notes: notes.trim() || null, aliases };
    setSaving(true);
    setSaveError(null);
    try {
      const r = await fetch("/api/people", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: Number(id), ...fields }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? "the server said no");
      // The server stores other names as lowercase keys; re-read so the form matches.
      const fresh = await fetch(`/api/people/${id}`).then((x) => (x.ok ? x.json() : null)).catch(() => null);
      const next: Profile = fresh?.profile ?? { ...p, ...fields };
      setP(next);
      reset(next);
      setSavedAt(new Date());
      return true;
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "the connection dropped");
      return false;
    } finally {
      setSaving(false);
    }
  };
  const { dialog } = useUnsavedGuard(dirty, { onSave: save, changed, subject: p?.name });

  const me = people.find((x) => String(x.id) === String(id));
  const roleCount = p
    ? Math.max(roleLines(p).length, p.projects.length, me?.projectCount ?? 0)
    : 0;
  const deleteBlocked = !actor?.isSuper
    ? "Only a super admin can delete people."
    : roleCount > 0
      ? `Delete needs 0 roles. ${p?.name} has ${roleCount}; remove them from each project below first.`
      : null;

  const options: PickerOption[] = useMemo(
    () => people
      .filter((x) => String(x.id) !== String(id))
      .map((x) => ({ id: String(x.id), label: x.name, meta: `· ${x.email || "no email"} · ${plural(x.roles.length, "role")}` })),
    [people, id]
  );

  const pickDup = async (o: PickerOption) => {
    const person = people.find((x) => String(x.id) === o.id);
    if (!person) return;
    setDup({ person, profile: null });
    setMergeError("");
    try {
      const r = await fetch(`/api/people/${o.id}`);
      if (!r.ok) throw new Error();
      setDup({ person, profile: (await r.json()).profile });
    } catch {
      setDup({ person, profile: null, error: "Couldn't load their roles. Pick them again to retry." });
    }
  };

  const doMerge = async () => {
    if (!dup || !p) return;
    setMerging(true);
    setMergeError("");
    try {
      const r = await fetch("/api/people", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "merge", sourceId: Number(dup.person.id), targetId: Number(id) }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok) throw new Error(j?.error ?? "Not merged. Try again.");
      setMerged({ title: `${dup.person.name} was merged into ${p.name}.`, mergeId: String(j?.mergeId ?? "") });
      setUndone(null);
      setDup(null);
      setMergeOpen(false);
      await load();
    } catch (e) {
      setMergeError(e instanceof Error ? e.message : "Not merged. Try again.");
    } finally {
      setMerging(false);
    }
  };

  const justMerged = merged ? merges.find((m) => m.id === merged.mergeId) : undefined;
  const otherMerges = merges.filter((m) => m !== justMerged);
  const doUndo = async () => {
    if (!askUndo) return;
    setUndoing(true);
    setUndoError("");
    try {
      const r = await fetch("/api/people", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "undo-merge", mergeId: Number(askUndo.id) }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok) throw new Error(j?.error ?? "Not undone. Try again.");
      setUndone({ id: String(j.sourceId), name: askUndo.sourceName });
      setMerged(null);
      setAskUndo(null);
      await load();
    } catch (e) {
      setUndoError(e instanceof Error ? e.message : "Not undone. Try again.");
    } finally {
      setUndoing(false);
    }
  };

  const doDelete = async () => {
    setDeleting(true);
    setDeleteError("");
    try {
      const r = await fetch("/api/people", {
        method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: Number(id) }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? "Not deleted. Try again.");
      router.push("/admin/people");
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "Not deleted. Try again.");
      setDeleting(false);
    }
  };

  // Takes them off one project, then re-reads their roles without touching unsaved edits.
  const doRemove = async () => {
    if (!askRemove || !p) return;
    setRemoving(true);
    setRemoveError("");
    try {
      const r = await fetch(`/api/people/${id}`, {
        method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: askRemove.id }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? "Not removed. Try again.");
      setRemovedFrom(askRemove.title);
      setAskRemove(null);
      const [pr, l] = await Promise.all([fetch(`/api/people/${id}`), fetch("/api/people")]);
      if (pr.ok) setP((await pr.json()).profile);
      if (l.ok) setPeople((await l.json()).people ?? []);
    } catch (e) {
      setRemoveError(e instanceof Error ? e.message : "Not removed. Try again.");
    } finally {
      setRemoving(false);
    }
  };

  const addAlias = () => {
    const v = (aliasDraft ?? "").trim();
    if (v && !aliases.some((a) => a.toLowerCase() === v.toLowerCase())) setAliases([...aliases, v]);
    setAliasDraft(null);
  };

  // Terms each project appears under, for "SPRING 2026 · FALL 2026".
  const termsByTitle = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const { byTerm } of Object.values(p?.detail ?? {})) {
      for (const [t, titles] of Object.entries(byTerm)) for (const x of titles) m.set(x, (m.get(x) ?? new Set()).add(t));
    }
    return m;
  }, [p]);

  if (state !== "ready" || !p) {
    return (
      <div className="content">
        <Breadcrumb items={[{ label: "People", href: "/admin/people" }, { label: state === "missing" ? "Not found" : "Person" }]} />
        <div style={{ marginTop: 24 }}>
          {state === "missing" ? (
            <LoadState status="empty" empty={{
              title: "This person isn't in Atlas.",
              body: "They may have been merged into someone else or deleted.",
              action: <Link href="/admin/people" className="btn btn-secondary">Back to People</Link>,
            }} />
          ) : (
            <LoadState status={state === "error" ? "error" : "loading"} what="this person" onRetry={load} />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="content" style={{ maxWidth: 1100 }}>
      <Breadcrumb items={[{ label: "People", href: "/admin/people" }, { label: p.name }]} />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 16, flexWrap: "wrap", margin: "10px 0 24px" }}>
        <h1 style={{ margin: 0, font: "600 var(--fs-title-detail)/1.1 var(--display)", letterSpacing: "-.02em", overflowWrap: "anywhere" }}>{p.name}</h1>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button" className="btn btn-secondary" aria-expanded={mergeOpen}
            style={mergeOpen ? { borderColor: "var(--ink)" } : undefined}
            onClick={() => { setMergeOpen((o) => !o); setDup(null); setMerged(null); }}
          >
            Merge with…
          </button>
          <button type="button" className="btn btn-secondary" style={deleteBlocked ? undefined : { color: "var(--danger)" }}
            disabled={!!deleteBlocked} onClick={() => setAskDelete(true)}>
            Delete (permanent)
          </button>
          {deleteBlocked && <span style={{ fontSize: 13, color: "var(--ink-3)" }}>{deleteBlocked}</span>}
        </div>
      </div>

      {merged && (
        <div style={{ marginBottom: 20 }}>
          <ResultCard title={merged.title} tone="neutral">
            Their roles moved here and their name is kept under Other names. Nobody was emailed.
            {justMerged && (
              <>
                {" "}
                <button type="button" className="tlink" disabled={dirty}
                  onClick={() => { setUndoError(""); setAskUndo(justMerged); }}>
                  Undo merge
                </button>
              </>
            )}
          </ResultCard>
        </div>
      )}
      {undone && (
        <div style={{ marginBottom: 20 }}>
          <ResultCard title={`${undone.name} is a separate person again.`} tone="neutral">
            Their roles and details are back, and their name is off {p.name}&rsquo;s Other names. Nobody was emailed.{" "}
            <Link href={`/admin/people/${encodeURIComponent(undone.id)}`} className="link">Open {undone.name}</Link>
          </ResultCard>
        </div>
      )}
      {otherMerges.length > 0 && (
        <div style={{ marginBottom: 20, display: "flex", flexDirection: "column", gap: 6 }}>
          {otherMerges.map((m) => (
            <div key={m.id} style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap", color: "var(--ink-2)" }}>
              <span>
                {m.sourceName} was merged into {p.name} on{" "}
                {new Date(m.mergedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}.
              </span>
              <button type="button" className="tlink" disabled={dirty}
                onClick={() => { setUndoError(""); setUndone(null); setAskUndo(m); }}>
                Undo merge
              </button>
            </div>
          ))}
          {dirty && <span style={{ fontSize: 13, color: "var(--ink-3)" }}>Save or undo your edits before undoing a merge.</span>}
        </div>
      )}
      {removedFrom && (
        <div style={{ marginBottom: 20 }}>
          <ResultCard title={`${p.name} is off ${removedFrom}.`} tone="neutral">
            Their roles on every semester of it were cleared. Nobody was emailed. To put them back, pick them again on that project&rsquo;s semester.
          </ResultCard>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 16, marginBottom: 16 }}>
        <div style={field}>
          <label htmlFor="pp-n" style={{ fontWeight: 500 }}>Name</label>
          <input id="pp-n" className="fld" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!name.trim() || undefined} />
        </div>
        <div style={field}>
          <label htmlFor="pp-e" style={{ fontWeight: 500 }}>Email</label>
          <input id="pp-e" type="email" className="fld" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="No email yet" />
        </div>
        <div style={field}>
          <span id="pp-o" style={{ fontWeight: 500 }}>Other names</span>
          <div role="group" aria-labelledby="pp-o" style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", minHeight: 36 }}>
            {aliases.map((a) => (
              <span key={a} style={chip}>
                {a}
                <button type="button" aria-label={`Delete other name ${a}`} onClick={() => setAliases(aliases.filter((x) => x !== a))}
                  style={{ border: 0, background: "none", padding: 0, cursor: "pointer", color: "var(--ink-2)", font: "inherit" }}>×</button>
              </span>
            ))}
            {aliasDraft === null ? (
              <button type="button" onClick={() => setAliasDraft("")} style={{ ...chip, borderStyle: "dashed", color: "var(--teal-deep)", cursor: "pointer" }}>+ add</button>
            ) : (
              <input
                aria-label="New other name" className="fld" autoFocus value={aliasDraft}
                style={{ width: 160, height: 28 }}
                onChange={(e) => setAliasDraft(e.target.value)} onBlur={addAlias}
                onKeyDown={(e) => {
                  if (e.key === "Enter") { e.preventDefault(); addAlias(); }
                  if (e.key === "Escape") setAliasDraft(null);
                }}
              />
            )}
          </div>
        </div>
      </div>
      <div style={{ ...field, marginBottom: 28, maxWidth: 720 }}>
        <label htmlFor="pp-note" style={{ fontWeight: 500 }}>Internal note</label>
        <textarea id="pp-note" className="fld" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>

      {mergeOpen && (
        <div role="dialog" aria-labelledby="pm-t" style={{ background: "#fff", border: "1px solid var(--ink)", borderRadius: 8, padding: 20, marginBottom: 28 }}>
          <h2 id="pm-t" style={{ margin: "0 0 12px", font: "600 18px var(--display)" }}>Merge a duplicate into {p.name}</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 24 }}>
            <SearchPicker label="Find the duplicate" options={options} onSelect={pickDup} placeholder="Name or email" />
            <div>
              <div style={{ ...monoLabel, marginBottom: 8 }}>What is kept</div>
              {!dup ? (
                <p style={{ margin: 0, color: "var(--ink-3)" }}>Pick the duplicate to see what moves across.</p>
              ) : (
                <>
                  <ul style={{ margin: "0 0 14px", paddingLeft: 18, color: "var(--ink-2)", display: "flex", flexDirection: "column", gap: 4 }}>
                    <li>Name and email: {p.name}, {p.email || dup.person.email || "no email"}</li>
                    <li>&ldquo;{dup.person.name}&rdquo; is added to Other names, so imports keep matching</li>
                    <li>
                      {dup.error ? dup.error : !dup.profile ? "Loading their roles…" : (() => {
                        const lines = roleLines(dup.profile);
                        if (!lines.length) return "They have no roles to move.";
                        const more = lines.length - 3;
                        return `Their ${plural(lines.length, "role")} move${lines.length === 1 ? "s" : ""} across: ${lines.slice(0, 3).join("; ")}${more > 0 ? `; and ${more} more` : ""}`;
                      })()}
                    </li>
                    <li>&ldquo;{dup.person.name}&rdquo; stops being a separate person. Nobody is emailed. You can undo it here for 30 days, as long as {p.name}&rsquo;s details aren&rsquo;t edited in between.</li>
                  </ul>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <button type="button" className="btn btn-primary" disabled={merging || dirty} onClick={doMerge}>
                      {merging ? "Merging…" : `Merge into ${p.name}`}
                    </button>
                    <button type="button" className="btn btn-secondary" onClick={() => { setMergeOpen(false); setDup(null); }}>Cancel</button>
                    {dirty && <span style={{ fontSize: 13, color: "var(--ink-3)" }}>Save or undo your edits first.</span>}
                  </div>
                  {mergeError && <p role="alert" style={{ margin: "10px 0 0", color: "var(--red-ink)" }}>{mergeError}</p>}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      <h2 style={{ margin: 0, font: "600 18px var(--display)", paddingBottom: 10, borderBottom: "2px solid var(--ink)" }}>Roles over time</h2>
      <RolesOverTime detail={p.detail} />

      <SectionHeading count={p.projects.length}>Projects</SectionHeading>
      {p.projects.length === 0 ? (
        <p style={{ color: "var(--ink-3)" }}>No projects yet. They appear here when this person is named on a project&rsquo;s semester.</p>
      ) : (
        <div className="pp-list">
          {/* One grid, rows are subgrids (as in closeout/parts.tsx); on a phone role and semesters stack under the title. */}
          <style>{`
            .pp-list { display: grid; grid-template-columns: minmax(220px, 1fr) fit-content(160px) auto auto; }
            .pp-row .tlink { justify-self: end; white-space: nowrap; }
            .pp-row { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; gap: 4px 12px; align-items: center;
              padding: 14px 4px; border-bottom: 1px solid var(--line); color: var(--ink); text-decoration: none; }
            @media (max-width: 760px) {
              .pp-list { display: block; }
              .pp-row { grid-template-columns: minmax(0, 1fr); }
              .pp-row .tlink { justify-self: start; }
            }
          `}</style>
          {p.projects.map((proj) => {
            const terms = [...(termsByTitle.get(proj.title) ?? new Set([proj.term]))].filter(Boolean).sort((a, b) => semesterRank(a) - semesterRank(b));
            return (
              <div key={proj.id} className="pp-row">
                <Link href={`/admin/projects/${encodeURIComponent(proj.id)}`} className="link" style={{ fontWeight: 600 }}>{proj.title}</Link>
                <span>{roleLabel(proj.role)}</span>
                <span style={{ font: "400 12px var(--mono)", color: "var(--ink-2)", textTransform: "uppercase" }}>{terms.join(" · ") || "No semester"}</span>
                {canEditHere(actor, proj.ownerOrg ?? undefined) ? (
                  <button type="button" className="tlink" style={{ color: "var(--danger)" }}
                    onClick={() => { setRemoveError(""); setRemovedFrom(null); setAskRemove({ id: proj.id, title: proj.title }); }}>
                    Remove from this project
                  </button>
                ) : <span />}
              </div>
            );
          })}
        </div>
      )}

      <SaveBar onSave={save} saving={saving} dirty={dirty} savedAt={savedAt} error={saveError}
        disabledReason={!name.trim() ? "A person needs a name." : null} />

      <ConfirmDialog
        open={askDelete}
        title={`Delete ${p.name} (permanent)?`}
        body="Their name, email, other names and note are deleted. Nobody is emailed. If a tracker names them again, they come back as a new person."
        confirmLabel="Delete (permanent)"
        danger busy={deleting} error={deleteError || undefined}
        onConfirm={doDelete} onCancel={() => { setAskDelete(false); setDeleteError(""); }}
      />
      <ConfirmDialog
        open={!!askUndo}
        title={askUndo ? `Undo merging ${askUndo.sourceName} into ${p.name}?` : ""}
        body={askUndo ? `${askUndo.sourceName} comes back as a separate person with the name, email, other names and note they had. The roles that moved with the merge go back to them, unless they were taken off ${p.name} since. "${askUndo.sourceName}" is taken off ${p.name}'s Other names, and any email or note the merge filled in is cleared. Nobody is emailed. You can merge them again later.` : ""}
        confirmLabel="Undo merge"
        busy={undoing} error={undoError || undefined}
        onConfirm={doUndo} onCancel={() => { setAskUndo(null); setUndoError(""); }}
      />
      <ConfirmDialog
        open={!!askRemove}
        title={askRemove ? `Remove ${p.name} from ${askRemove.title}?` : ""}
        body="They come off every role they hold on it, in every semester. Nobody is emailed. It can't be undone here: to put them back, pick them again on the project's semester. If the PD tracker still names them, the next import adds them back."
        confirmLabel="Remove from this project"
        danger busy={removing} error={removeError || undefined}
        onConfirm={doRemove} onCancel={() => { setAskRemove(null); setRemoveError(""); }}
      />
      {dialog}
    </div>
  );
}
