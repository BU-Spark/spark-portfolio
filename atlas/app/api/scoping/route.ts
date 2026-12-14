// Scoping Engine: list this semester's scoping cards with their PD draft requests
// (GET), and file a new draft request (POST). See lib/scoping.ts.
import { requireAdmin } from "@/lib/actor";
import {
  createScopingRequest,
  listScopingCards,
  listScopingLinks,
  listScopingRequests,
  scopingConfigured,
  scopingSemester,
  wakeScopingEngine,
} from "@/lib/scoping";

const noStore = { "Cache-Control": "no-store" };

export async function GET() {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  if (!scopingConfigured()) {
    return Response.json({ error: "The Scoping Engine isn't connected (SCOPING_AIRTABLE_TOKEN unset)." }, { status: 503, headers: noStore });
  }
  try {
    const [cards, requests, links] = await Promise.all([
      listScopingCards(),
      listScopingRequests(),
      // The mapping is a decoration; a DB hiccup must not hide the Airtable list.
      listScopingLinks().catch(() => []),
    ]);
    return Response.json({ semester: scopingSemester(), cards, requests, links }, { headers: noStore });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502, headers: noStore });
  }
}

export async function POST(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  if (!scopingConfigured()) {
    return Response.json({ error: "The Scoping Engine isn't connected (SCOPING_AIRTABLE_TOKEN unset)." }, { status: 503 });
  }
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const projectId = String(body.projectId ?? "").trim();
  if (!/^rec[A-Za-z0-9]{14}$/.test(projectId)) {
    return Response.json({ error: "Pick a project." }, { status: 400 });
  }
  const model = body.model === "Thorough" ? "Thorough" : "Standard";
  const extra = String(body.extra ?? "").trim().slice(0, 10000);
  try {
    const id = await createScopingRequest({ projectId, model, ignorePd: body.ignorePd === true, extra }, g.actor.email);
    const woke = await wakeScopingEngine();
    return Response.json({ id, woke });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}
