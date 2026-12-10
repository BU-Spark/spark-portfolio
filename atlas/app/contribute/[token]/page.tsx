// Public magic-link page where a PM (or anyone they forward the link to) uploads
// screenshots for one project — no login. Rendered from the ADMIN projection
// server-side (the project may be an unpublished draft the public getProject
// would hide), but only { title, blurb } is handed to the client — never the
// admin-only students/teamId. The token in the URL is the capability.
import {
  getUploadRequest,
  getProjectAdmin,
  getGallerySettings,
  getProgramLeads,
  listContributors,
} from "@/lib/db";
import { REPLY_TO } from "@/lib/email";
import { coerceDraft, validateCloseout, type CloseoutDraft } from "@/lib/closeout";
import { termsEqual } from "@/lib/semester";
import { normalizeName } from "@/lib/gdocs";
import Link from "next/link";
import UploadClient from "./UploadClient";
import CloseoutClient from "./CloseoutClient";

export const dynamic = "force-dynamic"; // never cache a per-token page

function Shell({ children, label = "project screenshots" }: { children: React.ReactNode; label?: string }) {
  return (
    <div
      className="co-shell"
      style={{
        minHeight: "100vh",
        background: "#f4f5f4",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
      }}
    >
      <header
        style={{
          width: "100%",
          maxWidth: 720,
          padding: "26px 4px 0",
          display: "flex",
          alignItems: "baseline",
          gap: 10,
        }}
      >
        <span style={{ fontFamily: "var(--display)", fontWeight: 700, fontSize: 19 }}>
          BU Spark!
        </span>
        <span
          style={{
            fontFamily: "var(--mono)",
            fontSize: 12,
            color: "#8a8a8a",
            letterSpacing: "0.04em",
          }}
        >
          / {label}
        </span>
      </header>
      <main
        className="co-main"
        style={{
          width: "100%",
          maxWidth: 720,
          margin: "20px 0 80px",
          background: "#fff",
          border: "1px solid #e6e6e6",
          borderRadius: 14,
        }}
      >
        {children}
      </main>
    </div>
  );
}

const WRAPUP = "semester wrap-up";
const StartAgain = () => (
  <Link href="/wrap-up" style={{ color: "#0fa392" }}>/wrap-up</Link>
);

function Notice({ title, body }: { title: string; body: React.ReactNode }) {
  return (
    <>
      <h1
        style={{
          fontFamily: "var(--display)",
          fontSize: 24,
          color: "#16191c",
          margin: "0 0 10px",
        }}
      >
        {title}
      </h1>
      <p style={{ fontSize: 15, color: "#6a6f74", lineHeight: 1.55, margin: 0 }}>{body}</p>
      {/* "Ask your contact" is a dead end for someone the link was forwarded to. */}
      <p style={{ fontSize: 14, color: "#6a6f74", lineHeight: 1.55, margin: "14px 0 0" }}>
        Questions? Email <a href={`mailto:${REPLY_TO}`} style={{ color: "#0fa392" }}>{REPLY_TO}</a>.
      </p>
    </>
  );
}

