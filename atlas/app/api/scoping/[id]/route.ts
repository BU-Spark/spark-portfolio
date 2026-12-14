// Scoping Engine, one Airtable record:
//   POST  { action: "retry" }              sets a request back to Requested and wakes the engine
//   PUT   { projectId: string | null }     links a scoping card to an Atlas project (or unlinks it)
import { requireAdmin } from "@/lib/actor";
import { retryScopingRequest, setScopingLink, wakeScopingEngine } from "@/lib/scoping";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (body.action !== "retry") return Response.json({ error: "Unknown action." }, { status: 400 });
  try {
    await retryScopingRequest(id);
    return Response.json({ ok: true, woke: await wakeScopingEngine() });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}

export async function PUT(req: Request, { params }: Ctx) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const projectId = body.projectId == null || body.projectId === "" ? null : String(body.projectId);
  try {
    await setScopingLink(id, projectId, g.actor.email);
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
