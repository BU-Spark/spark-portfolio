// Settings → Lists.
//   GET  → how many projects use each discipline / client type / topic (admin)
//   POST { changes: [{ list, from, to }] } → on every project that uses `from`,
//        replace it with `to` (a rename, or "replace with another value"), or
//        remove it when `to` is null. Super only, like editing the vocabulary
//        itself. Called after the vocabulary is saved; all changes go in one
//        transaction and each is idempotent, so a failed batch is simply sent
//        again. Touches only that field; nobody is emailed.
import { revalidateTag } from "next/cache";
import { requireAdmin, requireSuper } from "@/lib/actor";
import { applyVocabChanges, type VocabChange, type VocabList } from "@/lib/db";
import { vocabUsage } from "@/lib/queries/settings";

const LISTS: VocabList[] = ["disciplines", "clientTypes", "topics"];

export async function GET() {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  return Response.json(await vocabUsage());
}

export async function POST(req: Request) {
  const g = await requireSuper();
  if (!g.ok) return g.res;
  let body: { changes?: unknown; renames?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }
  // `renames` is the old name (a page loaded before this deploy still sends it).
  const raw = Array.isArray(body.changes) ? body.changes : Array.isArray(body.renames) ? body.renames : [];
  if (raw.length > 50) return Response.json({ error: "At most 50 changes at once." }, { status: 400 });
  const changes: VocabChange[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    const o = (r ?? {}) as Record<string, unknown>;
    const list = o.list as VocabList;
    const from = typeof o.from === "string" ? o.from.trim() : "";
    const to = o.to === null ? null : typeof o.to === "string" ? o.to.trim() : "";
    if (!LISTS.includes(list) || !from || to === "" || from === to || (to?.length ?? 0) > 120) {
      return Response.json({ error: "Each change needs a list, the old name and a new name (or none, to remove it)." }, { status: 400 });
    }
    // One change per value: two would depend on the order they run in.
    if (seen.has(`${list}\n${from}`)) return Response.json({ error: `"${from}" is changed twice.` }, { status: 400 });
    seen.add(`${list}\n${from}`);
    changes.push({ list, from, to });
  }
  if (!changes.length) return Response.json({ ok: true, changed: [], projects: 0 });

  const r = await applyVocabChanges(changes);
  if (!r.ok) {
    return Response.json(
      { error: `The lists changed while you were saving ("${r.value}"), so no projects were changed. Reload the page and try again.` },
      { status: 409 }
    );
  }
  if (r.projects > 0) revalidateTag("projects", { expire: 0 });
  return Response.json({ ok: true, changed: changes.map((c, i) => ({ ...c, projects: r.counts[i] })), projects: r.projects });
}
