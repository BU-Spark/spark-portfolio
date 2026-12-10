// Recently deleted: projects deleted in the last 30 days that the admin's team may
// restore (supers see all). Metadata only; the snapshots never leave the DB.
// Listing also purges anything older than 30 days.
import { requireAdmin } from "@/lib/actor";
import { listTrash, TRASH_DAYS } from "@/lib/db";

export async function GET() {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  return Response.json({ items: await listTrash(g.actor), days: TRASH_DAYS });
}
