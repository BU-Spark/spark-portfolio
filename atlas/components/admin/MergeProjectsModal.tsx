"use client";
// Merge dialog (design #merge): two records that are really one project. Pick the
// survivor; where both have a value, pick which to keep, field by field.
// Semesters and screenshots are combined, visibility stays as on the survivor, and
// the other record's name is saved under Other names (mergeProjects in lib/db.ts).
// Opened with only `a` (row menu "Merge with…"), it first asks which project to
// merge with, from `candidates`.
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Project } from "@/lib/types";
import { semesterRank } from "@/lib/semester";
import { SearchPicker, VisibilityLabel } from "@/components/ui";
import { plural, semestersLabel, visOf } from "@/app/admin/projects/list-logic";

type Side = "A" | "B";
type TextField = "title" | "blurb" | "partner" | "clientType" | "repoUrl" | "prodUrl" | "driveUrl" | "techNote";

const TEXT_FIELDS: [TextField, string][] = [
  ["title", "Title"],
  ["blurb", "Public summary"],
  ["partner", "Client organisation"],
  ["clientType", "Client type"],
  ["repoUrl", "Repository"],
  ["prodUrl", "Live site or demo"],
  ["driveUrl", "Drive folder"],
  ["techNote", "Tech note"],
];
const MONO_FIELDS: TextField[] = ["repoUrl", "prodUrl", "driveUrl"];

const txt = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");
const terms = (p: Project) => [...new Set(p.runs.map((r) => r.term).filter(Boolean))];
const shots = (p: Project) => (p.images ?? []).filter(Boolean) as string[];

