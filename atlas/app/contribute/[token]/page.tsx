// /contribute/[token]: the link a PM (or anyone they forward it to) uses for one
// wrap-up or one screenshot request. No sign-in needed: the token is the capability.
// Rendered from the ADMIN projection server-side (the project may be a draft the
// public read would hide), but only what the form needs reaches the client: never
// the admin-only students or Team ID. A wrap-up's own team and client contacts are
// the PM's to keep current, as before.
//
// States: not found, expired (with Start again), signed off (read-only), all set
// (screenshots reviewed), the wrap-up form, the screenshot request.
import Link from "next/link";
import {
  getUploadRequest,
  getProjectAdmin,
  getGallerySettings,
  getProgramLeads,
  listContributors,
} from "@/lib/db";
import { listMyWrapUps } from "@/lib/queries/wrap-up";
import { REPLY_TO } from "@/lib/email";
import { coerceDraft, validateCloseout, type CloseoutDraft } from "@/lib/closeout";
import { termsEqual } from "@/lib/semester";
import { normalizeName, splitClientProject } from "@/lib/gdocs";
import { clientTitle } from "@/lib/project-title";
import { wrapUpState } from "@/lib/labels";
import { nextForPm, pmAction, shortDate } from "@/lib/wrap-up-pm";
import { StatePill } from "@/components/ui";
import { Notice, PmHeader, PmPage, SignedIn } from "../../wrap-up/PmChrome";
import { pmSession } from "../../wrap-up/session";
import UploadClient from "./UploadClient";
import CloseoutClient from "./CloseoutClient";
import WrapUpSummary from "./WrapUpSummary";

export const dynamic = "force-dynamic"; // never cache a per-token page

const Questions = () => (
  <p style={{ margin: 0, color: "var(--ink-3)" }}>
    Questions? Email <a className="link" href={`mailto:${REPLY_TO}`}>{REPLY_TO}</a>.
  </p>
);

/** "Start again": the same door as /wrap-up. A draft this PM started is revived. */
function StartAgain({ name, label }: { name: string; label: string }) {
  return (
    <form method="post" action="/api/closeout/start" className="pm-wide-phone">
      <input type="hidden" name="name" value={name} />
      <button type="submit" className="btn btn-primary pm-wide-phone">{label}</button>
    </form>
  );
}

