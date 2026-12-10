// "Import from PDs": check plain-text PD exports and import them into a term.
//
//   POST /api/admin/import-pd?dry=1  → per PD: check verdict + findings, the match
//                                      outcome, and the change preview. Writes nothing.
//   POST /api/admin/import-pd        → the same, then writes the PDs that pass.
//
// Auth mirrors /api/admin/import-csv exactly: requireAdmin, and the org comes from
// the session, never the body. The PD text is untrusted input: size-capped, never
// logged, never stored raw (only the fields runImport already extracts from it).
//
// Matched PDs go through runImport, so they get the importer's fill-not-clobber
// rules, blurbLocked, role resolution and person_roles for free. Unmatched PDs are
// created through the same helper as inbox Create (no inbox row in between), so a
// new project lands in exactly the state an inbox Create produces.
import { revalidateTag } from "next/cache";
import { requireAdmin } from "@/lib/actor";
import { addAlias, createProjectFromPayload, getAliasMap, getAllProjects } from "@/lib/db";
import { runImport, type ImportChange, type IncomingRow } from "@/lib/import";
import { buildIndex, findMatch } from "@/lib/import-match";
import { matchKey } from "@/lib/gdocs";
import { checkPd, syncHolds, type PdCheckResult } from "@/lib/pd-check";
import { canonicalTerm } from "@/lib/semester";

const MAX_PDS = 25;
const MAX_PD_BYTES = 1024 * 1024;
// The whole body: 25 PDs at the per-PD cap, plus JSON overhead.
const MAX_BODY_BYTES = MAX_PDS * MAX_PD_BYTES + 64 * 1024;

interface PdInput {
  key: string;
  text: string;
  pdUrl: string;
  source: "file" | "paste";
  choice: "same" | "new" | "";
  projectId: string;
}

type Outcome =
  | "preview" | "updated" | "unchanged" | "created" | "blocked" | "needs_choice" | "cross_org" | "duplicate" | "error";

const str = (v: unknown) => (typeof v === "string" ? v : "");

function coercePds(raw: unknown): PdInput[] | string {
  if (!Array.isArray(raw) || !raw.length) return "No PDs provided.";
  if (raw.length > MAX_PDS) return `At most ${MAX_PDS} PDs per request.`;
  const out: PdInput[] = [];
  for (const [i, r] of raw.entries()) {
    if (typeof r !== "object" || r === null) return `PD #${i + 1} is malformed.`;
    const o = r as Record<string, unknown>;
    const text = str(o.text);
    if (!text.trim()) return `PD #${i + 1} is empty.`;
    if (new TextEncoder().encode(text).length > MAX_PD_BYTES) return `PD #${i + 1} is over 1 MB.`;
    const pdUrl = str(o.pdUrl).trim();
    out.push({
      key: str(o.key).slice(0, 200) || String(i),
      text,
      pdUrl: /^https?:\/\//i.test(pdUrl) ? pdUrl.slice(0, 2000) : "",
      source: o.source === "paste" ? "paste" : "file",
      choice: o.choice === "same" || o.choice === "new" ? o.choice : "",
      projectId: str(o.projectId).trim(),
    });
  }
  return out;
}

