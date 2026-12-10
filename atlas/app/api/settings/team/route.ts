// Settings → Team: everything the one admins-and-program-leads table needs, in one
// read. Staff data, admin-only. Writes go through the existing routes:
// POST /api/users, DELETE /api/users/[id], PUT /api/settings { programLeads }.
import { requireAdmin } from "@/lib/actor";
import { getProgramLeads, listUsers } from "@/lib/db";
import { wrapUpsByLead } from "@/lib/queries/settings";

export async function GET() {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const [admins, leads, assigned] = await Promise.all([listUsers(), getProgramLeads(), wrapUpsByLead()]);
  return Response.json({ admins, leads, assigned });
}
