"use client";
// One semester card: collapsed it reads semester, course and discipline, PM and
// lead, state pill; open it has the fields three across, the contributors table
// (admin-only) and the imported Team ID (admin-only). A card that can't be saved
// is outlined red with a Required pill and says why.
import { useId, useState } from "react";
import Link from "next/link";
import { courseLabel, disciplineFromCourse } from "@/lib/data";
import type { Run } from "@/lib/types";
import { AdminOnly, FieldPill, StatePill } from "@/components/ui";
import { Chips, card, checkbox, col, Field, help, labelText, monoUrl, textBtn, xBtn } from "./bits";
import { urlOk, type ContribRow } from "./form";
import type { Lead, WrapUpView } from "./wrapups";

const ROLES: [keyof Run, string][] = [
  ["pm", "PM"],
  ["tpm", "TPM"],
  ["seniorAdvisor", "Senior advisor"],
  ["techAdvisor", "Tech advisor"],
  ["eir", "EIR or instructor"],
];

const head = {
  font: "500 11px var(--mono)", letterSpacing: ".08em", textTransform: "uppercase", color: "var(--ink-3)",
} as const;

export function SemesterCard({
  run, index, isLatest, problem, attempted, defaultOpen, terms, courseOptions, courseNames, leads, emails,
  wrapUp, contribs, disabled, onChange, onDelete, onContrib, onContribAdd, onContribDelete,
}: {
  run: Run;
  index: number;
  isLatest: boolean;
  problem?: string;
  attempted: boolean;
  defaultOpen: boolean;
  terms: string[];
  courseOptions: string[];
  courseNames?: Record<string, string>;
  leads: Lead[];
  emails: Record<string, string>;
  wrapUp: WrapUpView | null;
  /** This semester's contributors, with their index in the page's full list. */
  contribs: { row: ContribRow; at: number }[];
  disabled: boolean;
  onChange: (patch: Partial<Run>) => void;
  onDelete: () => void;
  onContrib: (at: number, patch: Partial<ContribRow>) => void;
  onContribAdd: () => void;
  onContribDelete: (at: number) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  const shown = open || !!problem;
  const id = (k: string) => `run-${index}-${k}`;
  const known = disciplineFromCourse(run.course);
  const discipline = known || run.discipline;
  const courseLine = run.course.trim()
    ? `${run.course.trim()}${discipline ? ` · ${discipline}${known ? " (from the course)" : ""}` : ""}`
    : "";
  const leadOptions = [...new Set([...leads.map((l) => l.name), ...(run.sparkProgramLead ? [run.sparkProgramLead] : [])])];
  const reviewHref = wrapUp?.row.token ? `/admin/closeout/${encodeURIComponent(wrapUp.row.token)}` : null;

  const url = (k: "pdUrl" | "presentationUrl" | "reportUrl", label: string, extra?: React.ReactNode, anchor?: string) => {
    const v = String(run[k] ?? "");
    const bad = !urlOk(v);
    const missingReport = k === "reportUrl" && isLatest && !v.trim();
    return (
      <Field id={id(k)} anchor={anchor} label={label}
        extra={<>{extra}{missingReport && <span style={missingChip}>Missing</span>}</>}
        error={bad ? "Must start with http:// or https://." : undefined}>
        <input id={id(k)} className="fld" value={v} disabled={disabled} placeholder="Paste a link"
          aria-invalid={bad ? "true" : undefined}
          style={{ ...monoUrl, ...(missingReport ? { borderColor: "var(--amber-ink)" } : {}) }}
          onChange={(e) => onChange({ [k]: e.target.value || null } as Partial<Run>)} />
      </Field>
    );
  };

  return (
    <div style={{ ...card, ...(problem ? { borderColor: "var(--danger)" } : {}) }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 20px", borderBottom: shown ? "1px solid var(--line)" : 0, flexWrap: "wrap" }}>
        <button type="button" aria-expanded={shown} aria-controls={bodyId} onClick={() => setOpen((o) => !o)} disabled={!!problem}
          style={{ ...textBtn, color: "var(--ink)", display: "flex", gap: 12, alignItems: "baseline", flexWrap: "wrap", textAlign: "left", flex: "1 1 0", minWidth: 0 }}>
          <span style={{ font: "600 18px var(--display)" }}>{run.term.trim() || "New semester"}</span>
          {courseLine && <span style={{ font: "400 12px var(--mono)", color: "var(--ink-2)", textTransform: "uppercase" }}>{courseLine}</span>}
          {!shown && (
            <span style={{ font: "400 14px var(--body)", color: "var(--ink-2)" }}>
              {[run.pm && `PM ${run.pm}`, run.sparkProgramLead && `Lead ${run.sparkProgramLead}`, `${contribs.length} contributor${contribs.length === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}
            </span>
          )}
        </button>
        {problem ? (
          <FieldPill kind="required" />
        ) : wrapUp ? (
          reviewHref ? (
            <Link href={reviewHref} style={{ textDecoration: "none" }} aria-label={`${run.term} wrap-up: ${wrapUp.state.label}`}>
              <StatePill state={wrapUp.state} withTags />
            </Link>
          ) : (
            <StatePill state={wrapUp.state} withTags />
          )
        ) : null}
        {!disabled && (
          <button type="button" style={{ ...textBtn, color: "var(--danger)" }} onClick={onDelete}
            aria-label={`Delete semester ${run.term || index + 1}`}>
            Delete semester
          </button>
        )}
      </div>

      {shown && (
        <div id={bodyId}>
          <div className="pp-g3" style={{ padding: "16px 20px" }}>
            <Field id={id("term")} label="Semester">
              <select id={id("term")} className="fld" value={run.term} disabled={disabled}
                aria-invalid={problem && !run.term.trim() ? "true" : undefined}
                aria-describedby={problem ? id("err") : undefined}
                onChange={(e) => onChange({ term: e.target.value })}>
                <option value="">Choose…</option>
                {run.term && !terms.includes(run.term) && <option value={run.term}>{run.term}</option>}
                {terms.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </Field>
            <Field id={id("course")} label="Course" hint={run.course.trim() && !known ? "Not a known course: set the discipline." : undefined}>
              <input id={id("course")} className="fld" list={`${bodyId}-courses`} value={run.course} disabled={disabled}
                placeholder="e.g. DS519" aria-invalid={problem && run.term.trim() && !run.course.trim() ? "true" : undefined}
                onChange={(e) => {
                  const course = e.target.value;
                  onChange({ course, discipline: disciplineFromCourse(course) || run.discipline });
                }} />
              <datalist id={`${bodyId}-courses`}>
                {courseOptions.map((c) => <option key={c} value={c}>{courseLabel(c, courseNames)}</option>)}
              </datalist>
            </Field>
            {url("pdUrl", "Project brief (PD)", <AdminOnly iconOnly />)}
            {url("presentationUrl", "Final presentation", <span style={{ fontWeight: 400, color: "var(--ink-3)" }}>public</span>)}
            {url("reportUrl", "Final report", <span style={{ fontWeight: 400, color: "var(--ink-3)" }}>public</span>, isLatest ? "field-report" : undefined)}
            {run.course.trim() && !known ? (
              <Field id={id("discipline")} label="Discipline">
                <input id={id("discipline")} className="fld" value={run.discipline} disabled={disabled}
                  placeholder="e.g. Data Visualization" onChange={(e) => onChange({ discipline: e.target.value })} />
              </Field>
            ) : <div />}

            <Field id={id("lead")} label="Program lead" extra={<AdminOnly iconOnly />}>
              <select id={id("lead")} className="fld" value={run.sparkProgramLead ?? ""} disabled={disabled}
                onChange={(e) => onChange({ sparkProgramLead: e.target.value || null })}>
                <option value="">None</option>
                {leadOptions.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </Field>
            {ROLES.map(([k, label]) => {
              const v = String(run[k] ?? "");
              const email = v ? emails[v] : undefined;
              return (
                <Field key={k} id={id(k)} label={label} extra={<AdminOnly iconOnly />}
                  hint={email ? <a href={`mailto:${email}`} className="link" style={{ fontWeight: 400 }}>{email}</a> : undefined}>
                  <input id={id(k)} className="fld" value={v} disabled={disabled} placeholder="None"
                    onChange={(e) => onChange({ [k]: e.target.value || null } as Partial<Run>)} />
                  {k === "eir" && (
                    <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
                      <input type="checkbox" style={checkbox} checked={!!run.eirIsInstructor} disabled={disabled}
                        onChange={(e) => onChange({ eirIsInstructor: e.target.checked })} />
                      This person is the class instructor
                    </label>
                  )}
                </Field>
              );
            })}
            <Field label="Class instructors" extra={<AdminOnly iconOnly />} span>
              <Chips label="Class instructors" values={run.classInstructors ?? []} disabled={disabled}
                onChange={(v) => onChange({ classInstructors: v })} />
            </Field>
          </div>

          <div id={isLatest ? "field-team" : undefined} style={{ padding: "16px 20px", borderTop: "1px solid var(--line-soft)" }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
              <span style={{ fontWeight: 500 }}>Contributors</span>
              <AdminOnly />
            </div>
            {contribs.length > 0 ? (
              <div className="pp-people">
                <span className="pp-colhead" style={head}>First name</span>
                <span className="pp-colhead" style={head}>Last name</span>
                <span className="pp-colhead" style={head}>GitHub</span>
                <span className="pp-colhead" style={head}>BU email</span>
                <span className="pp-colhead" />
                {contribs.map(({ row, at }, n) => (
                  <ContribInputs key={at} n={n + 1} row={row} disabled={disabled}
                    onChange={(p) => onContrib(at, p)} onDelete={() => onContribDelete(at)} />
                ))}
              </div>
            ) : (
              <p style={{ margin: 0, color: "var(--ink-3)" }}>No contributors for this semester yet.</p>
            )}
            {!disabled && (
              <>
                <button type="button" style={{ ...textBtn, marginTop: 8 }} disabled={!run.term.trim()} onClick={onContribAdd}>
                  + Add a contributor
                </button>
                {!run.term.trim() && <span style={{ ...help, marginLeft: 10 }}>Choose the semester first.</span>}
              </>
            )}
            <div style={{ marginTop: 14, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", color: "var(--ink-2)" }}>
              <span style={{ fontWeight: 500, color: "var(--ink)" }}>Imported from the tracker</span>
              <AdminOnly />
            </div>
            <div className="pp-g3" style={{ marginTop: 8, alignItems: "start" }}>
              <Field id={id("team")} label="Team ID">
                <input id={id("team")} className="fld" value={run.teamId ?? ""} disabled={disabled} placeholder="e.g. FA26-DS519-07"
                  style={monoUrl} onChange={(e) => onChange({ teamId: e.target.value || null })} />
              </Field>
              <div className="pp-span" style={{ ...col, gridColumn: "span 2" }}>
                <span style={labelText}>Students on the tracker</span>
                <span style={{ color: "var(--ink-2)" }}>
                  {run.students?.length ? run.students.join(", ") : "None recorded for this semester."}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {problem && (
        <p id={id("err")} role="alert" style={{ margin: 0, padding: "12px 20px", background: "var(--red-fill)", color: "var(--red-ink)", borderRadius: "0 0 8px 8px" }}>
          {problem}{attempted ? " The page was not saved." : ""}
        </p>
      )}
    </div>
  );
}

const missingChip: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", minHeight: 22, padding: "0 8px", borderRadius: 4,
  background: "var(--amber-fill)", color: "var(--amber-ink)", font: "500 12px var(--body)",
};

/** One contributor row's cells (the parent grid lays them out). */
export function ContribInputs({ n, row, disabled, onChange, onDelete }: {
  n: number; row: ContribRow; disabled: boolean; onChange: (p: Partial<ContribRow>) => void; onDelete: () => void;
}) {
  const name = [row.firstName, row.lastName].filter(Boolean).join(" ") || `contributor ${n}`;
  return (
    <>
      <input className="fld" aria-label={`Contributor ${n} first name`} placeholder="First name" value={row.firstName} disabled={disabled}
        onChange={(e) => onChange({ firstName: e.target.value })} />
      <input className="fld" aria-label={`Contributor ${n} last name`} placeholder="Last name" value={row.lastName} disabled={disabled}
        onChange={(e) => onChange({ lastName: e.target.value })} />
      <input className="fld" aria-label={`Contributor ${n} GitHub`} placeholder="GitHub" value={row.githubUsername} disabled={disabled}
        style={monoUrl} onChange={(e) => onChange({ githubUsername: e.target.value })} />
      <input className="fld" type="email" aria-label={`Contributor ${n} BU email`} placeholder="BU email" value={row.email} disabled={disabled}
        onChange={(e) => onChange({ email: e.target.value })} />
      <button type="button" style={xBtn} disabled={disabled} aria-label={`Delete ${name}`} onClick={onDelete}>×</button>
    </>
  );
}

