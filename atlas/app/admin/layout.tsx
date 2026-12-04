// Shared shell for every /admin page — the "Spark Control" redesign.
// A persistent dark left rail + a light canvas (see AdminShell, which also
// special-cases the full-bleed /admin/login). The subtree is wrapped in
// `.spark-control`, scoping the redesign's tokens + primitives
// (app/admin/spark-control.css) to /admin only — the public gallery keeps
// globals.css :root untouched.
//
// This is the server-side auth check for the CLIENT pages under /admin. It is NOT a
// data boundary for server pages: layout and page render concurrently, so any server
// page that reads the DB must check isAdminActor(await actor()) itself first (see
// projects/[id]/page.tsx). Before this the client pages relied on
// middleware alone — and middleware can only assert "a JWT exists", which stays
// true after an admin's row is deleted. Resolving the actor here covers all of
// them in one place and makes revocation immediate.
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { actor } from "@/lib/actor";
import { isAdminActor } from "@/lib/authz";
import AdminShell from "@/components/admin/AdminShell";
import { ActorProvider } from "@/components/admin/ActorContext";
import "./spark-control.css";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const a = await actor();
  // A row is not enough — it has to carry actual authority. actor() maps a NULL org
  // to "", which authorizes nothing, so a non-super with no valid team would other-
  // wise render the whole admin UI and get a 403 from every write it attempted.
  // The column is NOT NULL today, making this defence-in-depth rather than a live
  // bug, but the gate should express the rule instead of relying on the schema.
  const authorized = isAdminActor(a);
  // Signed in but not an admin (a PM on /closeout, a BU viewer, a removed admin):
  // send them away before any admin page or the rail renders. Middleware cannot do
  // this — it sees only the JWT. Signed-out visitors fall through so /admin/login
  // still renders; every other /admin page already bounced them via middleware.
  if (!authorized && (await auth())?.user) redirect("/");
  return (
    <ActorProvider
      actor={a && authorized ? { email: a.email, org: a.org, isSuper: a.isSuper } : null}
    >
      <AdminShell hasActor={authorized}>{children}</AdminShell>
    </ActorProvider>
  );
}
