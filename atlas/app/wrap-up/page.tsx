// /wrap-up: the ONE permanent link a PM uses every semester. Public route (outside
// the /admin middleware matcher), gated by Google sign-in with a @bu.edu account.
// Signing in grants no admin access: the session only identifies the PM, and all
// they see is their own wrap-ups ("Your projects this semester").
//
// Signed out: what to have ready, and the sign-in button. Signed in: one row per
// wrap-up with its state, lead, due date and one button. Starting a wrap-up for a
// project that isn't listed lives at /wrap-up/unlisted. The PM side never says "Atlas".
import type { Metadata } from "next";
import Link from "next/link";
import { getProgramLeads } from "@/lib/db";
import { listMyWrapUps, type MyWrapUp } from "@/lib/queries/wrap-up";
import { actor } from "@/lib/actor";
import { isAdminActor } from "@/lib/authz";
import { startTerm, START_LIMITS } from "@/lib/closeout-start";
import { termsEqual } from "@/lib/semester";
import { REPLY_TO } from "@/lib/email";
import { wrapUpState, type WrapUpState } from "@/lib/labels";
import { PM_ACTION_LABEL, pmAction, shortDate } from "@/lib/wrap-up-pm";
import { StatePill } from "@/components/ui";
import { Notice, PmHeader, PmPage, SignedIn, eyebrow } from "./PmChrome";
import { pmSession } from "./session";
import DiscardButton from "./DiscardButton";

export const dynamic = "force-dynamic"; // per-session page

export const metadata: Metadata = {
  title: "Semester wrap-up · BU Spark!",
  robots: { index: false, follow: false },
};

// Where /api/closeout/start and /api/closeout/discard send a refusal (?e=).
const ERRORS: Record<string, string> = {
  input: `Enter the project name (under ${START_LIMITS.name} characters), and a full https:// link for the project brief if you add one.`,
  busy: "Too many wrap-ups started just now. Wait a few minutes and try again.",
  down: "That didn't go through: we couldn't reach the database. Try again in a moment.",
};

const dueLong = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long", timeZone: "America/New_York" });
const dueShort = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "America/New_York" });