const radio: CSSProperties = { width: 16, height: 16, accentColor: "var(--teal-deep)", margin: 0, flex: "none" };
const rowStyle: CSSProperties = { display: "grid", gap: 12, padding: "10px 16px", borderBottom: "1px solid var(--line-soft)" };
// Columns live in CSS so a narrow dialog (phone) can put the field name above the
// two values instead of leaving each value a sliver beside a 150px label.
const ROW_CSS = `
.mp-table{container-type:inline-size}
.mp-row{grid-template-columns:150px minmax(0,1fr) minmax(0,1fr)}
.mp-both{grid-column:2/-1}
@container (max-width:520px){
  .mp-row{grid-template-columns:minmax(0,1fr) minmax(0,1fr);row-gap:6px}
  .mp-row>:first-child,.mp-both{grid-column:1/-1}
  .mp-fieldhead{display:none}
}`;
const clamp: CSSProperties = { display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden", overflowWrap: "anywhere" };

/** Plain dialog frame: Esc closes, focus starts inside and stays there. */
function Frame({ title, busy, onClose, children }: { title: ReactNode; busy: boolean; onClose: () => void; children: ReactNode }) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = busy ? () => {} : onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>("input:not([disabled]), button:not([disabled])")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close.current(); return; }
      if (e.key !== "Tab" || !panel.current) return;
      const f = [...panel.current.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], input:not([disabled])")];
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); before?.focus?.(); };
  }, []);
  return (
    <div
      onClick={() => close.current()}
      style={{ position: "fixed", inset: 0, zIndex: 1000, display: "grid", placeItems: "center", padding: 24, background: "rgba(16,32,29,.45)", overflowY: "auto" }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%", maxWidth: 764, boxSizing: "border-box", background: "#fff", border: "1px solid var(--ink)",
          borderRadius: 10, padding: 28, boxShadow: "var(--shadow-dialog)", color: "var(--ink)", font: "400 14px/1.45 var(--body)",
        }}
      >
        <h2 id={id} style={{ margin: "0 0 4px", font: "600 26px var(--display)", overflowWrap: "anywhere" }}>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export default function MergeProjectsModal({
  a,
  b: initialB = null,
  candidates = [],
  onClose,
  onMerged,
}: {
  a: Project;
  b?: Project | null;
  /** Projects `a` may be merged with, when `b` is not given. */
  candidates?: Project[];
  onClose: () => void;
  onMerged: (survivor: Project, absorbed: Project) => void;
}) {
  const [b, setB] = useState<Project | null>(initialB);
  if (!b) {
    return (
      <Frame title={`Merge ${a.title} with…`} busy={false} onClose={onClose}>
        <p style={{ margin: "0 0 16px", color: "var(--ink-2)" }}>
          Pick the other record of the same project. Nothing changes until you confirm on the next step.
        </p>
        {candidates.length ? (
          <SearchPicker
            label="Project"
            placeholder="Project or client organisation"
            options={candidates.filter((c) => c.id !== a.id).map((c) => ({ id: c.id, label: c.title, meta: `· ${semestersLabel(c) || "no semester"}` }))}
            onSelect={(o) => setB(candidates.find((c) => c.id === o.id) ?? null)}
          />
        ) : (
          <p style={{ margin: 0, color: "var(--ink-2)" }}>There is no other project your team can edit to merge with.</p>
        )}
        <div style={{ marginTop: 20 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
        </div>
      </Frame>
    );
  }
  return <MergeStep a={a} b={b} onClose={onClose} onMerged={onMerged} />;
}

function MergeStep({ a, b, onClose, onMerged }: { a: Project; b: Project; onClose: () => void; onMerged: (survivor: Project, absorbed: Project) => void }) {
  // Default survivor: the more visible one, else the one with more semesters, else A.
  const initial: Side = useMemo(() => {
    const rank = (p: Project) => ["hidden", "restricted", "internal", "public"].indexOf(visOf(p));
    if (rank(a) !== rank(b)) return rank(a) > rank(b) ? "A" : "B";
    return terms(b).length > terms(a).length ? "B" : "A";
  }, [a, b]);
  const [survivor, setSurvivor] = useState<Side>(initial);
  const [picks, setPicks] = useState<Partial<Record<TextField, Side>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const groupId = useId();

  const other: Side = survivor === "A" ? "B" : "A";
  const proj = (s: Side) => (s === "A" ? a : b);
  const surv = proj(survivor);
  const gone = proj(other);

  // Which side's value is kept: the explicit pick, else the survivor's if it has
  // one, else the side that does.
  const pick = (f: TextField): Side =>
    picks[f] ?? (txt(surv[f]) ? survivor : txt(gone[f]) ? other : survivor);
  const shown = TEXT_FIELDS.filter(([f]) => txt(a[f]) || txt(b[f]));

  const allTerms = [...new Set([...terms(a), ...terms(b)])].sort((x, y) => semesterRank(x) - semesterRank(y));
  const shared = terms(a).filter((t) => terms(b).includes(t));
  const na = shots(surv).length, nb = shots(gone).length;
  const kept = Math.min(4, new Set([...shots(surv), ...shots(gone)]).size);

  const submit = async () => {
    setBusy(true);
    setError("");
    const val = (f: TextField) => (proj(pick(f))[f] as string | null | undefined) ?? null;
    // undefined (not "") for the NOT NULL text fields, so an unexpectedly empty pick
    // falls back to the populated side in mergeProjects rather than wiping it.
    const resolution = {
      title: val("title") ?? undefined,
      blurb: val("blurb") ?? undefined,
      blurbFromAbsorbed: pick("blurb") === other,
      partner: val("partner") ?? undefined,
      clientType: val("clientType") ?? undefined,
      repoUrl: val("repoUrl"),
      prodUrl: val("prodUrl"),
      driveUrl: val("driveUrl"),
      techNote: val("techNote"),
      visibility: visOf(surv),
      featured: !!surv.featured,
    };
    try {
      const res = await fetch("/api/projects/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ survivorId: surv.id, absorbedId: gone.id, resolution }),
      });
      if (!res.ok) {
        const { error: e } = await res.json().catch(() => ({ error: "" }));
        setError(`Not merged. ${e || "Try again."} Both projects are unchanged.`);
        setBusy(false);
        return;
      }
      onMerged(surv, gone);
    } catch {
      setError("Not merged: the connection failed. Both projects are unchanged.");
      setBusy(false);
    }
  };

  const survivorCard = (side: Side) => {
    const p = proj(side);
    const on = survivor === side;
    const n = terms(p).length;
    return (
      <label
        key={side}
        style={{
          display: "grid", gridTemplateColumns: "20px minmax(0,1fr)", gap: 10, padding: "14px 16px",
          border: `1px solid ${on ? "var(--ink)" : "var(--field)"}`, borderRadius: 8, cursor: busy ? "default" : "pointer",
        }}
      >
        <input
          type="radio"
          name={`${groupId}-surv`}
          checked={on}
          disabled={busy}
          onChange={() => { setSurvivor(side); setPicks({}); }}
          style={{ ...radio, marginTop: 3 }}
        />
        <span style={{ minWidth: 0 }}>
          <span style={{ display: "block", fontWeight: 600, overflowWrap: "anywhere" }}>{txt(p.title) || "Untitled project"}</span>
          <span style={{ fontSize: 13, color: "var(--ink-2)", display: "inline-flex", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
            {on ? "Survives" : "Will be deleted"} · {plural(n, "semester")} · <VisibilityLabel value={visOf(p)} />
          </span>
        </span>
      </label>
    );
  };

  return (
    <Frame title="Merge 2 projects" busy={busy} onClose={onClose}>
      <p style={{ margin: "0 0 20px", color: "var(--ink-2)" }}>
        Pick the project that survives. The other one is folded into it: its semesters, screenshots and wrap-ups move across.
        You can undo the merge from the survivor&rsquo;s History for 30 days, until the survivor is edited. Nobody is emailed.
      </p>
      <fieldset style={{ margin: "0 0 20px", padding: 0, border: 0, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 }}>
        <legend style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)" }}>Surviving project</legend>
        {survivorCard("A")}
        {survivorCard("B")}
      </fieldset>

      <div className="mp-table" style={{ background: "#fff", border: "1px solid var(--line)", borderRadius: 8, overflowX: "auto" }}>
        <style>{ROW_CSS}</style>
        <div className="mp-row" style={{ ...rowStyle, borderBottom: "1px solid var(--line)", font: "500 11px var(--mono)", letterSpacing: ".08em", textTransform: "uppercase", color: "var(--ink-3)" }}>
          <span className="mp-fieldhead">Field</span>
          <span style={{ overflowWrap: "anywhere" }}>{a.title}</span>
          <span style={{ overflowWrap: "anywhere" }}>{b.title}</span>
        </div>
        {shown.map(([f, label]) => {
          const va = txt(a[f]), vb = txt(b[f]);
          if (va === vb) {
            return (
              <div key={f} className="mp-row" style={rowStyle}>
                <span style={{ fontWeight: 500 }}>{label}</span>
                <span className="mp-both" style={clamp}><strong style={{ fontWeight: 600 }}>Same on both:</strong> {va}</span>
              </div>
            );
          }
          return (
            <div key={f} role="radiogroup" aria-label={label} className="mp-row" style={rowStyle}>
              <span style={{ fontWeight: 500 }}>{label}</span>
              {(["A", "B"] as Side[]).map((side) => {
                const v = side === "A" ? va : vb;
                const on = pick(f) === side;
                const valueId = `${groupId}-${f}-${side}`;
                return (
                  <label key={side} style={{ display: "flex", gap: 8, minWidth: 0, color: on ? "var(--ink)" : "var(--ink-3)", cursor: v && !busy ? "pointer" : "default" }}>
                    {/* Explicit name: a long value (Public summary) as the label's text
                        computed to an empty name in Chromium. The value is the description. */}
                    <input
                      type="radio"
                      name={`${groupId}-${f}`}
                      checked={on && !!v}
                      disabled={!v || busy}
                      onChange={() => setPicks((p) => ({ ...p, [f]: side }))}
                      aria-label={`${label} from ${side === "A" ? a.title : b.title}`}
                      aria-describedby={valueId}
                      style={radio}
                    />
                    <span id={valueId} style={{ minWidth: 0, ...clamp }}>
                      {!v ? "Empty" : (
                        <>
                          {on && <strong style={{ fontWeight: 600, color: "var(--ink)" }}>Kept. </strong>}
                          <span style={MONO_FIELDS.includes(f) ? { font: "400 12px var(--mono)" } : undefined}>{v}</span>
                        </>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
          );
        })}
        <div className="mp-row" style={rowStyle}>
          <span style={{ fontWeight: 500 }}>Semesters</span>
          <span className="mp-both">
            <strong style={{ fontWeight: 600 }}>Both kept:</strong> {allTerms.join(", ") || "none on either"}
            {shared.length > 0 &&
              ` (the two ${shared.join(", ")} cards are combined; where both have a value, the survivor's wins)`}
          </span>
        </div>
        <div className="mp-row" style={rowStyle}>
          <span style={{ fontWeight: 500 }}>Screenshots</span>
          <span className="mp-both">
            {na + nb === 0 ? "None on either" : (
              <>
                <strong style={{ fontWeight: 600 }}>Both kept:</strong> {na} + {nb}
                {na + nb > 4 ? `: the survivor's first, ${kept} kept (the limit)` : ` = ${kept}${kept === 4 ? " (the limit)" : ""}`}
              </>
            )}
          </span>
        </div>
        <div className="mp-row" style={{ ...rowStyle, borderBottom: 0 }}>
          <span style={{ fontWeight: 500 }}>Who can see it</span>
          <span className="mp-both" style={{ display: "inline-flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            <strong style={{ fontWeight: 600 }}>Stays</strong> <VisibilityLabel value={visOf(surv)} />
            <span style={{ color: "var(--ink-3)" }}>as on the surviving project</span>
          </span>
        </div>
      </div>

      <p style={{ margin: "16px 0 20px", padding: "10px 14px", background: "var(--line-soft)", borderRadius: 6 }}>
        &ldquo;{gone.title}&rdquo; is saved under Other names, so future tracker imports with the old name keep matching this project.
      </p>
      {error && <p role="alert" style={{ margin: "0 0 16px", color: "var(--red-ink)" }}>{error}</p>}
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" className="btn btn-danger" onClick={submit} disabled={busy}>
          {busy ? "Merging…" : "Merge"}
        </button>
        <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
        <span style={{ color: "var(--ink-3)", fontSize: 13 }}>Nobody is emailed.</span>
      </div>
    </Frame>
  );
}
