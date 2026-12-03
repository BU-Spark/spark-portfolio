"use client";
// Settings → Program leads: who a PM can pick to sign off their semester close-out.
// Self-contained (own load + save) so the settings page only renders it. Saves
// with a partial PUT { programLeads }; the main settings form never sends this
// field, so neither save can overwrite the other. The list is staff contact data,
// so it is fetched signed-in and never part of the public settings payload.
import { useEffect, useState } from "react";

type Lead = { name: string; email: string };

export default function ProgramLeadsEditor() {
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    fetch("/api/settings?programLeads=1")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: { programLeads: Lead[] }) => {
        setLeads(d.programLeads);
        setSaved(JSON.stringify(d.programLeads));
      })
      .catch((e) => setMsg({ ok: false, text: `Could not load program leads — ${e.message}` }));
  }, []);

  const dirty = leads !== null && JSON.stringify(leads) !== saved;
  const edit = (i: number, k: keyof Lead, v: string) =>
    setLeads((ls) => ls && ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));

  const save = async () => {
    if (!leads) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ programLeads: leads }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
      // Re-read: the server trims, lowercases and drops blank rows.
      const r = await fetch("/api/settings?programLeads=1").then((x) => x.json());
      setLeads(r.programLeads);
      setSaved(JSON.stringify(r.programLeads));
      setMsg({ ok: true, text: "Program leads saved." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not save." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card" style={{ padding: 24, marginTop: 30 }} aria-labelledby="pl-h">
      <h2 id="pl-h" style={{ fontFamily: "var(--display)", fontSize: 16, margin: 0 }}>Program leads</h2>
      <p className="hint" style={{ margin: "4px 0 16px" }}>
        PMs pick one of these when they submit their semester close-out; only that person (or a super
        admin) can sign it off. They sign in to Atlas with this email. Up to 20.
      </p>
      {leads === null ? (
        !msg && <div className="hint">Loading…</div>
      ) : (
        <>
          {leads.map((l, i) => (
            <div key={i} style={{ display: "flex", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
              <input className="fld" style={{ flex: "1 1 160px" }} placeholder="Name" aria-label={`Lead ${i + 1} name`} value={l.name} onChange={(e) => edit(i, "name", e.target.value)} />
              <input className="fld" style={{ flex: "2 1 220px" }} type="email" placeholder="name@bu.edu" aria-label={`Lead ${i + 1} email`} value={l.email} onChange={(e) => edit(i, "email", e.target.value)} />
              <button type="button" className="xbtn" aria-label={`Remove lead ${i + 1}`} onClick={() => setLeads(leads.filter((_, j) => j !== i))}>×</button>
            </div>
          ))}
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 6 }}>
            <button type="button" className="btn-sm teal-out" disabled={leads.length >= 20} onClick={() => setLeads([...leads, { name: "", email: "" }])}>
              + Add lead
            </button>
            <button type="button" className="btn btn-dark" style={{ padding: "9px 16px", fontSize: 14 }} disabled={busy || !dirty} onClick={save}>
              {busy ? "Saving…" : "Save program leads"}
            </button>
          </div>
        </>
      )}
      {msg && (
        <div role="status" style={{ marginTop: 10, fontSize: 13, color: msg.ok ? "var(--ok-ink)" : "var(--danger)" }}>{msg.text}</div>
      )}
    </section>
  );
}
