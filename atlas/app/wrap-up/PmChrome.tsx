// The PM side's frame: header, page shell, link notices and the few responsive
// rules inline styles can't express. No hooks and no server imports, so both the
// server pages (/wrap-up, /contribute/[token]) and the client form use it.
//
// The PM side never says "Atlas" (README "PM side"): it is the BU Spark! project gallery.
import SignOutLink from "@/components/SignOutLink";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

// ponytail: one <style> per page instead of a stylesheet, because globals.css is
// foundation-owned. Class names are pm-* so nothing else matches them.
const CSS = `
.pm-head{display:flex;align-items:center;gap:12px;padding:16px 56px;border-bottom:1px solid var(--line);background:var(--page)}
.pm-head a{color:var(--teal-deep);font-weight:500}
.pm-logo{display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;background:var(--teal-ink);border-radius:8px;flex:none}
.pm-word{font:500 11px var(--mono);letter-spacing:.1em;text-transform:uppercase;color:var(--ink-2)}
.pm-right{margin-left:auto;color:var(--ink-2);display:flex;gap:6px;align-items:center;text-align:right}
.pm-main{max-width:860px;margin:0 auto;padding:64px 0 80px}
.pm-main.tight{padding-top:40px}
.pm-grid{max-width:1160px;margin:0 auto;padding:48px 0 64px;display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:64px;align-items:start}
.pm-aside{position:sticky;top:24px;display:flex;flex-direction:column;gap:16px;margin-top:20px}
.pm-h1{margin:8px 0 8px;font:600 44px/1.05 var(--display);letter-spacing:-.02em;overflow-wrap:anywhere}
.pm-h1.detail{font-size:40px;line-height:1.1}
.pm-2col{display:grid;grid-template-columns:1fr 1fr;gap:20px}
.pm-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 24px;align-items:center;padding:22px 4px;border-bottom:1px solid var(--line)}
.pm-row h2{margin:0 0 8px;font:600 20px var(--display);overflow-wrap:anywhere}
.pm-form .fld{height:40px;font-size:15px;padding:0 12px}
.pm-form textarea.fld{height:auto;padding:10px 12px;line-height:1.55}
.pm-form .fld.mono{font:14px var(--mono)}
.pm-form .fld:disabled{background:var(--line-soft);color:var(--ink-2)}
.pm-section{margin:0;padding:24px 0 0;border:0;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:12px;min-width:0}
.pm-section-h{margin:0;padding:0;font:600 18px var(--display);color:var(--ink)}
.pm-section-h small{font:400 14px var(--body);color:var(--ink-3);margin-left:8px}
.pm-chip{display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border:1px solid var(--field);border-radius:4px;background:#fff;font:400 13px var(--mono);color:var(--ink)}
.pm-chip[aria-pressed="true"]{background:var(--teal-ink);border-color:var(--teal-ink);color:#fff}
.pm-chip.add{border-style:dashed;border-color:var(--ink-4);background:none;color:var(--teal-deep);cursor:pointer}
button.pm-chip{cursor:pointer}
.pm-tlink{padding:0;border:0;background:none;color:var(--teal-deep);font:500 14px var(--body);cursor:pointer;min-height:24px;text-align:left}
.pm-tlink.danger{color:var(--danger)}
.pm-card{background:#fff;border:1px solid var(--line);border-radius:8px;padding:20px}
.pm-foot{position:sticky;bottom:0;z-index:5;display:flex;align-items:center;gap:16px;flex-wrap:wrap;padding:14px 0;background:#fff;border-top:1px solid var(--line);box-shadow:0 0 0 100vmax #fff;clip-path:inset(0 -100vmax)}
.pm-shots{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
.pm-unlisted{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:16px;align-items:end}
.pm-unlisted .btn{height:40px}
.pm-team-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr)) 40px;gap:8px;align-items:start}
.pm-contact-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr)) 40px;gap:8px;align-items:start;max-width:720px}
.pm-team-row .btn,.pm-contact-row .btn{height:40px;grid-column:-2;grid-row:1}
.pm-act{display:flex;flex-direction:column;align-items:flex-end;gap:4px}
.pm-lead .fld{border:2px solid var(--amber-ink)}
.pm-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.pm-phone{display:none}
.pm-disclose>summary{list-style:none}
.pm-disclose>summary::-webkit-details-marker{display:none}
.pm-chev{display:inline-block;transition:transform .15s;color:var(--ink-3)}
.pm-disclose[open] .pm-chev{transform:rotate(90deg)}
@media (max-width:1240px){.pm-grid{padding-left:28px;padding-right:28px;gap:40px}}
@media (max-width:920px){.pm-head{padding:16px 28px}.pm-main{padding-left:28px;padding-right:28px}.pm-grid{grid-template-columns:minmax(0,1fr) 280px}}
@media (max-width:600px){
.pm-head{padding:10px 20px;gap:10px}
.pm-head a{display:inline-flex;align-items:center;min-height:44px}
.pm-desk{display:none!important}
.pm-phone{display:revert}
.pm-main,.pm-main.tight{padding:28px 20px 36px}
.pm-h1,.pm-h1.detail{font-size:30px;line-height:1.1}
.pm-2col{grid-template-columns:1fr}
.pm-row{grid-template-columns:1fr;padding:18px 0}
.pm-row h2{font-size:18px}
.pm-row .btn,.pm-wide-phone{width:100%;font-size:16px}
.pm-grid{grid-template-columns:1fr;gap:22px;padding:24px 20px 0}
.pm-aside{display:contents}
.pm-preview{order:-1;padding:14px 16px}
.pm-preview p{display:none}
.pm-submit{position:sticky;bottom:0;z-index:5;margin:0 -20px;border-radius:0!important;border-width:1px 0 0!important;padding:12px 20px 20px!important}
.pm-submit .btn{height:48px;font-size:16px}
.pm-form .fld{height:48px;font-size:16px}
.pm-shots{grid-template-columns:1fr 1fr;gap:10px}
.pm-unlisted{grid-template-columns:1fr}
.pm-team-row{grid-template-columns:1fr 1fr}
.pm-contact-row{grid-template-columns:1fr 1fr}
.pm-team-row .btn,.pm-contact-row .btn{height:48px;width:100%!important;grid-column:auto;grid-row:auto}
.pm-act{align-items:stretch}
.pm-unlisted .btn{height:48px;font-size:16px}
.pm-foot{flex-direction:column;align-items:stretch;gap:6px;padding:12px 0 20px;text-align:center}
.pm-foot .btn{height:48px;font-size:16px}
}
`;

