// POST { topic } → AI draft for the topic one-pager (admin only).
// 501 when ANTHROPIC_API_KEY isn't set, so the page can fall back to keyword search.
import Anthropic from "@anthropic-ai/sdk";
import { requireAdmin } from "@/lib/actor";
import { getProjectsForList } from "@/lib/db";
import { draftOnePager } from "@/lib/one-pager-ai";

export async function POST(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  if (!process.env.ANTHROPIC_API_KEY) {
    return Response.json({ error: "AI drafting isn't set up yet (no ANTHROPIC_API_KEY on the server). Keyword search still works." }, { status: 501 });
  }
  let topic = "";
  try {
    topic = String((await req.json())?.topic ?? "").trim();
  } catch {
    return Response.json({ error: "Invalid body" }, { status: 400 });
  }
  if (!topic || topic.length > 100) return Response.json({ error: "Give a topic of 1 to 100 characters." }, { status: 400 });

  try {
    const draft = await draftOnePager(topic, await getProjectsForList());
    return Response.json(draft);
  } catch (e) {
    const msg =
      e instanceof Anthropic.RateLimitError ? "Too many drafts right now. Wait a minute and try again." :
      e instanceof Anthropic.AuthenticationError ? "The server's Anthropic API key was rejected. Ask whoever manages Atlas to check it." :
      e instanceof Anthropic.APIError ? `The AI service returned an error (${e.status ?? "network"}). Try again.` :
      e instanceof Error ? e.message : "Drafting failed.";
    console.error("one-pager draft failed", e);
    return Response.json({ error: msg }, { status: 502 });
  }
}
