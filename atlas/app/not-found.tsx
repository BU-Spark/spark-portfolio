// Not found (design: signin.html #notfound) for unknown routes and notFound(), e.g.
// a missing project slug. Generic on purpose: most hits are mistyped URLs, not
// projects. /admin has its own (app/admin/not-found.tsx). A signed-out visitor who opens a BU-visible project never
// lands here: app/projects/[slug] sends them to sign in, then on to the project.
import Link from "next/link";
import PublicHeader from "@/components/PublicHeader";
import { auth } from "@/auth";

export default async function NotFound() {
  // Signed-in viewers get the signed-in header and no sign-in button, like every
  // other public page. A failed session read must not break the 404 itself.
  const session = await auth().catch(() => null);
  const viewerEmail = session?.user?.email ?? null;
  return (
    <div className="atlas">
      <PublicHeader viewerEmail={viewerEmail} />
      <main style={{ width: "min(620px, calc(100% - 40px))", boxSizing: "border-box", margin: "0 auto", padding: "72px 0 80px" }}>
        <div className="eyebrow">Not found</div>
        <h1 style={{ margin: "10px 0", font: "600 clamp(30px, 6vw, 40px)/1.05 var(--display)", letterSpacing: "-.02em" }}>
          We couldn&rsquo;t find that page.
        </h1>
        <p style={{ margin: "0 0 24px", fontSize: 16, color: "var(--ink-2)" }}>
          The link may be mistyped, or what it pointed to was renamed or isn&rsquo;t public.
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <Link href="/" className="btn btn-primary">Back to the project gallery</Link>
          {!viewerEmail && <Link href="/login" className="btn btn-secondary">BU account? Sign in</Link>}
        </div>
      </main>
    </div>
  );
}
