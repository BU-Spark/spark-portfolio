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
import { REFINE_CHIPS, refineInstructions } from "@/lib/scoping-steps";

const noStore = { "Cache-Control": "no-store" };
// Set SCOPING_AIRTABLE_TOKEN to connect; the variable name stays out of the UI.
const NOT_CONNECTED = "The Scoping Engine isn't connected to Atlas yet.";

export async function GET() {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  if (!scopingConfigured()) {
    // A setup state, not a failure: the page shows a calm notice instead of an error.
    return Response.json({ error: NOT_CONNECTED, notConnected: true }, { status: 503, headers: noStore });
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
    return Response.json({ error: NOT_CONNECTED, notConnected: true }, { status: 503 });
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
  let extra = String(body.extra ?? "").trim().slice(0, 10000);
  // A refinement: revise an earlier engine draft with the team's direction.
  const refine = body.refine as { draftUrl?: unknown; chips?: unknown; direction?: unknown } | undefined;
  if (refine) {
    const draftUrl = String(refine.draftUrl ?? "");
    if (!/^https:\/\/docs\.google\.com\/document\/d\/[A-Za-z0-9_-]{20,}/.test(draftUrl)) {
      return Response.json({ error: "Refine needs the earlier draft's Google Doc link." }, { status: 400 });
    }
    const allowed = new Set<string>(REFINE_CHIPS);
    const chips = Array.isArray(refine.chips) ? refine.chips.map(String).filter((c) => allowed.has(c)) : [];
    const direction = String(refine.direction ?? "").trim().slice(0, 4000);
    if (!chips.length && !direction) {
      return Response.json({ error: "Say how the draft should change." }, { status: 400 });
    }
    extra = refineInstructions(draftUrl, chips, direction) + (extra ? `\n\n${extra}` : "");
  }
  try {
    // A refinement must see the draft it revises, so it never ignores the card's PD.
    const ignorePd = !refine && body.ignorePd === true;
    const id = await createScopingRequest({ projectId, model, ignorePd, extra }, g.actor.email);
    const woke = await wakeScopingEngine();
    return Response.json({ id, woke });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}
