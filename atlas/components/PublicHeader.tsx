// The header every redesigned public page shares (public project page, sign-in,
// not found): the logo, "Project gallery", and the sign-in link or, for a
// signed-in BU viewer, AuthStrip's "BU view · Sign out". Server-safe.
//
// Also owns `.pp-wide` / `.pp-narrow`, the desktop-only / phone-only toggles the
// public pages use.
import Image from "next/image";
import Link from "next/link";
import { GalleryBackLink } from "@/lib/shared";
import AuthStrip from "@/components/AuthStrip";

export default function PublicHeader({
  viewerEmail = null,
  signInHref = "/login",
}: {
  viewerEmail?: string | null;
  /** null hides the sign-in link (on the sign-in page itself). */
  signInHref?: string | null;
}) {
  return (
    <header className="ph-head">
      <style>{CSS}</style>
      {/* The real round logo, bare: inside the mockup's dark tile it is a dark blob. */}
      <Image src="/spark-logo.png" alt="BU Spark!" width={32} height={32} className="ph-logo" />
      <GalleryBackLink
        style={{
          font: "500 11px var(--mono)", letterSpacing: ".1em", textTransform: "uppercase",
          color: "var(--ink-2)", textDecoration: "none", display: "flex", alignItems: "center", minHeight: 44,
        }}
      >
        Project gallery
      </GalleryBackLink>
      <span style={{ flex: 1 }} />
      {viewerEmail ? (
        <AuthStrip email={viewerEmail} />
      ) : signInHref ? (
        <Link href={signInHref} className="link" style={{ display: "flex", alignItems: "center", minHeight: 44 }}>
          <span className="pp-wide">BU? Sign in to see more projects</span>
          <span className="pp-narrow">Sign in</span>
        </Link>
      ) : null}
    </header>
  );
}

const CSS = `
.ph-head { display: flex; align-items: center; gap: 12px; padding: 10px 56px; border-bottom: 1px solid var(--line); }
.ph-logo { display: block; flex: none; }
.pp-wide { display: flex; }
.pp-narrow { display: none; }
@media (max-width: 900px) { .ph-head { padding: 6px 28px; } }
@media (max-width: 600px) {
  .ph-head { gap: 10px; padding: 0 20px; }
  .pp-wide { display: none; }
  .pp-narrow { display: flex; }
}
`;