export async function POST(req: Request) {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  const dry = new URL(req.url).searchParams.get("dry") === "1";

  // Refuse an oversized body before parsing it, not after.
  if (Number(req.headers.get("content-length") || 0) > MAX_BODY_BYTES) {
    return Response.json({ error: "Too much text in one request." }, { status: 413 });
  }
  let body: { term?: unknown; pds?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  // Canonical "Season YYYY", so the run term, blurbTerm and person_roles all store
  // the same spelling whatever the client sent.
  const term = canonicalTerm(str(body.term));
  if (!term) return Response.json({ error: "Pick a semester." }, { status: 400 });
  const pds = coercePds(body.pds);
  if (typeof pds === "string") return Response.json({ error: pds }, { status: 400 });

  // Server-side, never from the body — see /api/admin/import-csv.
  const org = g.actor.org;
  const [all, aliasMap] = await Promise.all([getAllProjects(), getAliasMap()]);
  const index = buildIndex(all.filter((p) => (p.ownerOrg ?? "spark") === org));
  const otherIndex = buildIndex(all.filter((p) => (p.ownerOrg ?? "spark") !== org));

  const seen = new Set<string>();
  let created = 0;
  const results: Record<string, unknown>[] = [];
  const handle = async (pd: PdInput): Promise<void> => {
    const check: PdCheckResult = checkPd(pd.text, { term, pdUrl: pd.pdUrl, source: pd.source });
    const f = check.fields;
    const base = {
      key: pd.key,
      verdict: check.verdict,
      findings: check.findings,
      fixList: check.fixList,
      fields: { ...f, contacts: undefined },
    };
    const done = (outcome: Outcome, extra: Record<string, unknown> = {}) =>
      results.push({ ...base, outcome, ...extra });

    const key = matchKey(f.title);
    // Blocked: nothing to match against or the PD itself must be fixed first.
    if (check.verdict === "fix" || !key) {
      done("blocked");
      return;
    }
    if (seen.has(key)) {
      done("duplicate");
      return;
    }
    seen.add(key);

    const hit = findMatch(index, f.title, aliasMap);
    let match: { kind: "existing" | "fuzzy" | "new" | "cross_org"; projectId?: string; projectTitle?: string };
    if (hit) {
      match = { kind: hit.fuzzy ? "fuzzy" : "existing", projectId: hit.project.id, projectTitle: hit.project.title };
    } else {
      const other = findMatch(otherIndex, f.title, aliasMap);
      match = other && !other.fuzzy
        ? { kind: "cross_org", projectId: other.project.id, projectTitle: other.project.title }
        : { kind: "new" };
    }
    if (match.kind === "cross_org") {
      // Never imported: it would write into, or duplicate, the other team's project.
      done("cross_org", { match });
      return;
    }
    // A fuzzy match is a guess: the admin must say "same" (for THIS candidate) or "new".
    let target = match.kind;
    if (match.kind === "fuzzy") {
      if (pd.choice === "same" && pd.projectId === match.projectId) target = "existing";
      else if (pd.choice === "new") target = "new";
      else {
        done(dry ? "preview" : "needs_choice", { match });
        return;
      }
    }

    const row: IncomingRow = {
      project: f.title,
      client: f.partner,
      course: f.course,
      semester: term,
      pdUrl: f.pdUrl,
      pdText: pd.text,
      github: f.repoUrl,
      gfolder: f.driveUrl,
    };

    if (target === "existing") {
      // "same" on a fuzzy match: the durable alias an inbox merge would write, so
      // the next import matches exactly. Written before runImport so it matches.
      if (match.kind === "fuzzy") {
        // Aliases are global and addAlias overwrites on conflict. If this key already
        // points at a project outside this org, writing it would silently re-point
        // the other team's alias, so refuse instead (mergeInboxRow guards the same way).
        const existing = aliasMap[key];
        if (existing && !index.byId.has(existing)) {
          done("cross_org", { match });
          return;
        }
        if (!dry) await addAlias(key, match.projectId as string);
      }
      const res = await runImport([row], org, dry);
      const changes: ImportChange[] = res.changes ?? [];
      done(dry ? "preview" : res.updated ? "updated" : "unchanged", { match, changes, projectId: match.projectId });
      return;
    }

    // New project.
    if (dry) {
      done("preview", { match: { kind: "new" } });
      return;
    }
    // The same holds the importer applies to a matched project (safeBlurb/safeTech
    // in lib/import.ts): a summary or tech note with an email, logistics or template
    // text is not written, and the Add projects preview says it was held back.
    const holds = syncHolds(f.blurb, f.techNote);
    const projectId = await createProjectFromPayload(
      {
        rawName: f.title,
        partner: f.partner || null,
        course: f.course || null,
        term,
        blurb: holds.blurb.length ? null : f.blurb || null,
        pdUrl: f.pdUrl || null,
        techNote: holds.tech.length ? null : f.techNote || null,
        tech: holds.tech.length ? [] : f.tech,
        repoUrl: f.repoUrl || null,
      },
      org
      // status is left to the column default: the importer never sets it (see the
      // three-axes rule in atlas/CLAUDE.md), an admin moves it on.
    );
    created++;
    // Second pass through the importer for what creation doesn't carry: staff
    // roles on the run, person_roles timeline rows and the Drive folder. The new
    // title is the PD title, so this matches the project just created.
    await runImport([row], org);
    done("created", { match: { kind: "new" }, projectId });
  };

  for (const pd of pds) {
    // One PD failing must not lose the results (or the cache bust) of the others.
    // A retry is safe: an already-created project matches exactly the second time.
    try {
      await handle(pd);
    } catch {
      results.push({
        key: pd.key, outcome: "error", verdict: "fix", findings: [], fixList: "", fields: {},
        error: "Import failed for this PD. Nothing else in the batch was affected; try it again.",
      });
    }
  }

  if (created) revalidateTag("projects", { expire: 0 });
  return Response.json({ ok: true, dry, term, results });
}