export default async function WrapUpHome({
  searchParams,
}: {
  searchParams: Promise<{ term?: string; e?: string }>;
}) {
  const sp = await searchParams;
  const me = await pmSession();
  // ?term= only for admins, and only a canonical term; everyone else gets this semester.
  const term = startTerm(sp.term, me ? isAdminActor(await actor()) : false);
  const error = sp.e ? ERRORS[sp.e] ?? null : null;
  const unlistedHref = `/wrap-up/unlisted${sp.term ? `?term=${encodeURIComponent(term)}` : ""}`;

  if (!me) return <SignedOut term={term} error={error} />;

  let rows: MyWrapUp[] | null = null;
  let leads: { name: string; email: string }[] = [];
  try {
    [rows, leads] = await Promise.all([listMyWrapUps(me.email), getProgramLeads().catch(() => [])]);
  } catch (e) {
    console.error("wrap-up list failed:", e);
  }
  const leadName = (email?: string | null) =>
    leads.find((l) => l.email.toLowerCase() === (email ?? "").toLowerCase())?.name ?? null;
  const withState = (rows ?? []).map((r) => {
    const state = wrapUpState(r, { pm: me.name, lead: leadName(r.programLead) || "your program lead" });
    // wrapUpState leaves a never-sent link "Not started" with no expiry tag (admin
    // screens send those). Here the PM holds it, so a past due date means expired.
    if (r.status === "open" && Date.parse(r.expiresAt) <= Date.now() && !state.tags.includes("link_expired")) {
      state.tags = [...state.tags, "link_expired"];
    }
    return { ...r, lead: leadName(r.programLead), state };
  });
  const now = withState.filter((r) => termsEqual(r.term, term));
  const earlier = withState.filter((r) => !termsEqual(r.term, term));
  const waiting = now.filter((r) => r.state.key === "with_pm" || r.state.key === "not_started");
  const due = waiting.map((r) => r.expiresAt).filter((d) => Date.parse(d) > Date.now()).sort()[0];
  const allSet = now.length > 0 && waiting.length === 0;

  return (
    <PmPage header={<PmHeader home right={<SignedIn name={me.name} prefix />} />}>
      <main className="pm-main">
        <div style={eyebrow}>
          {term}
          {due && (
            <>
              <span className="pm-desk"> · wrap-ups due {dueLong(due)}</span>
              <span className="pm-phone"> · due {dueShort(due)}</span>
            </>
          )}
        </div>
        <h1 className="pm-h1">Your projects this semester</h1>
        <p className="pm-desk" style={{ margin: "0 0 36px", fontSize: 16, color: "var(--ink-2)", maxWidth: 620 }}>
          A wrap-up is what goes into the BU Spark! project gallery: a summary, links, tech, screenshots and your
          team. It takes about ten minutes and saves as you go.
        </p>

        {error && (
          <p role="alert" style={{ margin: "0 0 20px", padding: "12px 16px", background: "var(--red-fill)", color: "var(--red-ink)", borderRadius: 8 }}>
            {error}{" "}
            <Link className="link" href={unlistedHref}>Try again</Link>
          </p>
        )}

        {allSet && (
          <div style={{ marginBottom: 24 }}>
            <Notice
              kind="All set"
              title="You're all set."
              body="Every project of yours this semester is signed off or with your program lead."
              action={<a className="btn btn-secondary" href="/">See the BU Spark! project gallery</a>}
            />
          </div>
        )}

        {rows === null ? (
          <div role="alert" style={{ borderTop: "2px solid var(--ink)", padding: "22px 4px" }}>
            <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Your wrap-ups didn&rsquo;t load.</p>
            <a className="btn btn-secondary" href="/wrap-up">Retry</a>
          </div>
        ) : now.length === 0 ? (
          <div style={{ borderTop: "2px solid var(--ink)", padding: "22px 4px", borderBottom: "1px solid var(--line)" }}>
            <p style={{ margin: "0 0 4px", fontSize: 16, fontWeight: 600 }}>No wrap-ups for {term} yet.</p>
            <p style={{ margin: "0 0 14px", color: "var(--ink-2)" }}>
              When your program lead sends you a wrap-up link it shows up here. You can also start one yourself.
            </p>
            <Link className="btn btn-primary pm-wide-phone" href={unlistedHref}>Start a wrap-up</Link>
          </div>
        ) : (
          <div style={{ borderTop: "2px solid var(--ink)" }}>
            {now.map((r) => <Row key={r.token} r={r} />)}
          </div>
        )}

        <p style={{ margin: "28px 0 0", display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          <Link className="link" href={unlistedHref} style={{ minHeight: 48, display: "inline-flex", alignItems: "center", fontSize: 16 }}>
            My project isn&rsquo;t listed
          </Link>
          <span className="pm-desk" style={{ color: "var(--ink-3)" }}>
            · start its wrap-up here. Your program lead adds it when they sign off.
          </span>
        </p>

        {earlier.length > 0 && (
          <section aria-labelledby="pm-earlier" style={{ marginTop: 48 }}>
            <h2 id="pm-earlier" style={{ margin: "0 0 10px", font: "600 18px var(--display)" }}>Earlier semesters</h2>
            <div style={{ borderTop: "2px solid var(--ink)" }}>
              {earlier.map((r) => <Row key={r.token} r={r} showTerm />)}
            </div>
          </section>
        )}

        {/* display:flex on <summary> drops the browser's disclosure triangle, so the
            chevron is drawn here (CSS turns it when open). */}
        <details className="pm-disclose" style={{ marginTop: 48 }}>
          <summary style={{ cursor: "pointer", font: "600 16px var(--display)", minHeight: 44, display: "flex", alignItems: "center", gap: 8 }}>
            <span aria-hidden="true" className="pm-chev">▸</span>
            What to have ready
          </summary>
          <Guide term={term} />
        </details>
        <p style={{ margin: "24px 0 0", color: "var(--ink-3)" }}>
          Questions? Email <a className="link" href={`mailto:${REPLY_TO}`}>{REPLY_TO}</a>.
        </p>
      </main>
    </PmPage>
  );
}

type RowData = MyWrapUp & { lead: string | null; state: WrapUpState };

function Row({ r, showTerm = false }: { r: RowData; showTerm?: boolean }) {
  // A past semester can't be restarted from here (/api/closeout/start uses this
  // semester for a PM), so its expired link just opens its notice.
  const action = showTerm && pmAction(r.state) === "start_again" ? "view" : pmAction(r.state);
  const expired = r.state.tags.includes("link_expired");
  const meta = [
    showTerm ? r.term : null,
    r.lead ? `Lead: ${r.lead}` : null,
    r.state.key === "with_lead"
      ? `Sent ${shortDate(r.submittedAt)} · Nothing for you to do`
      : r.state.key === "signed_off"
        ? `Signed off ${shortDate(r.reviewedAt)}`
        : expired
          ? `Link expired ${shortDate(r.expiresAt)}`
          : `Due ${shortDate(r.expiresAt)}`,
  ].filter(Boolean).join(" · ");
  const primary = action !== "view";
  return (
    <div className="pm-row">
      <div style={{ minWidth: 0 }}>
        <h2>{r.title}</h2>
        <StatePill state={{ ...r.state, tags: r.state.tags.filter((t) => t !== "started_by_pm") }} withTags />
        <div style={{ marginTop: 6, color: "var(--ink-2)" }}>{meta}</div>
        {r.state.tags.includes("sent_back") && r.reviewNote && (
          <p style={{ margin: "10px 0 0", paddingLeft: 12, borderLeft: "2px solid var(--amber-ink)", color: "var(--ink-2)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {r.lead ?? "Your program lead"}: &ldquo;{r.reviewNote}&rdquo;
          </p>
        )}
      </div>
      <div className="pm-act">
        {action === "start_again" ? (
          // Same door as "My project isn't listed": an expired draft this PM started is
          // revived with its edits; an emailed one is replaced by a fresh link.
          <form method="post" action="/api/closeout/start">
            <input type="hidden" name="name" value={r.startName || r.title} />
            {r.term && <input type="hidden" name="term" value={r.term} /> /* honoured for admins only */}
            <button type="submit" className="btn btn-primary">Start again</button>
          </form>
        ) : (
          <Link className={`btn ${primary ? "btn-primary" : "btn-secondary"}`} href={`/contribute/${r.token}`}>
            {PM_ACTION_LABEL[action]}
          </Link>
        )}
        {r.discardable && <DiscardButton token={r.token} title={r.title} images={r.imageCount} />}
      </div>
    </div>
  );
}

function Guide({ term }: { term: string }) {
  const h3 = { margin: "20px 0 6px", font: "600 15px var(--display)" } as const;
  const list = { margin: 0, paddingLeft: 20, lineHeight: 1.6 } as const;
  return (
    <div style={{ color: "var(--ink)" }}>
      <h3 style={h3}>Have these ready <span style={{ font: "400 13px var(--body)", color: "var(--ink-3)" }}>· about 15 minutes</span></h3>
      <ul style={list}>
        <li>Your <strong>project brief (PD)</strong> link, with General access set to <strong>Anyone with the link</strong> (Viewer). The form checks this.</li>
        <li>A <strong>public summary</strong> of 2 to 4 sentences. The brief&rsquo;s &ldquo;Project Description&rdquo; section is a good start.</li>
        <li>The <strong>tech</strong>, the <strong>repository</strong> link (and whether the code is public), and the <strong>live site</strong> if there is one.</li>
        <li>Links to the {term} <strong>final presentation</strong> and <strong>final report</strong>.</li>
        <li>Up to <strong>4 screenshots</strong>: the interface, charts, analysis results or Figma wireframes.</li>
        <li>Your <strong>team</strong>: names, GitHub usernames and BU emails. Staff only; never in the gallery.</li>
        <li>Your <strong>client contacts</strong>: name, email and role. Private; never shown publicly.</li>
        <li>
          Projects are named <strong>Client: Project</strong>, for example <em>City of Boston: Bus Equity</em>. The client
          organisation is the organisation, not your contact person.
        </li>
      </ul>
      <h3 style={h3}>How it works</h3>
      <ol style={list}>
        <li>Sign in with your BU Google account and open your project, or start one if it isn&rsquo;t listed.</li>
        <li>Fill in the form. It saves as you go, so you can stop and come back from this page.</li>
        <li>Choose your program lead and press <strong>Submit for sign-off</strong>.</li>
        <li>Your program lead signs it off, or sends it back with a note. If it comes back, fix what they asked and send it again.</li>
        <li>Once it is signed off, your program lead decides when it appears in the BU Spark! project gallery.</li>
      </ol>
      <p style={{ margin: "14px 0 0", color: "var(--ink-3)" }}>
        Continuing next semester? Wrap up again then. Each semester keeps its own presentation, report and team.
      </p>
    </div>
  );
}

function SignedOut({ term, error }: { term: string; error: string | null }) {
  return (
    <PmPage header={<PmHeader home />}>
      <main className="pm-main">
        <div style={eyebrow}>{term} wrap-up</div>
        <h1 className="pm-h1">Wrap up your project</h1>
        <p style={{ margin: "0 0 28px", fontSize: 16, color: "var(--ink-2)", maxWidth: 620 }}>
          PMs: confirm your project&rsquo;s summary, links, tech, team and screenshots for {term} and send it to your
          program lead for sign-off. Nothing changes in the BU Spark! project gallery until they approve it.
        </p>
        {error && (
          <p role="alert" style={{ margin: "0 0 20px", padding: "12px 16px", background: "var(--red-fill)", color: "var(--red-ink)", borderRadius: 8 }}>
            {error}
          </p>
        )}
        <a className="btn btn-primary pm-wide-phone" href={`/login?callbackUrl=${encodeURIComponent("/wrap-up")}`}>
          Sign in with your BU Google account
        </a>
        <p style={{ margin: "10px 0 0", color: "var(--ink-3)", fontSize: 13 }}>
          Use your @bu.edu account. This does not give access to anything else.
        </p>
        <section className="pm-section" style={{ marginTop: 40 }} aria-label="What to have ready">
          <Guide term={term} />
        </section>
        <p style={{ margin: "24px 0 0", color: "var(--ink-3)" }}>
          Questions? Email <a className="link" href={`mailto:${REPLY_TO}`}>{REPLY_TO}</a>.
        </p>
      </main>
    </PmPage>
  );
}
