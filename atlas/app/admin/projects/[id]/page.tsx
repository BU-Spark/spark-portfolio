// Admin — the ONE per-project page (/admin/edit/[id] redirects here). This
// server half renders the read-only Overview — a preview of the SAVED project in
// the public page's visual style (gallery, client block, runs, tech, links) plus
// an at-a-glance panel and a "to publish, add" checklist — and hands it to the
// client ProjectEditor, which renders the sticky section nav and the editable
// sections (details, links, internal, media, semesters & team, publishing).
// The /admin/* path is middleware-auth-gated and the admin layout resolves the
// actor, so this renders admin-only data without any extra auth.
import Link from "next/link";
import { notFound } from "next/navigation";
import { getProjectAdmin } from "@/lib/db";
import { actor } from "@/lib/actor";
import { isAdminActor } from "@/lib/authz";
import ProjectEditor from "./ProjectEditor";
import { courseLabel } from "@/lib/data";
import { disciplineColor } from "@/lib/colors";
import ProjectGallery from "@/components/ProjectGallery";
import KnownAliases from "@/components/KnownAliases";
import {
  primaryDiscipline,
  projectDisciplines,
  projectTerms,
  runsByRecency,
  termRank,
} from "@/lib/project";
import { cleanBlurb } from "@/lib/gdocs";
import { deliverableRuns } from "@/lib/runs";
import SemesterDeliverables from "@/components/SemesterDeliverables";

const muted = (v?: string | null) => (v && v.trim() ? v.trim() : null);

export const dynamic = "force-dynamic";

