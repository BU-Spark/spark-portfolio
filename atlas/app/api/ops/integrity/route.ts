// Certain-only data-integrity findings for the weekly sweep
// (scripts/integrity-sweep/sweep.mjs, run by .github/workflows/integrity-sweep.yml).
//
// GitHub Actions has no DB credentials on purpose, so the sweep reads Atlas through
// this route. Read-only, all orgs. The payload is project ids, field names and
// fixed problem sentences (lib/integrity.ts) — never a stored value — but it is
// still bearer-gated and fails closed, like /api/digest/weekly.
import { timingSafeEqual } from "node:crypto";
import { getAllProjectsAdmin } from "@/lib/db";
import { integrityFindings } from "@/lib/integrity";

function bearerMatches(header: string | null, token: string): boolean {
  const a = Buffer.from(header || "");
  const b = Buffer.from(`Bearer ${token}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(req: Request) {
  const token = process.env.DIGEST_TOKEN;
  const noStore = { "Cache-Control": "no-store" };
  if (!token) return Response.json({ error: "Integrity sweep is not configured (DIGEST_TOKEN unset)." }, { status: 503, headers: noStore });
  if (!bearerMatches(req.headers.get("authorization"), token)) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: noStore });
  }
  const projects = await getAllProjectsAdmin();
  // projectCount lets the sweep refuse an empty read: zero findings from zero
  // projects would otherwise tick every open line as "fixed".
  return Response.json(
    { projectCount: projects.length, findings: integrityFindings(projects), generatedAt: new Date().toISOString() },
    { headers: noStore }
  );
}
