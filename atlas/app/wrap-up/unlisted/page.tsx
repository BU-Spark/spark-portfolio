// "My project isn't listed": the PM types the project's name and its brief link,
// and we say whether we already have it ("Is this it?") or not ("That's fine").
// Either way the button posts to /api/closeout/start, which decides whether the
// wrap-up binds to that project (only when the PM is on file for it) or waits for
// the program lead to create or attach it at sign-off. "Yes" also posts the
// project's id, so the lead's attach choice starts on the project the PM confirmed. A GET form, so the lookup
// is a plain page render: no client code, nothing written until a button is pressed.
import type { Metadata } from "next";
import Link from "next/link";
import { getProjectsForList, getAliasMap } from "@/lib/db";
import { actor } from "@/lib/actor";
import { isAdminActor } from "@/lib/authz";
import { cleanStartInput, startTerm, START_LIMITS } from "@/lib/closeout-start";
import { closeoutOrg } from "@/lib/closeout-server";
import { checkRateLimit } from "@/lib/ratelimit";
import { findUnlisted, type UnlistedMatch } from "@/lib/wrap-up-find";
import { PmHeader, PmPage, SignedIn, eyebrow } from "../PmChrome";
import { pmSession } from "../session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "My project isn't listed · BU Spark!",
  robots: { index: false, follow: false },
};

const card = { background: "#fff", border: "1px solid var(--line)", borderRadius: 8, padding: 20 } as const;
const label = { fontWeight: 600 } as const;

export default async function Unlisted({
  searchParams,
}: {
  searchParams: Promise<{ name?: string; pd?: string; term?: string }>;
}) {
  const sp = await searchParams;
  const me = await pmSession();
  if (!me) {
    return (
      <PmPage header={<PmHeader />}>
        <main className="pm-main tight">
          <h1 className="pm-h1 detail">My project isn&rsquo;t listed</h1>
          <p style={{ margin: "0 0 20px", fontSize: 16, color: "var(--ink-2)" }}>
            Sign in with your BU Google account first. This does not give access to anything else.
          </p>
          <a className="btn btn-primary pm-wide-phone" href={`/login?callbackUrl=${encodeURIComponent("/wrap-up/unlisted")}`}>
            Sign in with your BU Google account
          </a>
        </main>
      </PmPage>
    );
  }

  const isAdmin = isAdminActor(await actor());
  const term = startTerm(sp.term, isAdmin);
  const asked = sp.name !== undefined || sp.pd !== undefined;
  const input = asked ? cleanStartInput({ name: sp.name ?? "", pdUrl: sp.pd ?? "" }) : null;
  const inputError = input && "error" in input ? input.error : null;

  let match: UnlistedMatch | null = null;
  let lookupError: string | null = null;
  if (input && !("error" in input)) {
    if (!(await checkRateLimit(`closeout-lookup:acct:${me.email}`))) {
      lookupError = "Too many searches just now. Wait a few minutes and try again.";
    } else {
      try {
        const org = closeoutOrg();
        const [projects, aliases] = await Promise.all([getProjectsForList(), getAliasMap()]);
        match = findUnlisted(projects.filter((p) => (p.ownerOrg ?? "spark") === org), aliases, input.name, input.pdUrl, term);
      } catch (e) {
        console.error("unlisted lookup failed:", e);
        lookupError = "We couldn't check right now.";
      }
    }
  }
  const ok = input && !("error" in input) && !lookupError ? input : null;

  // The start form: hidden fields + one button. term only matters for an admin.
  const Start = ({ name, match, children, primary = true }: { name: string; match?: string; children: string; primary?: boolean }) => (
    <form method="post" action="/api/closeout/start" style={{ display: "contents" }}>
      <input type="hidden" name="name" value={name} />
      {match && <input type="hidden" name="match" value={match} />}
      {ok?.pdUrl && <input type="hidden" name="pdUrl" value={ok.pdUrl} />}
      {isAdmin && sp.term && <input type="hidden" name="term" value={term} />}
      <button type="submit" className={`btn ${primary ? "btn-primary" : "btn-secondary"} pm-wide-phone`}>{children}</button>
    </form>
  );

  return (
    <PmPage header={<PmHeader right={<SignedIn name={me.name} />} />}>
      <main className="pm-main tight" style={{ display: "flex", flexDirection: "column", gap: 28 }}>
        <div>
          <div style={eyebrow}>{term} wrap-up</div>
          <h1 className="pm-h1 detail">My project isn&rsquo;t listed</h1>
          <p className="pm-desk" style={{ margin: 0, fontSize: 16, color: "var(--ink-2)" }}>
            Tell us its name and paste the project brief. You can start your wrap-up straight away.
          </p>
        </div>

        <form method="get" className="pm-form pm-unlisted">
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label htmlFor="un-n" style={label}>Project name</label>
            <input id="un-n" name="name" className="fld" required maxLength={START_LIMITS.name} defaultValue={sp.name ?? ""} placeholder="e.g. Food Pantry Finder" aria-invalid={inputError ? true : undefined} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label htmlFor="un-pd" style={label}>Project brief (PD) link</label>
            <input id="un-pd" name="pd" type="url" inputMode="url" className="fld mono" maxLength={START_LIMITS.url} defaultValue={sp.pd ?? ""} placeholder="https://docs.google.com/…" />
          </div>
          {isAdmin && sp.term && <input type="hidden" name="term" value={term} />}
          <button type="submit" className="btn btn-primary pm-wide-phone">Find my project</button>
        </form>

        {inputError && <p role="alert" style={{ margin: 0, color: "var(--red-ink)" }}>{inputError}</p>}
        {lookupError && (
          <div role="alert" style={{ ...card, borderColor: "var(--red-ink)" }}>
            <p style={{ margin: "0 0 12px" }}>{lookupError} You can still start your wrap-up; your program lead adds the project when they sign off.</p>
            {input && !("error" in input) && <Start name={input.name}>Start my wrap-up</Start>}
          </div>
        )}

        {ok && (
          <div role="status">
            {match ? (
              <div style={card}>
                <p style={{ margin: "0 0 4px", fontSize: 16, fontWeight: 600 }}>Is this it? {match.project.title}</p>
                <p style={{ margin: "0 0 14px", color: "var(--ink-2)" }}>
                  {match.why === "brief" ? "It has the same project brief." : "It has the same name."}
                  {match.lead ? ` Your wrap-up will go to ${match.lead}.` : ""}
                </p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <Start name={match.project.title} match={match.project.id}>Yes, start my wrap-up</Start>
                  <Start name={ok.name} primary={false}>No, it&rsquo;s a different project</Start>
                </div>
              </div>
            ) : (
              <div style={card}>
                <p style={{ margin: "0 0 4px", fontSize: 16, fontWeight: 600 }}>We don&rsquo;t have &ldquo;{ok.name}&rdquo; yet. That&rsquo;s fine.</p>
                <p style={{ margin: "0 0 14px", color: "var(--ink-2)" }}>
                  Start your wrap-up now. Your program lead adds it when they sign off.
                </p>
                <Start name={ok.name}>Start my wrap-up</Start>
              </div>
            )}
          </div>
        )}

        <p style={{ margin: 0 }}>
          <Link className="link" href="/wrap-up">Back to your projects this semester</Link>
        </p>
      </main>
    </PmPage>
  );
}
