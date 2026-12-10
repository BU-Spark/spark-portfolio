// PATCH { name?, org? } → change an admin's display name and/or team (super-only,
// like removing admins: the team is what they may edit). is_super is refused here
// too; it is granted by SQL only.
// DELETE → remove an admin user. Guards against locking everyone out: you can't
// delete your own account, and you can't delete the last remaining user.
import { requireSuper } from "@/lib/actor";
import { ORGS } from "@/lib/authz";
import { countSuperAdmins, countUsers, listUsers, removeUser, updateAdminUser } from "@/lib/db";

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const g = await requireSuper();
  if (!g.ok) return g.res;
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "Invalid id" }, { status: 400 });

  let body: { name?: unknown; org?: unknown; isSuper?: unknown; is_super?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }
  if (body.isSuper !== undefined || body.is_super !== undefined) {
    return Response.json({ error: "Super admin is granted in the database only." }, { status: 403 });
  }
  const patch: { name?: string; org?: string } = {};
  if (body.name !== undefined) {
    const name = String(body.name ?? "").trim();
    if (!name || name.length > 80) return Response.json({ error: "A name needs 1 to 80 characters." }, { status: 400 });
    patch.name = name;
  }
  if (body.org !== undefined) {
    const org = String(body.org ?? "").trim();
    if (!ORGS.includes(org as never)) return Response.json({ error: "Choose Spark! or CDS." }, { status: 400 });
    patch.org = org;
  }
  if (!patch.name && !patch.org) return Response.json({ error: "Nothing to change." }, { status: 400 });

  if (!(await updateAdminUser(id, patch))) return Response.json({ error: "That admin no longer exists." }, { status: 404 });
  return Response.json({ ok: true });
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const g = await requireSuper();
  if (!g.ok) return g.res;

  const id = Number((await params).id);
  if (!Number.isFinite(id)) {
    return Response.json({ error: "Invalid id" }, { status: 400 });
  }

  const users = await listUsers();
  const target = users.find((u) => String(u.id) === String(id));
  if (!target) return Response.json({ error: "Not found" }, { status: 404 });

  if (target.email.toLowerCase() === g.actor.email.toLowerCase()) {
    return Response.json(
      { error: "You can't remove your own account." },
      { status: 400 }
    );
  }
  if ((await countUsers()) <= 1) {
    return Response.json(
      { error: "Can't remove the last admin user." },
      { status: 400 }
    );
  }
  // Third guard, and the one that matters most now. is_super is grantable only by
  // SQL, so deleting the final super admin would make granting admin, editing the
  // vocabulary, cross-org merges and ownership reassignment unreachable by ANY
  // account — recoverable only with direct database access.
  if (target.isSuper && (await countSuperAdmins()) <= 1) {
    return Response.json(
      { error: "Can't remove the last super admin — promote someone else first (SQL)." },
      { status: 400 }
    );
  }

  // The guard above is fast, readable feedback; this is the authoritative one. It
  // re-checks under a row lock, so it also covers two supers deleting each other
  // concurrently — which the count above cannot see.
  if (!(await removeUser(id))) {
    return Response.json(
      { error: "Can't remove the last super admin — promote someone else first (SQL)." },
      { status: 400 }
    );
  }
  return Response.json({ ok: true });
}