export default async function AdminProjectDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // Gate HERE, before any read. The admin layout's redirect is not a data boundary:
  // Next renders layout and page concurrently, so a signed-in non-admin (any @bu.edu
  // PM can sign in for /closeout) could otherwise receive this page's RSC payload.
  if (!isAdminActor(await actor())) notFound();
  const project = await getProjectAdmin(id);
  if (!project) notFound();

  const color = disciplineColor(primaryDiscipline(project));

  // Dedupe runs (same logic as the public ProjectView).
  const seen = new Set<string>();
  const runs = runsByRecency(project).filter((r) => {
    const key = [r.term, r.course, r.discipline]
      .map((v) => v.trim().toLowerCase())
      .join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const timelineTerms = projectTerms(project).sort(
    (a, b) => termRank(b) - termRank(a),
  );

  const isDraft = project.published === false;
  const latestTerm = timelineTerms[0] ?? runs[0]?.term ?? null;

  // "To publish, add…" checklist — what's still missing for a public-ready page.
  // Each item links to the section of this page that fixes it.
  const missing: [string, string][] = [];
  if (!project.images || project.images.length === 0) missing.push(["Cover & gallery images", "media"]);
  if (!muted(project.repoUrl)) missing.push(["GitHub repo link", "links"]);
  if (!muted(cleanBlurb(project.blurb))) missing.push(["Description", "details"]);
  if (runs.length === 0) missing.push(["Course / semester run", "semesters"]);

  const overview = (
      <section id="overview" style={{ scrollMarginTop: 104, marginBottom: 28 }}>
        <Link
          href="/admin/projects"
          className="back"
          style={{
            fontFamily: "var(--mono)",
            fontSize: 12,
            color: "var(--ink-3)",
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            marginBottom: 16,
          }}
        >
          ← All projects
        </Link>

        {/* Draft banner — shown only when hidden from the public gallery */}
        {isDraft && (
          <div className="banner amber">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#e0a93c"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ flexShrink: 0 }}
            >
              <circle cx="12" cy="12" r="10" />
              <path d="M12 8v4M12 16h.01" />
            </svg>
            <div>
              <span className="bt">Draft — hidden from the public gallery.</span>{" "}
              <span className="bs">Publish from the <a href="#publishing" className="tlink">Publishing</a> section below to make it live.</span>
            </div>
          </div>
        )}

        <div
          className="layout"
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 320px",
            gap: 20,
            alignItems: "start",
          }}
        >
          {/* ───────────── MAIN COLUMN ───────────── */}
          <div style={{ minWidth: 0 }}>
            {/* Image gallery — the SAME component the public page uses, so the
                preview cannot drift from what a visitor sees, and so the
                empty-slot fix only had to happen once. Renders a tile per real
                image rather than padding to four: three striped placeholders
                beside one screenshot reads as broken images, not as "no more
                images". URLs are already resolved /api/img paths here. */}
            <div style={{ marginBottom: 4 }}>
              <ProjectGallery
                title={project.title}
                images={project.images}
                color={color}
                discipline={primaryDiscipline(project)}
                seed={project.id.length}
              />
            </div>

            {/* Discipline eyebrow */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontFamily: "var(--mono)",
                fontSize: 11.5,
                color: "var(--ink-3)",
                textTransform: "uppercase",
                letterSpacing: "0.1em",
                margin: "18px 0 0",
              }}
            >
              <span style={{ width: 9, height: 9, borderRadius: "50%", background: color, display: "inline-block" }} />
              {projectDisciplines(project).join(" · ")}
            </div>

            <h1
              style={{
                fontFamily: "var(--display)",
                fontSize: 30,
                lineHeight: 1.1,
                letterSpacing: "-0.02em",
                margin: "10px 0 14px",
                color: "var(--ink)",
              }}
            >
              {project.title}
            </h1>
            <KnownAliases aliases={project.aliases} />

            {/* Status badges */}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 20 }}>
              {isDraft ? (
                <span className="badge b-amber">Draft (hidden)</span>
              ) : (
                <span className="badge b-grn">Published</span>
              )}
              {project.featured && <span className="badge b-teal">Featured</span>}
              {project.custom && <span className="badge b-teal">Admin-added</span>}
            </div>

            {/* Client block */}
            {project.partner && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 14,
                  padding: "16px 18px",
                  borderRadius: 13,
                  marginBottom: 22,
                  background: "color-mix(in oklab, var(--teal) 6%, #fafbfa)",
                  border: "1px solid color-mix(in oklab, var(--teal) 16%, #eee)",
                }}
              >
                <div
                  style={{
                    width: 46,
                    height: 46,
                    flexShrink: 0,
                    borderRadius: 11,
                    background: "#fff",
                    border: "1px solid var(--line)",
                    display: "grid",
                    placeItems: "center",
                    fontFamily: "var(--display)",
                    fontWeight: 700,
                    fontSize: 16,
                    color: "var(--teal-deep)",
                  }}
                >
                  {project.partner
                    .replace(/^(The )/, "")
                    .trim()
                    .split(/[\s—-]+/)
                    .slice(0, 2)
                    .map((w) => (w ? w[0] : ""))
                    .join("")}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div className="eyebrow" style={{ fontSize: 10 }}>Client</div>
                  <div
                    style={{
                      fontFamily: "var(--display)",
                      fontWeight: 600,
                      fontSize: 17,
                      color: "var(--ink)",
                      lineHeight: 1.2,
                      marginTop: 2,
                    }}
                  >
                    {project.partner}
                  </div>
                </div>
                {project.clientType && (
                  <span
                    style={{
                      marginLeft: "auto",
                      flexShrink: 0,
                      fontFamily: "var(--mono)",
                      fontSize: 11,
                      letterSpacing: "0.04em",
                      textTransform: "uppercase",
                      color: "var(--teal-deep)",
                      border: "1px solid color-mix(in oklab, var(--teal) 32%, #fff)",
                      borderRadius: 999,
                      padding: "4px 12px",
                    }}
                  >
                    {project.clientType}
                  </span>
                )}
              </div>
            )}

            <p
              style={{
                fontSize: 16,
                lineHeight: 1.6,
                color: "var(--ink-2)",
                margin: "0 0 24px",
                whiteSpace: "pre-line",
              }}
            >
              {cleanBlurb(project.blurb)}
            </p>

            {/* Where it ran */}
            <div style={{ borderTop: "1px solid var(--line)", paddingTop: 20, marginTop: 22 }}>
              <div className="eyebrow">{runs.length > 1 ? "Where it ran" : "Course"}</div>

              {timelineTerms.length > 1 && (
                <div style={{ display: "flex", alignItems: "center", margin: "16px 0 4px" }}>
                  {timelineTerms.map((term, i) => (
                    <div key={term} style={{ display: "contents" }}>
                      {i > 0 && (
                        <div
                          style={{
                            flex: 1,
                            minWidth: 24,
                            height: 2,
                            borderRadius: 2,
                            background: "color-mix(in oklab, var(--teal) 28%, #e4e4e4)",
                            margin: "0 -1px",
                          }}
                        />
                      )}
                      <div
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          padding: "5px 11px",
                          borderRadius: 7,
                          background: "color-mix(in oklab, var(--teal) 9%, #fff)",
                          border: "1.5px solid color-mix(in oklab, var(--teal) 26%, #ddd)",
                          whiteSpace: "nowrap",
                          flexShrink: 0,
                        }}
                      >
                        <span
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: "50%",
                            background: "var(--teal)",
                            flexShrink: 0,
                          }}
                        />
                        <span
                          style={{
                            fontFamily: "var(--body)",
                            fontSize: 12.5,
                            fontWeight: 550,
                            color: "var(--ink)",
                            letterSpacing: "0.01em",
                          }}
                        >
                          {term}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 0,
                  marginTop: timelineTerms.length > 1 ? 0 : 10,
                }}
              >
                {runs.map((r, i) => (
                  <div
                    key={`${r.term}-${r.course}-${i}`}
                    // Grid, not wrapping flex: a long course name wraps inside its own
                    // column instead of dropping onto a line under the term.
                    style={{ display: "grid", gridTemplateColumns: "92px minmax(0, 1fr) auto", alignItems: "baseline", columnGap: 12, padding: "5px 0" }}
                  >
                    <span style={{ fontFamily: "var(--mono)", fontSize: 12, color: "var(--ink)" }}>
                      {r.term}
                    </span>
                    <span style={{ fontSize: 14.5, color: "var(--ink-2)" }}>{courseLabel(r.course)}</span>
                    <span
                      style={{
                        fontFamily: "var(--mono)",
                        fontSize: 10.5,
                        textTransform: "uppercase",
                        color: disciplineColor(r.discipline),
                      }}
                    >
                      {r.discipline}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Tech stack */}
            {project.tech && project.tech.length > 0 && (
              <div style={{ borderTop: "1px solid var(--line)", paddingTop: 20, marginTop: 22 }}>
                <div className="eyebrow">Tech stack</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
                  {project.tech.map((tch) => (
                    <span
                      key={tch}
                      style={{
                        fontFamily: "var(--mono)",
                        fontSize: 12.5,
                        color: "var(--ink-2)",
                        border: "1px solid var(--field)",
                        borderRadius: 7,
                        padding: "5px 11px",
                        background: "var(--bg2)",
                      }}
                    >
                      {tch}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Per-semester final presentation / report (public data). */}
            {deliverableRuns(project.runs).length > 0 && (
              <div style={{ borderTop: "1px solid var(--line)", paddingTop: 20, marginTop: 22 }}>
                <div className="eyebrow">Final presentations &amp; reports</div>
                <SemesterDeliverables
                  runs={project.runs}
                  palette={{ ink: "var(--ink)", muted: "var(--ink-2)", line: "var(--line)", bg: "var(--bg2)" }}
                />
              </div>
            )}

            {/* Public links */}
            {(project.repoUrl || project.prodUrl) && (
              <div style={{ borderTop: "1px solid var(--line)", paddingTop: 20, marginTop: 22 }}>
                <div className="eyebrow">Public links</div>
                <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 8 }}>
                  {project.repoUrl && (
                    <a
                      href={project.repoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-dark"
                      style={{ fontSize: 13.5, padding: "10px 18px" }}
                    >
                      View project →
                    </a>
                  )}
                  {project.prodUrl && (
                    <a
                      href={project.prodUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-ghost"
                      style={{ fontSize: 13.5, padding: "10px 18px" }}
                    >
                      View live →
                    </a>
                  )}
                </div>
              </div>
            )}

          </div>

          {/* ───────────── SIDE PANEL ───────────── */}
          <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <div className="card card-pad">
              <div className="eyebrow" style={{ marginBottom: 14 }}>At a glance</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <GlanceRow
                  k="Status"
                  v={
                    isDraft ? (
                      <span className="badge b-amber">Draft</span>
                    ) : (
                      <span className="badge b-grn">Published</span>
                    )
                  }
                />
                <GlanceRow k="Discipline" v={projectDisciplines(project).join(" · ") || "—"} />
                {latestTerm && <GlanceRow k="Term" v={latestTerm} />}
                {project.partner && (
                  <GlanceRow
                    k="Client"
                    v={project.partner + (project.clientType ? ` · ${project.clientType}` : "")}
                  />
                )}
              </div>
            </div>

            {isDraft && missing.length > 0 && (
              <div
                className="card card-pad"
                style={{ background: "var(--amber-bg)", borderColor: "var(--amber-line)" }}
              >
                <div className="eyebrow" style={{ marginBottom: 8, color: "var(--amber)" }}>
                  To publish, add
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 13.5, color: "#7a5a14" }}>
                  {missing.map(([m, anchor]) => (
                    <a key={m} href={`#${anchor}`} style={{ color: "inherit" }}>○ {m}</a>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>
  );

  return <ProjectEditor id={project.id} overview={overview} />;
}

function GlanceRow({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
      <span
        style={{
          fontFamily: "var(--mono)",
          fontSize: 10,
          letterSpacing: "0.1em",
          textTransform: "uppercase",
          color: "var(--ink-4)",
        }}
      >
        {k}
      </span>
      <span style={{ fontSize: 14, color: "var(--ink)" }}>{v}</span>
    </div>
  );
}