export default async function ContributePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const reqRow = await getUploadRequest(token);

  if (!reqRow) {
    return (
      <Shell>
        <Notice
          title="Link not found"
          body={
            <>
              This link is invalid or was discarded. For a semester wrap-up, start again at <StartAgain />. For
              screenshots, ask your BU Spark! contact to send a new link.
            </>
          }
        />
      </Shell>
    );
  }

  const expired =
    reqRow.status === "open" && new Date(reqRow.expiresAt).getTime() < Date.now();

  if (reqRow.status === "approved" && reqRow.kind === "closeout") {
    return (
      <Shell label={WRAPUP}>
        <Notice
          title="Signed off — thank you!"
          body="Your program lead approved this close-out and the project page has been updated. There's nothing more to do here."
        />
      </Shell>
    );
  }
  if (reqRow.status === "approved") {
    return (
      <Shell>
        <Notice
          title="All set — thank you!"
          body="These screenshots have already been reviewed and published. There's nothing more to do here."
        />
      </Shell>
    );
  }
  if (expired && reqRow.kind === "closeout") {
    return (
      <Shell label={WRAPUP}>
        <Notice
          title="This wrap-up link has expired"
          body={<>This wrap-up link expired. Start it again at <StartAgain />.</>}
        />
      </Shell>
    );
  }
  if (expired) {
    return (
      <Shell>
        <Notice
          title="This link has expired"
          body="Upload links are valid for 14 days. Ask your BU Spark! contact to send a fresh one."
        />
      </Shell>
    );
  }

  // A PM-started close-out for a project not in Atlas yet has no project: the same
  // form, plus the project's name/partner/course, all still only in the draft.
  if (reqRow.kind === "closeout" && !reqRow.projectId) {
    const term = reqRow.term ?? "";
    const [settings, leads] = await Promise.all([getGallerySettings(), getProgramLeads()]);
    const draft = coerceDraft(reqRow.draft);
    const problems = validateCloseout(draft, {
      topicVocabulary: settings.topics ?? [],
      programLeads: leads,
      runs: [],
      newProject: { term },
      requirePd: true,
    });
    return (
      <Shell label={WRAPUP}>
        <CloseoutClient
          token={token}
          projectTitle={draft.title || "New project"}
          newProject
          term={term}
          initialDraft={draft}
          initialProblems={problems}
          initialImages={reqRow.images}
          topicVocabulary={settings.topics ?? []}
          leads={leads}
          reviewNote={reqRow.status === "open" && reqRow.reviewedAt ? reqRow.reviewNote : null}
          initialSubmitted={reqRow.status === "submitted"}
          expiresAt={reqRow.expiresAt}
          replyTo={REPLY_TO}
        />
      </Shell>
    );
  }

  const project = reqRow.projectId ? await getProjectAdmin(reqRow.projectId) : null;
  if (!project) {
    const wrapUp = reqRow.kind === "closeout";
    return (
      <Shell label={wrapUp ? WRAPUP : undefined}>
        <Notice
          title="Project unavailable"
          body={
            wrapUp ? (
              <>The project for this link no longer exists. Start a new wrap-up at <StartAgain />.</>
            ) : (
              "The project for this link no longer exists. Please contact BU Spark!"
            )
          }
        />
      </Shell>
    );
  }

  if (reqRow.kind === "closeout") {
    const term = reqRow.term ?? "";
    const [settings, leads, contributors] = await Promise.all([
      getGallerySettings(),
      getProgramLeads(),
      listContributors(project.id),
    ]);
    // A saved draft wins; a fresh link is pre-filled from the project. Only THIS
    // project's contributors for THIS term are handed to the PM.
    // Client fields are pre-filled UNDER a saved draft too: one saved before these
    // fields existed has none of their keys, and the stored (coerced) draft of a
    // newer one has all of them, so spreading the saved draft on top is exact.
    // Contacts are admin-only, but the PM is the one keeping them current, and the
    // token holder already sees the team's emails on this same page.
    const clientPrefill = {
      clientContacts: (project.contacts ?? []).map((c) => ({ name: c.name, email: c.email, role: c.role ?? "" })),
      clientUrl: project.clientUrl ?? "",
      clientDesc: project.clientDesc ?? "",
      codePublic: project.codePrivate ? "no" : project.repoUrl ? "yes" : "",
      // Per semester: this term's run, not another semester's deliverables.
      presentationUrl: project.runs.find((r) => termsEqual(r.term, term))?.presentationUrl ?? "",
      reportUrl: project.runs.find((r) => termsEqual(r.term, term))?.reportUrl ?? "",
      pdUrl: project.runs.find((r) => termsEqual(r.term, term))?.pdUrl ?? project.pdUrl ?? "",
    };
    // A draft holding only programLead was written by the Wrap-ups board's lead
    // select before the PM opened the link: still a fresh link, but that lead wins.
    const stored = reqRow.draft && typeof reqRow.draft === "object" ? (reqRow.draft as Record<string, unknown>) : {};
    const saved = Object.keys(stored).some((k) => k !== "programLead");
    const boardLead = typeof stored.programLead === "string" ? stored.programLead : "";
    let draft: CloseoutDraft = coerceDraft({ ...clientPrefill, ...(saved ? stored : {}) });
    if (!saved) {
      const run = project.runs.find((r) => termsEqual(r.term, term));
      const leadName = normalizeName(run?.sparkProgramLead ?? "");
      draft = coerceDraft({
        ...clientPrefill,
        blurb: project.blurb,
        tech: project.tech,
        topics: project.topics ?? [],
        repoUrl: project.repoUrl ?? "",
        prodUrl: project.prodUrl ?? "",
        contributors: contributors
          .filter((c) => termsEqual(c.term, term))
          .map((c) => ({
            firstName: c.firstName ?? "",
            lastName: c.lastName ?? "",
            githubUsername: c.githubUsername ?? "",
            email: c.email ?? "",
          })),
        programLead: boardLead || (leadName && leads.find((l) => normalizeName(l.name) === leadName)?.email) || "",
      });
    }
    const problems = validateCloseout(draft, {
      topicVocabulary: settings.topics ?? [],
      programLeads: leads,
      runs: project.runs,
      requirePd: true,
    });
    return (
      <Shell label={WRAPUP}>
        <CloseoutClient
          token={token}
          projectTitle={project.title}
          term={term}
          initialDraft={draft}
          initialProblems={problems}
          initialImages={reqRow.images}
          topicVocabulary={settings.topics ?? []}
          leads={leads}
          reviewNote={reqRow.status === "open" && reqRow.reviewedAt ? reqRow.reviewNote : null}
          initialSubmitted={reqRow.status === "submitted"}
          expiresAt={reqRow.expiresAt}
          replyTo={REPLY_TO}
        />
      </Shell>
    );
  }

  // 'open' or 'submitted' → the client handles both (the submitted view carries
  // a "forgot one? reopen" button, so a forwarded link that a teammate already
  // submitted is not a dead end). Pass ONLY public-safe fields.
  return (
    <Shell>
      <UploadClient
        token={token}
        projectTitle={project.title}
        projectBlurb={project.blurb}
        initialImages={reqRow.images}
        reviewNote={reqRow.reviewNote}
        initialSubmitted={reqRow.status === "submitted"}
        replyTo={REPLY_TO}
      />
    </Shell>
  );
}
