"use client";
// People (design: people.html). Search, role filter, "+ Add person" inline form,
// one row per person opening their page. Staff directory: admin-only data.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { LoadState, PageTitle, ResultCard, Tag, monoLabel } from "@/components/ui";
import { plural } from "@/app/admin/settings/model";
import { roleLabel } from "@/components/admin/rolesGrid";

interface Person {
  id: string; name: string; email: string | null; aliases: string[];
  notes: string | null; roles: string[]; projectCount: number;
}

const ROLE_ORDER = [
  "Program Lead", "PM", "TPM", "EIR", "Mentor", "Senior Advisor", "Tech Advisor", "Class Instructor", "Contributor",
];
const rank = (r: string) => (ROLE_ORDER.indexOf(r) + 1 || 99);
const PAGE = 50;

const label = { fontWeight: 500 } as const;
const field = { display: "flex", flexDirection: "column", gap: 6 } as const;

export default function PeoplePage() {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [noEmail, setNoEmail] = useState(false);
  const [shown, setShown] = useState(PAGE);

  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const [addEmail, setAddEmail] = useState("");
  const [addAliases, setAddAliases] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState("");
  const [added, setAdded] = useState<{ id: string; name: string } | null>(null);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await fetch("/api/people");
      if (!r.ok) throw new Error();
      setPeople((await r.json()).people ?? []);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const roles = useMemo(
    () => [...new Set((people ?? []).flatMap((p) => p.roles))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)),
    [people]
  );
  const missingEmail = (people ?? []).filter((p) => !p.email).length;
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (people ?? []).filter((p) =>
      (!role || p.roles.includes(role)) &&
      (!noEmail || !p.email) &&
      (!s || [p.name, p.email ?? "", ...p.aliases].join(" ").toLowerCase().includes(s))
    );
  }, [people, q, role, noEmail]);
  useEffect(() => setShown(PAGE), [q, role, noEmail]);

  const clear = () => { setQ(""); setRole(""); setNoEmail(false); };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = addName.trim();
    if (!name) return;
    setAdding(true);
    setAddError("");
    try {
      const r = await fetch("/api/people", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add", name, email: addEmail.trim() || null,
          aliases: addAliases.split(",").map((a) => a.trim()).filter(Boolean),
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.error ?? "Not added. Try again.");
      setAdded({ id: String(d.id), name });
      setAddName(""); setAddEmail(""); setAddAliases(""); setAddOpen(false);
      load();
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "Not added. Try again.");
    } finally {
      setAdding(false);
    }
  };

  const status = failed ? "error" : !people ? "loading" : filtered.length === 0 ? "empty" : "ready";

  return (
    <div className="content">
      <style>{`
        /* One grid for the list, rows are subgrids (as in closeout/parts.tsx), so columns size to the data. */
        .pe-list { display: grid; grid-template-columns: minmax(140px, 1fr) fit-content(280px) fit-content(320px) auto auto; }
        .pe-row { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; gap: 12px; align-items: center;
          padding: 13px 16px; border-bottom: 1px solid var(--line-soft); color: var(--ink); text-decoration: none; }
        .pe-row:last-child { border-bottom: 0; }
        .pe-add { display: grid; grid-template-columns: 1fr 1fr 1fr auto; gap: 12px; align-items: end; }
        .pe-filters { display: grid; grid-template-columns: minmax(0, 1fr) 240px; gap: 12px; align-items: end; margin-bottom: 12px; max-width: 720px; }
        @media (max-width: 1100px) {
          .pe-list { display: block; }
          .pe-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); row-gap: 6px; }
          .pe-row > :last-child { display: none; }
          .pe-add { grid-template-columns: 1fr; }
        }
        @media (max-width: 600px) {
          .pe-filters { grid-template-columns: 1fr; }
          .pe-row { grid-template-columns: 1fr; }
        }
      `}</style>
      <PageTitle
        eyebrow={people ? plural(people.length, "person", "people") : "People"}
        title="People"
        actions={
          <button type="button" className="btn btn-primary" aria-expanded={addOpen} onClick={() => { setAddOpen((o) => !o); setAdded(null); }}>
            + Add person
          </button>
        }
      />

      <div className="pe-filters">
        <div style={field}>
          <label htmlFor="pe-q" style={monoLabel}>Search</label>
          <input id="pe-q" type="search" className="fld" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email or other name" />
        </div>
        <div style={field}>
          <label htmlFor="pe-r" style={monoLabel}>Role</label>
          <select id="pe-r" className="fld" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">Any role</option>
            {roles.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
          </select>
        </div>
      </div>
      {missingEmail > 0 && (
        <p style={{ margin: "0 0 20px", fontSize: 13, color: "var(--ink-3)" }}>
          <button type="button" className="tlink" aria-pressed={noEmail} onClick={() => setNoEmail((v) => !v)}>
            {noEmail ? "Show everyone" : `${plural(missingEmail, "person", "people")} still need an email`}
          </button>
          {noEmail && " · Showing only people with no email. Open one to add it."}
        </p>
      )}

      {addOpen && (
        <form onSubmit={add} className="pe-add" style={{ background: "#fff", border: "1px solid var(--ink)", borderRadius: 8, padding: 20, marginBottom: 20 }}>
          <div style={field}>
            <label htmlFor="ap-n" style={label}>Name</label>
            <input id="ap-n" className="fld" value={addName} onChange={(e) => setAddName(e.target.value)} required autoFocus />
          </div>
          <div style={field}>
            <label htmlFor="ap-e" style={label}>Email</label>
            <input id="ap-e" type="email" className="fld" value={addEmail} onChange={(e) => setAddEmail(e.target.value)} />
          </div>
          <div style={field}>
            <label htmlFor="ap-o" style={label}>Other names <span style={{ fontWeight: 400, color: "var(--ink-3)" }}>comma-separated</span></label>
            <input id="ap-o" className="fld" value={addAliases} onChange={(e) => setAddAliases(e.target.value)} />
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="submit" className="btn btn-primary" disabled={adding || !addName.trim()}>{adding ? "Adding…" : "Add person"}</button>
            <button type="button" className="btn btn-secondary" onClick={() => { setAddOpen(false); setAddError(""); }}>Cancel</button>
          </div>
          {addError && <p role="alert" style={{ gridColumn: "1 / -1", margin: 0, color: "var(--red-ink)" }}>{addError}</p>}
        </form>
      )}
      {added && (
        <div style={{ marginBottom: 20 }}>
          <ResultCard title={`${added.name} was added.`} tone="neutral">
            Nobody was emailed. <Link className="link" href={`/admin/people/${added.id}`}>Open {added.name} →</Link>
          </ResultCard>
        </div>
      )}

      <LoadState
        status={status}
        what="people"
        onRetry={load}
        empty={{
          title: people?.length ? "No people match." : "No people yet.",
          body: people?.length ? "Clear the search, or add them." : "Add someone, or import a tracker and people are added from it.",
          action: (
            <div style={{ display: "flex", gap: 8 }}>
              {people?.length ? <button type="button" className="btn btn-secondary" onClick={clear}>Clear the search</button> : null}
              <button type="button" className="btn btn-primary" onClick={() => { setAddOpen(true); setAddName(q.trim()); }}>+ Add person</button>
            </div>
          ),
        }}
      >
        <div role="list" className="pe-list" style={{ background: "#fff", border: "1px solid var(--line)", borderRadius: 8 }}>
          {filtered.slice(0, shown).map((p) => (
            <Link key={p.id} role="listitem" href={`/admin/people/${p.id}`} className="pe-row row-hover">
              <span style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{p.name}</span>
              <span style={{ color: p.email ? "var(--ink-2)" : "var(--ink-3)", overflowWrap: "anywhere" }}>{p.email || "No email"}</span>
              <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {[...p.roles].sort((a, b) => rank(a) - rank(b)).map((r) => <Tag key={r}>{roleLabel(r)}</Tag>)}
              </span>
              <span style={{ font: "400 12px var(--mono)", color: "var(--ink-2)", textTransform: "uppercase" }}>
                {plural(p.projectCount, "project")}
              </span>
              <span aria-hidden="true" style={{ color: "var(--teal-deep)" }}>→</span>
            </Link>
          ))}
        </div>
        <p style={{ margin: "16px 0 0", color: "var(--ink-3)", fontSize: 13 }}>
          Showing {Math.min(shown, filtered.length).toLocaleString()} of {filtered.length.toLocaleString()}.
          {shown < filtered.length && (
            <> <button type="button" className="tlink" onClick={() => setShown((n) => n + PAGE)}>Show more</button></>
          )}
        </p>
      </LoadState>
    </div>
  );
}
