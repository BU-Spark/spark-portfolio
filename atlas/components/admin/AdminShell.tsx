"use client";
// Decides the admin frame based on route. Everything sits under `.spark-control`.
// /admin/login renders full-bleed with no rail; every other route gets the rail
// and the page canvas.
//
// `hasActor` comes from the server layout. When it's false on a non-login route
// the person holds a session but is not an admin: most often a PM or any other
// BU account that followed an admin link, occasionally an admin whose row was
// removed mid-session. Middleware can't tell (it only sees the JWT), so the
// "You don't have access to this" page (design: global.html) is shown here, and
// the page itself never renders.
import { usePathname } from "next/navigation";
import AdminRail from "@/components/admin/AdminRail";
import SignOutLink from "@/components/SignOutLink";

export function NoAccess({ email }: { email: string | null }) {
  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: "48px 16px", background: "var(--page)" }}>
      <div style={{ maxWidth: 520, width: "100%", background: "#fff", border: "1px solid var(--line)", borderRadius: 8, padding: 24 }}>
        <h1 style={{ font: "600 24px var(--display)", margin: "0 0 6px" }}>You don&rsquo;t have access to this.</h1>
        <p style={{ margin: "0 0 14px", color: "var(--ink-2)" }}>
          {email ? <>You are signed in as {email}. </> : null}
          This page is for BU Spark! staff. If you are wrapping up a project, your page is here:
        </p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <a href="/wrap-up" className="btn btn-primary">Your projects this semester</a>
          <a href="/" className="btn btn-secondary">Project gallery</a>
        </div>
        {email && (
          <p style={{ margin: "14px 0 0", color: "var(--ink-2)" }}>
            Staff with another account?{" "}
            <SignOutLink callbackUrl="/login?callbackUrl=/admin" label="Sign in with a different account" className="tlink" />
          </p>
        )}
      </div>
    </main>
  );
}

export default function AdminShell({
  children,
  hasActor = true,
  signedInAs = null,
}: {
  children: React.ReactNode;
  hasActor?: boolean;
  /** The session email of a signed-in non-admin, for the no-access page. */
  signedInAs?: string | null;
}) {
  const pathname = usePathname() || "";
  if (pathname === "/admin/login") {
    return <div className="spark-control">{children}</div>;
  }
  if (!hasActor) {
    return (
      <div className="spark-control">
        <NoAccess email={signedInAs} />
      </div>
    );
  }
  return (
    <div className="app spark-control">
      <AdminRail />
      <main className="canvas">{children}</main>
    </div>
  );
}
