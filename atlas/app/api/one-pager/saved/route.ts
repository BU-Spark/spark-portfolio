// Saved one-pagers (admin only, the actor's team; supers see all).
//   GET              → { saved: [{ id, topic, projectIds, updatedAt }] }
//   GET ?id=         → { saved: { id, topic, projectIds, content, updatedAt } }
//   POST { topic, projectIds, content }                  → create, 201
//   POST { id, updatedAt, topic, projectIds, content }   → overwrite; 409 if a teammate saved since
//   DELETE ?id=      → { ok: true }
// Another team's record answers 404, so ids don't reveal what exists. Nobody is emailed.
import { requireAdmin } from "@/lib/actor";
import { listOnePagers, getOnePager, createOnePager, updateOnePager, deleteOnePager } from "@/lib/db";
import { readOnePagerBody } from "@/lib/one-pager";

const NOT_FOUND = () => Response.json({ error: "That saved one-pager is gone, or belongs to another team." }, { status: 404 });
// bigserial ids only: anything else would be a 500 from the ::bigint cast.
const idOf = (v: unknown) => (typeof v === "string" && /^\d{1,18}$/.test(v) ? v : null);

export async function GET(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const raw = new URL(req.url).searchParams.get("id");
  if (raw === null) return Response.json({ saved: await listOnePagers(g.actor) });
  const id = idOf(raw);
  const saved = id && (await getOnePager(g.actor, id));
  return saved ? Response.json({ saved }) : NOT_FOUND();
}

export async function POST(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }
  const v = readOnePagerBody(body);
  if ("error" in v) return Response.json({ error: v.error }, { status: 400 });

  if (body.id === undefined) return Response.json({ saved: await createOnePager(g.actor, v) }, { status: 201 });

  const id = idOf(body.id);
  if (!id) return NOT_FOUND();
  // The ::text form updatedAt came back in; anything else would 500 on the cast.
  if (typeof body.updatedAt !== "string" || !/^\d{4}-\d\d-\d\d[ T][\d:.]+(Z|[+-]\d\d(:?\d\d)?)?$/.test(body.updatedAt)) {
    return Response.json({ error: "Missing updatedAt" }, { status: 400 });
  }
  const r = await updateOnePager(g.actor, id, body.updatedAt, v);
  if (r === "missing") return NOT_FOUND();
  if (r === "stale") {
    return Response.json(
      { error: "Someone on your team saved this one-pager after you opened it. Your wording is still on screen: use Save as new to keep it, or reopen to see theirs." },
      { status: 409 }
    );
  }
  return Response.json({ saved: r });
}

export async function DELETE(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const id = idOf(new URL(req.url).searchParams.get("id"));
  if (!id || !(await deleteOnePager(g.actor, id))) return NOT_FOUND();
  return Response.json({ ok: true });
}
