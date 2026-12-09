// /closeout — the ONE permanent link a PM uses to close out their project for the
// current semester, every semester. Public route (outside the /admin middleware
// matcher), gated by Google sign-in with a @bu.edu account. Signing in grants no
// admin access: the session only identifies the PM, and what they get is a
// close-out form that writes its own draft until their program lead signs off.
//
// Shows nothing about the org's projects — only the PM's own close-outs.
import type { Metadata } from "next";
import Link from "next/link";
import { listMyCloseouts } from "@/lib/db";
import { actor } from "@/lib/actor";
import { isAdminActor } from "@/lib/authz";
import { sessionEmail } from "@/lib/closeout-server";
import { startTerm, START_LIMITS } from "@/lib/closeout-start";
import { REPLY_TO } from "@/lib/email";
import DiscardButton from "./DiscardButton";

export const dynamic = "force-dynamic"; // per-session page

export const metadata: Metadata = {
  title: "Semester wrap-up · BU Spark!",
  robots: { index: false, follow: false },
};

const ERRORS: Record<string, string> = {
  input: `Enter the project name (under ${START_LIMITS.name} characters), and a full https:// link if you add one.`,
  busy: "Too many close-outs started just now — please wait a little and try again.",
};

const STATUS: Record<string, string> = { open: "In progress", submitted: "With your program lead", approved: "Signed off" };

