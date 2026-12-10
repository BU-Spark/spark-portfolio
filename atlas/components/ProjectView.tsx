// The public project page (design: public-project.html, public-project-phone.html).
// Rendered by app/projects/[slug]/page.tsx, which loads the project through the
// PUBLIC projection (rowToProject without includePrivate) and passes it in, so
// students, Team IDs, contacts and staff roles are never in `project` to begin with.
// Server component; the client bits are ProjectGallery (lightbox), GalleryBackLink
// (restores the visitor's saved gallery filters), PublicHeader and the `suggest` slot.
import type { ReactNode } from "react";
import { GalleryBackLink } from "@/lib/shared";
import ProjectGallery from "@/components/ProjectGallery";
import SemesterDeliverables from "@/components/SemesterDeliverables";
import PublicHeader from "@/components/PublicHeader";
import { Tag } from "@/components/ui";
import { disciplineColor } from "@/lib/colors";
import { primaryDiscipline } from "@/lib/project";
import { cleanBlurb } from "@/lib/gdocs";
import { httpUrl, deliverableRuns } from "@/lib/runs";
import { displayUrl, publicMetaLine } from "@/lib/public-project";
import type { Project } from "@/lib/types";

const chip: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  padding: "3px 9px",
  border: "1px solid var(--field)",
  borderRadius: 4,
  background: "#fff",
  font: "400 12px var(--mono)",
  color: "var(--ink)",
};

export default function ProjectView({
  project,
  viewerEmail = null,
  suggest = null,
  courseNames,
}: {
  project: Project;
  /** Signed-in BU viewer, or null. Decides the header and the "Not public yet" line. */
  viewerEmail?: string | null;
  /** "Suggest a correction", mounted only for signed-in viewers by the page. */
  suggest?: ReactNode;
  /** GallerySettings.courseNames, so program names match the gallery. */
  courseNames?: Record<string, string>;
}) {
  const discipline = primaryDiscipline(project);
  const color = disciplineColor(discipline);
  // A repo link shows only when there's an http(s) URL and the code isn't private.
  // Otherwise (private, or no repo at all) it reads "Code available on request".
  const repoUrl = project.codePrivate ? null : httpUrl(project.repoUrl);
  const prodUrl = httpUrl(project.prodUrl);
  const clientUrl = httpUrl(project.clientUrl);
  const summary = cleanBlurb(project.blurb ?? "").trim();
  const meta = publicMetaLine(project);
  const crumb = project.topics?.[0] || discipline;
  const signInHref = `/login?callbackUrl=${encodeURIComponent(`/projects/${project.id}`)}`;
  const hasDeliverables = deliverableRuns(project.runs).length > 0;

  return (
    <div className="atlas">
      <style>{CSS}</style>
      <PublicHeader viewerEmail={viewerEmail} signInHref={signInHref} />

      <main className="pp-main">
        <nav aria-label="Breadcrumb" className="pp-wide" style={{ fontSize: 13, color: "var(--ink-3)", gap: 8 }}>
          <GalleryBackLink style={{ color: "var(--teal-deep)", fontWeight: 500 }}>Project gallery</GalleryBackLink>
          <span aria-hidden="true">/</span>
          <span>{crumb}</span>
        </nav>
        <div className="pp-narrow">
          <GalleryBackLink style={{ display: "flex", alignItems: "center", minHeight: 44, color: "var(--teal-deep)", fontWeight: 500 }}>
            ← Project gallery
          </GalleryBackLink>
        </div>

        <div className="pp-grid">
          <div className="pp-left">
            <div>
              {project.visibility === "internal" && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 10 }}>
                  <Tag tone="amber">Not public yet</Tag>
                  <span style={{ fontSize: 13, color: "var(--ink-3)" }}>
                    You can see this because you are signed in with BU.
                  </span>
                </div>
              )}
              <h1 className="pp-title">{project.title}</h1>
              {meta && <div className="pp-meta">{meta}</div>}
            </div>

            {summary && <p className="pp-summary">{summary}</p>}

            <div className="pp-shots">
              <ProjectGallery
                title={project.title}
                images={project.images}
                color={color}
                discipline={discipline}
                seed={project.id.length}
              />
            </div>

            <div>
              {hasDeliverables && (
                <>
                  <h2 className="pp-h2">By semester</h2>
                  <SemesterDeliverables runs={project.runs} courseNames={courseNames} />
                </>
              )}
              {!!project.aliases?.length && (
                <p style={{ margin: "20px 0 0", color: "var(--ink-3)", fontSize: 13 }}>
                  Other names: {project.aliases.join(", ")}
                </p>
              )}
            </div>
          </div>

          <aside className="pp-aside">
            {project.partner?.trim() && (
              <section>
                <div className="eyebrow" style={{ marginBottom: 6 }}>Client organisation</div>
                <div className="pp-client">{project.partner}</div>
                {clientUrl && (
                  <a className="link pp-tap" href={clientUrl} target="_blank" rel="noopener noreferrer">
                    {displayUrl(clientUrl)} ↗
                  </a>
                )}
                {project.clientDesc?.trim() && (
                  <details open style={{ marginTop: 8 }}>
                    <summary className="pp-tap" style={{ cursor: "pointer", fontWeight: 500 }}>About the client</summary>
                    <p style={{ margin: "6px 0 0", color: "var(--ink-2)", whiteSpace: "pre-line" }}>{project.clientDesc}</p>
                  </details>
                )}
              </section>
            )}

            {!!project.tech?.length && (
              <section>
                <div className="eyebrow" style={{ marginBottom: 6 }}>Tech</div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {project.tech.map((t) => (
                    <span key={t} style={chip}>{t}</span>
                  ))}
                </div>
              </section>
            )}

            <section>
              <div className="eyebrow pp-wide" style={{ marginBottom: 6 }}>Links</div>
              <div className="pp-links">
                {repoUrl ? (
                  <a className="link pp-tap" href={repoUrl} target="_blank" rel="noopener noreferrer">Repository ↗</a>
                ) : (
                  <a
                    className="pp-tap"
                    href={`mailto:buspark@bu.edu?subject=${encodeURIComponent(`Code request: ${project.title}`)}`}
                    style={{ color: "var(--ink-2)", textDecoration: "none" }}
                  >
                    Code available on request
                  </a>
                )}
                {prodUrl && (
                  <a className="link pp-tap" href={prodUrl} target="_blank" rel="noopener noreferrer">Live site or demo ↗</a>
                )}
              </div>
            </section>

            {!!project.datasets?.length && (
              <section>
                <div className="eyebrow" style={{ marginBottom: 6 }}>Datasets</div>
                <div className="pp-links">
                  {project.datasets.map((d, i) => {
                    const u = httpUrl(d.url);
                    return u ? (
                      <a key={`${d.label}-${i}`} className="link pp-tap" href={u} target="_blank" rel="noopener noreferrer">{d.label} ↗</a>
                    ) : (
                      <span key={`${d.label}-${i}`} className="pp-tap">{d.label}</span>
                    );
                  })}
                </div>
              </section>
            )}

            {suggest && (
              <section className="pp-suggest">{suggest}</section>
            )}
          </aside>
        </div>
      </main>
    </div>
  );
}