export default async function ContributePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [reqRow, me] = await Promise.all([getUploadRequest(token), pmSession()]);
  const header = <PmHeader right={me ? <SignedIn name={me.name} /> : undefined} />;
  const page = (body: React.ReactNode) => (
    <PmPage header={header}>
      <main className="pm-main tight" style={{ display: "flex", flexDirection: "column", gap: 20, maxWidth: 640 }}>
        {body}
        <Questions />
      </main>
    </PmPage>
  );

  if (!reqRow) {
    return page(
      <Notice
        kind="Not found"
        title="We couldn't find that link."
        body="It may have been mistyped or replaced by a newer one."
        action={<Link className="btn btn-primary pm-wide-phone" href="/wrap-up">Start a wrap-up</Link>}
        extra="Here to upload pictures? Ask your BU Spark! contact for a screenshot link."
      />
    );
  }

  const wrapUp = reqRow.kind === "closeout";
  const expired = reqRow.status === "open" && new Date(reqRow.expiresAt).getTime() < Date.now();
  const project = reqRow.projectId ? await getProjectAdmin(reqRow.projectId) : null;

  // ── Signed off: read-only ─────────────────────────────────────────────────
  if (reqRow.status === "approved" && wrapUp) {
    const draft = coerceDraft(reqRow.draft);
    const leads = await getProgramLeads().catch(() => []);
    const leadRow = leads.find((l) => l.email.toLowerCase() === (reqRow.programLead ?? "").toLowerCase());
    const lead = leadRow?.name ?? "Your program lead";
    const title = project?.title || clientTitle(draft.title, draft.partner) || draft.title || "Your project";
    return (
      <PmPage header={header}>
        <main className="pm-main tight" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 6 }}>
              <h1 style={{ margin: 0, font: "600 30px/1.15 var(--display)", overflowWrap: "anywhere" }}>{title}</h1>
              <StatePill state={wrapUpState(reqRow)} />
            </div>
            <p style={{ margin: "0 0 18px", color: "var(--ink-2)" }}>
              {lead} signed this off{reqRow.reviewedAt ? ` on ${shortDate(reqRow.reviewedAt)}` : ""}. BU Spark! staff decide when it
              appears in the BU Spark! project gallery. To change something now, email{" "}
              {leadRow ? <a className="link" href={`mailto:${leadRow.email}`}>{leadRow.name}</a> : <a className="link" href={`mailto:${REPLY_TO}`}>{REPLY_TO}</a>}.
            </p>
            <WrapUpSummary draft={draft} images={reqRow.images} newProject={!reqRow.projectId} />
          </div>
          <Questions />
        </main>
      </PmPage>
    );
  }
  if (reqRow.status === "approved") {
    return page(
      <Notice
        kind="All set"
        title="You're all set."
        body="These screenshots were reviewed. There is nothing more to do here."
        action={<a className="btn btn-secondary pm-wide-phone" href="/">See the BU Spark! project gallery</a>}
      />
    );
  }

  // ── Expired ───────────────────────────────────────────────────────────────
  if (expired && wrapUp) {
    const name = project?.title || reqRow.proposed?.title || coerceDraft(reqRow.draft).title;
    // Signed in: no "sign in" step, and a plain button label.
    const label = me ? (reqRow.startedBy ? "Carry on with your draft" : "Start a new wrap-up") : "Start again at /wrap-up";
    // Only a wrap-up this PM started is revived with its draft; an emailed link is
    // replaced by a fresh one (see /api/closeout/start).
    return page(
      <Notice
        kind="Expired"
        title="This link has expired."
        body={
          reqRow.startedBy
            ? `Your draft is safe. ${me ? "Carry on" : "Sign in and carry on"} from where you stopped.`
            : `${me ? "Start again" : "Sign in and start again"} for a new link. Ask your program lead if you need what was on this one.`
        }
        action={name ? <StartAgain name={name} label={label} /> : <Link className="btn btn-primary pm-wide-phone" href="/wrap-up">{me ? "Start a new wrap-up" : "Start again at /wrap-up"}</Link>}
      />
    );
  }
  if (expired) {
    return page(
      <Notice
        kind="Expired"
        title="This link has expired."
        body="Screenshot links last 14 days. Ask your BU Spark! contact to send a new one."
      />
    );
  }

  if (reqRow.projectId && !project) {
    return page(
      <Notice
        kind="Not found"
        title="That project is no longer here."
        body={wrapUp ? "The project for this link was deleted or merged. Start a new wrap-up instead." : "The project for this link was deleted or merged. Ask your BU Spark! contact."}
        action={wrapUp ? <Link className="btn btn-primary pm-wide-phone" href="/wrap-up">Start a wrap-up</Link> : undefined}
      />
    );
  }

  // ── Screenshot request ────────────────────────────────────────────────────
  if (!wrapUp) {
    return (
      <UploadClient
        token={token}
        projectTitle={project!.title}
        hasImages={(project!.images ?? []).some(Boolean)}
        initialImages={reqRow.images}
        reviewNote={reqRow.reviewNote}
        initialSubmitted={reqRow.status === "submitted"}
        replyTo={REPLY_TO}
        me={me?.name ?? null}
      />
    );
  }

  // ── The wrap-up form ──────────────────────────────────────────────────────
  const term = reqRow.term ?? "";
  const [settings, leads, contributors, mine] = await Promise.all([
    getGallerySettings(),
    getProgramLeads(),
    project ? listContributors(project.id) : Promise.resolve([]),
    me ? listMyWrapUps(me.email).catch(() => []) : Promise.resolve([]),
  ]);
  const leadName = (e?: string | null) => leads.find((l) => l.email.toLowerCase() === (e ?? "").toLowerCase())?.name;
  const nextRow = nextForPm(
    mine.filter((r) => termsEqual(r.term, term)).map((r) => ({ ...r, state: wrapUpState(r, { lead: leadName(r.programLead) }) })),
    token
  );
  const next = nextRow ? { token: nextRow.token, title: nextRow.title, sentBack: pmAction(nextRow.state) === "fix" } : null;

  let draft: CloseoutDraft;
  if (!project) {
    // A PM-started wrap-up for a project we don't have yet: everything is in the draft.
    draft = coerceDraft(reqRow.draft);
  } else {
    // A saved draft wins; a fresh link is pre-filled from the project. Only THIS
    // project's contributors for THIS term are handed to the PM.
    // Client fields are pre-filled UNDER a saved draft too: one saved before these
    // fields existed has none of their keys, and the stored (coerced) draft of a
    // newer one has all of them, so spreading the saved draft on top is exact.
    const run = project.runs.find((r) => termsEqual(r.term, term));
    const clientPrefill = {
      clientContacts: (project.contacts ?? []).map((c) => ({ name: c.name, email: c.email, role: c.role ?? "" })),
      clientUrl: project.clientUrl ?? "",
      clientDesc: project.clientDesc ?? "",
      codePublic: project.codePrivate ? "no" : project.repoUrl ? "yes" : "",
      // Per semester: this term's run, not another semester's deliverables.
      presentationUrl: run?.presentationUrl ?? "",
      reportUrl: run?.reportUrl ?? "",
      pdUrl: run?.pdUrl ?? project.pdUrl ?? "",
    };
    // A draft holding only programLead was written by the Wrap-ups board's lead
    // select before the PM opened the link: still a fresh link, but that lead wins.
    const stored = reqRow.draft && typeof reqRow.draft === "object" ? (reqRow.draft as Record<string, unknown>) : {};
    const saved = Object.keys(stored).some((k) => k !== "programLead");
    const boardLead = typeof stored.programLead === "string" ? stored.programLead : "";
    draft = coerceDraft({ ...clientPrefill, ...(saved ? stored : {}) });
    if (!saved) {
      const lead = normalizeName(run?.sparkProgramLead ?? "");
      draft = coerceDraft({
        ...clientPrefill,
        blurb: project.blurb,
        tech: project.tech,
        topics: project.topics ?? [],
        repoUrl: project.repoUrl ?? "",
        prodUrl: project.prodUrl ?? "",
        contributors: contributors
          .filter((c) => termsEqual(c.term, term))
          .map((c) => ({ firstName: c.firstName ?? "", lastName: c.lastName ?? "", githubUsername: c.githubUsername ?? "", email: c.email ?? "" })),
        programLead: boardLead || (lead && leads.find((l) => normalizeName(l.name) === lead)?.email) || "",
      });
    }
  }
  const problems = validateCloseout(draft, {
    topicVocabulary: settings.topics ?? [],
    programLeads: leads,
    runs: project?.runs ?? [],
    newProject: project ? undefined : { term },
    requirePd: true,
  });
  const split = project ? splitClientProject(project.title) : null;

  return (
    <CloseoutClient
      token={token}
      projectTitle={project?.title ?? (draft.title || "New project")}
      fixedName={split ? { name: split.project || project!.title, client: project!.partner || split.client } : null}
      startName={project?.title || reqRow.proposed?.title || draft.title}
      newProject={!project}
      term={term}
      initialDraft={draft}
      initialProblems={problems}
      initialImages={reqRow.images}
      topicVocabulary={settings.topics ?? []}
      leads={leads}
      reviewNote={reqRow.status === "open" && reqRow.reviewedAt ? reqRow.reviewNote : null}
      reviewedAt={reqRow.reviewedAt ?? null}
      leadEdited={reqRow.status === "open" ? reqRow.leadEdited ?? [] : []}
      initialSubmitted={reqRow.status === "submitted"}
      expiresAt={reqRow.expiresAt}
      replyTo={REPLY_TO}
      me={me?.name ?? null}
      next={next}
    />
  );
}
