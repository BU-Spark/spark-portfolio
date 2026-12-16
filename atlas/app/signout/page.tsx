// Sign out (auth.config.ts pages.signOut). A GET to /api/auth/signout redirects
// here instead of Auth.js's unstyled "Are you sure?" card.
import type { Metadata } from "next";
import Link from "next/link";
import PublicHeader from "@/components/PublicHeader";
import SignOutLink from "@/components/SignOutLink";
import { auth } from "@/auth";

export const metadata: Metadata = { title: "Sign out · Atlas", robots: { index: false, follow: false } };

export default async function SignOutPage() {
  const session = await auth().catch(() => null);
  const email = session?.user?.email ?? null;
  return (
    <div className="atlas">
      <PublicHeader viewerEmail={email} />
      <main style={{ width: "min(620px, calc(100% - 40px))", boxSizing: "border-box", margin: "0 auto", padding: "72px 0 80px" }}>
        <h1 style={{ margin: "0 0 10px", font: "600 clamp(30px, 6vw, 40px)/1.05 var(--display)", letterSpacing: "-.02em" }}>
          Sign out of Atlas?
        </h1>
        <p style={{ margin: "0 0 24px", fontSize: 16, color: "var(--ink-2)" }}>
          {email ? <>You are signed in as {email}.</> : <>You aren&rsquo;t signed in.</>}
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {email && <SignOutLink callbackUrl="/" className="btn btn-primary" />}
          <Link href="/" className="btn btn-secondary">Back</Link>
        </div>
      </main>
    </div>
  );
}
