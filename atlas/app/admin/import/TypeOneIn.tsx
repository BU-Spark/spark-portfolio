"use client";
// Source 3: type one in. Five fields make a Draft project with one semester
// (POST /api/projects); everything else is filled in on the project page, which
// the result links to. Step 2 shows what will be created and warns when a project
// with the same name already exists.
import Link from "next/link";
import type { Dispatch, SetStateAction } from "react";
import type { Project } from "@/lib/types";
import { disciplineFromCourse } from "@/lib/data";
import { matchKey } from "@/lib/gdocs";
import { FieldPill, VisibilityLabel, monoLabel } from "@/components/ui";
import { card, help, tableHead } from "./bits";

export interface TypedState { title: string; partner: string; term: string; course: string; pdUrl: string }
export const typedEmpty = (term: string): TypedState => ({ title: "", partner: "", term, course: "", pdUrl: "" });

const badUrl = (u: string) => !!u.trim() && !/^https?:\/\//i.test(u.trim());
export function typedMissing(t: TypedState): string[] {
  return [
    !t.title.trim() && "a title", !t.term && "a semester", !t.course.trim() && "a course",
    badUrl(t.pdUrl) && "a brief link that starts with https://",
  ].filter(Boolean) as string[];
}
export const typedTouched = (t: TypedState) => !!(t.title.trim() || t.partner.trim() || t.course.trim() || t.pdUrl.trim());
/** "a, b and c" */
export const andList = (xs: string[]) => xs.join(", ").replace(/, ([^,]*)$/, " and $1");

/** Creates the project as Draft. Returns its id; throws with the server's words. */
export async function createTyped(t: TypedState): Promise<string> {
  let res: Response;
  try {
    res = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: t.title.trim(),
        partner: t.partner.trim(),
        // Draft: nobody but admins sees it until someone chooses otherwise.
        visibility: "hidden",
        published: false,
        runs: [{
          term: t.term, course: t.course.trim(), discipline: disciplineFromCourse(t.course) || "",
          pdUrl: t.pdUrl.trim() || null,
        }],
      }),
    });
  } catch {
    throw new Error("Couldn't reach Atlas. Check your connection and try again.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.id) throw new Error(data?.error || `The server said ${res.status}.`);
  return data.id as string;
}

export function TypedPick({
  t, set, terms, courses, disabled,
}: { t: TypedState; set: Dispatch<SetStateAction<TypedState>>; terms: string[]; courses: string[]; disabled: boolean }) {
  const field = (k: keyof TypedState) => ({
    value: t[k],
    disabled,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => set((p) => ({ ...p, [k]: e.target.value })),
  });
  const termOptions = t.term && !terms.includes(t.term) ? [t.term, ...terms] : terms;
  const lab = { fontWeight: 500 } as const;
  const col = { display: "flex", flexDirection: "column", gap: 6, minWidth: 0 } as const;
  const discipline = t.course.trim() ? disciplineFromCourse(t.course) : "";
  return (
    <form onSubmit={(e) => e.preventDefault()} style={{
      ...card, marginTop: 12, padding: "16px 20px", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12,
    }}>
      <div style={col}><label htmlFor="ty-title" style={lab}>Title</label><input id="ty-title" className="fld" {...field("title")} /></div>
      <div style={col}><label htmlFor="ty-client" style={lab}>Client organisation</label><input id="ty-client" className="fld" {...field("partner")} /></div>
      <div style={col}>
        <label htmlFor="ty-term" style={lab}>Semester</label>
        <select id="ty-term" className="fld" {...field("term")}>
          <option value="">Choose…</option>
          {termOptions.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
      </div>
      <div style={col}>
        <label htmlFor="ty-course" style={lab}>Course</label>
        <input id="ty-course" className="fld" list="ty-courses" placeholder="DS 519" {...field("course")} />
        <datalist id="ty-courses">{courses.map((c) => <option key={c} value={c} />)}</datalist>
        {t.course.trim() && <span style={help}>Discipline: {discipline || "not known for this course"}</span>}
      </div>
      <div style={col}>
        <label htmlFor="ty-pd" style={lab}>Project brief (PD) link</label>
        <input id="ty-pd" className="fld" type="url" aria-invalid={badUrl(t.pdUrl) || undefined} {...field("pdUrl")} />
        {badUrl(t.pdUrl) && <span style={{ ...help, color: "var(--red-ink)" }}>Starts with https://. It won&apos;t be saved otherwise.</span>}
      </div>
    </form>
  );
}

export function TypedPreview({ t, projects }: { t: TypedState; projects: Project[] }) {
  if (!typedTouched(t)) return <p style={{ margin: 0, color: "var(--ink-3)" }}>Fill in step 1 first.</p>;
  const key = matchKey(t.title);
  const same = key ? projects.filter((p) => [p.title, ...(p.aliases ?? [])].some((n) => matchKey(n) === key)) : [];
  const missing = typedMissing(t);
  const title = t.partner.trim() ? `${t.partner.trim()}: ${t.title.trim()}` : t.title.trim() || "Untitled";
  const grid = "90px minmax(0,1.3fr) 130px minmax(0,1fr) minmax(0,1fr)";
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div role="table" aria-label="What will be created" style={{ ...card, overflowX: "auto" }}>
        <div role="row" style={{ ...tableHead, display: "grid", gridTemplateColumns: grid, gap: 12, minWidth: 640 }}>
          {["Change", "Project", "Field", "Now", "Will be"].map((h) => <span key={h} role="columnheader">{h}</span>)}
        </div>
        <div role="row" style={{ display: "grid", gridTemplateColumns: grid, gap: 12, minWidth: 640, padding: "8px 16px", alignItems: "center" }}>
          <span role="cell"><span style={{ ...monoLabel, fontSize: 10, background: "var(--line-soft)", color: "var(--ink-2)", padding: "2px 6px", borderRadius: 3 }}>Create</span></span>
          <strong role="cell" style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{title}</strong>
          <span role="cell">All fields</span>
          <span role="cell" style={{ color: "var(--ink-3)" }}>New</span>
          <span role="cell" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            {[t.term, t.course.trim()].filter(Boolean).join(" · ") || "No semester yet"} <VisibilityLabel value="hidden" />
          </span>
        </div>
      </div>
      {missing.length > 0 && (
        <p style={{ margin: 0, display: "flex", gap: 8, alignItems: "center", color: "var(--red-ink)" }}>
          <FieldPill kind="required" /> Add {andList(missing)} in step 1.
        </p>
      )}
      {!t.partner.trim() && (
        <p style={{ margin: 0, display: "flex", gap: 8, alignItems: "center", color: "var(--amber-ink)" }}>
          <FieldPill kind="heads-up" /> Without a client organisation it can&apos;t leave Draft. You can add it later.
        </p>
      )}
      {same.length > 0 && (
        <div style={{ padding: "10px 14px", borderRadius: 6, background: "var(--amber-fill)", color: "var(--amber-ink)" }}>
          <strong style={{ fontWeight: 600 }}>A project with this name already exists:</strong>{" "}
          {same.slice(0, 3).map((p, i) => (
            <span key={p.id}>{i ? ", " : ""}<Link href={`/admin/projects/${p.id}`} className="link" target="_blank">{p.title}</Link></span>
          ))}
          . If it is the same project, add the semester there instead.
        </div>
      )}
      <p style={{ ...help, margin: 0 }}>
        Public summary, team, links and screenshots are filled in on the project page once it is added.
      </p>
    </div>
  );
}