export default async function CloseoutStart({
  searchParams,
}: {
  searchParams: Promise<{ term?: string; e?: string }>;
}) {
  const sp = await searchParams;
  const email = await sessionEmail();
  // ?term= only for admins, and only a canonical term; everyone else gets this semester.
  const term = startTerm(sp.term, email ? isAdminActor(await actor()) : false);
  const mine = email ? await listMyCloseouts(email) : [];
  const error = sp.e ? ERRORS[sp.e] : null;

  return (
    <div style={{ minHeight: "100vh", background: "#f4f5f4", display: "flex", flexDirection: "column", alignItems: "center" }}>
      <header style={{ width: "100%", maxWidth: 720, padding: "26px 16px 0", display: "flex", alignItems: "baseline", gap: 10 }}>
        <span style={{ fontFamily: "var(--display)", fontWeight: 700, fontSize: 19 }}>BU Spark!</span>
        <span style={{ fontFamily: "var(--mono)", fontSize: 12, color: "#8a8a8a", letterSpacing: "0.04em" }}>/ semester wrap-up</span>
      </header>
      <main
        className="co-main"
        style={{ width: "calc(100% - 32px)", maxWidth: 720, margin: "20px 16px 80px", background: "#fff", border: "1px solid #e6e6e6", borderRadius: 14 }}
      >
        <div className="page-eyebrow">Semester wrap-up · {term}</div>
        <h1 className="page" style={{ fontSize: 26 }}>Wrap up your project</h1>
        <p className="subcopy">
          PMs: confirm your project&rsquo;s description, links, tech, team and screenshots for {term} and send
          it to your program lead for sign-off. Nothing changes on the project page until they approve it.
        </p>

        <details className="card co-card wu-guide" style={{ marginTop: 18 }}>
          <summary>How it works &amp; what to have ready <span className="hint">· about 15 minutes</span></summary>
          <h3>Have these ready</h3>
          <ul>
            <li>Your <strong>PD link</strong>, with General access set to <strong>Anyone with the link</strong> (Viewer). The form checks this.</li>
            <li>A <strong>2–4 sentence description</strong> of the project. The PD&rsquo;s &ldquo;Project Description&rdquo; section is a good start.</li>
            <li>The <strong>tech stack</strong>, the <strong>repo link</strong> (and whether the code is public), and the <strong>live site</strong> if there is one.</li>
            <li>Links to this semester&rsquo;s <strong>final presentation</strong> and <strong>final report</strong>.</li>
            <li><strong>3–5 screenshots</strong>: the interface, data visualisations, analysis or Figma wireframes.</li>
            <li>Your <strong>team</strong>: names, GitHub usernames and BU emails.</li>
            <li>Your <strong>client contacts</strong>: name, email and role.</li>
            <li>New to Atlas? Projects are named <strong>Client: Project</strong>, e.g. <em>[GOSPEL]: Christian Supremacy Tracker</em>. Enter the client and the project name separately and the form joins them. The client is the <strong>organisation</strong> (e.g. BU Chemistry Department), not your contact person; contacts go in the client contacts section, which is never public.</li>
          </ul>
          <h3>Steps</h3>
          <ol>
            <li>Sign in with your BU Google account, enter the project name and press Continue.</li>
            <li>Fill in the form. Press <strong>Save draft</strong> to stop and come back later from &ldquo;Your close-outs&rdquo; on this page (the form stays open for 14 days).</li>
            <li>Choose your program lead and press <strong>Submit for sign-off</strong>.</li>
            <li>Your program lead signs it off, or sends it back with a note. If it comes back, fix what they asked and submit again.</li>
            <li>Once signed off, the project page is updated. Your program lead decides when it goes on the public gallery.</li>
          </ol>
          <p className="hint">Continuing next semester? Wrap up again then. Each semester keeps its own presentation, report and team.</p>
        </details>

        {!email ? (
          <div style={{ marginTop: 24 }}>
            <a
              href={`/login?callbackUrl=${encodeURIComponent("/wrap-up")}`}
              className="btn btn-dark"
              style={{ padding: "11px 18px", fontSize: 14, textDecoration: "none", display: "inline-block" }}
            >
              Sign in with your BU Google account
            </a>
            <p className="hint" style={{ marginTop: 10 }}>Use your @bu.edu account. This does not give access to anything else.</p>
          </div>
        ) : (
          <>
            <form method="post" action="/api/closeout/start" className="card co-card" style={{ marginTop: 22 }}>
              <h2>Start a close-out</h2>
              <p className="co-sub">Signed in as {email}. If your project is new to Spark!, your program lead adds it when they sign off.</p>
              <input type="hidden" name="term" value={term} />
              <label className="lab" htmlFor="cs-name">Project name <span className="req">*</span></label>
              <input id="cs-name" name="name" className="fld" required maxLength={START_LIMITS.name} placeholder="e.g. Food Pantry Finder" />
              <label className="lab" htmlFor="cs-pd" style={{ marginTop: 14 }}>Project description (PD) link <span style={{ fontWeight: 400, color: "var(--muted)" }}>· optional here, required before you submit</span></label>
              <input id="cs-pd" name="pdUrl" type="url" inputMode="url" className="fld" maxLength={START_LIMITS.url} placeholder="https://docs.google.com/…" />
              {error && <div role="alert" style={{ color: "var(--danger)", fontSize: 13.5, marginTop: 10 }}>{error}</div>}
              <button type="submit" className="btn btn-dark" style={{ padding: "11px 18px", fontSize: 14, marginTop: 16 }}>
                Continue
              </button>
            </form>

            {mine.length > 0 && (
              <section className="card co-card" style={{ marginTop: 16 }} aria-labelledby="cs-mine">
                <h2 id="cs-mine">Your close-outs</h2>
                <ul style={{ listStyle: "none", padding: 0, margin: "10px 0 0", display: "grid", gap: 8 }}>
                  {mine.map((m) => {
                    const expired = m.status === "open" && new Date(m.expiresAt).getTime() < Date.now();
                    return (
                      <li key={m.token} style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap", fontSize: 14 }}>
                        <Link href={`/contribute/${m.token}`} style={{ color: "var(--teal-deep, #0fa392)", fontWeight: 600, overflowWrap: "anywhere" }}>
                          {m.title}
                        </Link>
                        <span style={{ color: "var(--sec)" }}>
                          {m.term ?? ""} · {expired ? "Expired — start again above" : STATUS[m.status] ?? m.status}
                          {m.newProject && m.status !== "approved" ? " · new project" : ""}
                        </span>
                        {m.discardable && <DiscardButton token={m.token} title={m.title} />}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
            <p className="hint" style={{ marginTop: 16 }}>
              Not you? <a href="/api/auth/signout">Sign out</a>.
            </p>
          </>
        )}
        <p style={{ fontSize: 14, color: "#6a6f74", lineHeight: 1.55, margin: "18px 0 0" }}>
          Questions? Email <a href={`mailto:${REPLY_TO}`} style={{ color: "#0fa392" }}>{REPLY_TO}</a>.
        </p>
      </main>
    </div>
  );
}
