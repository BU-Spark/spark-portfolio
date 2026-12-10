// Shared shell for every /admin page: the teal-ink rail + the page canvas (see
// AdminShell, which also special-cases the full-bleed /admin/login). The subtree
// is wrapped in `.spark-control`, which scopes the shell styles
// (app/admin/spark-control.css) to /admin only.
//
// This is the server-side auth check for the CLIENT pages under /admin. It is NOT a
// data boundary for server pages: layout and page render concurrently, so any server
// page that reads the DB must check isAdminActor(await actor()) itself first (see
// projects/[id]/page.tsx). Before this the client pages relied on
// middleware alone — and middleware can only assert "a JWT exists", which stays
// true after an admin's row is deleted. Resolving the actor here covers all of
// them in one place and makes revocation immediate.
import { auth } from "@/auth";
import { actor } from "@/lib/actor";
import { isAdminActor } from "@/lib/authz";
import { getProgramLeads } from "@/lib/db";
import AdminShell from "@/components/admin/AdminShell";
import { ActorProvider, type ClientActor } from "@/components/admin/ActorContext";
import "./spark-control.css";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const [a, session] = await Promise.all([actor(), auth()]);
  // A row is not enough — it has to carry actual authority. actor() maps a NULL org
  // to "", which authorizes nothing, so a non-super with no valid team would other-
  // wise render the whole admin UI and get a 403 from every write it attempted.
  const authorized = isAdminActor(a);

  let client: ClientActor | null = null;
  if (a && authorized) {
    // The lead list only decorates the rail footer; a failed read must not take
    // the admin UI down with it.
    const leads = await getProgramLeads().catch(() => []);
    const lead = leads.find((l) => l.email === a.email.toLowerCase());
    client = {
      email: a.email,
      org: a.org,
      isSuper: a.isSuper,
      name: lead?.name || session?.user?.name || undefined,
      isLead: !!lead,
    };
  }

  // Signed in but not an admin (a PM, a BU viewer, a removed admin): AdminShell
  // renders "You don't have access to this" instead of the rail and the page, so
  // no admin page or rail renders for them. Middleware cannot do this — it sees
  // only the JWT. Signed-out visitors never get here except on /admin/login;
  // every other /admin page already bounced them via middleware.
  return (
    <ActorProvider actor={client}>
      <AdminShell hasActor={authorized} signedInAs={authorized ? null : session?.user?.email ?? null}>
        {children}
      </AdminShell>
    </ActorProvider>
  );
}
