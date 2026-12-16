"use client";
// Settings → Team (design: team.html). One table of admins with a "Program lead"
// tick, plus any program lead who can't sign in. Leads stay stored where they
// were (settings.programLeads, written by PUT /api/settings, super-only); admins
// in `users` (POST /api/users any admin into their own team; PATCH name/team and
// DELETE /api/users/[id] super-only).
// Everything here is presentation: the routes enforce the same rules.
import { useCallback, useEffect, useState } from "react";
import { orgLabel, useActor } from "@/components/admin/ActorContext";
import { ConfirmDialog, LoadState, LockIcon, ResultCard, Tag, monoLabel } from "@/components/ui";
import { plural, teamRows, withLead, type AdminUserLite, type Lead, type TeamRow } from "@/app/admin/settings/model";

interface TeamData { admins: AdminUserLite[]; leads: Lead[]; assigned: Record<string, number> }
type Result = { title: string; body?: string; link?: string; tone?: "success" | "neutral" | "error" };

// One grid for the table, rows are subgrids of it (as in closeout/parts.tsx), so each
// column is as wide as its widest cell. On a phone (.sc-team in spark-control.css)
// each row stacks instead: name, email, then team / program lead / actions.
const COLS = "minmax(160px,1fr) auto auto auto fit-content(320px)";
const rowStyle = {
  display: "grid", gridTemplateColumns: "subgrid", gridColumn: "1 / -1", gap: 12, alignItems: "center",
  padding: "10px 16px", borderBottom: "1px solid var(--line-soft)",
} as const;
const srOnly = { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" } as const;
const check = { width: 16, height: 16, accentColor: "var(--teal-deep)", margin: 0 } as const;

// `active` is false while another Settings tab is showing: the panel stays
// mounted (unsaved forms survive) but its result card belongs to this tab only.
export default function AdminsPanel({ active = true }: { active?: boolean }) {
  const actor = useActor();
  const isSuper = !!actor?.isSuper;
  const [data, setData] = useState<TeamData | null>(null);
  const [failed, setFailed] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  useEffect(() => { if (!active) setResult(null); }, [active]);
  const [busy, setBusy] = useState(false);
  // Inline name form: making someone a lead or renaming one ("name PMs will see"),
  // or, with adminId, renaming an admin who isn't a lead (their name in `users`).
  const [leadForm, setLeadForm] = useState<{ email: string; name: string; adding: boolean; adminId?: number } | null>(null);
  const [move, setMove] = useState<{ row: TeamRow; org: string } | null>(null);
  const [unlead, setUnlead] = useState<TeamRow | null>(null);
  const [del, setDel] = useState<TeamRow | null>(null);
  const [dialogError, setDialogError] = useState("");
  const [email, setEmail] = useState("");
  const [org, setOrg] = useState("");
  const teamOrg = isSuper ? org : actor?.org ?? "";

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await fetch("/api/settings/team");
      if (!r.ok) throw new Error();
      setData(await r.json());
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const rows = data ? teamRows(data.admins, data.leads, data.assigned, actor?.email) : [];

  const saveLeads = async (next: Lead[], done: Result): Promise<boolean> => {
    setBusy(true);
    try {
      const r = await fetch("/api/settings", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ programLeads: next }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? "Not saved. Try again.");
      setResult(done);
      await load();
      return true;
    } catch (e) {
      setResult({ title: e instanceof Error ? e.message : "Not saved. Try again.", tone: "error" });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const patchAdmin = async (adminId: number, patch: { name?: string; org?: string }, done: Result): Promise<boolean> => {
    setBusy(true);
    try {
      const r = await fetch(`/api/users/${adminId}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? "Not saved. Try again.");
      setResult(done);
      await load();
      return true;
    } catch (e) {
      setResult({ title: e instanceof Error ? e.message : "Not saved. Try again.", tone: "error" });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const doMove = async () => {
    if (!move?.row.adminId) return;
    const ok = await patchAdmin(move.row.adminId, { org: move.org }, {
      title: `${move.row.name} is now on ${orgLabel(move.org)}.`,
      body: `They can edit ${orgLabel(move.org)} projects only. Nobody was emailed.`,
      tone: "neutral",
    });
    if (ok) setMove(null);
    else setDialogError("Not saved. Try again.");
  };

  const submitLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || !leadForm?.name.trim()) return;
    const name = leadForm.name.trim();
    if (leadForm.adminId !== undefined) {
      if (await patchAdmin(leadForm.adminId, { name }, { title: `Saved. They show as "${name}".`, body: "Nobody was emailed.", tone: "neutral" })) setLeadForm(null);
      return;
    }
    const ok = await saveLeads(withLead(data.leads, leadForm.email, name), {
      title: leadForm.adding ? `${name} is now a program lead.` : `Saved. PMs now see "${name}".`,
      body: "Nobody was emailed.",
      tone: "neutral",
    });
    if (ok) setLeadForm(null);
  };

  const stopLead = async (row: TeamRow) => {
    if (!data) return;
    const ok = await saveLeads(withLead(data.leads, row.email, null), {
      title: `${row.name} is no longer a program lead.`,
      body: row.assigned ? `${plural(row.assigned, "wrap-up")} still name them as program lead. Nobody was emailed.` : "Nobody was emailed.",
      tone: "neutral",
    });
    if (ok) setUnlead(null);
    else setDialogError("Not saved. Try again.");
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const em = email.trim().toLowerCase();
    setBusy(true);
    try {
      const r = await fetch("/api/users", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: em, org: teamOrg }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Not added. Try again.");
      setResult(d.inserted
        ? { title: `${em} was added to ${orgLabel(teamOrg)}.`, body: "Nobody was emailed.", link: `${window.location.origin}/admin` }
        : { title: `${em} is already an admin.`, body: "Nothing was changed.", tone: "neutral" });
      setEmail("");
      await load();
    } catch (err) {
      setResult({ title: err instanceof Error ? err.message : "Not added. Try again.", tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!del?.adminId) return;
    setBusy(true);
    setDialogError("");
    try {
      const r = await fetch(`/api/users/${del.adminId}`, { method: "DELETE" });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? "Not deleted. Try again.");
      setResult({
        title: `${del.name} can no longer sign in to Atlas.`,
        body: `${del.isLead ? "They are still on the program lead list; untick it to take them off. " : ""}Nobody was emailed.`,
        tone: "neutral",
      });
      setDel(null);
      await load();
    } catch (e) {
      setDialogError(e instanceof Error ? e.message : "Not deleted. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const otherTeam = (r: TeamRow) => !isSuper && r.org !== null && !r.isSuper && r.org !== actor?.org;

  return (
    <>
      <p style={{ margin: "0 0 16px", color: "var(--ink-2)", maxWidth: 680 }}>
        Everyone here is an admin. Tick &ldquo;Program lead&rdquo; for people who sign off wrap-ups and decide who sees a project.
        {!isSuper && " Only super admins can change program leads, change an admin's name or team, or delete admins."}
      </p>
      {result && (
        <div style={{ marginBottom: 16 }}>
          <ResultCard title={result.title} link={result.link} tone={result.tone}>{result.body}</ResultCard>
        </div>
      )}

      <LoadState status={failed ? "error" : !data ? "loading" : "ready"} what="the team" onRetry={load}>
        <div style={{ background: "#fff", border: "1px solid var(--line)", borderRadius: 8, overflow: "hidden" }}>
          <div style={{ overflowX: "auto" }}>
            <div role="table" aria-label="Admins" className="sc-team" style={{ display: "grid", gridTemplateColumns: COLS, minWidth: 640 }}>
              <div role="row" className="sc-team-head" style={{ ...rowStyle, ...monoLabel, borderBottom: "1px solid var(--line)" }}>
                <span role="columnheader">Name</span><span role="columnheader">Email</span><span role="columnheader">Team</span>
                <span role="columnheader">Program lead</span><span role="columnheader"><span style={srOnly}>Actions</span></span>
              </div>
              {rows.map((r) => (
                <div role="row" key={r.key} style={{ ...rowStyle, background: r.cannotSignIn ? "var(--amber-fill)" : undefined }}>
                  <span role="cell" style={{ minWidth: 0 }}>
                    <span style={{ fontWeight: 600 }}>{r.name}</span>
                    {r.isMe && <span style={{ color: "var(--ink-3)" }}> (you)</span>}
                    {r.isSuper && <span style={{ marginLeft: 6 }}><Tag>Super</Tag></span>}
                    {r.cannotSignIn && (
                      <span style={{ display: "block", fontSize: 13, color: "var(--amber-ink)" }}>
                        ⚠ Program lead who can&rsquo;t sign in:{" "}
                        {r.cannotSignIn === "not_bu" ? "no BU Google account matches this email." : "they aren't an admin yet, so they can't sign off."}{" "}
                        {r.assigned ? `${plural(r.assigned, "wrap-up")} ${r.assigned === 1 ? "is" : "are"} assigned to them.` : "No wrap-ups are assigned to them."}
                      </span>
                    )}
                  </span>
                  <span role="cell" className="sc-team-email" style={{ color: "var(--ink-2)", whiteSpace: "nowrap" }}>{r.email}</span>
                  <span role="cell" style={{ whiteSpace: "nowrap" }}>
                    {isSuper && r.adminId !== null && !r.isSuper && r.org ? (
                      <select className="fld" aria-label={`${r.name}'s team`} value={r.org} disabled={busy}
                        onChange={(e) => { setDialogError(""); setMove({ row: r, org: e.target.value }); }}>
                        <option value="spark">Spark!</option>
                        <option value="cds">CDS</option>
                      </select>
                    ) : r.isSuper ? "All teams" : r.org ? orgLabel(r.org) : "—"}
                  </span>
                  <span role="cell">
                    <input
                      type="checkbox" style={check} checked={r.isLead || leadForm?.email === r.email}
                      disabled={!isSuper || busy}
                      aria-label={`${r.name} is a program lead`}
                      onChange={(e) => {
                        setResult(null);
                        if (e.target.checked) setLeadForm({ email: r.email, name: r.name, adding: true });
                        else if (!r.isLead) setLeadForm(null);
                        else if (r.assigned) { setDialogError(""); setUnlead(r); }
                        else stopLead(r);
                      }}
                    />
                    <span className="sc-team-phone" aria-hidden="true"> Program lead</span>
                  </span>
                  <span role="cell" className="sc-team-act" style={{ justifySelf: "end", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end", fontSize: 13, color: "var(--ink-3)" }}>
                    {leadForm?.email === r.email ? (
                      <form onSubmit={submitLead} style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                        <label htmlFor={`ln-${r.key}`} style={srOnly}>{leadForm.adminId !== undefined ? "Name" : "Name PMs will see"}</label>
                        <input id={`ln-${r.key}`} className="fld" autoFocus value={leadForm.name} placeholder={leadForm.adminId !== undefined ? "Name" : "Name PMs will see"}
                          onChange={(e) => setLeadForm({ ...leadForm, name: e.target.value })} style={{ width: 150 }} />
                        <button type="submit" className="btn btn-primary" disabled={busy || !leadForm.name.trim()}>Save</button>
                        <button type="button" className="btn btn-secondary" onClick={() => setLeadForm(null)}>Cancel</button>
                      </form>
                    ) : (
                      <>
                        {otherTeam(r) && <><LockIcon /> Another team</>}
                        {isSuper && r.isLead && (
                          <button type="button" className="tlink" onClick={() => setLeadForm({ email: r.email, name: r.name, adding: false })}>Edit name</button>
                        )}
                        {isSuper && !r.isLead && r.adminId !== null && (
                          <button type="button" className="tlink" onClick={() => setLeadForm({ email: r.email, name: r.name, adding: false, adminId: r.adminId! })}>Edit name</button>
                        )}
                        {isSuper && r.cannotSignIn === "not_admin" && (
                          <button type="button" className="tlink" onClick={() => { setEmail(r.email); document.getElementById("st-em")?.focus(); }}>Add as admin</button>
                        )}
                        {isSuper && r.adminId !== null && !r.isMe && (
                          <button type="button" className="btn btn-secondary" style={{ color: "var(--danger)" }} onClick={() => { setDialogError(""); setDel(r); }}>
                            Delete (permanent)…
                          </button>
                        )}
                      </>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
          <form onSubmit={add} style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", padding: "14px 16px", background: "var(--page)" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: 1, minWidth: 220, maxWidth: 320 }}>
              <label htmlFor="st-em" style={{ fontWeight: 500 }}>Add an admin by BU email</label>
              <input id="st-em" type="email" className="fld" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@bu.edu" />
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <label htmlFor="st-tm" style={{ fontWeight: 500 }}>Team</label>
              <select id="st-tm" className="fld" value={teamOrg} disabled={!isSuper} onChange={(e) => setOrg(e.target.value)} required>
                <option value="">Choose a team…</option>
                <option value="spark">Spark!</option>
                <option value="cds">CDS</option>
              </select>
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy || !teamOrg || !email.trim()}>Add admin</button>
            <span style={{ color: "var(--ink-3)", fontSize: 13, alignSelf: "center" }}>
              {isSuper ? "Choose their team. Super admin is granted in the database only." : "You can add people to your own team. Super admins choose the team."}
            </span>
          </form>
        </div>
      </LoadState>

      <ConfirmDialog
        open={!!unlead}
        title={unlead ? `Stop ${unlead.name} being a program lead? ${plural(unlead.assigned, "wrap-up")} ${unlead.assigned === 1 ? "is" : "are"} assigned to them.` : ""}
        body="Those wrap-ups still name them, so they can still sign them off. PMs can no longer pick them for a new wrap-up. Nobody is emailed."
        confirmLabel="Stop being program lead"
        busy={busy} error={dialogError || undefined}
        onConfirm={() => unlead && stopLead(unlead)} onCancel={() => setUnlead(null)}
      />
      <ConfirmDialog
        open={!!move}
        title={move ? `Move ${move.row.name} to ${orgLabel(move.org)}?` : ""}
        body={move ? `They can then edit ${orgLabel(move.org)} projects only, not ${orgLabel(move.row.org ?? "")} ones. Nobody is emailed. You can move them back here.` : null}
        confirmLabel={move ? `Move to ${orgLabel(move.org)}` : "Move"}
        busy={busy} error={dialogError || undefined}
        onConfirm={doMove} onCancel={() => setMove(null)}
      />
      <ConfirmDialog
        open={!!del}
        title={del ? `Delete ${del.name}'s admin access (permanent)?` : ""}
        body={del ? `${del.email} can no longer sign in to Atlas. Their projects and history stay. Nobody is emailed.` : null}
        confirmLabel="Delete (permanent)"
        danger busy={busy} error={dialogError || undefined}
        onConfirm={remove} onCancel={() => setDel(null)}
      />
    </>
  );
}