// ponytail: page-scoped CSS in a <style> tag, because inline styles can't carry the
// two breakpoints (stacked at tablet, phone type + 44px targets) the design needs.
const CSS = `
.pp-main { width: min(1160px, calc(100% - 48px)); margin: 0 auto; padding: 40px 0 64px; }
.pp-grid { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 64px; align-items: start; margin-top: 14px; }
.pp-left { display: flex; flex-direction: column; min-width: 0; }
.pp-title { margin: 0 0 10px; font: 600 var(--fs-public-title)/1.02 var(--display); letter-spacing: -.03em; overflow-wrap: anywhere; }
.pp-meta { font: 400 12px var(--mono); color: var(--ink-2); margin-bottom: 24px; }
.pp-summary { margin: 0 0 28px; font-size: 20px; line-height: 1.5; max-width: 720px; white-space: pre-line; }
.pp-h2 { margin: 36px 0 0; padding-bottom: 10px; font: 600 var(--fs-section) var(--display); border-bottom: 2px solid var(--ink); }
.pp-aside { display: flex; flex-direction: column; gap: 22px; min-width: 0; }
.pp-links { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }
.pp-client { font: 600 20px var(--display); }
.pp-suggest { padding-top: 18px; border-top: 1px solid var(--line); }
@media (max-width: 900px) {
  .pp-grid { grid-template-columns: minmax(0, 1fr); gap: 24px; }
  .pp-title { font-size: 44px; }
  .pp-aside { gap: 0; }
  .pp-aside > section { padding: 14px 0; border-top: 1px solid var(--line); }
  .pp-aside > section:first-child { border-top: 2px solid var(--ink); }
}
@media (max-width: 600px) {
  .pp-main { width: auto; padding: 4px 20px 32px; }
  .pp-grid { margin-top: 4px; }
  .pp-title { font-size: 34px; margin-bottom: 8px; }
  .pp-meta { margin-bottom: 16px; }
  .pp-shots { order: 1; margin-bottom: 6px; }
  .pp-summary { order: 2; margin: 14px 0 20px; font-size: 17px; }
  .pp-left > :last-child { order: 3; }
  .pp-client { font-size: 18px; }
  .pp-links { gap: 0; }
  .pp-tap { display: flex; align-items: center; min-height: 44px; }
}
`;
