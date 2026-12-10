// Settings → Lists.
//   GET  → how many projects use each discipline / client type / topic (admin)
//   POST { renames: [{ list, from, to }] } → rename those values on every project
//        that uses them (super, like editing the vocabulary itself). Called after
//        the vocabulary is saved; each rename is idempotent, so a failed batch is
//        simply sent again.
import { revalidateTag } from "next/cache";
import { requireAdmin, requireSuper } from "@/lib/actor";
import { renameVocab, vocabUsage, type VocabList } from "@/lib/queries/settings";

const LISTS: VocabList[] = ["disciplines", "clientTypes", "topics"];

export async function GET() {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  return Response.json(await vocabUsage());
}

export async function POST(req: Request) {
  const g = await requireSuper();
  if (!g.ok) return g.res;
  let body: { renames?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }
  const raw = Array.isArray(body.renames) ? body.renames : [];
  const renames: { list: VocabList; from: string; to: string }[] = [];
  for (const r of raw) {
    const o = (r ?? {}) as Record<string, unknown>;
    const list = o.list as VocabList;
    const from = typeof o.from === "string" ? o.from.trim() : "";
    const to = typeof o.to === "string" ? o.to.trim() : "";
    if (!LISTS.includes(list) || !from || !to || from === to || to.length > 120) {
      return Response.json({ error: "Each rename needs a list, an old name and a new name." }, { status: 400 });
    }
    renames.push({ list, from, to });
  }
  if (renames.length > 50) return Response.json({ error: "At most 50 renames at once." }, { status: 400 });

  const done: { list: VocabList; from: string; to: string; projects: number }[] = [];
  for (const r of renames) done.push({ ...r, projects: await renameVocab(r.list, r.from, r.to) });
  if (done.some((d) => d.projects > 0)) revalidateTag("projects", { expire: 0 });
  return Response.json({ ok: true, renamed: done });
}