export function PmStyles() {
  return <style>{CSS}</style>;
}

/** The logo tile: the real logo on teal ink, where the mockup draws "SPARK!". */
export function PmLogo() {
  return (
    <span className="pm-logo">
      <Image src="/spark-logo.png" alt="BU Spark!" width={22} height={22} />
    </span>
  );
}

/** Who is signed in, and Sign out (at every width: a phone needs a way out too).
 *  `prefix` for the home page's "Signed in as". */
export function SignedIn({ name, prefix = false }: { name: string; prefix?: boolean }) {
  return (
    <>
      <span className="pm-desk">{prefix ? `Signed in as ${name}` : name}</span>
      <span className="pm-phone" style={{ fontSize: 13 }}>{name}</span>
      <span>
        · <SignOutLink />
      </span>
    </>
  );
}

/**
 * The PM header. `home`: logo + "BU Spark! project gallery". Otherwise the logo and
 * a link back to "Your projects this semester" ("Your projects" on a phone).
 */
export function PmHeader({ home = false, right }: { home?: boolean; right?: ReactNode }) {
  return (
    <header className="pm-head">
      <PmLogo />
      {home ? (
        <>
          <span className="pm-word pm-desk">BU Spark! project gallery</span>
          <span className="pm-word pm-phone" style={{ fontSize: 10 }}>Project gallery</span>
        </>
      ) : (
        <Link href="/wrap-up">
          <span className="pm-desk">Your projects this semester</span>
          <span className="pm-phone">Your projects</span>
        </Link>
      )}
      {right && <span className="pm-right">{right}</span>}
    </header>
  );
}

/** Page shell: .atlas (tokens, focus ring), the PM styles, the header. */
export function PmPage({ header, children }: { header: ReactNode; children: ReactNode }) {
  return (
    <div className="atlas">
      <PmStyles />
      {header}
      {children}
    </div>
  );
}

// Local copy of monoLabel: marks.tsx is a client module, and a server page that
// spread its export would get a client reference, not the object.
export const eyebrow = {
  font: "500 11px var(--mono)",
  letterSpacing: ".08em",
  textTransform: "uppercase",
  color: "var(--ink-3)",
} as const;

/** A link notice (README "Link notices"): expired, not found, signed off, all set. */
export function Notice({
  kind,
  title,
  body,
  action,
  extra,
}: {
  kind: string;
  title: string;
  body: ReactNode;
  action?: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <section className="pm-card" style={{ padding: 24 }} aria-labelledby="pm-notice-h">
      <div style={{ ...eyebrow, marginBottom: 8 }}>{kind}</div>
      <h1 id="pm-notice-h" style={{ font: "600 22px var(--display)", margin: "0 0 6px" }}>{title}</h1>
      <p style={{ margin: "0 0 14px", color: "var(--ink-2)" }}>{body}</p>
      {(action || extra) && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "flex-start" }}>
          {action}
          {extra && <span style={{ color: "var(--ink-2)" }}>{extra}</span>}
        </div>
      )}
    </section>
  );
}
