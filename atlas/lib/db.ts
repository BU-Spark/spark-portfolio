// Postgres data layer (Railway). Server-only. Replaces the localStorage store:
// the gallery and project pages read from here, and admin writes go through the
// API routes that call these functions. Image columns store S3 object keys;
// they're resolved to servable URLs (/api/img/<key>) on the way out.
import "server-only";
import { randomUUID } from "node:crypto";
import { unstable_cache } from "next/cache";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { Client, Pool, type PoolClient } from "pg";
import type {
  Project,
  ProjectContact,
  GallerySettings,
  UploadRequest,
  UploadRequestStatus,
  Person,
  Contributor,
} from "./types";
import {
  DEFAULT_GALLERY_SETTINGS,
  disciplineFromCourse,
  SURFACE_KEYS,
  PROJECT_STATUSES,
  VISIBILITIES,
  BU_VISIBLE,
  mergedVisibility,
  type Visibility,
} from "./data";
import { deleteObject } from "./s3";
import { ensureRunForTerm } from "./import-match";
import { RUN_ROLE_FIELDS, applyRunDeliverables, httpUrl, mergeRunLists, projectRun, withoutPerson } from "./runs";
import { connectOnceMore, isReadOnly } from "./retry";
import { normalizeName, matchKey, PROJECT_ALIASES, cleanPersonName, personAliases } from "./gdocs";
import { semesterRank, termsEqual, canonicalTerm } from "./semester";
import { ORGS, canEdit, canMerge, type Actor } from "./authz";
import { normalizeAliases, MAX_ALIASES } from "./project";
import { mergeClientContacts, type CloseoutClientContact } from "./closeout";
import type { OnePagerInput, SavedOnePager } from "./one-pager";

// Reuse one pool across hot reloads / warm serverless invocations.
const globalForPool = globalThis as unknown as { sparkPool?: Pool };

type HyperdriveBinding = { connectionString?: string };

type DatabaseClient = Client | PoolClient;

/**
 * Whether to look for the HYPERDRIVE binding at all. Under `next dev`,
 * getCloudflareContext() goes through wrangler's platform proxy, which emulates
 * HYPERDRIVE with the placeholder localConnectionString in wrangler.jsonc. Without
 * this check local dev connects to whatever Postgres is on 127.0.0.1:5432 as role
 * "placeholder" and never reads DATABASE_URL from .env.local. In dev the binding is
 * used only when its emulation was deliberately pointed at a real database.
 * Production and `npm run preview` run with NODE_ENV=production.
 */
export function hyperdriveApplies(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV !== "development" || !!env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE;
}

async function getHyperdriveConnectionString(): Promise<string | undefined> {
  if (!hyperdriveApplies()) return undefined;
  try {
    const { env } = await getCloudflareContext({ async: true });
    return (env as { HYPERDRIVE?: HyperdriveBinding }).HYPERDRIVE?.connectionString;
  } catch {
    // No Cloudflare context is expected for ordinary local Next.js commands.
    return undefined;
  }
}

function getPool(): Pool {
  if (!globalForPool.sparkPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL is not set");
    }
    const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
    const pool = new Pool({
      connectionString,
      // Railway's public Postgres requires TLS; local does not.
      ssl: isLocal ? undefined : { rejectUnauthorized: false },
      // Small per-instance cap: on Vercel each warm lambda holds its own pool, so
      // many instances under a spike would otherwise multiply connections past
      // Railway Postgres's max. Keep it low; pair with caching + a pooler at scale.
      max: 3,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      statement_timeout: 30_000,
    });
    pool.on("error", (error) => {
      console.warn("Postgres pool error", dbErrorFields(error));
    });
    globalForPool.sparkPool = pool;
  }
  return globalForPool.sparkPool;
}

/**
 * pg-cloudflare 1.4.0 (latest) end(): `this.write(data, …, () => this._cfSocket.close())`.
 * Its closed-handler sets `_cfSocket = null` the moment the server hangs up, and
 * pg calls `stream.end()` with no data, so the empty write runs the callback
 * synchronously and dereferences null. That throw lands inside a promise
 * callback, where the 'error' listener above cannot see it — a candidate for
 * the intermittent Error 1101 that survived #64.
 *
 * Patched once on the prototype: if the socket is already gone there is nothing
 * to close, so just run the callback.
 * ponytail: remove once pg-cloudflare null-checks _cfSocket upstream.
 */
function guardCloudflareSocketEnd(client: Client) {
  const stream = (client as unknown as { connection?: { stream?: object } }).connection?.stream;
  if (!stream) return;
  const proto = Object.getPrototypeOf(stream) as {
    end?: (...args: unknown[]) => unknown;
    __nullSafeEnd?: boolean;
  };
  if (!proto || proto.__nullSafeEnd || typeof proto.end !== "function") return;
  const original = proto.end;
  proto.end = function (this: { _cfSocket?: unknown }, ...args: unknown[]) {
    if (this._cfSocket == null) {
      const cb = args.find((a): a is () => void => typeof a === "function");
      cb?.();
      return this;
    }
    return original.apply(this, args);
  };
  proto.__nullSafeEnd = true;
}

async function acquireClient(): Promise<{ client: DatabaseClient; release: () => Promise<void> }> {
  const hyperdriveConnectionString = await getHyperdriveConnectionString();
  if (hyperdriveConnectionString) {
    // Hyperdrive owns the origin-side pool. Do not retain a pg Pool in the
    // Worker isolate: its stale client sockets cause intermittent 1101 errors.
    const client = new Client({
      connectionString: hyperdriveConnectionString,
      connectionTimeoutMillis: 10_000,
      statement_timeout: 30_000,
    });
    // pg reports socket-level failures (Hyperdrive resetting an idle
    // connection, a close racing our own end()) as an 'error' EVENT, not
    // through the awaited promise. A Pool attaches this listener for you; a
    // bare Client does not, and with none attached Node rethrows the event as
    // an uncaught exception — which on Workers is a blank "Error 1101" for
    // whoever's request is in flight. Log it; the awaited call still rejects
    // on its own and goes through the retry path in query().
    client.on("error", (error) => {
      console.warn("Postgres client error", dbErrorFields(error));
    });
    await client.connect();
    guardCloudflareSocketEnd(client);
    // Best-effort close: a socket that is already gone rejects here, and that
    // must not replace the real query result in runStatement's finally.
    return { client, release: () => client.end().catch(() => {}) };
  }

  const client = await getPool().connect();
  return { client, release: async () => client.release() };
}

function dbErrorFields(error: unknown) {
  const e = error as {
    name?: unknown;
    message?: unknown;
    code?: unknown;
    errno?: unknown;
    syscall?: unknown;
  };
  return {
    name: typeof e.name === "string" ? e.name : undefined,
    message: typeof e.message === "string" ? e.message : undefined,
    code: typeof e.code === "string" ? e.code : undefined,
    errno: typeof e.errno === "string" ? e.errno : undefined,
    syscall: typeof e.syscall === "string" ? e.syscall : undefined,
  };
}

// Runtime DDL gating + single-flight mutex. Production cold starts must never
// fire concurrent ALTER TABLE / CREATE INDEX statements acquiring ACCESS
// EXCLUSIVE locks; schema changes belong in deploy-time migrations unless
// AUTO_MIGRATE=1 (or dev/test).
export function shouldAutoMigrate(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.AUTO_MIGRATE === "1" || env.NODE_ENV === "development" || env.NODE_ENV === "test";
}

function createSchemaGuard(label: string, run: () => Promise<void>): () => Promise<void> {
  let ensured = false;
  let inFlight: Promise<void> | null = null;
  return async () => {
    if (ensured || !shouldAutoMigrate()) return;
    if (!inFlight) {
      inFlight = run()
        .then(() => {
          ensured = true;
        })
        .catch((error) => {
          console.warn(`Schema guard ${label} failed`, dbErrorFields(error));
          throw error;
        })
        .finally(() => {
          inFlight = null;
        });
    }
    return inFlight;
  };
}

/** One attempt: connect (with its own connect-level retry) and run the statement. */
async function runStatement<T>(text: string, params?: unknown[]): Promise<T[]> {
  let release: (() => Promise<void>) | undefined;
  try {
    // Retry the connection, not the statement — see lib/retry.ts for why
    // replaying a query that already reached Postgres is unsafe.
    const acquired = await connectOnceMore(acquireClient, (error) => {
      console.warn("Postgres connect failed, retrying once", dbErrorFields(error));
    });
    release = acquired.release;
    const res = await acquired.client.query(text, params as never);
    return res.rows as T[];
  } finally {
    await release?.();
  }
}

export async function query<T = Record<string, unknown>>(
  text: string,
  params?: unknown[]
): Promise<T[]> {
  try {
    return await runStatement<T>(text, params);
  } catch (error) {
    // A statement can fail AFTER reaching Postgres — a dropped connection
    // mid-query, an origin-side pool hiccup. Connect-level retry does not see
    // that, which is why the magic-link upload still 500'd on its very first
    // SELECT and then worked on retry.
    //
    // Replaying is only safe for a pure read: a write that failed after
    // committing would apply twice. isReadOnly() is deliberately conservative,
    // and anything it is unsure about is treated as a write.
    if (isReadOnly(text)) {
      console.warn("Postgres read failed, retrying once", dbErrorFields(error));
      try {
        return await runStatement<T>(text, params);
      } catch (second) {
        console.error("Postgres query failed", dbErrorFields(second));
        throw second;
      }
    }
    // A write, or anything isReadOnly() would not vouch for: report and rethrow
    // without replaying. Logged here because Cloudflare otherwise shows only
    // pg's rethrow frame, and deliberately limited to connection/error metadata
    // — query parameters and DATABASE_URL may carry customer data or credentials.
    console.error("Postgres query failed", dbErrorFields(error));
    throw error;
  }
}


// Turn a stored image key into a servable URL. Full URLs pass through; bare
// keys are served via the cached /api/img proxy so the bucket can stay private.
export function imageUrl(key: string): string {
  if (/^https?:\/\//i.test(key)) return key;
  return `/api/img/${key.split("/").map(encodeURIComponent).join("/")}`;
}

// Inverse of imageUrl for internal /api/img/<key> URLs. External URLs return null.
export function rawImageKey(value: string): string | null {
  const s = (value || "").trim();
  if (!s || /^https?:\/\//i.test(s)) return null;
  if (s.startsWith("/api/img/")) {
    return s
      .slice("/api/img/".length)
      .split("/")
      .map((seg) => {
        try {
          return decodeURIComponent(seg);
        } catch {
          return seg;
        }
      })
      .join("/");
  }
  return s;
}

import type { Run, ProjectDataset } from "./types";

interface ProjectRow {
  id: string;
  title: string;
  blurb: string;
  client_type: string;
  partner: string;
  contact: string | null;
  contacts: ProjectContact[] | null;
  tech: string[];
  images: string[];
  featured: boolean;
  custom: boolean;
  published: boolean;
  visibility: string | null;
  surfaces: string[] | null;
  owner_org: string | null;
  status: string | null;
  repo_url: string | null;
  prod_url: string | null;
  code_private: boolean;
  client_url: string | null;
  client_desc: string | null;
  topics: string[] | null;
  aliases: string[] | null;
  datasets: ProjectDataset[] | null;
  pd_url: string | null;
  drive_url: string | null;
  tech_note: string | null;
  blurb_locked: boolean;
  spark_program_lead: string | null;
  pm: string | null;
  tpm: string | null;
  senior_advisor: string | null;
  tech_advisor: string | null;
  eir: string | null;
  eir_is_instructor: boolean;
  class_instructors: string[] | null;
  runs: Run[] | null;
}

// includePrivate=false (the default for anything feeding public pages) strips
// students + teamId from each run — those are admin-only and must never reach
// the client/HTML.
function rowToProject(r: ProjectRow, includePrivate = false): Project {
  const runs: Run[] = (r.runs ?? []).map((run) => projectRun(run, includePrivate));
  // Project-level roles + pdUrl are DERIVED from the latest run (highest
  // semesterRank). Admin reads only.
  const latest = includePrivate
    ? [...(r.runs ?? [])].sort((a, b) => semesterRank(b.term) - semesterRank(a.term))[0]
    : undefined;
  // Roles: once a project has a run, the run is the ONLY source. The legacy
  // top-level columns are stale copies nothing writes any more; falling back to
  // them showed values like "Class Instructor MiHyun" after the run was cleaned.
  const roleOf = (fromRun: string | null | undefined, legacy: string | null): string | null =>
    latest ? fromRun ?? null : legacy ?? null;
  return {
    id: r.id,
    title: r.title,
    blurb: r.blurb,
    clientType: r.client_type,
    partner: r.partner,
    // Contact person(s) are admin-only — only included for privileged reads.
    contact: includePrivate ? r.contact ?? null : null,
    contacts: includePrivate ? r.contacts ?? [] : [],
    // PD doc link is admin-only — DERIVED from the latest run (per-semester now).
    pdUrl: includePrivate ? (latest?.pdUrl ?? r.pd_url ?? null) : null,
    driveUrl: includePrivate ? r.drive_url ?? null : null,
    // Raw tech-stack cell is admin-only context for curating the public tech[].
    techNote: includePrivate ? r.tech_note ?? null : null,
    // Importer reads this to skip overwriting hand-edited blurbs (see /api/import).
    blurbLocked: r.blurb_locked ?? false,
    // Team roles are admin-only and PER-SEMESTER — these project-level values are
    // DERIVED from the latest run (falling back to legacy columns pre-migration).
    sparkProgramLead: includePrivate ? roleOf(latest?.sparkProgramLead, r.spark_program_lead) : null,
    pm: includePrivate ? roleOf(latest?.pm, r.pm) : null,
    tpm: includePrivate ? roleOf(latest?.tpm, r.tpm) : null,
    seniorAdvisor: includePrivate ? roleOf(latest?.seniorAdvisor, r.senior_advisor) : null,
    techAdvisor: includePrivate ? roleOf(latest?.techAdvisor, r.tech_advisor) : null,
    eir: includePrivate ? roleOf(latest?.eir, r.eir) : null,
    eirIsInstructor: includePrivate ? (latest ? latest.eirIsInstructor ?? false : r.eir_is_instructor ?? false) : undefined,
    classInstructors: includePrivate ? (latest ? latest.classInstructors ?? [] : r.class_instructors ?? []) : [],
    tech: r.tech ?? [],
    images: (r.images ?? []).map(imageUrl),
    featured: r.featured,
    custom: r.custom,
    // visibility is the source of truth; `published` is derived from it so the
    // admin UI's draft/not-draft concept has exactly one backing field. Falls back
    // to the legacy boolean only for a row written before 003 by old code.
    visibility: r.visibility ?? (r.published ? "internal" : "hidden"),
    published: r.visibility ? r.visibility !== "hidden" : r.published,
    repoUrl: r.repo_url,
    prodUrl: r.prod_url ?? null,
    // Public-safe operational fields (no PII).
    codePrivate: r.code_private ?? false,
    clientUrl: r.client_url ?? null,
    clientDesc: r.client_desc ?? null,
    surfaces: r.surfaces ?? ["spark"],
    // Which team may EDIT this project (authority), as opposed to `surfaces`
    // above, which is only which gallery shows it (visibility).
    //
    // Set unconditionally, NOT gated on includePrivate. The importer reads via
    // getAllProjects(), which uses the public projection — if this were private,
    // every ownerOrg would be undefined, the importer's candidate index would be
    // empty, and the PD sync would silently stop matching anything at all.
    ownerOrg: r.owner_org ?? "spark",
    // Pipeline state. Also unconditional: it is not PII (a status is not a person),
    // and gating it would repeat the ownerOrg landmine above, where a field the
    // importer needs silently reads `undefined` through the public projection.
    status: r.status ?? "complete",
    topics: r.topics ?? [],
    // Public, like title: alternate names only (never ids/slugs).
    aliases: r.aliases ?? [],
    datasets: r.datasets ?? [],
    runs,
  };
}

const COLS =
  "id, title, blurb, client_type, partner, contact, contacts, tech, images, featured, custom, published, visibility, repo_url, prod_url, code_private, client_url, client_desc, surfaces, owner_org, status, topics, aliases, datasets, pd_url, drive_url, tech_note, blurb_locked, spark_program_lead, pm, tpm, senior_advisor, tech_advisor, eir, eir_is_instructor, class_instructors, runs";

async function projectRows(text: string, params?: unknown[]): Promise<ProjectRow[]> {
  return query<ProjectRow>(text, params);
}

// PUBLIC reads — only published projects, private run fields stripped. Cached in
// the Next data cache and tagged "projects" so every visitor doesn't trigger a
// fresh full-table load + DB connection; admin mutations call revalidateTag
// ("projects") for instant updates, with a 5-min TTL as a safety net. (Admin
// reads — getAllProjects/getProjectAdmin — are intentionally NOT cached.)
export const getProjects = unstable_cache(
  async (): Promise<Project[]> => {
    const rows = await projectRows(
      // OPT-IN: only 'public'. Not "<> 'hidden'" — that would leak every `internal`
      // project (ready, deliberately not opted in) onto the anonymous gallery, which
      // is the whole distinction 003 introduced.
      //
      // This function stays cached under a shared key and MUST remain
      // session-independent. A viewer-aware variant belongs in its own uncached
      // function, or one visitor's payload becomes every visitor's.
      `SELECT ${COLS} FROM projects WHERE visibility = 'public' ORDER BY featured DESC, custom DESC, created_at DESC, title ASC`
    );
    return rows.map((r) => rowToProject(r));
  },
  ["public-projects-list"],
  { tags: ["projects"], revalidate: 300 }
);

export const getProject = unstable_cache(
  async (id: string): Promise<Project | null> => {
    const rows = await projectRows(
      // 'public' only — same reasoning as getProjects above. An `internal` project
      // 404s here and is previewed at /admin/projects/<id> instead.
      `SELECT ${COLS} FROM projects WHERE id = $1 AND visibility = 'public'`,
      [id]
    );
    return rows[0] ? rowToProject(rows[0]) : null;
  },
  ["public-project"],
  { tags: ["projects"], revalidate: 300 }
);

// ─── BU TIER reads ────────────────────────────────────────────────────────────
// For a signed-in @bu.edu viewer who is NOT an admin. Same field projection as the
// anonymous reads (rowToProject's default already strips students, teamId, staff
// roles, contacts, pdUrl and driveUrl) — a BU viewer sees MORE ROWS, never more
// columns. That is what makes the tier cheap: no second projection to keep in step,
// so a field can't leak by being added to one and forgotten in the other.
//
// DELIBERATELY NOT unstable_cache'd, and this is the whole point. getProjects above
// is cached under the fixed key ["public-projects-list"]; if the tier were folded
// into it — even behind a parameter — the first signed-in visitor's payload would be
// served to every anonymous one after, publishing all 140 internal projects. Two
// functions, one cached and session-independent, one uncached and viewer-scoped.
//
// The cost is a DB round trip per signed-in page view. Acceptable: the pages that
// call these are already `dynamic = "force-dynamic"`, the dataset is 170 rows, and
// correctness here is not negotiable. If it ever matters, cache per-tier under a
// key that NAMES the tier — never per-user.
export async function getProjectsForViewer(): Promise<Project[]> {
  const rows = await projectRows(
    `SELECT ${COLS} FROM projects WHERE visibility = ANY($1)
      ORDER BY featured DESC, custom DESC, created_at DESC, title ASC`,
    [BU_VISIBLE as unknown as string[]]
  );
  return rows.map((r) => rowToProject(r));
}

export async function getProjectForViewer(id: string): Promise<Project | null> {
  const rows = await projectRows(
    `SELECT ${COLS} FROM projects WHERE id = $1 AND visibility = ANY($2)`,
    [id, BU_VISIBLE as unknown as string[]]
  );
  return rows[0] ? rowToProject(rows[0]) : null;
}

// ADMIN reads — all projects (incl. drafts). List view strips private fields;
// getProjectAdmin returns the full record (students/teamId) for the edit form.
export async function getAllProjects(): Promise<Project[]> {
  const rows = await projectRows(
    `SELECT ${COLS} FROM projects ORDER BY visibility ASC, featured DESC, created_at DESC, title ASC`
  );
  return rows.map((r) => rowToProject(r));
}

// Every project WITH the admin-only fields (teamId, staff roles). Only for
// token-gated server-to-server exports — never a page or a public route.
export async function getAllProjectsAdmin(): Promise<Project[]> {
  const rows = await projectRows(`SELECT ${COLS} FROM projects ORDER BY id`);
  return rows.map((r) => rowToProject(r, true));
}

export async function getProjectAdmin(id: string): Promise<Project | null> {
  const rows = await projectRows(
    `SELECT ${COLS} FROM projects WHERE id = $1`,
    [id]
  );
  return rows[0] ? rowToProject(rows[0], true) : null;
}

// Owning team for a set of project ids, in ONE query. This is the read behind
// every permission check (lib/actor.ts requireProject/requireProjects), so it
// deliberately selects a single column rather than reusing getProjectAdmin — a
// permission check must not depend on the full admin projection.
//
// Ids absent from the returned map do not exist; the caller distinguishes 404
// (unknown id) from 403 (someone else's project).
export async function getProjectOrgs(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await query<{ id: string; owner_org: string | null }>(
    `SELECT id, owner_org FROM projects WHERE id = ANY($1)`,
    [ids]
  );
  return new Map(rows.map((r) => [r.id, r.owner_org ?? "spark"]));
}

// Move a project to another team. Deliberately NOT part of ProjectPatch: that
// interface is consumed by the PD importer and the inbox merge path, so an
// ownership field on it would be a bypass with two existing callers. Super-admin
// only — enforced at the route, and the CHECK constraint rejects unknown orgs.
export async function setProjectOwnerOrg(id: string, org: string): Promise<void> {
  if (!ORGS.includes(org as never)) throw new Error(`Unknown org: ${org}`);
  await query(`UPDATE projects SET owner_org = $2 WHERE id = $1`, [id, org]);
}

// Raw runs jsonb (with admin-only per-run fields: students/teamId/roles/pdUrl)
// for one project. Used by the PD importer to mutate the run matching a tracker
// row's semester WITHOUT going through the public projection (which would strip
// students/teamId and risk wiping them on write-back).
export async function getProjectRuns(id: string): Promise<Run[]> {
  const rows = await query<{ runs: Run[] | null }>(
    `SELECT runs FROM projects WHERE id = $1`,
    [id]
  );
  return rows[0]?.runs ?? [];
}

// Admin list/filter projection — like getAllProjects but WITH admin-only fields
// (incl. team-role names) so the admin projects page can show + filter by them.
// Auth-gated callers only (never a public route). getAllProjects stays public-
// projection so the importer's catalog reads carry no extra PII.
export async function getProjectsForList(): Promise<Project[]> {
  const rows = await projectRows(
    `SELECT ${COLS} FROM projects ORDER BY visibility ASC, featured DESC, created_at DESC, title ASC`
  );
  // Attach the derived (admin-only) student-contributor count so the admin list
  // can flag "no contributors" the same way it flags other missingInfo() gaps.
  const counts = await getContributorCounts();
  return rows.map((r) => {
    const p = rowToProject(r, true);
    p.contributorCount = counts.get(r.id) ?? 0;
    return p;
  });
}

// `images` here are raw S3 keys (not resolved URLs); `runs` carry the
// per-semester detail including admin-only students/teamId.
export interface NewProject {
  id: string;
  title: string;
  blurb: string;
  clientType: string;
  partner: string;
  contact?: string | null;
  contacts?: ProjectContact[];
  tech: string[];
  images: string[];
  runs: Run[];
  repoUrl?: string | null;
  prodUrl?: string | null;
  pdUrl?: string | null; // admin-only PD doc link
  featured?: boolean;
  custom?: boolean;
  published?: boolean;
  /** Owning team. Callers MUST pass the acting admin's org (or, for inbox
   *  promotion, the inbox row's org) — never a client-supplied value. Omitted
   *  falls back to the DB default 'spark', which is fail-closed. */
  ownerOrg?: string;
  /** Pipeline state. Omitted falls back to the DB default 'pending' — a new
   *  project is scoped before it is worked on. */
  status?: string;
  /** Visibility. Omitted falls back to 'hidden', which is fail-closed: a create
   *  path that forgets this makes a draft, never something public. */
  visibility?: string;
  /** Alternate human-readable names; normalised against the title on write. */
  aliases?: string[];
}

// Normalize a contacts list for storage: trim name/email, drop rows that are
// entirely blank, and coerce to the {name, email, role?} shape. Keeps a row that has
// only a name or only an email (partial entries are allowed).
function cleanContacts(list: ProjectContact[] | undefined | null): ProjectContact[] {
  return (list ?? [])
    .map((c) => {
      const role = String(c?.role ?? "").trim();
      return {
        name: String(c?.name ?? "").trim(),
        email: String(c?.email ?? "").trim(),
        ...(role ? { role } : {}),
      };
    })
    .filter((c) => c.name || c.email);
}


// Sanitize the per-run admin-only role fields before persisting the runs jsonb:
// placeholder names (N/A, TBD, …) become null and class-instructor lists are
// cleaned + deduped. Preserves all other run fields (term/course/students/teamId).
function cleanRuns(runs: Run[] | undefined | null): Run[] {
  return (runs ?? []).map((run) => {
    const out: Run = { ...run };
    // "Season YYYY" or "" — the only shapes migration 007 accepts. A term that
    // names no semester becomes "" rather than failing the whole write.
    out.term = canonicalTerm(out.term);
    for (const [field] of RUN_ROLE_FIELDS) {
      (out[field] as string | null) = cleanPersonName(String(out[field] ?? "")) || null;
    }
    if (out.classInstructors !== undefined) {
      const seen = new Set<string>();
      const ci: string[] = [];
      for (const raw of out.classInstructors ?? []) {
        const name = cleanPersonName(String(raw ?? ""));
        if (!name) continue;
        const key = normalizeName(name);
        if (seen.has(key)) continue;
        seen.add(key);
        ci.push(name);
      }
      out.classInstructors = ci;
    }
    if (out.pdUrl !== undefined && out.pdUrl !== null) {
      out.pdUrl = String(out.pdUrl).trim() || null;
    }
    // Public hrefs: anything that isn't http(s) is dropped, never stored.
    if (out.presentationUrl !== undefined) out.presentationUrl = httpUrl(out.presentationUrl);
    if (out.reportUrl !== undefined) out.reportUrl = httpUrl(out.reportUrl);
    return out;
  });
}

// Pure, so it lives in semester.ts where tested helpers can reach it.
export { termsEqual };

/**
 * `client` runs the insert inside the caller's transaction (close-out "Approve as
 * new"). That path also passes `insertOnly`: a plain INSERT that FAILS on an id
 * collision instead of the importer's DO UPDATE, which would overwrite another
 * project that won a race for the same slug.
 */
export async function addProject(
  p: NewProject,
  opts: { client?: DatabaseClient; insertOnly?: boolean } = {}
): Promise<void> {
  // Fall back to 'spark' rather than trusting an unvalidated value through to the
  // CHECK constraint — an unknown org here should become an ordinary Spark project,
  // not a failed insert on the admin's create form.
  const ownerOrg = ORGS.includes((p.ownerOrg ?? "") as never) ? (p.ownerOrg as string) : "spark";
  // Visibility is the source of truth. `published` is written alongside it purely so
  // a code rollback still finds a correct boolean (see 003_visibility.sql) — deriving
  // it here rather than accepting it separately is what stops the two from drifting.
  // A caller that passes only the legacy `published` still works: true means "ready",
  // which is 'internal', NOT 'public'. Nothing becomes publicly visible by accident.
  const visibility = VISIBILITIES.includes((p.visibility ?? "") as never)
    ? (p.visibility as string)
    : p.published === true
      ? "internal"
      : "hidden";
  const exec = opts.client
    ? (t: string, v: unknown[]) => (opts.client as DatabaseClient).query(t, v as never)
    : query;
  await exec(
    `INSERT INTO projects
       (id, title, blurb, client_type, partner, tech, images, featured, custom, published, repo_url, runs, contact, prod_url, pd_url, contacts, owner_org, surfaces, status, visibility, aliases)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16::jsonb,$17,$18,$19,$20,$21)` +
    (opts.insertOnly ? "" : `
     ON CONFLICT (id) DO UPDATE SET
       title=EXCLUDED.title, blurb=EXCLUDED.blurb, client_type=EXCLUDED.client_type,
       partner=EXCLUDED.partner, tech=EXCLUDED.tech, images=EXCLUDED.images,
       featured=EXCLUDED.featured, published=EXCLUDED.published,
       visibility=EXCLUDED.visibility,
       repo_url=EXCLUDED.repo_url, runs=EXCLUDED.runs,
       prod_url=EXCLUDED.prod_url, pd_url=EXCLUDED.pd_url`),
    // contact/contacts intentionally omitted from DO UPDATE: the importer/inbox
    // creation path never carries them, so an id collision must NOT wipe contacts
    // an admin already entered. New manual adds use a unique id (no conflict).
    //
    // owner_org and surfaces are omitted from DO UPDATE for the same reason and a
    // sharper one: an id collision must never silently transfer a project to
    // another team, nor reset the galleries an admin deliberately chose.
    //
    // status is omitted too: the importer re-sends every tracker row on every sync,
    // so including it would drag a project an admin had moved to 'active' back to
    // whatever the feed implies, every single run.
    //
    // aliases is omitted for the same reason: the importer never carries them, so a
    // re-sync must not wipe names an admin recorded.
    [
      p.id,
      p.title,
      p.blurb,
      p.clientType,
      p.partner,
      p.tech,
      p.images,
      p.featured ?? false,
      p.custom ?? true,
      visibility !== "hidden",
      p.repoUrl ?? null,
      JSON.stringify(cleanRuns(p.runs)),
      p.contact ?? null,
      p.prodUrl ?? null,
      p.pdUrl ?? null,
      JSON.stringify(cleanContacts(p.contacts ?? [])),
      ownerOrg,
      // Surfaces DERIVES from ownership. Letting this fall through to the column
      // default ('{spark}') would mean a CDS admin's new project appears in the
      // SPARK gallery and nowhere a CDS admin would think to look for it. A super
      // admin can still add the other gallery afterwards.
      [ownerOrg],
      // Validated like ownerOrg above: an unknown value becomes the honest default
      // rather than a failed insert on the admin's create form.
      PROJECT_STATUSES.includes((p.status ?? "") as never) ? (p.status as string) : "pending",
      visibility,
      normalizeAliases(p.aliases ?? [], p.title),
    ]
  );
}

// Partial update for the admin edit form. Only provided fields are changed.
export interface ProjectPatch {
  title?: string;
  blurb?: string;
  clientType?: string;
  partner?: string;
  contact?: string | null;
  contacts?: ProjectContact[];
  tech?: string[];
  images?: string[];
  repoUrl?: string | null;
  prodUrl?: string | null;
  codePrivate?: boolean;
  clientUrl?: string | null;
  clientDesc?: string | null;
  surfaces?: string[];
  /** Visibility: hidden | internal | public. Setting this also updates the legacy
   *  `published` boolean, so never patch `published` and `visibility` together. */
  visibility?: string;
  // Pipeline state. Unlike ownerOrg — which is authority and so lives behind its own
  // super-gated setter — status is ordinary editable metadata: any admin who may
  // edit the project may move it. Safe on ProjectPatch even though runImport shares
  // this interface, because the importer never sets it (see addProject).
  status?: string;
  topics?: string[];
  aliases?: string[]; // public alternate names; normalised against the title on write
  datasets?: ProjectDataset[];
  pdUrl?: string | null; // admin-only PD doc link (distinct from prodUrl)
  driveUrl?: string | null; // admin-only project Drive folder
  techNote?: string | null; // admin-only raw PD tech-stack cell
  blurbLocked?: boolean; // when true, re-sync won't overwrite the blurb
  sparkProgramLead?: string | null; // admin-only team roles
  pm?: string | null;
  tpm?: string | null;
  seniorAdvisor?: string | null;
  techAdvisor?: string | null;
  eir?: string | null;
  eirIsInstructor?: boolean; // admin-only; EIR person is actually a class instructor
  classInstructors?: string[]; // admin-only; multiple names allowed
  featured?: boolean;
  published?: boolean;
  runs?: Run[];
  blurbTerm?: string | null; // provenance: semester the blurb was extracted from
}

export async function updateProject(
  id: string,
  patch: ProjectPatch,
  opts?: { expectedUpdatedAt?: string }
): Promise<boolean> {
  const sets: string[] = [];
  const vals: unknown[] = [];
  const add = (col: string, val: unknown, cast = "") => {
    vals.push(val);
    sets.push(`${col} = $${vals.length}${cast}`);
  };
  if (patch.title !== undefined) add("title", patch.title);
  if (patch.blurb !== undefined) add("blurb", patch.blurb);
  if (patch.clientType !== undefined) add("client_type", patch.clientType);
  if (patch.partner !== undefined) add("partner", patch.partner);
  if (patch.contact !== undefined) add("contact", patch.contact);
  if (patch.contacts !== undefined)
    add("contacts", JSON.stringify(cleanContacts(patch.contacts)), "::jsonb");
  if (patch.tech !== undefined) add("tech", patch.tech);
  if (patch.images !== undefined) add("images", patch.images);
  if (patch.repoUrl !== undefined) add("repo_url", patch.repoUrl);
  if (patch.prodUrl !== undefined) add("prod_url", patch.prodUrl);
  if (patch.codePrivate !== undefined) add("code_private", patch.codePrivate);
  if (patch.clientUrl !== undefined) add("client_url", patch.clientUrl);
  if (patch.clientDesc !== undefined) add("client_desc", patch.clientDesc);
  if (patch.surfaces !== undefined) add("surfaces", patch.surfaces);
  if (patch.topics !== undefined) add("topics", patch.topics);
  if (patch.aliases !== undefined) {
    // Normalise against the title the row will have after this update.
    const title =
      patch.title ??
      (await query<{ title: string }>(`SELECT title FROM projects WHERE id = $1`, [id]))[0]?.title ??
      "";
    add("aliases", normalizeAliases(patch.aliases, title));
  } else if (patch.title !== undefined) {
    // A rename onto an existing alias drops that alias, so a project never lists its
    // own title as an alias. Order-preserving.
    vals.push(patch.title.trim());
    sets.push(
      `aliases = ARRAY(SELECT a FROM unnest(aliases) WITH ORDINALITY u(a, i) WHERE lower(btrim(a)) <> lower($${vals.length}) ORDER BY i)`
    );
  }
  if (patch.datasets !== undefined)
    add("datasets", JSON.stringify(patch.datasets), "::jsonb");
  if (patch.pdUrl !== undefined) add("pd_url", patch.pdUrl);
  if (patch.driveUrl !== undefined) add("drive_url", patch.driveUrl);
  if (patch.techNote !== undefined) add("tech_note", patch.techNote);
  if (patch.blurbLocked !== undefined) add("blurb_locked", patch.blurbLocked);
  // Sanitize the 6 team-role names: placeholders like "N/A", "TBD", "none" mean
  // "no person assigned" and are stored as NULL, so they never seed a bogus
  // directory entry or role/count in listPeople(). Mirrors the PD importer, which
  // already cleans these via cleanPersonName — this closes the manual-edit path.
  const cleanRole = (v: string | null | undefined): string | null =>
    cleanPersonName(String(v ?? "")) || null;
  if (patch.sparkProgramLead !== undefined) add("spark_program_lead", cleanRole(patch.sparkProgramLead));
  if (patch.pm !== undefined) add("pm", cleanRole(patch.pm));
  if (patch.tpm !== undefined) add("tpm", cleanRole(patch.tpm));
  if (patch.seniorAdvisor !== undefined) add("senior_advisor", cleanRole(patch.seniorAdvisor));
  if (patch.techAdvisor !== undefined) add("tech_advisor", cleanRole(patch.techAdvisor));
  if (patch.eir !== undefined) add("eir", cleanRole(patch.eir));
  if (patch.eirIsInstructor !== undefined) add("eir_is_instructor", patch.eirIsInstructor);
  // Multi-value: clean each name, drop placeholders/blanks, dedupe by display name.
  if (patch.classInstructors !== undefined) {
    const cleaned: string[] = [];
    const seen = new Set<string>();
    for (const raw of patch.classInstructors) {
      const name = cleanPersonName(String(raw ?? ""));
      if (!name) continue;
      const k = normalizeName(name);
      if (seen.has(k)) continue;
      seen.add(k);
      cleaned.push(name);
    }
    add("class_instructors", cleaned);
  }
  if (patch.featured !== undefined) add("featured", patch.featured);
  // Visibility, and the legacy boolean it supersedes. Handled as ONE branch so the
  // two columns cannot diverge — see 003_visibility.sql for why `published` is still
  // written at all.
  if (patch.visibility !== undefined && VISIBILITIES.includes(patch.visibility as never)) {
    add("visibility", patch.visibility);
    add("published", patch.visibility !== "hidden");
  } else if (patch.published !== undefined) {
    // Legacy boolean callers. Three rules, all load-bearing:
    //
    //  published=true  → never promotes. Un-hiding makes a project finished-but-closed,
    //    not visible to anyone new. It must also not DEMOTE something already more
    //    visible, which a plain assignment would: hide-then-show on a live project
    //    would quietly pull it off the gallery. The CASE preserves whatever visibility
    //    the row already has, and needs no extra read to do it.
    //
    //  the landing state for a previously-hidden row is 'restricted', NOT 'internal'.
    //    Since 005, 'internal' means "the whole BU community can see this". A boolean
    //    with no notion of tiers must never be able to make that claim — otherwise any
    //    legacy `published: true` write silently publishes a draft to the university.
    //    'restricted' is the honest landing: no longer a draft, nobody new can see it.
    //
    //  published=false → 'hidden' unconditionally. Hiding is unambiguous.
    add("published", patch.published);
    if (patch.published) {
      sets.push(
        `visibility = CASE WHEN visibility IN ('public', 'internal') THEN visibility ELSE 'restricted' END`
      );
    } else {
      add("visibility", "hidden");
    }
  }
  // Validated against the vocabulary here rather than relying on the CHECK
  // constraint: a bad value should be a clean no-op, not a 500 from Postgres.
  if (patch.status !== undefined && PROJECT_STATUSES.includes(patch.status as never)) {
    add("status", patch.status);
  }
  const cleanedRuns = patch.runs !== undefined ? cleanRuns(patch.runs) : undefined;
  if (cleanedRuns !== undefined) add("runs", JSON.stringify(cleanedRuns), "::jsonb");
  if (patch.blurbTerm !== undefined) add("blurb_term", canonicalTerm(patch.blurbTerm) || null);
  if (!sets.length) return true;
  vals.push(id);
  const where: string[] = [`id = $${vals.length}`];
  if (opts?.expectedUpdatedAt) {
    vals.push(opts.expectedUpdatedAt);
    where.push(
      `date_trunc('milliseconds', coalesce(CASE WHEN to_jsonb(projects) ? 'updated_at' THEN (to_jsonb(projects)->>'updated_at')::timestamptz END, created_at)) = date_trunc('milliseconds', $${vals.length}::timestamptz)`
    );
  }
  if (cleanedRuns === undefined) {
    const updated = await query<{ id: string }>(
      `UPDATE projects SET ${sets.join(", ")} WHERE ${where.join(" AND ")} RETURNING id`,
      vals
    );
    if (opts?.expectedUpdatedAt && !updated.length) return false;
    return true;
  }

  // Keep projects.runs and person_roles atomic so a transient failure never leaves
  // staff roles wiped while projects.runs was updated.
  await ensurePersonRolesTable();
  const { client, release } = await acquireClient();
  try {
    await client.query("BEGIN");
    const updated = await client.query<{ id: string }>(
      `UPDATE projects SET ${sets.join(", ")} WHERE ${where.join(" AND ")} RETURNING id`,
      vals
    );
    if (opts?.expectedUpdatedAt && !updated.rows.length) {
      await client.query("ROLLBACK").catch(() => {});
      return false;
    }
    if (updated.rows.length) {
      await syncProjectPersonRoles(id, cleanedRuns, client);
    }
    await client.query("COMMIT");
    return true;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    release();
  }
}

// --- Recently deleted + undo merge (project_trash, migration 018) -------------
// Deleting a project and merging two projects both used to destroy rows for good.
// Now each stores a snapshot first, in ONE transaction with the destructive
// writes, so it can be put back for TRASH_DAYS:
//   kind 'delete'  the project row + every row that pointed at it (Restore).
//   kind 'merge'   the absorbed project + its rows, the survivor's row before the
//                  merge, and what the merge moved or added (Undo merge).
// Snapshots hold students, contributor emails and Team IDs: ADMIN-ONLY. No API
// returns `snapshot`; listings return id/title/team/who/when only.
// S3 images are no longer deleted on delete/merge; they go when the record is
// purged (older than TRASH_DAYS, swept lazily on list and on delete), and only if
// no live project, upload request or other record still names them.
export const TRASH_DAYS = 30;
const TRASH_LIVE = `deleted_at > now() - interval '${TRASH_DAYS} days'`;

// Every table holding rows that point at a project, and the pointing column. The
// FKs cascade (schema.sql), so these are exactly what DELETE FROM projects takes.
// A new table that references projects(id) belongs here too.
const PROJECT_CHILDREN = [
  ["contributors", "project_id"],
  ["person_roles", "project_id"],
  ["upload_requests", "project_id"],
  ["pd_completions", "project_id"],
  ["project_suggestions", "project_id"],
  ["project_aliases", "project_id"],
  ["project_redirects", "to_id"],
] as const;
type ChildTable = (typeof PROJECT_CHILDREN)[number][0];
type Row = Record<string, unknown>;
type Children = Record<ChildTable, Row[]>;

// What a record's snapshot holds. A delete record has project + children; a merge
// record adds the rest.
interface TrashSnapshot {
  project: Row;
  children: Children;
  /** Merge: the survivor's row before the merge. */
  survivor?: Row;
  /** Merge, records before survivorRoles: person_roles ids it inserted on the survivor. */
  addedRoles?: string[];
  /** Merge: the survivor's roles (person_id, term, role) before it. */
  survivorRoles?: Row[];
  /** Merge: the survivor row as the merge left it (see SURVIVOR_UNCHANGED). */
  survivorAfter?: Row;
  /** Merge: project_aliases rows, as they were before, for every key it touched. */
  aliasBefore?: Row[];
  /** Merge: alias keys it created that had no row before. */
  aliasAdded?: string[];
}

const ensureTrashTables = createSchemaGuard("trash_tables", async () => {
  // The child tables are lazy too; a snapshot query on a missing one aborts the txn.
  await ensureContributorsTable();
  await ensurePersonRolesTable();
  await ensureIngestTables();
  await ensureUploadRequestsTable();
  await ensurePdCompletionTable();
  await ensureSuggestionsTable();
  await ensurePeopleMergesTable(); // person_roles follow people merges on restore
  // Mirrors db/migrations/018_project_trash.sql.
  await query(
    `CREATE TABLE IF NOT EXISTS project_trash (
       id            bigserial PRIMARY KEY,
       kind          text NOT NULL CHECK (kind IN ('delete', 'merge')),
       project_id    text NOT NULL,          -- the deleted (or absorbed) project's id
       title         text NOT NULL,
       owner_org     text NOT NULL,          -- that project's team
       survivor_id   text,                   -- merge only
       survivor_hash text,                   -- merge only: md5 of the survivor row right after
       deleted_by    text,
       deleted_at    timestamptz NOT NULL DEFAULT now(),
       snapshot      jsonb NOT NULL
     )`
  );
  await query(`CREATE INDEX IF NOT EXISTS idx_project_trash_kind ON project_trash (kind, deleted_at)`);
  await query(`CREATE INDEX IF NOT EXISTS idx_project_trash_survivor ON project_trash (survivor_id)`);
});

async function snapshotChildren(c: DatabaseClient, id: string): Promise<Children> {
  const out = {} as Children;
  for (const [t, col] of PROJECT_CHILDREN) {
    await c.query(`SAVEPOINT snap_${t}`);
    try {
      const { rows } = await c.query<{ r: Row[] }>(
        `SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') AS r FROM ${t} x WHERE ${col} = $1`,
        [id]
      );
      await c.query(`RELEASE SAVEPOINT snap_${t}`);
      out[t] = rows[0].r;
    } catch (err: unknown) {
      await c.query(`ROLLBACK TO SAVEPOINT snap_${t}`).catch(() => {});
      if ((err as { code?: string })?.code === "42P01") {
        out[t] = [];
      } else {
        throw err;
      }
    }
  }
  return out;
}

// The snapshot's columns that still exist (a column added since gets its default,
// a dropped one is ignored). Names come from the catalog, never from the snapshot.
async function liveColumns(c: DatabaseClient, table: string, row: Row): Promise<string[]> {
  const { rows } = await c.query<{ c: string }>(
    `SELECT column_name AS c FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = $1 ORDER BY ordinal_position`,
    [table]
  );
  return rows.map((r) => r.c).filter((k) => k in row).map((k) => `"${k}"`);
}

/** Re-insert snapshot rows (all from one to_jsonb, so one shape). Returns rows inserted. */
async function insertRows(c: DatabaseClient, table: string, rows: Row[] | undefined, where = "TRUE"): Promise<number> {
  if (!rows?.length) return 0;
  const cols = (await liveColumns(c, table, rows[0])).join(", ");
  const r = await c.query(
    `INSERT INTO ${table} (${cols})
     SELECT ${cols} FROM jsonb_populate_recordset(null::${table}, $1::jsonb) r WHERE ${where}
     ON CONFLICT DO NOTHING`,
    [JSON.stringify(rows)]
  );
  return r.rowCount ?? 0;
}

// Rows whose other end is gone by restore time are skipped, not fatal.
const CHILD_WHERE: Partial<Record<ChildTable, string>> = {
  person_roles: "EXISTS (SELECT 1 FROM people WHERE people.id = r.person_id)",
  // An old link whose id is a live project again resolves to that project.
  project_redirects: "NOT EXISTS (SELECT 1 FROM projects WHERE projects.id = r.from_id)",
};

// person_roles rows with each person_id carried along the people merges made since
// (source -> target, not undone, chains followed), so a role isn't skipped because
// its person was merged away. A person deleted outright has no live end: their rows
// are dropped, as the cascade would have dropped them on a live project.
async function livePeople(c: DatabaseClient, rows: Row[] | undefined): Promise<Row[]> {
  if (!rows?.length) return [];
  const { rows: m } = await c.query<{ id: string; live: string }>(
    `WITH RECURSIVE ch(id, cur, n) AS (
       SELECT x, x, 0 FROM unnest($1::bigint[]) x
       UNION ALL
       SELECT ch.id, pm.target_id, ch.n + 1 FROM ch
         JOIN people_merges pm ON pm.source_id = ch.cur AND pm.undone_at IS NULL
        WHERE ch.n < 20 AND NOT EXISTS (SELECT 1 FROM people WHERE people.id = ch.cur))
     SELECT DISTINCT ON (ch.id) ch.id, ch.cur AS live
       FROM ch JOIN people ON people.id = ch.cur ORDER BY ch.id, ch.n DESC`,
    [[...new Set(rows.map((r) => String(r.person_id)))]]
  );
  const to = new Map(m.map((r) => [String(r.id), Number(r.live)]));
  return rows.filter((r) => to.has(String(r.person_id))).map((r) => ({ ...r, person_id: to.get(String(r.person_id)) }));
}

// The survivor (p) is still as merge record t left it. Records with survivorAfter
// compare only the columns both have, so adding or dropping a projects column
// doesn't read as an edit; older records only have the whole-row hash.
const SURVIVOR_UNCHANGED = `CASE WHEN t.snapshot ? 'survivorAfter'
  THEN NOT EXISTS (SELECT 1 FROM jsonb_each(t.snapshot->'survivorAfter') a
                    WHERE to_jsonb(p) ? a.key AND to_jsonb(p)->a.key IS DISTINCT FROM a.value)
  ELSE t.survivor_hash = md5(to_jsonb(p)::text) END`;

// A contributor as the edit form and close-out see it (both rewrite rows with new ids).
const contributorKey = (r: Row) =>
  [canonicalTerm(r.term as string | null), r.first_name, r.last_name, r.github_username, r.email]
    .map((v) => String(v ?? "").trim().toLowerCase()).join("\u0000");

/**
 * Remove records matching `where`, then their S3 images that nothing names any
 * more: no project, no upload request, no remaining record.
 */
async function dropTrash(where: string, params: unknown[]): Promise<number> {
  const gone = await query<{ keys: string[] | null }>(
    `DELETE FROM project_trash WHERE ${where}
     RETURNING ARRAY(SELECT jsonb_array_elements_text(
       jsonb_path_query_array(snapshot, '$.project.images[*]') ||
       jsonb_path_query_array(snapshot, '$.children.upload_requests[*].images[*]'))) AS keys`,
    params
  );
  const keys = [...new Set(gone.flatMap((g) => g.keys ?? []))];
  if (keys.length) {
    const unused = await query<{ k: string }>(
      `SELECT k FROM unnest($1::text[]) k
        WHERE NOT EXISTS (SELECT 1 FROM projects WHERE k = ANY(images))
          AND NOT EXISTS (SELECT 1 FROM upload_requests WHERE k = ANY(images))
          AND NOT EXISTS (SELECT 1 FROM project_trash t
                           WHERE jsonb_path_exists(t.snapshot, '$.** ? (@ == $k)', jsonb_build_object('k', k)))`,
      [keys]
    );
    for (const { k } of unused) {
      try { await deleteObject(k); } catch { /* orphan tolerated */ }
    }
  }
  return gone.length;
}

/** Sweep records older than TRASH_DAYS. Best-effort: never fails the caller. */
async function purgeTrash(): Promise<void> {
  try {
    await dropTrash(`NOT (${TRASH_LIVE})`, []);
  } catch (e) {
    console.error("[trash] purge failed", e);
  }
}

/** Delete a project into Recently deleted. False when it does not exist. */
export async function removeProject(id: string, deletedBy: string): Promise<boolean> {
  await ensureTrashTables();
  const { client, release } = await acquireClient();
  try {
    await client.query("BEGIN");
    // FOR UPDATE: a concurrent child insert (its FK check takes KEY SHARE) waits for
    // us and then fails, so the snapshot holds every row the cascade removes.
    const { rows } = await client.query<{ row: Row }>(
      `SELECT to_jsonb(p) AS row FROM projects p WHERE id = $1 FOR UPDATE`,
      [id]
    );
    const row = rows[0]?.row;
    if (!row) {
      await client.query("ROLLBACK");
      return false;
    }
    const snapshot: TrashSnapshot = { project: row, children: await snapshotChildren(client, id) };
    await client.query(
      `INSERT INTO project_trash (kind, project_id, title, owner_org, deleted_by, snapshot)
       VALUES ('delete', $1, $2, $3, $4, $5::jsonb)`,
      [id, String(row.title || id), String(row.owner_org || "spark"), deletedBy, JSON.stringify(snapshot)]
    );
    await client.query(`DELETE FROM projects WHERE id = $1`, [id]);
    // project_aliases has no FK where it was created lazily; the snapshot has them.
    await client.query(`DELETE FROM project_aliases WHERE project_id = $1`, [id]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await release();
  }
  await purgeTrash();
  return true;
}

export interface TrashedProject {
  id: number;
  projectId: string;
  title: string;
  ownerOrg: string;
  deletedBy: string | null;
  deletedAt: string;
  /** Its visibility when deleted: Restore brings it back with this one. */
  visibility: string;
}

const isoOf = (v: Date | string) => (v instanceof Date ? v.toISOString() : String(v));

/** Recently deleted, newest first: the actor's team (supers: all). Metadata only. */
export async function listTrash(actor: Actor): Promise<TrashedProject[]> {
  await ensureTrashTables();
  await purgeTrash();
  const rows = await query<{ id: string; project_id: string; title: string; owner_org: string; deleted_by: string | null; deleted_at: Date | string; visibility: string | null }>(
    `SELECT id, project_id, title, owner_org, deleted_by, deleted_at, snapshot->'project'->>'visibility' AS visibility
       FROM project_trash
      WHERE kind = 'delete' AND ${TRASH_LIVE} AND ($1 OR owner_org = $2)
      ORDER BY deleted_at DESC LIMIT 500`,
    [actor.isSuper, actor.org]
  );
  return rows.map((r) => ({
    id: Number(r.id), projectId: r.project_id, title: r.title, ownerOrg: r.owner_org,
    deletedBy: r.deleted_by, deletedAt: isoOf(r.deleted_at), visibility: r.visibility ?? "hidden",
  }));
}

export type TrashFailure = "missing" | "forbidden" | "taken" | "survivor-gone" | "edited";
export type TrashOutcome =
  | { ok: true; kind: "delete" | "merge"; projectId: string; title: string; survivorId: string | null }
  | { ok: false; reason: TrashFailure; detail?: string };

/**
 * Restore a deleted project, or undo a merge. One transaction; the record is
 * locked first, so two clicks can't both apply it. Refuses with nothing written
 * when the id or an import alias is taken again, or, for a merge, when the
 * survivor changed since: its row hash no longer matches the one stored right
 * after the merge (projects has no updated_at; a hash also ignores no-op writes).
 */
export async function restoreFromTrash(trashId: number, actor: Actor): Promise<TrashOutcome> {
  await ensureTrashTables();
  const { client, release } = await acquireClient();
  const fail = async (reason: TrashFailure, detail?: string): Promise<TrashOutcome> => {
    await client.query("ROLLBACK");
    return { ok: false, reason, detail };
  };
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{
      kind: "delete" | "merge"; project_id: string; title: string; owner_org: string;
      survivor_id: string | null; survivor_hash: string | null; snapshot: TrashSnapshot;
    }>(
      `SELECT kind, project_id, title, owner_org, survivor_id, survivor_hash, snapshot
         FROM project_trash WHERE id = $1 AND ${TRASH_LIVE} FOR UPDATE`,
      [trashId]
    );
    const t = rows[0];
    if (!t) return fail("missing");
    const snap = t.snapshot;
    const id = t.project_id;
    const sid = t.survivor_id;

    if (t.kind === "delete") {
      if (!canEdit(actor, t.owner_org)) return fail("forbidden");
    } else {
      const s = await client.query<{ owner_org: string | null; unchanged: boolean }>(
        `SELECT p.owner_org, ${SURVIVOR_UNCHANGED} AS unchanged
           FROM projects p, project_trash t WHERE p.id = $1 AND t.id = $2 FOR UPDATE OF p`,
        [sid, trashId]
      );
      const sv = s.rows[0];
      if (!sv) return fail("survivor-gone");
      // Whoever may merge these two may un-merge them.
      if (!canMerge(actor, sv.owner_org ?? "spark", t.owner_org)) return fail("forbidden");
      if (!sv.unchanged) return fail("edited");
    }

    // The id and the import aliases must be free. A restore never steals one.
    // (For a merge, the absorbed project's keys sit on the survivor until below.)
    const ownKeys = (t.kind === "delete" ? snap.children.project_aliases : snap.aliasBefore ?? [])
      .filter((a) => a.project_id === id)
      .map((a) => String(a.name_key));
    const clash = await client.query<{ name_key: string }>(
      `SELECT name_key FROM project_aliases
        WHERE name_key = ANY($1::text[]) AND project_id IS DISTINCT FROM $2`,
      [ownKeys, sid]
    );
    if (clash.rows.length) {
      return fail("taken", `another project now has its import name (${clash.rows.map((r) => r.name_key).join(", ")})`);
    }
    // ponytail: an alias inserted between this check and the insert below is kept
    // and ours is skipped (ON CONFLICT DO NOTHING); the project still comes back.
    if (!(await insertRows(client, "projects", [snap.project]))) {
      return fail("taken", `another project now uses its address, /projects/${id}`);
    }

    if (t.kind === "delete") {
      for (const [table] of PROJECT_CHILDREN) {
        const rows = table === "person_roles" ? await livePeople(client, snap.children[table]) : snap.children[table];
        await insertRows(client, table, rows, CHILD_WHERE[table]);
      }
    } else {
      // Every contributor the merge moved must still be on the survivor, by id or,
      // after the edit form or a close-out rewrote the rows with new ids, by content.
      // One that was removed or edited since can't go back faithfully: refuse.
      const onSurvivor = (await client.query<Row>(
        `SELECT id, term, first_name, last_name, github_username, email FROM contributors WHERE project_id = $1`,
        [sid]
      )).rows;
      const used = new Set<string>();
      const claim = (m: Row, sameId: boolean) => {
        const r = onSurvivor.find((r) => !used.has(String(r.id)) && (!sameId || String(r.id) === String(m.id))
          && contributorKey(r) === contributorKey(m));
        if (r) used.add(String(r.id));
        return !!r;
      };
      // Same id first, so a rewritten duplicate can't claim a row an untouched one owns.
      const unmatched = snap.children.contributors.filter((m) => !claim(m, true)).filter((m) => !claim(m, false));
      if (unmatched.length) {
        const c = unmatched[0];
        const who = [c.first_name, c.last_name, c.email && `<${c.email}>`].filter(Boolean).join(" ") || c.github_username || "a contributor";
        return fail("edited", `${who} (${c.term ?? "no term"}), a contributor it brought, was removed or edited there since`);
      }
      // Survivor back to its pre-merge row (every column but the key).
      const cols = (await liveColumns(client, "projects", snap.survivor!)).filter((c) => c !== `"id"`).join(", ");
      await client.query(
        `UPDATE projects SET (${cols}) = (SELECT ${cols} FROM jsonb_populate_record(null::projects, $1::jsonb)) WHERE id = $2`,
        [JSON.stringify(snap.survivor), sid]
      );
      // Move back what the merge moved, where it is still on the survivor. Rows
      // added to the survivor since stay there.
      const col = (k: ChildTable, f: string) => snap.children[k].map((r) => String(r[f]));
      await client.query(
        `UPDATE contributors SET project_id = $1 WHERE project_id = $2 AND id = ANY($3::bigint[])`,
        [id, sid, [...used]]
      );
      await client.query(
        `UPDATE upload_requests SET project_id = $1 WHERE project_id = $2 AND token = ANY($3::text[])`,
        [id, sid, col("upload_requests", "token")]
      );
      // Roles: the merge copied the absorbed project's roles onto the survivor. Take
      // off the copies the survivor didn't already hold, matched by content (ids
      // change when a person merge re-inserts them), with people merged away since
      // followed to whoever they were merged into.
      const absorbedRoles = await livePeople(client, snap.children.person_roles);
      if (snap.survivorRoles) {
        const roleKey = (r: Row) => `${r.person_id}|${r.term}|${r.role}`;
        const had = new Set((await livePeople(client, snap.survivorRoles)).map(roleKey));
        await client.query(
          `DELETE FROM person_roles pr USING jsonb_to_recordset($2::jsonb) AS r(person_id bigint, term text, role text)
            WHERE pr.project_id = $1 AND pr.person_id = r.person_id AND pr.term = r.term AND pr.role = r.role`,
          [sid, JSON.stringify(absorbedRoles.filter((r) => !had.has(roleKey(r))))]
        );
      } else {
        // ponytail: records written before survivorRoles existed only have ids.
        await client.query(
          `DELETE FROM person_roles WHERE project_id = $1 AND id = ANY($2::bigint[])`,
          [sid, snap.addedRoles ?? []]
        );
      }
      await insertRows(client, "person_roles", absorbedRoles, CHILD_WHERE.person_roles);
      // These were deleted with the absorbed row (the merge didn't move them).
      for (const table of ["pd_completions", "project_suggestions"] as const) {
        await insertRows(client, table, snap.children[table], CHILD_WHERE[table]);
      }
      // Import aliases the merge re-pointed or added go back to how they were.
      const touched = (snap.aliasBefore ?? []).map((a) => String(a.name_key)).concat(snap.aliasAdded ?? []);
      await client.query(
        `DELETE FROM project_aliases WHERE project_id = $1 AND name_key = ANY($2::text[])`,
        [sid, touched]
      );
      await insertRows(client, "project_aliases", snap.aliasBefore,
        "EXISTS (SELECT 1 FROM projects WHERE projects.id = r.project_id)");
      // Old links to the absorbed project work again; chains collapsed onto it return.
      await client.query(`DELETE FROM project_redirects WHERE from_id = $1 AND to_id = $2`, [id, sid]);
      await client.query(
        `UPDATE project_redirects SET to_id = $1 WHERE to_id = $2 AND from_id = ANY($3::text[])`,
        [id, sid, col("project_redirects", "from_id")]
      );
    }
    await client.query(`DELETE FROM project_trash WHERE id = $1`, [trashId]);
    await client.query("COMMIT");
    return { ok: true, kind: t.kind, projectId: id, title: t.title, survivorId: sid };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await release();
  }
}

/** "Delete forever" for one Recently deleted row (never a merge record). */
export async function deleteTrashForever(trashId: number, actor: Actor): Promise<"ok" | "missing" | "forbidden"> {
  await ensureTrashTables();
  const rows = await query<{ owner_org: string }>(
    `SELECT owner_org FROM project_trash WHERE id = $1 AND kind = 'delete'`,
    [trashId]
  );
  if (!rows[0]) return "missing";
  if (!canEdit(actor, rows[0].owner_org)) return "forbidden";
  return (await dropTrash(`id = $1 AND kind = 'delete'`, [trashId])) ? "ok" : "missing";
}

export interface MergeRecord {
  id: number;
  /** The absorbed project's title. */
  title: string;
  at: string;
  by: string | null;
  /** The absorbed project's team (undo needs canMerge across both teams). */
  ownerOrg: string;
  /** Why it can't be undone right now, or null. "team" is set by the page, not here. */
  blocker: "edited" | "taken" | "team" | null;
}

/** Merges into this project still inside TRASH_DAYS, newest first. Metadata only. */
export async function listProjectMerges(survivorId: string): Promise<MergeRecord[]> {
  try {
    const rows = await query<{ id: string; title: string; owner_org: string; deleted_at: Date | string; deleted_by: string | null; unchanged: boolean; taken: boolean }>(
      `SELECT t.id, t.title, t.owner_org, t.deleted_at, t.deleted_by,
              ${SURVIVOR_UNCHANGED} AS unchanged,
              EXISTS (SELECT 1 FROM projects x WHERE x.id = t.project_id) AS taken
         FROM project_trash t JOIN projects p ON p.id = t.survivor_id
        WHERE t.kind = 'merge' AND t.survivor_id = $1
          AND t.deleted_at > now() - interval '${TRASH_DAYS} days'
        ORDER BY t.deleted_at DESC`,
      [survivorId]
    );
    return rows.map((r) => ({
      id: Number(r.id), title: r.title, ownerOrg: r.owner_org, by: r.deleted_by, at: isoOf(r.deleted_at),
      blocker: r.taken ? "taken" : r.unchanged ? null : "edited",
    }));
  } catch (e) {
    if ((e as { code?: string })?.code === "42P01") return []; // nothing merged yet
    throw e;
  }
}

// Scalar project-level winners the merge modal resolved. Anything omitted falls
// back to the populated side (survivor wins ties). Per-semester data (runs/roles/
// PD, contributors, role timeline) is NOT here — it combines automatically.
export interface MergeResolution {
  title?: string;
  blurb?: string;
  // True when the chosen blurb is the absorbed project's — its blurb_term +
  // blurb_locked then travel with it (provenance follows the text).
  blurbFromAbsorbed?: boolean;
  partner?: string;
  clientType?: string;
  repoUrl?: string | null;
  prodUrl?: string | null;
  driveUrl?: string | null;
  techNote?: string | null;
  featured?: boolean;
  published?: boolean;
  // Which side's visibility to keep. Only honoured when it is one of the two
  // rows' current values, so a merge can never invent a state neither side had.
  visibility?: Visibility;
}


// Merge the ABSORBED project into the SURVIVOR, then delete the absorbed record.
// Per-semester data combines automatically (each run keeps its own team); only the
// project-level scalars in `resolution` were chosen by the admin. Atomic: one
// transaction, mirroring mergePeople. Returns false if either id is missing.
export type MergeOutcome =
  | { ok: true; undoId: number }
  | { ok: false; reason: "missing" | "cross-org" };

export async function mergeProjects(
  survivorId: string,
  absorbedId: string,
  resolution: MergeResolution,
  actor: Actor
): Promise<MergeOutcome> {
  if (survivorId === absorbedId) return { ok: false, reason: "missing" };
  // Idempotent table guards BEFORE the txn (a missing relation would abort it).
  await ensureContributorsTable();
  await ensurePersonRolesTable();
  await ensureIngestTables(); // project_aliases
  await ensureUploadRequestsTable(); // wrap-ups follow the merge
  await ensureTrashTables(); // the undo record (+ the child tables it snapshots)

  type RawRow = {
    id: string; title: string; blurb: string; blurb_term: string | null;
    blurb_locked: boolean; partner: string; client_type: string;
    contact: string | null; contacts: ProjectContact[] | null;
    tech: string[] | null; images: string[] | null;
    repo_url: string | null; prod_url: string | null; drive_url: string | null;
    tech_note: string | null; featured: boolean; published: boolean;
    visibility: string | null; runs: Run[] | null;
    surfaces: string[] | null; owner_org: string | null;
    aliases: string[] | null;
    topics: string[] | null;
    datasets: ProjectDataset[] | null;
    client_url: string | null;
    client_desc: string | null;
    code_private: boolean | null;
  };

  const nz = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

  const { client, release } = await acquireClient();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<RawRow>(
      `SELECT id, title, blurb, blurb_term, blurb_locked, partner, client_type,
              contact, contacts, tech, images, repo_url, prod_url, drive_url,
              tech_note, featured, published, visibility, runs, surfaces, owner_org, aliases,
              topics, datasets, client_url, client_desc, code_private
         FROM projects WHERE id = ANY($1)
         ORDER BY id
         FOR UPDATE`,
      [[survivorId, absorbedId]]
    );
    const survivor = rows.find((r) => r.id === survivorId);
    const absorbed = rows.find((r) => r.id === absorbedId);
    if (!survivor || !absorbed) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "missing" };
    }

    // Two-sided authority check, deliberately INSIDE the transaction and against
    // the rows we just SELECTed. The route also guards, but only this check is
    // race-free: a pre-check via getProjectAdmin reads outside the txn and could be
    // invalidated by a concurrent ownership reassignment before the UPDATE lands.
    // A merge deletes the absorbed project, so a one-sided check would let a scoped
    // admin destroy the other team's record.
    //
    // FOR UPDATE is what actually makes that true. Being inside the transaction is
    // not sufficient on its own: under READ COMMITTED an unlocked SELECT lets a
    // concurrent `UPDATE projects SET owner_org = …` commit between this read and
    // the UPDATE below, and the merge would then proceed on ownership that no longer
    // holds. ORDER BY id fixes the lock order so two merges over the same pair
    // queue instead of deadlocking.
    if (
      !canMerge(
        actor,
        survivor.owner_org ?? "spark",
        absorbed.owner_org ?? "spark"
      )
    ) {
      await client.query("ROLLBACK");
      return { ok: false, reason: "cross-org" };
    }

    // Undo snapshot (see restoreFromTrash), taken before anything is written.
    const full = await client.query<{ id: string; row: Row }>(
      `SELECT id, to_jsonb(p) AS row FROM projects p WHERE id = ANY($1)`,
      [[survivorId, absorbedId]]
    );
    const undo: TrashSnapshot = {
      project: full.rows.find((r) => r.id === absorbedId)!.row,
      survivor: full.rows.find((r) => r.id === survivorId)!.row,
      children: await snapshotChildren(client, absorbedId),
    };
    undo.survivorRoles = (await client.query<Row>(
      `SELECT person_id, term, role FROM person_roles WHERE project_id=$1`, [survivorId]
    )).rows;

    // Scalars: resolution wins; else the populated side (survivor on tie).
    const title = resolution.title ?? (survivor.title || absorbed.title);
    const blurb = resolution.blurb ?? (survivor.blurb || absorbed.blurb);
    // Blurb provenance follows the chosen text: explicit flag from the modal, or
    // (when neither was chosen) whichever side actually supplied the blurb.
    const blurbFromAbsorbed =
      resolution.blurbFromAbsorbed ?? (!survivor.blurb?.trim() && !!absorbed.blurb?.trim());
    const blurbTerm = blurbFromAbsorbed ? absorbed.blurb_term : survivor.blurb_term;
    const blurbLocked = blurbFromAbsorbed ? absorbed.blurb_locked : survivor.blurb_locked;
    const partner = resolution.partner ?? (survivor.partner || absorbed.partner);
    const clientType = resolution.clientType ?? (survivor.client_type || absorbed.client_type);
    const repoUrl = resolution.repoUrl !== undefined ? resolution.repoUrl : (nz(survivor.repo_url) ?? nz(absorbed.repo_url));
    const prodUrl = resolution.prodUrl !== undefined ? resolution.prodUrl : (nz(survivor.prod_url) ?? nz(absorbed.prod_url));
    const driveUrl = resolution.driveUrl !== undefined ? resolution.driveUrl : (nz(survivor.drive_url) ?? nz(absorbed.drive_url));
    const techNote = resolution.techNote !== undefined ? resolution.techNote : (nz(survivor.tech_note) ?? nz(absorbed.tech_note));
    const featured = resolution.featured !== undefined ? resolution.featured : survivor.featured;
    const publishedIn = resolution.published !== undefined ? resolution.published : survivor.published;
    // Visibility: the side the modal picked, else the legacy boolean path. Same
    // non-demoting rule as updateProject: a merge must not silently pull a live
    // project off the gallery, and it must never promote one onto it.
    const survivorVis = survivor.visibility ?? (survivor.published ? "internal" : "hidden");
    const absorbedVis = absorbed.visibility ?? (absorbed.published ? "internal" : "hidden");
    const visibility =
      resolution.visibility && [survivorVis, absorbedVis].includes(resolution.visibility)
        ? resolution.visibility
        : mergedVisibility(survivorVis as Visibility, publishedIn);
    // Legacy boolean is derived, never resolved separately, so the two can't drift.
    const published = visibility !== "hidden";
    const contact = nz(survivor.contact) ?? nz(absorbed.contact);

    // Per-semester data combines automatically.
    const runs = cleanRuns(mergeRunLists(survivor.runs ?? [], absorbed.runs ?? []));
    // tech union (case-insensitive dedupe, preserve original casing).
    const techSeen = new Set<string>();
    const tech: string[] = [];
    for (const t of [...(survivor.tech ?? []), ...(absorbed.tech ?? [])]) {
      const k = t.trim().toLowerCase();
      if (t.trim() && !techSeen.has(k)) { techSeen.add(k); tech.push(t.trim()); }
    }
    // contacts union by name+email.
    const cSeen = new Set<string>();
    const contacts: ProjectContact[] = [];
    for (const c of [...(survivor.contacts ?? []), ...(absorbed.contacts ?? [])]) {
      const k = `${(c.name || "").trim().toLowerCase()}|${(c.email || "").trim().toLowerCase()}`;
      if ((c.name || c.email) && !cSeen.has(k)) { cSeen.add(k); contacts.push(c); }
    }
    // images: survivor first, dedupe, cap at the 4-slot limit (bare keys).
    const images = [...new Set([...(survivor.images ?? []), ...(absorbed.images ?? [])])].slice(0, 4);

    // surfaces UNION. Previously `surfaces` was simply absent from the UPDATE
    // below, so a merge silently dropped the absorbed project's gallery
    // membership. Union rather than survivor-wins: a merge is a record-keeping
    // operation and must not remove a project from a gallery someone deliberately
    // put it in. Safe because surfaces grants no authority — owner_org does.
    // Never emptied, mirroring the fallback in PATCH /api/projects/[id].
    const surfaces = [
      ...new Set([...(survivor.surfaces ?? []), ...(absorbed.surfaces ?? [])]),
    ].filter((s) => SURFACE_KEYS.includes(s));

    // aliases UNION, plus the losing title: after a merge the absorbed project's
    // name is exactly an "old name it was known by", and must stay searchable.
    const aliases = normalizeAliases(
      [...(survivor.aliases ?? []), survivor.title, absorbed.title, ...(absorbed.aliases ?? [])],
      title
    );

    // topics UNION (case-insensitive dedupe, preserve survivor ordering & casing).
    const topicSeen = new Set<string>();
    const topics: string[] = [];
    for (const t of [...(survivor.topics ?? []), ...(absorbed.topics ?? [])]) {
      const trimmed = t.trim();
      const k = trimmed.toLowerCase();
      if (trimmed && !topicSeen.has(k)) {
        topicSeen.add(k);
        topics.push(trimmed);
      }
    }

    // datasets UNION by normalized label+url (survivor wins ordering).
    const dSeen = new Set<string>();
    const datasets: ProjectDataset[] = [];
    for (const d of [...(survivor.datasets ?? []), ...(absorbed.datasets ?? [])]) {
      const label = (d?.label ?? "").trim();
      const url = (d?.url ?? "").trim();
      const k = `${label.toLowerCase()}|${url.toLowerCase()}`;
      if ((label || url) && !dSeen.has(k)) {
        dSeen.add(k);
        datasets.push({ ...d, label, url });
      }
    }

    // Client metadata: preserve populated values (survivor wins ties).
    const clientUrl = nz(survivor.client_url) ?? nz(absorbed.client_url);
    const clientDesc = nz(survivor.client_desc) ?? nz(absorbed.client_desc);
    // Fail-closed privacy: if either side marked code private, keep it private.
    const codePrivate = Boolean(survivor.code_private || absorbed.code_private);

    // owner_org is NOT merged: the surviving record keeps its own owner. Union is
    // meaningless for a single-valued authority field, and "the survivor keeps its
    // owner" is the only rule that needs no explanation later. Deliberately absent
    // from MergeResolution so the merge modal can never become a covert
    // ownership-transfer path — that's setProjectOwnerOrg, which is super-only.
    await client.query(
      `UPDATE projects SET
         title=$1, blurb=$2, blurb_term=$3, blurb_locked=$4, partner=$5, client_type=$6,
         contact=$7, contacts=$8::jsonb, tech=$9, images=$10, repo_url=$11, prod_url=$12,
         drive_url=$13, tech_note=$14, featured=$15, published=$16, runs=$17::jsonb,
         surfaces=$19, visibility=$20, aliases=$21,
         topics=$22, datasets=$23::jsonb, client_url=$24, client_desc=$25, code_private=$26
       WHERE id=$18`,
      [title, blurb, blurbTerm, blurbLocked, partner, clientType, contact,
       JSON.stringify(contacts), tech, images, repoUrl, prodUrl, driveUrl, techNote,
       featured, published, JSON.stringify(runs), survivorId,
       surfaces.length ? surfaces : ["spark"], visibility, aliases.slice(0, MAX_ALIASES),
       topics, JSON.stringify(datasets), clientUrl, clientDesc, codePrivate]
    );

    // `status` is deliberately absent from the UPDATE above, which means the
    // survivor keeps its own. That is correct and is NOT the same omission as the
    // surfaces bug fixed here earlier: surfaces is a set, so dropping the absorbed
    // project's memberships lost information and had to become a union. Pipeline
    // status is a single value — there is no defensible way to merge 'active' with
    // 'complete', and the survivor is the record that continues to exist.

    // Re-point per-semester satellites to the survivor.
    await client.query(`UPDATE contributors SET project_id=$1 WHERE project_id=$2`, [survivorId, absorbedId]);
    // Wrap-ups and screenshot requests move too: the FK cascades, so leaving them
    // would delete the absorbed project's sign-off history with it.
    await client.query(`UPDATE upload_requests SET project_id=$1 WHERE project_id=$2`, [survivorId, absorbedId]);
    await client.query(
      `INSERT INTO person_roles (person_id, project_id, term, role)
       SELECT person_id, $1, term, role FROM person_roles WHERE project_id=$2
       ON CONFLICT (person_id, project_id, term, role) DO NOTHING`,
      [survivorId, absorbedId]
    );
    await client.query(`DELETE FROM person_roles WHERE project_id=$1`, [absorbedId]);

    // Re-point existing aliases + add the absorbed title (and survivor's old title,
    // if it changed) so future PD syncs still match the merged project.
    const aliasKeys = new Set<string>();
    const ak = matchKey(absorbed.title);
    if (ak) aliasKeys.add(ak);
    if (title !== survivor.title) {
      const sk = matchKey(survivor.title);
      if (sk) aliasKeys.add(sk);
    }
    const touchedKeys = [...undo.children.project_aliases.map((a) => String(a.name_key)), ...aliasKeys];
    undo.aliasBefore = (await client.query<{ row: Row }>(
      `SELECT to_jsonb(a) AS row FROM project_aliases a WHERE name_key = ANY($1::text[])`,
      [touchedKeys]
    )).rows.map((r) => r.row);
    undo.aliasAdded = [...aliasKeys].filter((k) => !undo.aliasBefore!.some((a) => a.name_key === k));
    await client.query(`UPDATE project_aliases SET project_id=$1 WHERE project_id=$2`, [survivorId, absorbedId]);
    for (const k of aliasKeys) {
      await client.query(
        `INSERT INTO project_aliases (name_key, project_id) VALUES ($1,$2)
         ON CONFLICT (name_key) DO UPDATE SET project_id=EXCLUDED.project_id, created_at=now()`,
        [k, survivorId]
      );
    }

    // Redirect old links: /projects/<absorbed> → survivor. Collapse any existing
    // chain (rows that pointed AT the absorbed id now point at the survivor), drop
    // a stale row FROM the survivor, then map the absorbed id → survivor.
    await client.query(`UPDATE project_redirects SET to_id=$1 WHERE to_id=$2`, [survivorId, absorbedId]);
    await client.query(`DELETE FROM project_redirects WHERE from_id=$1`, [survivorId]);
    await client.query(
      `INSERT INTO project_redirects (from_id, to_id) VALUES ($1,$2)
       ON CONFLICT (from_id) DO UPDATE SET to_id=EXCLUDED.to_id, created_at=now()`,
      [absorbedId, survivorId]
    );

    await client.query(`DELETE FROM projects WHERE id=$1`, [absorbedId]);

    // The undo record. survivorAfter is the survivor row as the merge left it: any
    // later write to that row blocks the undo, which would otherwise overwrite it.
    // survivor_hash (the old whole-row check) is still written for older code.
    // The absorbed project's dropped images stay in S3 until the record is purged.
    const rec = await client.query<{ id: string }>(
      `INSERT INTO project_trash (kind, project_id, title, owner_org, survivor_id, survivor_hash, deleted_by, snapshot)
       SELECT 'merge', $1, $2, $3, $4, md5(to_jsonb(p)::text), $5,
              $6::jsonb || jsonb_build_object('survivorAfter', to_jsonb(p))
         FROM projects p WHERE p.id = $4
       RETURNING id`,
      [absorbedId, absorbed.title || absorbedId, absorbed.owner_org ?? "spark", survivorId, actor.email, JSON.stringify(undo)]
    );
    await client.query("COMMIT");
    return { ok: true, undoId: Number(rec.rows[0].id) };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await release();
  }
}

// Map of project id → the semester its current blurb came from (or null). Loaded
// once by the PD importer to keep the LATEST semester's blurb (see /api/import).
export async function getBlurbTermMap(): Promise<Map<string, string | null>> {
  const rows = await query<{ id: string; blurb_term: string | null }>(
    `SELECT id, blurb_term FROM projects`
  );
  return new Map(rows.map((r) => [r.id, r.blurb_term]));
}

// --- Ingestion reconciliation: import inbox + DB-backed aliases ---------------
// The futureproof half of the importer. Two problems the old "update-only" flow
// couldn't solve for an arbitrary semester/project:
//   (1) a tracker row that matches NO catalog project was silently dropped →
//       invisible forever. Now it lands in `import_inbox` so it is always
//       accounted for; an admin triages it (create / merge / dismiss).
//   (2) a project RENAMED on the tracker needed a hardcoded alias + a deploy.
//       Now "merge" writes a `project_aliases` row so the next sync auto-matches
//       — no code change. The code-level PROJECT_ALIASES is just the seed.
// Both tables are lazily created (mirrors people/upload_requests), so no
// migration-before-deploy ordering risk. Admin-only data — never public.
const ensureIngestTables = createSchemaGuard("ingest_tables", async () => {
  await query(
    `CREATE TABLE IF NOT EXISTS import_inbox (
       id         bigserial PRIMARY KEY,
       name_key   text NOT NULL,            -- matchKey(rawName); dedup across tabs/syncs
       raw_name   text NOT NULL,            -- original tracker project name
       partner    text,
       course     text,
       term       text,
       blurb      text,
       pd_url     text,
       tech_note  text,
       tech       text[] NOT NULL DEFAULT '{}',
       repo_url   text,
       roles      jsonb NOT NULL DEFAULT '{}',  -- {sparkProgramLead,pm,tpm,...}
       status     text NOT NULL DEFAULT 'pending', -- pending | dismissed
       org        text NOT NULL DEFAULT 'spark',  -- which team's feed produced it
       first_seen timestamptz NOT NULL DEFAULT now(),
       last_seen  timestamptz NOT NULL DEFAULT now(),
       seen_count int NOT NULL DEFAULT 1
     )`
  );
  // Keyed on (org, name_key), not name_key alone: two teams' trackers can hold a
  // project with the same normalized name, and a single-column key would make one
  // team's sync UPSERT onto the other team's inbox row.
  //
  // DO NOT re-add a UNIQUE index on name_key alone. Prod was found carrying the old
  // `idx_import_inbox_name_key` again after 001 had dropped it — almost certainly
  // because this lazy DDL ran from a pre-migration checkout against the prod
  // DATABASE_URL in .env.local. The two indexes coexisted silently until a genuine
  // cross-org row hit the stale one, which is a unique violation the
  // `ON CONFLICT (org, name_key)` below cannot catch: the PD sync would 500 on that
  // row. Re-running 001 drops it; the DROP is idempotent and safe to repeat.
  //
  // This MUST stay in step with atlas/db/migrations/001_owner_org.sql — on an
  // existing DB these are no-ops, but on a FRESH one this lazy DDL is the only
  // thing that runs, so a stale definition here silently recreates the old key.
  await query(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_import_inbox_org_name_key ON import_inbox (org, name_key)`
  );
  await query(
    `CREATE TABLE IF NOT EXISTS project_aliases (
       name_key   text PRIMARY KEY,         -- matchKey(trackerName)
       project_id text NOT NULL,            -- catalog id it resolves to
       created_at timestamptz NOT NULL DEFAULT now()
     )`
  );
  // When two records are MERGED, the absorbed slug is deleted; this maps its old
  // /projects/<from_id> URL to the survivor so old links 308-redirect instead of
  // 404ing. Chains are collapsed on write (see mergeProjects), so to_id is always
  // a live project, never another redirect.
  await query(
    `CREATE TABLE IF NOT EXISTS project_redirects (
       from_id    text PRIMARY KEY,         -- deleted (absorbed) slug
       to_id      text NOT NULL,            -- surviving project id
       created_at timestamptz NOT NULL DEFAULT now()
     )`
  );
});

// Resolve a slug that has no live project to its merge survivor (or null). Cheap,
// uncached — only hit on the 404 path of the public project page.
export async function getProjectRedirect(fromId: string): Promise<string | null> {
  await ensureIngestTables();
  const rows = await query<{ to_id: string }>(
    `SELECT to_id FROM project_redirects WHERE from_id = $1`,
    [fromId]
  );
  return rows[0]?.to_id ?? null;
}

// Per-role names carried alongside an inbox row, so create/merge can apply them
// without re-parsing. Empty/blank values are normalized to null before storage.
export interface InboxRoles {
  sparkProgramLead?: string | null;
  pm?: string | null;
  tpm?: string | null;
  seniorAdvisor?: string | null;
  techAdvisor?: string | null;
  eir?: string | null;
}
export interface InboxPayload {
  rawName: string;
  partner?: string | null;
  course?: string | null;
  term?: string | null;
  blurb?: string | null;
  pdUrl?: string | null;
  techNote?: string | null;
  tech?: string[];
  repoUrl?: string | null;
  roles?: InboxRoles;
}
export interface InboxRow extends InboxPayload {
  id: string; // bigserial — node-postgres returns as string
  nameKey: string;
  status: "pending" | "dismissed";
  /** Which team's feed produced this row. Triage uses THIS, not the acting
   *  admin's org, to decide who may act on it and what a created project ends up
   *  owned by. */
  org: string;
  seenCount: number;
  firstSeen: string;
  lastSeen: string;
}

const nz = (s: string | null | undefined): string | null => {
  const t = (s ?? "").trim();
  return t || null;
};

// Resolved alias map: code seed first, DB rows override/extend it. Keyed by
// matchKey form — the importer looks up aliasMap[matchKey(name)]. Loaded once
// per sync request.
export async function getAliasMap(): Promise<Record<string, string>> {
  await ensureIngestTables();
  const rows = await query<{ name_key: string; project_id: string }>(
    `SELECT name_key, project_id FROM project_aliases`
  );
  const map: Record<string, string> = { ...PROJECT_ALIASES };
  for (const r of rows) map[r.name_key] = r.project_id;
  return map;
}

export async function addAlias(nameKey: string, projectId: string): Promise<void> {
  await ensureIngestTables();
  await query(
    `INSERT INTO project_aliases (name_key, project_id) VALUES ($1, $2)
     ON CONFLICT (name_key) DO UPDATE SET project_id = EXCLUDED.project_id, created_at = now()`,
    [nameKey, projectId]
  );
}

// Record an unmatched tracker row. Idempotent on name_key: re-syncs refresh the
// payload (filling only blanks, never nulling good data) and bump seen_count. A
// row the admin DISMISSED stays dismissed even if it keeps appearing (status is
// not touched by the upsert).
// `org` identifies which team's feed produced the row. It comes from the caller
// (IMPORT_ORG for the Apps Script, the acting admin's org for a CSV import) and
// is what lets triage decide ownership WITHOUT trusting whoever happens to open
// the inbox — deriving it at triage time would let a CDS admin turn a
// Spark-sourced row into a CDS-owned project.
export async function upsertInboxRow(
  p: InboxPayload,
  org: string
): Promise<"inserted" | "updated" | "ignored"> {
  const nameKey = matchKey(p.rawName);
  // "ignored" rather than a silent void: the caller counts what it queued, and
  // a name that normalises to nothing was never queued. Reporting it as queued
  // sends an admin to the inbox looking for a row that does not exist.
  if (!nameKey) return "ignored";
  if (!ORGS.includes(org as never)) throw new Error(`Unknown org: ${org}`);
  await ensureIngestTables();
  // Keep only present roles, so the jsonb `roles || EXCLUDED.roles` merge below
  // can ADD newly-seen roles without a later blank cell nulling a prior one.
  const cleanRoles: Record<string, string> = {};
  for (const [k, v] of Object.entries(p.roles ?? {})) {
    const t = nz(v);
    if (t) cleanRoles[k] = t;
  }
  const rows = await query<{ inserted: boolean }>(
    `INSERT INTO import_inbox
       (name_key, raw_name, partner, course, term, blurb, pd_url, tech_note, tech, repo_url, roles, org)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12)
     -- Conflict target must match idx_import_inbox_org_name_key exactly; on
     -- (name_key) alone Postgres errors with "no unique or exclusion constraint
     -- matching the ON CONFLICT specification" and every sync 500s.
     ON CONFLICT (org, name_key) DO UPDATE SET
       raw_name  = EXCLUDED.raw_name,
       partner   = COALESCE(EXCLUDED.partner,   import_inbox.partner),
       course    = COALESCE(EXCLUDED.course,    import_inbox.course),
       term      = COALESCE(EXCLUDED.term,      import_inbox.term),
       blurb     = COALESCE(EXCLUDED.blurb,     import_inbox.blurb),
       pd_url    = COALESCE(EXCLUDED.pd_url,    import_inbox.pd_url),
       tech_note = COALESCE(EXCLUDED.tech_note, import_inbox.tech_note),
       tech      = CASE WHEN COALESCE(array_length(EXCLUDED.tech,1),0) > 0
                        THEN EXCLUDED.tech ELSE import_inbox.tech END,
       repo_url  = COALESCE(EXCLUDED.repo_url,  import_inbox.repo_url),
       roles     = import_inbox.roles || EXCLUDED.roles,
       last_seen = now(),
       seen_count = import_inbox.seen_count + 1
     -- xmax is 0 on a fresh insert and non-zero when the row already existed,
     -- which is the only way to tell a NEW inbox row from a re-seen one. The UI
     -- says "N new inbox rows"; without this every repeat sync would claim the
     -- whole feed was new.
     RETURNING (xmax = 0) AS inserted`,
    [
      nameKey,
      p.rawName,
      nz(p.partner),
      nz(p.course),
      nz(p.term),
      nz(p.blurb),
      nz(p.pdUrl),
      nz(p.techNote),
      p.tech ?? [],
      nz(p.repoUrl),
      JSON.stringify(cleanRoles),
      org,
    ]
  );
  return rows[0]?.inserted ? "inserted" : "updated";
}

interface InboxDbRow {
  id: string; // bigserial — node-postgres returns as string
  name_key: string;
  raw_name: string;
  partner: string | null;
  course: string | null;
  term: string | null;
  blurb: string | null;
  pd_url: string | null;
  tech_note: string | null;
  tech: string[];
  repo_url: string | null;
  roles: InboxRoles;
  status: "pending" | "dismissed";
  org: string | null;
  seen_count: number;
  first_seen: string;
  last_seen: string;
}
const toInboxRow = (r: InboxDbRow): InboxRow => ({
  id: r.id,
  nameKey: r.name_key,
  rawName: r.raw_name,
  partner: r.partner,
  course: r.course,
  term: r.term,
  blurb: r.blurb,
  pdUrl: r.pd_url,
  techNote: r.tech_note,
  tech: r.tech ?? [],
  repoUrl: r.repo_url,
  roles: r.roles ?? {},
  status: r.status,
  org: r.org ?? "spark",
  seenCount: r.seen_count,
  firstSeen: r.first_seen,
  lastSeen: r.last_seen,
});

// Scoped to the actor's org unless they're a super admin. Necessary regardless of
// ownership: inbox rows carry team-role names, which are admin-only PII belonging
// to whichever team's tracker produced them.
export async function listInbox(
  status: "pending" | "dismissed" | "all" = "pending",
  actor?: Actor
): Promise<InboxRow[]> {
  await ensureIngestTables();
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (status !== "all") {
    params.push(status);
    clauses.push(`status = $${params.length}`);
  }
  if (actor && !actor.isSuper) {
    params.push(actor.org);
    clauses.push(`org = $${params.length}`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = await query<InboxDbRow>(
    `SELECT * FROM import_inbox ${where} ORDER BY seen_count DESC, last_seen DESC`,
    params
  );
  return rows.map(toInboxRow);
}

export async function countInbox(): Promise<number> {
  await ensureIngestTables();
  const rows = await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM import_inbox WHERE status = 'pending'`
  );
  return Number(rows[0]?.n ?? 0);
}

// Status flips are org-scoped: the row's team-role names are the other team's
// admin-only PII, so a scoped admin must not be able to hide or resurface them.
// The org predicate is in the WHERE clause so the check can't race a concurrent
// change, and a no-op UPDATE is reported as `false`.
export async function dismissInboxRow(id: number, actor: Actor): Promise<boolean> {
  await ensureIngestTables();
  const rows = await query<{ id: string }>(
    `UPDATE import_inbox SET status = 'dismissed', last_seen = now()
      WHERE id = $1 AND ($3 OR org = $2) RETURNING id`,
    [id, actor.org, actor.isSuper]
  );
  return rows.length > 0;
}

async function getInboxRow(id: number): Promise<InboxRow | null> {
  await ensureIngestTables();
  const rows = await query<InboxDbRow>(`SELECT * FROM import_inbox WHERE id = $1`, [id]);
  return rows[0] ? toInboxRow(rows[0]) : null;
}

// Slugify a tracker name into a unique catalog id (matches the existing kebab id
// style). Dedups against existing ids with a numeric suffix.
async function uniqueProjectId(rawName: string, client?: DatabaseClient): Promise<string> {
  const base =
    rawName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/g, "") || "project";
  const sql = `SELECT id FROM projects WHERE id = $1 OR id LIKE $2`;
  const existing = client
    ? (await client.query<{ id: string }>(sql, [base, `${base}-%`])).rows
    : await query<{ id: string }>(sql, [base, `${base}-%`]);
  const taken = new Set(existing.map((r) => r.id));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const cand = `${base}-${n}`;
    if (!taken.has(cand)) return cand;
  }
}

// Resolve an inbox row's roles into PER-RUN role fields + ensure directory stubs.
// Roles are now per-semester, so the caller merges these onto the run for the
// row's term (createProjectFromInbox / mergeInboxRow).
async function inboxRoleRunFields(roles: InboxRoles | undefined): Promise<Partial<Run>> {
  const out: Partial<Run> = {};
  if (!roles) return out;
  const fields = ["sparkProgramLead", "pm", "tpm", "seniorAdvisor", "techAdvisor", "eir"] as const;
  for (const f of fields) {
    const v = nz(roles[f]);
    if (v) {
      (out[f] as string) = v;
      await upsertPersonStub(v);
    }
  }
  return out;
}

// Triage: CREATE a new (unpublished) catalog project from an inbox row, then
// remove the row. Unpublished so unreviewed data never hits the public site;
// the admin edits/publishes via the normal edit form. The new title === rawName,
// so matchKey(title) === the row's name_key → future syncs match it directly
// (no alias needed). Returns the new project id.
export async function createProjectFromInbox(
  id: number,
  actor: Actor
): Promise<string | null | "forbidden"> {
  const row = await getInboxRow(id);
  if (!row) return null;
  // The new project is owned by whichever team's FEED produced the row — never by
  // whoever happens to be triaging. Deriving ownership from the actor would let a
  // CDS admin turn a Spark-sourced row into a CDS-owned project, which is the same
  // identity laundering the importer fix closed, one step later.
  if (!canEdit(actor, row.org)) return "forbidden";
  const projectId = await createProjectFromPayload(row, row.org);
  await query(`DELETE FROM import_inbox WHERE id = $1`, [id]);
  return projectId;
}

/**
 * The creation half of inbox Create, shared with the PD import so both land a new
 * project in the same state. `org` must come from the server (the inbox row's feed,
 * or the acting admin's session). `status` is optional and validated by addProject;
 * visibility is never set here beyond what the inbox path always did.
 */
export async function createProjectFromPayload(
  row: InboxPayload,
  org: string,
  status?: string
): Promise<string> {
  const projectId = await uniqueProjectId(row.rawName);
  // Roles + PD link are per-semester — embed them on the run for this row's term.
  const roleFields = await inboxRoleRunFields(row.roles);
  const runs: Run[] =
    row.course || row.term
      ? [{
          term: row.term || "",
          course: row.course || "",
          discipline: disciplineFromCourse(row.course || ""),
          students: [],
          teamId: null,
          pdUrl: row.pdUrl || null,
          ...roleFields,
        }]
      : [];
  await addProject({
    id: projectId,
    title: row.rawName,
    blurb: row.blurb || "",
    clientType: "",
    partner: row.partner || "",
    tech: row.tech ?? [],
    images: [],
    runs,
    repoUrl: row.repoUrl,
    published: !!(row.blurb && row.blurb.trim()), // auto-publish when blurb present; stay draft otherwise
    custom: false,
    ownerOrg: org, // addProject derives surfaces from this
    status,
  });
  // addProject doesn't carry tech_note / blurb_term — apply via patch.
  const patch: ProjectPatch = {};
  if (row.techNote) patch.techNote = row.techNote;
  if (row.term) patch.blurbTerm = row.term;
  if (Object.keys(patch).length) await updateProject(projectId, patch);
  return projectId;
}

// Triage: MERGE an inbox row into an existing project — writes a durable alias
// (so the tracker name auto-matches next sync) and applies the row's payload to
// the project (fill-not-clobber, same rules as the importer), then removes the
// row. Returns false if either side is missing.
export async function mergeInboxRow(
  id: number,
  projectId: string,
  actor: Actor
): Promise<boolean | "forbidden"> {
  const row = await getInboxRow(id);
  if (!row) return false;
  const target = await getProjectAdmin(projectId);
  if (!target) return false;

  // BOTH sides, and checked BEFORE addAlias below. Ordering is load-bearing: the
  // alias is durable, and one pointing at the other team's project would make every
  // FUTURE sync match it, permanently defeating the importer's org pre-filter. A
  // late check would leave that alias behind even on a rejected merge.
  if (!canEdit(actor, row.org) || !canEdit(actor, target.ownerOrg ?? "spark")) {
    return "forbidden";
  }

  await addAlias(row.nameKey, projectId);

  const patch: ProjectPatch = {};
  if (row.partner) patch.partner = row.partner;
  if (row.blurb && !target.blurbLocked) {
    patch.blurb = row.blurb;
    if (row.term) patch.blurbTerm = row.term;
  }
  if (row.techNote) patch.techNote = row.techNote;
  if (row.tech && row.tech.length && !(target.tech && target.tech.length)) patch.tech = row.tech;
  if (row.repoUrl && !target.repoUrl) patch.repoUrl = row.repoUrl;
  // Roles + PD link are per-semester: merge onto the run matching the row's term
  // (target.runs is the admin projection, so students/teamId are preserved).
  const roleFields = await inboxRoleRunFields(row.roles);
  if (row.term && (Object.keys(roleFields).length || row.pdUrl)) {
    const idx = target.runs.findIndex((rn) => termsEqual(rn.term, row.term));
    if (idx >= 0) {
      patch.runs = target.runs.map((rn, i) =>
        i === idx
          ? { ...rn, ...roleFields, ...(row.pdUrl && !rn.pdUrl ? { pdUrl: row.pdUrl } : {}) }
          : rn
      );
    }
  }

  if (Object.keys(patch).length) await updateProject(projectId, patch);
  await query(`DELETE FROM import_inbox WHERE id = $1`, [id]);
  return true;
}

export async function restoreInboxRow(id: number, actor: Actor): Promise<boolean> {
  await ensureIngestTables();
  const rows = await query<{ id: string }>(
    `UPDATE import_inbox SET status = 'pending', last_seen = now()
      WHERE id = $1 AND ($3 OR org = $2) RETURNING id`,
    [id, actor.org, actor.isSuper]
  );
  return rows.length > 0;
}

// Same owner_org scope as removeAlias below, so the panel lists only aliases the
// actor can actually remove. LEFT JOIN: an orphan (project deleted) still shows to
// super admins, who can remove it; for a scoped admin p.owner_org is NULL, so no.
export async function listAliases(actor: Actor): Promise<{ nameKey: string; projectId: string; createdAt: string }[]> {
  await ensureIngestTables();
  const rows = await query<{ name_key: string; project_id: string; created_at: string }>(
    `SELECT a.name_key, a.project_id, a.created_at
       FROM project_aliases a LEFT JOIN projects p ON p.id = a.project_id
      WHERE ($2 OR p.owner_org = $1)
      ORDER BY a.created_at DESC`,
    [actor.org, actor.isSuper]
  );
  return rows.map((r) => ({ nameKey: r.name_key, projectId: r.project_id, createdAt: r.created_at }));
}

// Scoped by the OWNER of the project the alias resolves to: deleting it changes
// what that team's next PD sync will match, so it is their data even though the
// row itself carries no org. Super admins can also remove orphans (project gone).
// Returns false when the alias is absent or foreign.
export async function removeAlias(nameKey: string, actor: Actor): Promise<boolean> {
  await ensureIngestTables();
  const rows = await query<{ name_key: string }>(
    `DELETE FROM project_aliases a
      WHERE a.name_key = $1
        AND ($3 OR EXISTS (SELECT 1 FROM projects p WHERE p.id = a.project_id AND p.owner_org = $2))
      RETURNING a.name_key`,
    [nameKey, actor.org, actor.isSuper]
  );
  return rows.length > 0;
}

// --- Student contributors (ADMIN-ONLY) ---------------------------------------
// Per-project student rosters with first/last name, GitHub handle, BU email.
// Keyed per-semester (term) because a project run across multiple semesters has
// a DIFFERENT team each term. Students are admin-only by the project's hard rule
// — these are read ONLY through auth-gated routes and never enter a public
// payload (the public getProjects/getProject don't touch this table). Lazily
// created (mirrors people/import_inbox). A future person identity can layer on.
const ensureContributorsTable = createSchemaGuard("contributors", async () => {
  await query(
    `CREATE TABLE IF NOT EXISTS contributors (
       id              bigserial PRIMARY KEY,
       project_id      text NOT NULL,
       term            text,
       first_name      text,
       last_name       text,
       github_username text,
       email           text,
       created_at      timestamptz NOT NULL DEFAULT now()
     )`
  );
  await query(`CREATE INDEX IF NOT EXISTS idx_contributors_project ON contributors (project_id)`);
});

interface ContributorRow {
  id: string; // bigserial — node-postgres returns as string
  project_id: string;
  term: string | null;
  first_name: string | null;
  last_name: string | null;
  github_username: string | null;
  email: string | null;
}
const toContributor = (r: ContributorRow): Contributor => ({
  id: r.id,
  projectId: r.project_id,
  term: r.term,
  firstName: r.first_name,
  lastName: r.last_name,
  githubUsername: r.github_username,
  email: r.email,
});

// All contributors for one project, ordered by term then surname. Admin-only.
export async function listContributors(projectId: string): Promise<Contributor[]> {
  await ensureContributorsTable();
  const rows = await query<ContributorRow>(
    `SELECT * FROM contributors WHERE project_id = $1
     ORDER BY term NULLS LAST, last_name NULLS LAST, first_name NULLS LAST`,
    [projectId]
  );
  return rows.map(toContributor);
}

// Map projectId → contributor count (admin list badges / coverage reporting).
export async function getContributorCounts(): Promise<Map<string, number>> {
  await ensureContributorsTable();
  const rows = await query<{ project_id: string; n: string }>(
    `SELECT project_id, COUNT(*)::text AS n FROM contributors GROUP BY project_id`
  );
  return new Map(rows.map((r) => [r.project_id, Number(r.n)]));
}

export interface ContributorInput {
  term?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  githubUsername?: string | null;
  email?: string | null;
}

// Replace the FULL contributor set for a project (the admin edit form sends the
// whole list). Transactional delete-then-insert so a save is atomic and the row
// set always matches the form exactly. Blank-only rows are dropped.
export async function setProjectContributors(
  projectId: string,
  contributors: ContributorInput[]
): Promise<void> {
  await ensureContributorsTable();
  const clean = contributors.filter(
    (c) => nz(c.firstName) || nz(c.lastName) || nz(c.githubUsername) || nz(c.email)
  );
  const { client, release } = await acquireClient();
  try {
    await client.query("BEGIN");
    await client.query(`DELETE FROM contributors WHERE project_id = $1`, [projectId]);
    for (const c of clean) {
      await client.query(
        `INSERT INTO contributors (project_id, term, first_name, last_name, github_username, email)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [projectId, nz(c.term), nz(c.firstName), nz(c.lastName), nz(c.githubUsername), nz(c.email)]
      );
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await release();
  }
}

// Bulk loader helper (scripts/import-contributors.ts): append rows for a project
// without wiping existing ones — used when ingesting the master roster sheet.
export async function addContributors(
  projectId: string,
  contributors: ContributorInput[]
): Promise<number> {
  await ensureContributorsTable();
  let n = 0;
  for (const c of contributors) {
    if (!(nz(c.firstName) || nz(c.lastName) || nz(c.githubUsername) || nz(c.email))) continue;
    await query(
      `INSERT INTO contributors (project_id, term, first_name, last_name, github_username, email)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [projectId, nz(c.term), nz(c.firstName), nz(c.lastName), nz(c.githubUsername), nz(c.email)]
    );
    n++;
  }
  return n;
}

// --- People directory (ADMIN-ONLY) ------------------------------------------
// A curated overlay mapping canonical staff names → email, used for mailto links
// on the admin edit form and to drive the admin people filter. Lazily created
// (like settings/upload_requests). The importer only ever inserts a STUB
// (name_key, name) ON CONFLICT DO NOTHING — it NEVER writes email/notes/aliases,
// so admin-curated data is structurally safe from re-syncs. A person's roles are
// DERIVED from the project role columns (never accumulated destructively), so a
// future dated person_roles timeline can layer on the stable surrogate id.
const ensurePeopleTable = createSchemaGuard("people", async () => {
  await query(
    `CREATE TABLE IF NOT EXISTS people (
       id         bigserial PRIMARY KEY,
       name_key   text NOT NULL,
       name       text NOT NULL,
       aliases    text[] NOT NULL DEFAULT '{}',
       email      text,
       notes      text,
       created_at timestamptz NOT NULL DEFAULT now(),
       updated_at timestamptz NOT NULL DEFAULT now()
     )`
  );
  await query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_people_name_key ON people (name_key)`);
});

// people.aliases holds names as written ("Arti Ramanathan"); older rows hold
// lowercased name_keys. Matching compares against the lowercased form, which for
// a tidied alias equals normalizeName(alias).
const PERSON_ALIAS_KEYS = "ARRAY(SELECT lower(a) FROM unnest(aliases) a)";

interface PersonRow {
  id: string; // bigserial — node-postgres returns as string
  name: string;
  email: string | null;
  aliases: string[];
  notes: string | null;
}


// Ensure a directory stub exists for a name. Idempotent; never touches an
// existing row's admin-curated email/notes/aliases. Also will NOT recreate a
// name that was merged away into another person — a merge folds the variant's
// name_key into the target's aliases, so we skip insertion when the name_key is
// already either an existing name_key OR an alias of any person.
export async function upsertPersonStub(name: string, email?: string | null): Promise<void> {
  const clean = (name || "").trim();
  if (!clean) return;
  await ensurePeopleTable();
  const key = normalizeName(clean);
  await query(
    `INSERT INTO people (name_key, name)
     SELECT $1, $2
     WHERE NOT EXISTS (SELECT 1 FROM people WHERE name_key = $1 OR $1 = ANY(${PERSON_ALIAS_KEYS}))`,
    [key, clean]
  );
  // Backfill an authoritative email (e.g. from the PD contact table) ONLY when
  // the person has none yet — never overwrite an admin-curated address. Resolves
  // through aliases so a merged variant fills the canonical person.
  const mail = (email || "").trim();
  if (mail && /\S+@\S+\.\S+/.test(mail)) {
    await query(
      `UPDATE people SET email = $2, updated_at = now()
       WHERE (name_key = $1 OR $1 = ANY(${PERSON_ALIAS_KEYS})) AND (email IS NULL OR email = '')`,
      [key, mail]
    );
  }
}

// Manual "Add person" for the admin People page. Unlike upsertPersonStub (which
// only ever INSERTs name_key/name and silently no-ops on a collision), this sets
// email/notes/aliases up front and RETURNs the new id so the UI can route to it.
// Rejects — rather than silently no-ops — when the normalized name already exists
// as another person's name_key OR alias, so a manual add can't shadow a row and
// show a false success.
export async function addPerson(input: {
  name: string;
  email?: string | null;
  notes?: string | null;
  aliases?: string[];
}): Promise<{ id: string } | { error: string }> {
  const clean = (input.name || "").trim();
  if (!clean) return { error: "A name is required." };
  await ensurePeopleTable();
  const key = normalizeName(clean);
  if (!key) return { error: "A name is required." };
  const email = (input.email ?? null) && (input.email || "").trim() ? (input.email as string).trim() : null;
  const notes = (input.notes ?? null) && (input.notes || "").trim() ? (input.notes as string).trim() : null;
  // As written, deduped by key, never duplicating the canonical key.
  const uniqAliases = personAliases(input.aliases ?? [], [key]);
  const rows = await query<{ id: string }>(
    `INSERT INTO people (name_key, name, email, notes, aliases)
     SELECT $1, $2, $3, $4, $5::text[]
     WHERE NOT EXISTS (SELECT 1 FROM people WHERE name_key = $1 OR $1 = ANY(${PERSON_ALIAS_KEYS}))
     RETURNING id`,
    [key, clean, email, notes, uniqAliases]
  );
  if (!rows.length) return { error: "A person with that name already exists." };
  return { id: rows[0].id };
}

// Lightweight alias map used by the importer to canonicalize display names.
// name_key entries are written first so that intentional alias mappings win over
// accidental stub collisions on the same key.
export async function getPeopleAliasMap(): Promise<Record<string, string>> {
  await ensurePeopleTable();
  const rows = await query<{ name: string; name_key: string; aliases: string[] }>(
    `SELECT name, name_key, aliases FROM people`
  );
  const map: Record<string, string> = {};
  for (const p of rows) map[p.name_key] = p.name;
  for (const p of rows) for (const a of p.aliases ?? []) map[normalizeName(a)] = p.name;
  return map;
}

// Build name_key (and each alias) → {id,name,email} for mailto resolution + the
// admin people filter. Reused by the edit form and the projects list.
export async function getPeopleMap(): Promise<
  Map<string, { id: string; name: string; email: string | null }>
> {
  await ensurePeopleTable();
  const people = await query<PersonRow>(`SELECT id, name, email, aliases FROM people`);
  const m = new Map<string, { id: string; name: string; email: string | null }>();
  for (const p of people) {
    const entry = { id: p.id, name: p.name, email: p.email };
    m.set(normalizeName(p.name), entry);
    for (const a of p.aliases ?? []) m.set(normalizeName(a), entry);
  }
  return m;
}

// Full directory for the admin people page; roles + projectCount are DERIVED
// from the PER-RUN role fields (a person may hold a role in one semester of a
// project but not another). Joined by normalized name / alias; a person is
// counted once per project even if they appear in several of its runs.
export async function listPeople(): Promise<Person[]> {
  await ensurePeopleTable();
  const people = await query<PersonRow>(
    `SELECT id, name, email, aliases, notes FROM people ORDER BY name ASC`
  );
  const projRuns = await query<{ runs: Run[] | null }>(`SELECT runs FROM projects`);
  // name_key → { roles held, # distinct projects }
  const byKey = new Map<string, { roles: Set<string>; count: number }>();
  for (const { runs } of projRuns) {
    const seenThisProject = new Set<string>(); // dedupe → count distinct projects
    const addRole = (name: string, label: string) => {
      // cleanPersonName drops placeholders (N/A, TBD, …) so junk never surfaces.
      const v = cleanPersonName(name || "");
      if (!v) return;
      const k = normalizeName(v);
      const e = byKey.get(k) ?? { roles: new Set<string>(), count: 0 };
      e.roles.add(label);
      if (!seenThisProject.has(k)) {
        e.count++;
        seenThisProject.add(k);
      }
      byKey.set(k, e);
    };
    for (const run of runs ?? []) {
      for (const [field, label] of RUN_ROLE_FIELDS) {
        const cell = run[field];
        if (typeof cell === "string") addRole(cell, label);
      }
      for (const raw of run.classInstructors ?? []) addRole(raw, "Class Instructor");
    }
  }
  return people.map((p) => {
    const keys = [...new Set([p.name, ...(p.aliases ?? [])].map(normalizeName))];
    const roles = new Set<string>();
    let count = 0;
    for (const k of keys) {
      const e = byKey.get(k);
      if (e) {
        e.roles.forEach((r) => roles.add(r));
        count += e.count;
      }
    }
    return {
      id: p.id,
      name: p.name,
      email: p.email,
      aliases: p.aliases ?? [],
      notes: p.notes,
      roles: [...roles],
      projectCount: count,
    };
  });
}

// Admin-only edit of a directory entry. aliases are kept as written (tidied, deduped by key).
export async function updatePerson(
  id: number,
  patch: { name?: string; email?: string | null; notes?: string | null; aliases?: string[] }
): Promise<void> {
  await ensurePeopleTable();
  const sets: string[] = [];
  const vals: unknown[] = [];
  const add = (col: string, v: unknown) => {
    vals.push(v);
    sets.push(`${col} = $${vals.length}`);
  };
  // Display name only — name_key is intentionally NOT updated, so the stable
  // identity (and every project role-column value that resolves through it)
  // survives a rename. Renaming "Omar" → "Omar Khan" keeps name_key "omar".
  if (patch.name !== undefined && patch.name.trim()) add("name", patch.name.trim());
  if (patch.email !== undefined) add("email", patch.email);
  if (patch.notes !== undefined) add("notes", patch.notes);
  if (patch.aliases !== undefined)
    add("aliases", personAliases(patch.aliases));
  if (!sets.length) return;
  sets.push(`updated_at = now()`);
  vals.push(id);
  await query(`UPDATE people SET ${sets.join(", ")} WHERE id = $${vals.length}`, vals);
}

// Hard-delete a person stub. Safe only when projectCount === 0 (the person
// doesn't appear in any project role column). The next sync will re-stub them
// if they're still in the tracker, so this is most useful for removing junk
// stubs (ADD, Teammate, etc.) that should never have been created.
export async function deletePerson(id: number): Promise<void> {
  await ensurePeopleTable();
  await query(`DELETE FROM people WHERE id = $1`, [id]);
}

/**
 * Takes a person off one project: every role field and class-instructor entry on
 * its semesters that names them (name, name key or other name), and their
 * person_roles timeline rows for it. The project row is locked while its runs are
 * rewritten, so a concurrent edit waits instead of being overwritten. Returns how
 * many places they were taken off (0 when they were no longer on it), or null when
 * the person does not exist. A deleted project's leftover timeline rows are still
 * removed (the route's team check lets only a super admin reach a missing project).
 */
export async function removePersonFromProject(personId: number, projectId: string): Promise<number | null> {
  await ensurePersonRolesTable();
  const { client, release } = await acquireClient();
  try {
    await client.query("BEGIN");
    const { rows: people } = await client.query<{ name: string; name_key: string; aliases: string[] | null }>(
      `SELECT name, name_key, aliases FROM people WHERE id = $1`,
      [personId]
    );
    const { rows: projects } = await client.query<{ runs: Run[] | null }>(
      `SELECT runs FROM projects WHERE id = $1 FOR UPDATE`,
      [projectId]
    );
    if (!people[0]) {
      await client.query("ROLLBACK");
      return null;
    }
    const p = people[0];
    const keys = new Set([p.name, p.name_key, ...(p.aliases ?? [])].map(normalizeName).filter(Boolean));
    const { runs, removed } = withoutPerson(projects[0]?.runs ?? [], keys);
    if (removed) {
      await client.query(`UPDATE projects SET runs = $2::jsonb WHERE id = $1`, [projectId, JSON.stringify(runs)]);
    }
    const del = await client.query(`DELETE FROM person_roles WHERE person_id = $1 AND project_id = $2`, [personId, projectId]);
    await client.query("COMMIT");
    return removed + (del.rowCount ?? 0);
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await release();
  }
}

// --- People merges (ADMIN-ONLY: holds the source's email and note) ------------
// One row per merge, written in the merge transaction: the source row as it was,
// the survivor's fields before and after, the source's role timeline and which of
// those rows the merge added to the survivor. Undo reads it back; an undone row is
// kept (undone_at) as the record. Lazily created; also 015_people_merges.sql.
const ensurePeopleMergesTable = createSchemaGuard("people_merges", async () => {
  await query(
    `CREATE TABLE IF NOT EXISTS people_merges (
       id            bigserial PRIMARY KEY,
       source_id     bigint NOT NULL,
       target_id     bigint NOT NULL,
       source        jsonb NOT NULL,
       target_before jsonb NOT NULL,
       target_after  jsonb NOT NULL,
       source_roles  jsonb NOT NULL DEFAULT '[]',
       moved_roles   jsonb NOT NULL DEFAULT '[]',
       merged_by     text,
       merged_at     timestamptz NOT NULL DEFAULT now(),
       undone_at     timestamptz,
       undone_by     text
     )`
  );
  await query(`CREATE INDEX IF NOT EXISTS idx_people_merges_target ON people_merges (target_id)`);
});

/** How long a person merge can be undone. */
export const PERSON_MERGE_UNDO_DAYS = 30;

type MergeRole = { project_id: string; term: string; role: string };
type MergeFields = { name: string; email: string | null; notes: string | null; aliases: string[] };

// Merge the source person into the target: the source's name (as written),
// name_key + aliases become aliases of the target, then the source row is deleted. This survives
// re-sync because upsertPersonStub skips any name_key already held as an alias.
// Admin-curated email/notes on the target are preserved; the source's only fill
// gaps (never overwrite). Returns the people_merges id (for Undo), or null if
// either id is missing or they match. Both rows are locked first, so an edit or a
// second merge landing mid-way can't make the snapshot wrong.
export async function mergePeople(sourceId: number, targetId: number, by: string | null = null): Promise<string | null> {
  if (sourceId === targetId) return null;
  await ensurePersonRolesTable();
  await ensurePeopleMergesTable();
  type Row = { id: string; name: string; name_key: string; aliases: string[] | null; email: string | null; notes: string | null; created_at: string };

  const { client, release } = await acquireClient();
  try {
    await client.query("BEGIN");
    // ORDER BY id fixes the lock order, so two merges over the same pair can't deadlock.
    const { rows } = await client.query<Row>(
      `SELECT id, name, name_key, aliases, email, notes, created_at FROM people
        WHERE id = ANY($1) ORDER BY id FOR UPDATE`,
      [[sourceId, targetId]]
    );
    const source = rows.find((r) => String(r.id) === String(sourceId));
    const target = rows.find((r) => String(r.id) === String(targetId));
    if (!source || !target) {
      await client.query("ROLLBACK");
      return null;
    }

    // Union of target aliases, the source's name as written, source.name_key (kept
    // when a rename left it different from the name) and source aliases, deduped by
    // key, excluding the target's own name_key (a person is never their own alias).
    const after: MergeFields = {
      name: target.name,
      aliases: personAliases(
        [...(target.aliases ?? []), source.name, source.name_key, ...(source.aliases ?? [])],
        [target.name_key]
      ),
      email: target.email ?? source.email,
      notes: target.notes ?? source.notes,
    };

    await client.query(
      `UPDATE people SET aliases = $1, email = $2, notes = $3, updated_at = now() WHERE id = $4`,
      [after.aliases, after.email, after.notes, targetId]
    );
    const { rows: sourceRoles } = await client.query<MergeRole>(
      `SELECT project_id, term, role FROM person_roles WHERE person_id = $1`,
      [sourceId]
    );
    // Re-point the source's role timeline onto the survivor BEFORE deleting it.
    // person_roles FKs into people ON DELETE CASCADE, so a bare DELETE would
    // otherwise destroy the source's role history. Copy non-duplicate rows over
    // (the unique index makes overlaps no-ops), then the CASCADE drops the rest.
    // RETURNING gives only the rows the merge added; Undo takes back just those.
    const { rows: moved } = await client.query<MergeRole>(
      `INSERT INTO person_roles (person_id, project_id, term, role)
       SELECT $1, project_id, term, role FROM person_roles WHERE person_id = $2
       ON CONFLICT (person_id, project_id, term, role) DO NOTHING
       RETURNING project_id, term, role`,
      [targetId, sourceId]
    );
    await client.query(`DELETE FROM people WHERE id = $1`, [sourceId]);
    const { rows: rec } = await client.query<{ id: string }>(
      `INSERT INTO people_merges (source_id, target_id, source, target_before, target_after, source_roles, moved_roles, merged_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [
        sourceId, targetId,
        JSON.stringify(source),
        JSON.stringify({ email: target.email, notes: target.notes, aliases: target.aliases ?? [] }),
        JSON.stringify(after),
        JSON.stringify(sourceRoles),
        JSON.stringify(moved),
        by,
      ]
    );
    await client.query("COMMIT");
    return String(rec[0].id);
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await release();
  }
}

/** Merges into this person that can still be undone, newest first. Admin-only. */
export async function listUndoableMerges(targetId: string): Promise<{ id: string; sourceName: string; mergedAt: string }[]> {
  await ensurePeopleMergesTable();
  const rows = await query<{ id: string; source_name: string; merged_at: Date | string }>(
    `SELECT id, source->>'name' AS source_name, merged_at FROM people_merges
      WHERE target_id = $1 AND undone_at IS NULL
        AND merged_at > now() - make_interval(days => $2)
      ORDER BY merged_at DESC, id DESC`,
    [targetId, PERSON_MERGE_UNDO_DAYS]
  );
  return rows.map((r) => ({ id: String(r.id), sourceName: r.source_name, mergedAt: new Date(r.merged_at).toISOString() }));
}

export type UndoMergeResult =
  | { ok: true; sourceId: string; sourceName: string; rolesBack: number }
  | { ok: false; status: 404 | 409; error: string };

/**
 * Undo a person merge: recreate the source (its original id when free) as it was,
 * give it back the recorded roles the survivor still has, take off the survivor
 * only the roles the merge added, and put the survivor's other names, email and
 * note back to before the merge, so the other name the merge added is removed (the
 * one exception to add-only aliases). Refused (409) after 30 days, once undone,
 * when the survivor is gone or its name/email/note/other names changed since (a
 * later merge into it counts: undo that one first), or when the source's name now
 * belongs to someone else. The merge row and the survivor are locked throughout.
 */
export async function undoPersonMerge(mergeId: number, by: string | null = null): Promise<UndoMergeResult> {
  await ensurePersonRolesTable();
  await ensurePeopleMergesTable();
  await ensureTrashTables(); // project_redirects, project_trash
  type Rec = {
    source_id: string; target_id: string;
    source: { name: string; name_key: string; aliases: string[] | null; email: string | null; notes: string | null; created_at: string };
    target_before: { email: string | null; notes: string | null; aliases: string[] };
    target_after: MergeFields; source_roles: MergeRole[]; moved_roles: MergeRole[];
    undone_at: string | null; expired: boolean;
  };
  const no = (status: 404 | 409, error: string): UndoMergeResult => ({ ok: false, status, error });

  const { client, release } = await acquireClient();
  try {
    await client.query("BEGIN");
    const refuse = async (status: 404 | 409, error: string) => {
      await client.query("ROLLBACK");
      return no(status, error);
    };
    const { rows: recs } = await client.query<Rec>(
      `SELECT source_id, target_id, source, target_before, target_after, source_roles, moved_roles, undone_at,
              merged_at <= now() - make_interval(days => $2) AS expired
         FROM people_merges WHERE id = $1 FOR UPDATE`,
      [mergeId, PERSON_MERGE_UNDO_DAYS]
    );
    const rec = recs[0];
    if (!rec) return await refuse(404, "That merge isn't in Atlas.");
    const src = rec.source;
    if (rec.undone_at) return await refuse(409, `This merge was already undone. ${src.name} is a separate person again.`);
    if (rec.expired) return await refuse(409, `A merge can only be undone within ${PERSON_MERGE_UNDO_DAYS} days.`);

    const { rows: targets } = await client.query<MergeFields>(
      `SELECT name, email, notes, aliases FROM people WHERE id = $1 FOR UPDATE`,
      [rec.target_id]
    );
    const t = targets[0];
    if (!t) return await refuse(409, "The person it was merged into was since deleted or merged into someone else, so this merge can't be undone here.");
    const a = rec.target_after;
    const changed = [
      t.name !== a.name && "name",
      (t.email ?? null) !== (a.email ?? null) && "email",
      (t.notes ?? null) !== (a.notes ?? null) && "internal note",
      JSON.stringify(t.aliases ?? []) !== JSON.stringify(a.aliases ?? []) && "other names",
    ].filter(Boolean);
    if (changed.length) {
      return await refuse(409,
        `${t.name}'s ${changed.join(", ")} changed after the merge, so it can't be undone here. ` +
        `If someone else was merged into them since, undo that first. Otherwise put the change back, or add ${src.name} again by hand.`);
    }

    // Survivor's fields back to before the merge: drops the added other names and
    // any email/note the merge filled in from the source.
    const before = rec.target_before;
    await client.query(
      `UPDATE people SET aliases = $1, email = $2, notes = $3, updated_at = now() WHERE id = $4`,
      [before.aliases ?? [], before.email, before.notes, rec.target_id]
    );
    // The source's name must be free again (checked after the survivor's other names went back).
    const { rows: clash } = await client.query<{ name: string }>(
      `SELECT name FROM people WHERE name_key = $1 OR $1 = ANY(${PERSON_ALIAS_KEYS}) LIMIT 1`,
      [src.name_key]
    );
    if (clash[0]) {
      return await refuse(409, `"${src.name}" now belongs to ${clash[0].name}, so they can't come back as a separate person.`);
    }
    // Original id when free (bigserial never hands it out again, so it normally is).
    const { rows: created } = await client.query<{ id: string }>(
      `INSERT INTO people (id, name_key, name, aliases, email, notes, created_at)
       VALUES (CASE WHEN EXISTS (SELECT 1 FROM people WHERE id = $1)
                    THEN nextval(pg_get_serial_sequence('people', 'id')) ELSE $1 END,
               $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [rec.source_id, src.name_key, src.name, src.aliases ?? [], src.email, src.notes, src.created_at]
    );
    const newId = String(created[0].id);

    // A recorded role's project may have been merged into another since: the role
    // moved with it, so follow the redirect (chains are collapsed on write). One
    // deleted into Recently deleted took the role with it; restore it first.
    // ponytail: if the survivor project already had that same role for the target,
    // the two collapsed into one row and the undo takes it off the target; telling
    // them apart needs the project merge's record. Rare; fix by hand if it happens.
    const ids = [...new Set([...(rec.source_roles ?? []), ...(rec.moved_roles ?? [])].map((r) => r.project_id))];
    const { rows: where } = await client.query<{ id: string; to_id: string | null; trashed: boolean }>(
      `SELECT x AS id,
              CASE WHEN EXISTS (SELECT 1 FROM projects WHERE id = x) THEN x
                   ELSE (SELECT to_id FROM project_redirects WHERE from_id = x) END AS to_id,
              EXISTS (SELECT 1 FROM project_trash WHERE kind = 'delete' AND project_id = x AND ${TRASH_LIVE}) AS trashed
         FROM unnest($1::text[]) x`,
      [ids]
    );
    const lost = where.find((w) => !w.to_id && w.trashed);
    if (lost) {
      return await refuse(409, `A project ${src.name} had a role on (${lost.id}) is in Recently deleted. Restore it first, then undo this merge.`);
    }
    const to = new Map(where.map((w) => [w.id, w.to_id ?? w.id]));
    const live = (rs: MergeRole[] | null) => JSON.stringify((rs ?? []).map((r) => ({ ...r, project_id: to.get(r.project_id) })));

    // Roles: give back each recorded source role the survivor still has (one removed
    // from the survivor since stays removed), then take off the survivor only the rows
    // the merge added; rows it already held before the merge stay.
    const back = await client.query(
      `INSERT INTO person_roles (person_id, project_id, term, role)
       SELECT $1, r.project_id, r.term, r.role
         FROM jsonb_to_recordset($2::jsonb) AS r(project_id text, term text, role text)
         JOIN person_roles pr ON pr.person_id = $3 AND pr.project_id = r.project_id AND pr.term = r.term AND pr.role = r.role
       ON CONFLICT (person_id, project_id, term, role) DO NOTHING`,
      [newId, live(rec.source_roles), rec.target_id]
    );
    await client.query(
      `DELETE FROM person_roles pr
        USING jsonb_to_recordset($2::jsonb) AS r(project_id text, term text, role text)
        WHERE pr.person_id = $1 AND pr.project_id = r.project_id AND pr.term = r.term AND pr.role = r.role`,
      [rec.target_id, live(rec.moved_roles)]
    );
    await client.query(`UPDATE people_merges SET undone_at = now(), undone_by = $2 WHERE id = $1`, [mergeId, by]);
    await client.query("COMMIT");
    return { ok: true, sourceId: newId, sourceName: src.name, rolesBack: back.rowCount ?? 0 };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    // A concurrent add or import took the name between the check and the insert.
    if ((e as { code?: string }).code === "23505") return no(409, "That name was just taken by someone else. Reload and try again.");
    throw e;
  } finally {
    await release();
  }
}

// --- Person roles timeline (ADMIN-ONLY) ---------------------------------------
// Append-only log: person X held role R on project Y in term T.
// Complements the derived approach in listPeople() with a direct queryable
// timeline — needed for "all projects PM X touched" without a full table scan,
// and for semester-tagging staff roles (the project columns are project-level,
// not run-level). Student roles land here too once names are normalized via
// upsertPersonStub. Lazily created like the other tables.
const ensurePersonRolesTable = createSchemaGuard("person_roles", async () => {
  await ensurePeopleTable(); // person_roles FKs into people
  await query(
    `CREATE TABLE IF NOT EXISTS person_roles (
       id         bigserial PRIMARY KEY,
       person_id  bigint NOT NULL REFERENCES people(id) ON DELETE CASCADE,
       project_id text   NOT NULL,
       term       text   NOT NULL DEFAULT '',
       role       text   NOT NULL,
       created_at timestamptz NOT NULL DEFAULT now()
     )`
  );
  await query(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_person_roles_uniq
     ON person_roles(person_id, project_id, term, role)`
  );
  await query(
    `CREATE INDEX IF NOT EXISTS idx_person_roles_person ON person_roles(person_id)`
  );
  await query(
    `CREATE INDEX IF NOT EXISTS idx_person_roles_project ON person_roles(project_id)`
  );
});

const STAFF_ROLE_LABELS = [...RUN_ROLE_FIELDS.map(([, label]) => label), "Class Instructor"];

/**
 * Sync the staff rows of `person_roles` for a project to match its `runs[]`
 * exactly (so manual edits and close-out approvals never leave stale roles or
 * miss newly assigned ones). Non-staff role labels are left untouched.
 * When called inside a transaction, pass `client` (and ensure tables before BEGIN).
 */
export async function syncProjectPersonRoles(
  projectId: string,
  runs: Run[],
  client?: DatabaseClient
): Promise<void> {
  if (!client) await ensurePersonRolesTable();
  const exec = client
    ? async <T = Record<string, unknown>>(text: string, params?: unknown[]) =>
        (await client.query(text, params as never)).rows as T[]
    : query;

  const entries = new Map<string, { name: string; key: string; term: string; role: string }>();
  const add = (rawName: unknown, term: string, role: string) => {
    const clean = cleanPersonName(String(rawName ?? ""));
    if (!clean) return;
    const key = normalizeName(clean);
    if (!key) return;
    const dedupe = `${key}|${term}|${role}`;
    if (!entries.has(dedupe)) entries.set(dedupe, { name: clean, key, term, role });
  };

  for (const run of runs ?? []) {
    const term = canonicalTerm(run.term) || "";
    for (const [field, label] of RUN_ROLE_FIELDS) {
      add(run[field], term, label);
    }
    for (const raw of run.classInstructors ?? []) {
      add(raw, term, "Class Instructor");
    }
  }

  await exec(
    `DELETE FROM person_roles WHERE project_id = $1 AND role = ANY($2::text[])`,
    [projectId, STAFF_ROLE_LABELS]
  );

  if (!entries.size) return;

  const personIdByKey = new Map<string, string>();
  for (const entry of entries.values()) {
    let personId = personIdByKey.get(entry.key);
    if (!personId) {
      await exec(
        `INSERT INTO people (name_key, name)
         SELECT $1, $2
         WHERE NOT EXISTS (SELECT 1 FROM people WHERE name_key = $1 OR $1 = ANY(${PERSON_ALIAS_KEYS}))
         ON CONFLICT (name_key) DO NOTHING`,
        [entry.key, entry.name]
      );
      const found = await exec<{ id: string }>(
        `SELECT id FROM people WHERE name_key = $1 OR $1 = ANY(${PERSON_ALIAS_KEYS}) LIMIT 1`,
        [entry.key]
      );
      if (!found[0]?.id) continue;
      personId = found[0].id;
      personIdByKey.set(entry.key, personId);
    }
    await exec(
      `INSERT INTO person_roles (person_id, project_id, term, role)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (person_id, project_id, term, role) DO NOTHING`,
      [personId, projectId, entry.term, entry.role]
    );
  }
}

export interface PersonRole {
  projectId: string;
  projectTitle: string;
  term: string;
  role: string;
}

// Upsert a person stub + record a role for a project+term. Idempotent — safe
// to call on every import without accumulating duplicates.
export async function upsertPersonRole(
  name: string,
  projectId: string,
  term: string,
  role: string,
  email?: string | null
): Promise<void> {
  const clean = (name || "").trim();
  if (!clean || !projectId) return;
  await upsertPersonStub(clean, email);
  const key = normalizeName(clean);
  const rows = await query<{ id: string }>(
    `SELECT id FROM people WHERE name_key = $1 OR $1 = ANY(${PERSON_ALIAS_KEYS}) LIMIT 1`,
    [key]
  );
  if (!rows.length) return;
  const personId = rows[0].id;
  await ensurePersonRolesTable();
  await query(
    `INSERT INTO person_roles (person_id, project_id, term, role)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (person_id, project_id, term, role) DO NOTHING`,
    [personId, projectId, term || "", role]
  );
}

// All projects+roles for a person, newest term first.
export async function getPersonTimeline(personId: string): Promise<PersonRole[]> {
  await ensurePersonRolesTable();
  const rows = await query<{
    project_id: string; title: string | null; term: string; role: string;
  }>(
    `SELECT pr.project_id, p.title, pr.term, pr.role
     FROM person_roles pr
     LEFT JOIN projects p ON p.id = pr.project_id
     WHERE pr.person_id = $1
     ORDER BY pr.term DESC NULLS LAST, p.title ASC`,
    [personId]
  );
  return rows.map((r) => ({
    projectId: r.project_id,
    projectTitle: r.title ?? r.project_id,
    term: r.term,
    role: r.role,
  }));
}

// Person profile — everything the /admin/people/[id] page + SparkFlow need.
// Derives role "stints" (oldest→newest term per role) and a per-term project
// breakdown straight from person_roles; no separate role_stints table needed.
// Legacy/unparseable terms (e.g. the empty-term backfill rows) are dropped from
// the academic-axis derivations but still counted toward distinct projects.
export interface PersonProfile {
  id: string;
  name: string;
  email: string | null;
  aliases: string[];
  notes: string | null;
  roles: { role: string; start: string; end: string | null }[];
  detail: Record<string, { kind: "projects"; label: string; byTerm: Record<string, string[]> }>;
  /** ownerOrg: the project's team (null if the project is gone), so the UI offers Remove only where it can. */
  projects: { id: string; title: string; term: string; role: string; ownerOrg: string | null }[];
  stats: { rolesHeld: number; termsActive: number; projects: number; sinceTerm: string | null };
}

export async function getPersonProfile(personId: string): Promise<PersonProfile | null> {
  await ensurePersonRolesTable();
  const prow = await query<{ id: string; name: string; email: string | null; aliases: string[] | null; notes: string | null }>(
    `SELECT id, name, email, aliases, notes FROM people WHERE id = $1`,
    [personId]
  );
  if (!prow.length) return null;
  const p = prow[0];

  const rows = await query<{ project_id: string; title: string | null; owner_org: string | null; term: string; role: string }>(
    `SELECT pr.project_id, pj.title, pj.owner_org, pr.term, pr.role
     FROM person_roles pr
     LEFT JOIN projects pj ON pj.id = pr.project_id
     WHERE pr.person_id = $1`,
    [personId]
  );

  // Only terms that place on the academic axis power Flow (drop '' / unparseable).
  const valid = rows.filter((r) => semesterRank(r.term) > 0);

  const byRole = new Map<string, { terms: Set<string>; byTerm: Map<string, Set<string>> }>();
  for (const r of valid) {
    const e = byRole.get(r.role) ?? { terms: new Set<string>(), byTerm: new Map<string, Set<string>>() };
    e.terms.add(r.term);
    const t = e.byTerm.get(r.term) ?? new Set<string>();
    t.add(r.title ?? r.project_id);
    e.byTerm.set(r.term, t);
    byRole.set(r.role, e);
  }

  const roles = [...byRole.entries()]
    .map(([role, e]) => {
      const sorted = [...e.terms].sort((a, b) => semesterRank(a) - semesterRank(b));
      return { role, start: sorted[0], end: sorted[sorted.length - 1] };
    })
    .sort((a, b) => semesterRank(a.start) - semesterRank(b.start));

  const detail: PersonProfile["detail"] = {};
  for (const [role, e] of byRole) {
    const byTerm: Record<string, string[]> = {};
    for (const [term, set] of e.byTerm) byTerm[term] = [...set].sort();
    detail[role] = { kind: "projects", label: "Projects", byTerm };
  }

  // Distinct projects, keyed to the person's most-recent term + role on each.
  const projMap = new Map<string, { id: string; title: string; term: string; role: string; ownerOrg: string | null; rank: number }>();
  for (const r of rows) {
    const rank = semesterRank(r.term);
    const cur = projMap.get(r.project_id);
    if (!cur || rank > cur.rank) {
      projMap.set(r.project_id, { id: r.project_id, title: r.title ?? r.project_id, term: r.term, role: r.role, ownerOrg: r.owner_org, rank });
    }
  }
  const projects = [...projMap.values()]
    .sort((a, b) => b.rank - a.rank)
    .map(({ rank: _rank, ...x }) => x);

  const allTerms = new Set(valid.map((r) => r.term));
  const sinceTerm = [...allTerms].sort((a, b) => semesterRank(a) - semesterRank(b))[0] ?? null;

  return {
    id: p.id,
    name: p.name,
    email: p.email,
    aliases: p.aliases ?? [],
    notes: p.notes,
    roles,
    detail,
    projects,
    stats: { rolesHeld: byRole.size, termsActive: allTerms.size, projects: projMap.size, sinceTerm },
  };
}

// All people+roles for a project (for the edit form or a project detail view).
export async function getProjectRoles(
  projectId: string
): Promise<{ personId: string; name: string; email: string | null; term: string; role: string }[]> {
  await ensurePersonRolesTable();
  const rows = await query<{
    person_id: string; name: string; email: string | null; term: string; role: string;
  }>(
    `SELECT pr.person_id, pe.name, pe.email, pr.term, pr.role
     FROM person_roles pr
     JOIN people pe ON pe.id = pr.person_id
     WHERE pr.project_id = $1
     ORDER BY pr.term DESC NULLS LAST, pr.role ASC`,
    [projectId]
  );
  return rows.map((r) => ({
    personId: r.person_id,
    name: r.name,
    email: r.email,
    term: r.term,
    role: r.role,
  }));
}

// --- Users (admin allowlist) -------------------------------------------------
// Admins sign in with Google (see auth.ts); the users table is purely an
// allowlist of which @bu.edu addresses are permitted. There are no passwords —
// the row's mere existence is the grant.
export interface UserRow {
  id: number;
  email: string;
  name: string | null;
}

export async function getUserByEmail(email: string): Promise<UserRow | null> {
  const rows = await query<UserRow>(
    `SELECT id, email, name FROM users WHERE lower(email) = lower($1)`,
    [email]
  );
  return rows[0] ?? null;
}

// Allowlist check used by the Google signIn callback. Runs on a possibly-cold
// serverless invocation, where the first connection to Railway's public Postgres
// proxy can time out — and a throw here bounces the admin to /api/auth/error.
// Retry once after a short delay so a transient connection hiccup self-heals
// instead of failing the sign-in (the user previously saw an error that worked
// on retry). A genuine DB outage still surfaces after the second attempt.
export async function isAdminEmail(email: string): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const rows = await query<{ ok: boolean }>(
        `SELECT true AS ok FROM users WHERE lower(email) = lower($1) LIMIT 1`,
        [email]
      );
      return rows.length > 0;
    } catch (e) {
      if (attempt === 1) throw e;
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  return false;
}

// Add an email to the admin allowlist. Returns true if a new row was inserted,
// false if the email was already present (idempotent). No password involved.
//
// `org` scopes what the new admin can edit and is REQUIRED by the caller (the
// route validates it). is_super is intentionally not a parameter: super admins
// are created by SQL alone, so no request can ever mint one, which is what makes
// "forgetting to tag someone" produce a scoped admin rather than a super admin.
//
// ON CONFLICT targets lower(email), matching users_email_lower_key from
// 001_owner_org.sql. The old case-sensitive users_email_key still exists, but
// conflicting on it would let A@bu.edu and a@bu.edu become two rows with
// different orgs — privilege confusion now that org carries authority.
export async function addAdminEmail(
  email: string,
  name: string,
  org: string
): Promise<boolean> {
  if (!ORGS.includes(org as never)) throw new Error(`Unknown org: ${org}`);
  const rows = await query<{ inserted: boolean }>(
    `INSERT INTO users (email, name, org)
     VALUES ($1, $2, $3)
     ON CONFLICT (lower(email)) DO NOTHING
     RETURNING true AS inserted`,
    [email, name, org]
  );
  return rows.length > 0;
}

// Settings → Team (super-only route): an admin's display name and/or team. is_super
// is not a parameter, for the same reason as addAdminEmail. Returns false when no
// such admin exists.
export async function updateAdminUser(id: number, patch: { name?: string; org?: string }): Promise<boolean> {
  if (patch.org !== undefined && !ORGS.includes(patch.org as never)) throw new Error(`Unknown org: ${patch.org}`);
  const rows = await query<{ id: number }>(
    `UPDATE users SET name = COALESCE($2, name), org = COALESCE($3, org) WHERE id = $1 RETURNING id`,
    [id, patch.name ?? null, patch.org ?? null]
  );
  return rows.length > 0;
}

// Public-safe user shape (no password hash) for the admin Manage Users panel.
export interface AdminUser {
  id: number;
  email: string;
  name: string | null;
  createdAt: string;
  org: string;
  isSuper: boolean;
}

export async function listUsers(): Promise<AdminUser[]> {
  const rows = await query<{
    id: number;
    email: string;
    name: string | null;
    created_at: string;
    org: string | null;
    is_super: boolean | null;
  }>(
    `SELECT id, email, name, created_at, org, is_super FROM users ORDER BY created_at ASC`
  );
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    name: r.name,
    createdAt: r.created_at,
    org: r.org ?? "spark",
    isSuper: r.is_super === true,
  }));
}

export async function countUsers(): Promise<number> {
  const rows = await query<{ n: number }>(`SELECT count(*)::int AS n FROM users`);
  return rows[0]?.n ?? 0;
}

// Guard for DELETE /api/users/[id]: refuse to remove the last super admin.
// is_super is grantable only by SQL, so deleting the final one would make
// granting admin, editing the vocabulary, cross-org merges and ownership
// reassignment unreachable by ANY account — recoverable only with DB access.
export async function countSuperAdmins(): Promise<number> {
  const rows = await query<{ n: number }>(
    `SELECT count(*)::int AS n FROM users WHERE is_super`
  );
  return rows[0]?.n ?? 0;
}

/**
 * Deletes an admin, refusing to remove the final super admin.
 *
 * The rule is enforced HERE rather than by the route's preceding count, because
 * count-then-delete is not atomic: two supers removing each other at the same
 * moment both read a count of 2, both pass, and both commit — leaving zero supers,
 * which is exactly the lockout the rule exists to prevent and is recoverable only
 * with direct database access.
 *
 * Note that folding the count into the DELETE as
 * `AND (SELECT count(*) FROM users WHERE is_super) > 1` does NOT fix this. Under
 * READ COMMITTED each statement evaluates that subquery against its own snapshot,
 * and because the two deletions target DIFFERENT rows they never conflict — so both
 * still commit. The lock below is what actually serialises them: the second
 * transaction blocks on the super rows, then re-reads and sees the true count.
 *
 * Returns false when the row survived because it was the last super admin.
 */
export async function removeUser(id: number): Promise<boolean> {
  const { client, release } = await acquireClient();
  try {
    await client.query("BEGIN");
    const { rows: supers } = await client.query<{ id: number }>(
      `SELECT id FROM users WHERE is_super ORDER BY id FOR UPDATE`
    );
    if (supers.length <= 1 && supers.some((r) => r.id === id)) {
      await client.query("ROLLBACK");
      return false;
    }
    await client.query(`DELETE FROM users WHERE id = $1`, [id]);
    await client.query("COMMIT");
    return true;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await release();
  }
}

// --- Gallery settings (admin-editable taxonomy + facet visibility) -----------
// Stored as a single JSONB row keyed 'gallery'. The table is created on demand
// (CREATE TABLE IF NOT EXISTS) so this works without a separate migration step.
// Run the lazy DDL at most once per warm instance — getGallerySettings fires on
// every public gallery render, so skip the extra round-trip once ensured.
const ensureSettingsTable = createSchemaGuard("settings", async () => {
  await query(
    `CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, data jsonb NOT NULL)`
  );
});

// Cached + tagged "gallery-settings" (read on every gallery render); saveGallerySettings
// revalidates the tag. 5-min TTL safety net. Errors MUST throw out of unstable_cache
// so transient DB failures are never cached for 5 minutes; callers degrade outside.
const fetchGallerySettingsCached = unstable_cache(
  async (): Promise<GallerySettings> => {
    await ensureSettingsTable();
    const rows = await query<{ data: Partial<GallerySettings> }>(
      `SELECT data FROM settings WHERE key = 'gallery'`
    );
    const stored = rows[0]?.data ?? {};
    // Merge over defaults so a partial/missing row never breaks the UI, and any
    // facet key added in future code defaults to visible.
    return {
      disciplines:
        stored.disciplines?.length
          ? stored.disciplines
          : DEFAULT_GALLERY_SETTINGS.disciplines,
      clientTypes:
        stored.clientTypes?.length
          ? stored.clientTypes
          : DEFAULT_GALLERY_SETTINGS.clientTypes,
      programs: stored.programs?.length
        ? stored.programs
        : DEFAULT_GALLERY_SETTINGS.programs,
      showFacets: {
        ...DEFAULT_GALLERY_SETTINGS.showFacets,
        ...(stored.showFacets ?? {}),
      },
      courseNames: stored.courseNames ?? {},
      intro: stored.intro ?? DEFAULT_GALLERY_SETTINGS.intro,
      heroStats: stored.heroStats ?? DEFAULT_GALLERY_SETTINGS.heroStats,
      topics: stored.topics?.length ? stored.topics : DEFAULT_GALLERY_SETTINGS.topics,
      facetOrder: stored.facetOrder?.length
        ? stored.facetOrder
        : DEFAULT_GALLERY_SETTINGS.facetOrder,
      thumbBadge: stored.thumbBadge ?? DEFAULT_GALLERY_SETTINGS.thumbBadge,
    };
  },
  ["gallery-settings"],
  { tags: ["gallery-settings"], revalidate: 300 }
);

export async function getGallerySettings(): Promise<GallerySettings> {
  try {
    return await fetchGallerySettingsCached();
  } catch (error) {
    console.warn("getGallerySettings failed, using defaults", dbErrorFields(error));
    // If the DB is unreachable or the table can't be made, fall back to defaults
    // rather than failing the whole gallery render (without caching the fallback).
    return DEFAULT_GALLERY_SETTINGS;
  }
}

// Distinct terms actually present in the DB, sorted newest-first. Terms live in
// the runs JSONB column (the scalar `term` column is dead for rows after the
// runs migration). Cached under "projects" — auto-revalidates on every sync.
export const getDistinctTerms = unstable_cache(
  async (): Promise<string[]> => {
    const rows = await query<{ term: string }>(
      `SELECT DISTINCT r->>'term' AS term
       FROM projects, jsonb_array_elements(runs) AS r
       WHERE r->>'term' IS NOT NULL AND trim(r->>'term') != ''`
    );
    return rows
      .map((r) => r.term.trim())
      .filter(Boolean)
      .sort((a, b) => semesterRank(b) - semesterRank(a));
  },
  ["distinct-terms"],
  { tags: ["projects"], revalidate: 300 }
);

// Total student "experiences" = one contributors row per student per project-run
// (a student on two projects counts twice). Public-safe: a bare count, no PII.
// Counts only the projects the gallery beside it shows: the caller's visibility
// tier (public, or BU_VISIBLE when signed in) on the Spark surface, so the hero's
// student and project stats describe the same population. The argument is part
// of the cache key. Falls back to 0 if the table doesn't exist yet.
// Errors throw out of unstable_cache so transient DB failures are not cached for
// 5 minutes; the wrapper degrades to 0 outside the cache boundary.
const fetchStudentExperiencesCached = unstable_cache(
  async (visibilities: readonly string[] = ["public"]): Promise<number> => {
    await ensureContributorsTable();
    const rows = await query<{ n: string }>(
      `SELECT COUNT(*)::text AS n
         FROM contributors c JOIN projects p ON p.id = c.project_id
        WHERE p.visibility = ANY($1)
          AND 'spark' = ANY(COALESCE(p.surfaces, ARRAY['spark']))`,
      [visibilities as string[]]
    );
    return Number(rows[0]?.n ?? 0);
  },
  ["student-experiences-count"],
  { tags: ["projects"], revalidate: 300 }
);

export async function countStudentExperiences(
  visibilities: readonly string[] = ["public"]
): Promise<number> {
  try {
    return await fetchStudentExperiencesCached(visibilities);
  } catch (error) {
    console.warn("countStudentExperiences failed, returning 0", dbErrorFields(error));
    return 0;
  }
}

export async function saveGallerySettings(s: GallerySettings): Promise<void> {
  await ensureSettingsTable();
  await query(
    `INSERT INTO settings (key, data) VALUES ('gallery', $1::jsonb)
     ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data`,
    [JSON.stringify(s)]
  );
}

// --- Vocabulary changes on projects (Settings → Lists) -------------------------
export type VocabList = "disciplines" | "clientTypes" | "topics";
/** `to` renames/replaces `from` on every project that uses it; null removes it. */
export interface VocabChange { list: VocabList; from: string; to: string | null }

// One UPDATE per list, touching only that field. $2 NULL means remove. Each is
// idempotent (re-running finds nothing left to change), so a failed batch is
// simply sent again.
const VOCAB_SQL: Record<VocabList, string> = {
  // Discipline lives on each semester (runs[].discipline); keep the array order.
  // Removed → '' (what a run with no course discipline stores).
  disciplines: `UPDATE projects p
       SET runs = (SELECT jsonb_agg(CASE WHEN r->>'discipline' = $1
                                         THEN jsonb_set(r, '{discipline}', to_jsonb(coalesce($2::text, ''))) ELSE r END
                                    ORDER BY i)
                     FROM jsonb_array_elements(p.runs) WITH ORDINALITY e(r, i))
     WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(p.runs) r WHERE r->>'discipline' = $1)
     RETURNING p.id`,
  // client_type is NOT NULL; '' is the existing "none".
  clientTypes: `UPDATE projects SET client_type = coalesce($2::text, '') WHERE client_type = $1 RETURNING id`,
  // A project that already has the new topic keeps one copy, in its first position.
  topics: `UPDATE projects
       SET topics = ARRAY(SELECT t FROM unnest(array_replace(topics, $1, $2::text)) WITH ORDINALITY u(t, i)
                          WHERE t IS NOT NULL GROUP BY t ORDER BY min(i))
     WHERE $1 = ANY(topics)
     RETURNING id`,
};

/**
 * Apply vocabulary renames/removals to every project, in one transaction. Runs
 * after the lists are saved, so each `from` must be off its saved list and each
 * `to` on it; anything else means someone changed the lists in between, and
 * nothing is written. Returns how many projects each change touched, and in all.
 */
export async function applyVocabChanges(
  changes: VocabChange[]
): Promise<{ ok: true; counts: number[]; projects: number } | { ok: false; value: string }> {
  await ensureSettingsTable();
  const { client, release } = await acquireClient();
  try {
    await client.query("BEGIN");
    // FOR UPDATE: a settings save that lands meanwhile waits for this to commit.
    const { rows } = await client.query<{ data: Partial<GallerySettings> }>(
      `SELECT data FROM settings WHERE key = 'gallery' FOR UPDATE`
    );
    const stored = rows[0]?.data ?? {};
    const saved = (k: VocabList) => (stored[k]?.length ? stored[k]! : DEFAULT_GALLERY_SETTINGS[k] ?? []);
    const stale = changes.find((c) => saved(c.list).includes(c.from) || (c.to !== null && !saved(c.list).includes(c.to)));
    if (stale) {
      await client.query("ROLLBACK");
      return { ok: false, value: stale.from };
    }
    const ids = new Set<string>();
    const counts: number[] = [];
    for (const c of changes) {
      const r = await client.query<{ id: string }>(VOCAB_SQL[c.list], [c.from, c.to]);
      counts.push(r.rows.length);
      for (const x of r.rows) ids.add(x.id);
    }
    await client.query("COMMIT");
    return { ok: true, counts, projects: ids.size };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await release();
  }
}

// --- Upload requests (delegated screenshot uploads via magic link) -----------
// An admin mints a token scoped to one project and sends the link to a PM. The
// token IS the capability — no login. Uploaded keys accumulate in `images`
// (pending; NOT on the project) until an admin approves them. Table is lazily
// created (like settings) so no separate migration step is needed.
const UPLOAD_REQ_CAP = 4; // max screenshots per request

export const ensureUploadRequestsTable = createSchemaGuard("upload_requests", async () => {
  await query(
    `CREATE TABLE IF NOT EXISTS upload_requests (
       token        text PRIMARY KEY,
       project_id   text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
       recipient    text,
       status       text NOT NULL DEFAULT 'open',
       images       text[] NOT NULL DEFAULT '{}',
       created_at   timestamptz NOT NULL DEFAULT now(),
       expires_at   timestamptz NOT NULL DEFAULT now() + interval '14 days',
       submitted_at timestamptz,
       reviewed_at  timestamptz,
       reviewed_by  text,
       review_note  text
     )`
  );
  // Added after minting and sending became separate actions. Until then a row's
  // existence implied someone had been asked, because creating a link emailed
  // the PM in the same click — so created_at was a usable proxy for "asked on".
  // It is not any more: a generated-but-unsent link is indistinguishable from an
  // ignored one, which made the approvals queue claim a PM was stalling over
  // links nobody had sent, and re-sends impossible to see after a page reload.
  //
  // last_emailed_to is separate from `recipient`: recipient is the PM resolved
  // at mint time, while a send can go to an address the admin typed instead.
  // Overwriting recipient would lose who the link was created for.
  await query(`ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS last_emailed_at timestamptz`);
  await query(`ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS last_emailed_to text`);
  // End-of-semester close-out — mirrors db/migrations/008_closeout_requests.sql.
  // The inline CHECK is skipped along with the column when it already exists.
  await query(
    `ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'screenshots'
       CONSTRAINT upload_requests_kind_chk CHECK (kind IN ('screenshots', 'closeout'))`
  );
  await query(`ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS term text`);
  await query(`ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS program_lead text`);
  await query(`ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS draft jsonb NOT NULL DEFAULT '{}'`);
  await query(`CREATE INDEX IF NOT EXISTS idx_upload_requests_kind_term ON upload_requests (kind, term)`);
  // Close-out follow-ups — mirrors db/migrations/009_closeout_followups.sql.
  await query(`ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS reminded_at timestamptz`);
  await query(`ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS publish_dismissed_at timestamptz`);
  // PM-started close-outs — mirrors db/migrations/010_closeout_selfstart.sql.
  await query(`ALTER TABLE upload_requests ALTER COLUMN project_id DROP NOT NULL`);
  await query(`ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS org text`);
  await query(`ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS proposed jsonb`);
  await query(`ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS started_by text`);
  await query(`ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS submitted_by text`);
  // Lead "waiting for you" email — mirrors db/migrations/013_closeout_lead_notice.sql.
  await query(`ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS lead_notified_at timestamptz`);
  await query(`ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS lead_notified_to text`);
  // Send-back follow-ups — mirrors db/migrations/014_closeout_sendback.sql.
  await query(`ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS first_submitted_at timestamptz`);
  await query(`ALTER TABLE upload_requests ADD COLUMN IF NOT EXISTS lead_edited text[] NOT NULL DEFAULT '{}'`);
  // 014's backfill, idempotent: a wrap-up submitted before first_submitted_at existed
  // must not become a discardable "never submitted" draft once pulled back.
  await query(
    `UPDATE upload_requests SET first_submitted_at = coalesce(submitted_at, reviewed_at)
      WHERE kind = 'closeout' AND first_submitted_at IS NULL
        AND (submitted_at IS NOT NULL OR reviewed_at IS NOT NULL)`
  );
  await query(
    `DO $$ BEGIN
       IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'upload_requests_project_or_org_chk') THEN
         ALTER TABLE upload_requests ADD CONSTRAINT upload_requests_project_or_org_chk
           CHECK (project_id IS NOT NULL OR (kind = 'closeout' AND org IS NOT NULL));
       END IF;
     END $$`
  );
  await query(`CREATE INDEX IF NOT EXISTS idx_upload_requests_started_by ON upload_requests (started_by)`);
  // Indexes for the queue/lookup query patterns (status filter, per-project list,
  // expiry checks). Cheap; matters once there are many requests.
  await query(`CREATE INDEX IF NOT EXISTS idx_upload_requests_status ON upload_requests (status)`);
  await query(`CREATE INDEX IF NOT EXISTS idx_upload_requests_project ON upload_requests (project_id)`);
  await query(`CREATE INDEX IF NOT EXISTS idx_upload_requests_expires ON upload_requests (expires_at)`);
});

interface UploadReqRow {
  last_emailed_at?: string | null;
  last_emailed_to?: string | null;
  token: string;
  project_id: string | null;
  project_title?: string;
  project_images?: string[];
  recipient: string | null;
  status: UploadRequestStatus;
  images: string[];
  created_at: string;
  expires_at: string;
  submitted_at: string | null;
  review_note: string | null;
  kind?: "screenshots" | "closeout";
  term?: string | null;
  program_lead?: string | null;
  draft?: unknown;
  reviewed_at?: string | null;
  org?: string | null;
  proposed?: unknown;
  started_by?: string | null;
  submitted_by?: string | null;
  lead_edited?: string[] | null;
  lead_notified_at?: string | null;
  lead_notified_to?: string | null;
}

function rowToUploadRequest(r: UploadReqRow): UploadRequest {
  return {
    token: r.token,
    projectId: r.project_id,
    projectTitle: r.project_title,
    recipient: r.recipient,
    status: r.status,
    images: r.images ?? [],
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    submittedAt: r.submitted_at,
    reviewNote: r.review_note,
    emailedAt: r.last_emailed_at ?? null,
    emailedTo: r.last_emailed_to ?? null,
    kind: r.kind ?? "screenshots",
    term: r.term ?? null,
    programLead: r.program_lead ?? null,
    draft: r.draft ?? {},
    reviewedAt: r.reviewed_at ?? null,
    org: r.org ?? null,
    proposed: coerceProposed(r.proposed),
    startedBy: r.started_by ?? null,
    submittedBy: r.submitted_by ?? null,
    leadEdited: r.lead_edited ?? [],
    leadNotifiedAt: r.lead_notified_at ?? null,
    leadNotifiedTo: r.lead_notified_to ?? null,
  };
}

function coerceProposed(v: unknown): { title: string; pdUrl: string; matchId?: string } | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const s = (x: unknown) => (typeof x === "string" ? x : "");
  return { title: s(o.title), pdUrl: s(o.pdUrl), ...(o.matchId && typeof o.matchId === "string" ? { matchId: o.matchId } : {}) };
}

/**
 * Record that an invite actually went out.
 *
 * Called only after the provider accepts the send. Minting no longer emails, so
 * this is the ONLY thing that can distinguish "asked and ignored" from "never
 * asked" — the approvals nudge, the weekly digest and the emailed badge all key
 * off it.
 */
export async function markUploadRequestEmailed(token: string, to: string): Promise<void> {
  await ensureUploadRequestsTable();
  await query(
    `UPDATE upload_requests SET last_emailed_at = now(), last_emailed_to = $2 WHERE token = $1`,
    [token, to]
  );
}

const UPLOAD_REQ_COLS =
  "token, project_id, recipient, status, images, created_at, expires_at, submitted_at, review_note, last_emailed_at, last_emailed_to, kind, term, program_lead, draft, reviewed_at, org, proposed, started_by, submitted_by, lead_edited, lead_notified_at, lead_notified_to";

export async function createUploadRequest(
  projectId: string,
  recipient: string | null
): Promise<{ token: string; expiresAt: string }> {
  await ensureUploadRequestsTable();
  const token = randomUUID();
  const rows = await query<{ expires_at: string }>(
    `INSERT INTO upload_requests (token, project_id, recipient)
     VALUES ($1, $2, $3)
     RETURNING expires_at`,
    [token, projectId, recipient]
  );
  return { token, expiresAt: rows[0].expires_at };
}

// For the public page/endpoints: only a live (open + unexpired) request.
export async function getOpenUploadRequest(
  token: string
): Promise<UploadRequest | null> {
  await ensureUploadRequestsTable();
  const rows = await query<UploadReqRow>(
    `SELECT ${UPLOAD_REQ_COLS} FROM upload_requests
     WHERE token = $1 AND status = 'open' AND expires_at > now()`,
    [token]
  );
  return rows[0] ? rowToUploadRequest(rows[0]) : null;
}

// Any-status fetch (drives the submitted/expired/thank-you UI states).
export async function getUploadRequest(
  token: string
): Promise<UploadRequest | null> {
  await ensureUploadRequestsTable();
  const rows = await query<UploadReqRow>(
    `SELECT ${UPLOAD_REQ_COLS} FROM upload_requests WHERE token = $1`,
    [token]
  );
  return rows[0] ? rowToUploadRequest(rows[0]) : null;
}

// Atomic append: the WHERE clause enforces open + unexpired + under cap so two
// simultaneous uploads can't both slip past a JS-side length check. Returns the
// updated request, or null if the append was refused (closed/expired/full).
export async function addUploadRequestImage(
  token: string,
  key: string
): Promise<UploadRequest | null> {
  await ensureUploadRequestsTable();
  const rows = await query<UploadReqRow>(
    `UPDATE upload_requests
       SET images = array_append(images, $2)
     WHERE token = $1 AND status = 'open' AND expires_at > now()
       AND cardinality(images) < $3
     RETURNING ${UPLOAD_REQ_COLS}`,
    [token, key, UPLOAD_REQ_CAP]
  );
  return rows[0] ? rowToUploadRequest(rows[0]) : null;
}

// Atomic remove BY VALUE (not index → no index-shift race). Best-effort S3 delete.
// `$2 = ANY(images)` is the authorization: the object is deleted only when it is
// one of THIS link's pending images. Without it any open token could delete any
// key in the bucket, including other projects' approved screenshots.
export async function removeUploadRequestImage(
  token: string,
  key: string
): Promise<UploadRequest | null> {
  await ensureUploadRequestsTable();
  const rows = await query<UploadReqRow>(
    `UPDATE upload_requests
       SET images = array_remove(images, $2)
     WHERE token = $1 AND status = 'open' AND expires_at > now()
       AND $2 = ANY(images)
     RETURNING ${UPLOAD_REQ_COLS}`,
    [token, key]
  );
  if (!rows[0]) return null;
  await deleteObject(key);
  return rowToUploadRequest(rows[0]);
}

// PM finalizes. Guarded so you can't submit an empty set or a closed request.
export async function submitUploadRequest(token: string): Promise<boolean> {
  await ensureUploadRequestsTable();
  const rows = await query<{ token: string }>(
    `UPDATE upload_requests
       SET status = 'submitted', submitted_at = now()
     WHERE token = $1 AND status = 'open' AND expires_at > now()
       AND cardinality(images) >= 1 AND kind = 'screenshots'
     RETURNING token`,
    [token]
  );
  return rows.length > 0;
}

// PM reopens their own submission ("forgot one"). Same transition as reject but
// self-service and note-free: back to 'open' with the images kept, so the link
// keeps working for everyone it was forwarded to. Refuses once approved — those
// images are already on the project — and after expiry.
export async function reopenUploadRequest(token: string): Promise<boolean> {
  await ensureUploadRequestsTable();
  const rows = await query<{ token: string }>(
    `UPDATE upload_requests
       SET status = 'open', submitted_at = NULL,
           first_submitted_at = coalesce(first_submitted_at, submitted_at)
     WHERE token = $1 AND status = 'submitted' AND expires_at > now()
     RETURNING token`,
    [token]
  );
  return rows.length > 0;
}

/**
 * An admin cancels a screenshot request still with the PM: the link stops working
 * and its pending uploads go, except any key a project already uses. Open only: a
 * submitted one is approved or sent back, and approve writes the project's images
 * before it marks the row, so deleting mid-approve could drop images it just used.
 * The status guard is in the DELETE so a PM submit in between wins. False = nothing deleted.
 */
export async function deleteUploadRequest(token: string): Promise<boolean> {
  await ensureUploadRequestsTable();
  const rows = await query<{ images: string[] }>(
    `DELETE FROM upload_requests WHERE token = $1 AND kind = 'screenshots' AND status = 'open' RETURNING images`,
    [token]
  );
  if (!rows[0]) return false;
  await dropUnusedImages(rows[0].images ?? []);
  return true;
}

// Admin queue. Joins the project title + its current images (raw keys) so the
// review UI can offer the full union (existing ∪ pending) to choose from.
// Org-filtered: the queue exposes external recipient emails, and it is a WORKLIST
// — rows you cannot act on are noise, unlike the projects list where cross-org
// visibility exists so mis-filed projects get noticed. The JOIN on projects was
// already here, so the predicate is free.
export async function listUploadRequests(
  status?: UploadRequestStatus,
  actor?: Actor
): Promise<UploadRequest[]> {
  await ensureUploadRequestsTable();
  // Screenshot links only: every caller (outreach, review queue, the send route's
  // open.find) would otherwise pick up a close-out token and treat it as theirs.
  const clauses: string[] = [`u.kind = 'screenshots'`];
  const params: unknown[] = [];
  if (status) {
    params.push(status);
    clauses.push(`u.status = $${params.length}`);
    // Nothing ever flips a row to 'expired', so "open" has to mean "open and
    // still usable" here, the same test getOpenUploadRequest applies. Otherwise
    // outreach shows, refuses to replace, and emails links that are dead.
    if (status === "open") clauses.push(`u.expires_at > now()`);
  }
  if (actor && !actor.isSuper) {
    params.push(actor.org);
    clauses.push(`p.owner_org = $${params.length}`);
  }
  const rows = await query<UploadReqRow>(
    `SELECT u.token, u.project_id, u.recipient, u.status, u.images,
            u.created_at, u.expires_at, u.submitted_at, u.review_note,
            u.last_emailed_at, u.last_emailed_to,
            p.title AS project_title, p.images AS project_images
       FROM upload_requests u
       JOIN projects p ON p.id = u.project_id
      WHERE ${clauses.join(" AND ")}
      ORDER BY u.submitted_at DESC NULLS LAST, u.created_at DESC`,
    params
  );
  return rows.map((r) => ({
    ...rowToUploadRequest(r),
    // Surface the project's current raw image keys for the review union.
    projectImages: r.project_images ?? [],
  })) as (UploadRequest & { projectImages: string[] })[];
}

// All requests for one project (any status) — powers the edit page's "existing
// links" list so an admin can re-copy or see what's outstanding.
export async function listProjectUploadRequests(
  projectId: string
): Promise<UploadRequest[]> {
  await ensureUploadRequestsTable();
  const rows = await query<UploadReqRow>(
    `SELECT ${UPLOAD_REQ_COLS} FROM upload_requests
      WHERE project_id = $1 AND kind = 'screenshots'
      ORDER BY created_at DESC`,
    [projectId]
  );
  return rows.map(rowToUploadRequest);
}

// Org-scoped to match listUploadRequests — otherwise the rail badge counts work
// the admin cannot see or act on.
export async function countUploadRequests(
  status: UploadRequestStatus,
  actor?: Actor
): Promise<number> {
  await ensureUploadRequestsTable();
  if (actor && !actor.isSuper) {
    const rows = await query<{ n: number }>(
      `SELECT count(*)::int AS n
         FROM upload_requests u JOIN projects p ON p.id = u.project_id
        WHERE u.status = $1 AND p.owner_org = $2 AND u.kind = 'screenshots'`,
      [status, actor.org]
    );
    return rows[0]?.n ?? 0;
  }
  const rows = await query<{ n: number }>(
    `SELECT count(*)::int AS n FROM upload_requests WHERE status = $1 AND kind = 'screenshots'`,
    [status]
  );
  return rows[0]?.n ?? 0;
}

// Approve: write the admin-chosen final set as the project's images. Validates
// every key belongs to either the project's current images or THIS request's
// pending uploads (blocks arbitrary-key injection), caps at 4, and cleans up the
// request's leftover (un-kept) pending objects from S3. Idempotent via the
// status guard. Returns an error string on validation failure.
// Promoting a contributor's pending images onto the project is a WRITE to that
// project, so it is org-scoped. The gate lives in the SELECT that was already
// joining projects — a foreign token simply finds no row and gets the existing
// "not found" message, which leaks nothing about whose project it is.
export async function approveUploadRequest(
  token: string,
  finalKeys: string[],
  actor: Actor
): Promise<{ ok: true } | { ok: false; error: string }> {
  await ensureUploadRequestsTable();
  const { client, release } = await acquireClient();
  let pendingImages: string[] = [];
  let previousProjectImages: string[] = [];
  let keys: string[] = [];
  try {
    await client.query("BEGIN");
    // Consistent global lock order (projects -> upload_requests) matching mergeProjects
    // to prevent AB-BA deadlocks under concurrent merge + approval.
    const lookup = await client.query<{ project_id: string | null }>(
      `SELECT project_id FROM upload_requests WHERE token = $1 AND status = 'submitted' AND kind = 'screenshots'`,
      [token]
    );
    const targetProjectId = lookup.rows[0]?.project_id;
    if (!targetProjectId) {
      await client.query("ROLLBACK").catch(() => {});
      return { ok: false, error: "Request not found or not awaiting review." };
    }

    // Lock the project row FOR UPDATE first before claiming upload_requests.
    const proj = await client.query<{ images: string[]; owner_org: string }>(
      `SELECT images, owner_org FROM projects WHERE id = $1 FOR UPDATE`,
      [targetProjectId]
    );
    if (!proj.rows[0] || (!actor.isSuper && proj.rows[0].owner_org !== actor.org)) {
      await client.query("ROLLBACK").catch(() => {});
      return { ok: false, error: "Request not found or not awaiting review." };
    }
    previousProjectImages = proj.rows[0].images ?? [];

    const claim = await client.query<{ project_id: string; images: string[] }>(
      `UPDATE upload_requests u
          SET status = 'approved', reviewed_at = now(), reviewed_by = $2
        WHERE u.token = $1 AND u.status = 'submitted' AND u.kind = 'screenshots' AND u.project_id = $3
        RETURNING u.project_id, u.images`,
      [token, actor.email, targetProjectId]
    );
    const req = claim.rows[0];
    if (!req) {
      await client.query("ROLLBACK").catch(() => {});
      return { ok: false, error: "Request not found or not awaiting review." };
    }
    pendingImages = req.images ?? [];

    const allowed = new Set([...previousProjectImages, ...pendingImages]);
    if (finalKeys.some((k) => !allowed.has(k))) {
      await client.query("ROLLBACK").catch(() => {});
      return { ok: false, error: "An image is not part of this project or request." };
    }
    keys = [...new Set(finalKeys)].slice(0, UPLOAD_REQ_CAP);

    await client.query(`UPDATE projects SET images = $1 WHERE id = $2`, [keys, req.project_id]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await release();
  }

  // Best-effort cleanup AFTER commit: un-kept pending uploads + any removed project images.
  const kept = new Set(keys);
  const removed = [...new Set([...pendingImages, ...previousProjectImages])].filter((k) => !kept.has(k));
  await cleanupOrphanedImages(removed);
  return { ok: true };
}

// Reject: send a submitted request back to 'open' with an optional note shown to
// the PM, so the same link lets them fix and resubmit within the 14-day window.
// NOTE: unlike approveUploadRequest, this never joined `projects`, so the org
// predicate needs an explicit subquery rather than an extra AND. Easy to miss by
// assuming the approve/reject pair are symmetric — they are not.
export async function rejectUploadRequest(
  token: string,
  actor: Actor,
  note: string | null,
  // Close-out send-backs come from their own route, which checks the program lead
  // first; the screenshot route must not be a way around that check.
  kind: "screenshots" | "closeout" = "screenshots"
): Promise<boolean> {
  await ensureUploadRequestsTable();
  const rows = await query<{ token: string }>(
    `UPDATE upload_requests u
       SET status = 'open', submitted_at = NULL,
           reviewed_at = now(), reviewed_by = $2, review_note = $3,
           -- A send-back after expiry would reopen a dead link the PM can't use
           -- (or even read the note on), so guarantee a week to act on it.
           expires_at = greatest(u.expires_at, now() + interval '7 days')
     WHERE u.token = $1 AND u.status = 'submitted' AND u.kind = $6
       -- A PM-started close-out may have no project yet; its org is on the row.
       AND ($5 OR coalesce(
             (SELECT p.owner_org FROM projects p WHERE p.id = u.project_id), u.org) = $4)
     RETURNING u.token`,
    [token, actor.email, note, actor.org, actor.isSuper, kind]
  );
  return rows.length > 0;
}

// --- End-of-semester PM close-out (kind = 'closeout' upload requests) --------
// Same magic-link row as screenshots, plus a term, the lead who signs off, and the
// PM's form as an UNTRUSTED draft. The token only ever writes that draft; the
// project changes in approveCloseout, after the lead (or a super) signs off.

/** The close-out sign-off list. Admin/server use only — never in a public payload. */
export async function getProgramLeads(): Promise<{ name: string; email: string }[]> {
  await ensureSettingsTable();
  const rows = await query<{ leads: unknown }>(
    `SELECT data->'programLeads' AS leads FROM settings WHERE key = 'gallery'`
  );
  const v = rows[0]?.leads;
  if (!Array.isArray(v)) return [];
  return v
    .filter((l) => l && typeof l.name === "string" && typeof l.email === "string")
    .map((l) => ({ name: l.name as string, email: (l.email as string).toLowerCase() }));
}

const UPLOAD_REQ_COLS_U = UPLOAD_REQ_COLS.split(", ").map((c) => `u.${c}`).join(", ");

/** Every close-out request for a term in the actor's org, newest first. */
export async function listCloseoutRequests(term: string, actor: Actor): Promise<UploadRequest[]> {
  await ensureUploadRequestsTable();
  const rows = await query<UploadReqRow>(
    `SELECT ${UPLOAD_REQ_COLS_U}, coalesce(p.title, u.proposed->>'title') AS project_title
       FROM upload_requests u LEFT JOIN projects p ON p.id = u.project_id
      WHERE u.kind = 'closeout' AND u.term = $1 AND ($2 OR coalesce(p.owner_org, u.org) = $3)
      ORDER BY u.created_at DESC`,
    [canonicalTerm(term) || term, actor.isSuper, actor.org]
  );
  return rows.map(rowToUploadRequest);
}

export async function createCloseoutRequest(
  projectId: string,
  recipient: string | null,
  term: string
): Promise<{ token: string; expiresAt: string }> {
  await ensureUploadRequestsTable();
  const normalizedTerm = canonicalTerm(term) || term;
  const { client, release } = await acquireClient();
  try {
    await client.query("BEGIN");
    // Serialize concurrent close-out creation for the same project so two admins
    // clicking "Send link" at once cannot mint duplicate active close-outs.
    await client.query(`SELECT id FROM projects WHERE id = $1 FOR UPDATE`, [projectId]);
    const existing = await client.query<{ token: string; expires_at: string }>(
      `SELECT token, expires_at FROM upload_requests
        WHERE project_id = $1 AND kind = 'closeout' AND term = $2
          AND (status = 'submitted' OR (status = 'open' AND expires_at > now()))
        ORDER BY created_at DESC LIMIT 1`,
      [projectId, normalizedTerm]
    );
    if (existing.rows[0]) {
      await client.query("COMMIT");
      return { token: existing.rows[0].token, expiresAt: existing.rows[0].expires_at };
    }
    const token = randomUUID();
    const rows = await client.query<{ expires_at: string }>(
      `INSERT INTO upload_requests (token, project_id, recipient, kind, term)
       VALUES ($1, $2, $3, 'closeout', $4)
       RETURNING expires_at`,
      [token, projectId, recipient, normalizedTerm]
    );
    await client.query("COMMIT");
    return { token, expiresAt: rows.rows[0].expires_at };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    if ((e as { code?: string })?.code === "23505") {
      const existing = await latestCloseoutForProject(projectId, normalizedTerm);
      if (existing) return { token: existing.token, expiresAt: existing.expiresAt };
    }
    throw e;
  } finally {
    await release();
  }
}

/**
 * The board's Resend on an expired wrap-up link: the same row gets another 14 days,
 * so the PM's draft and screenshots come with it (a fresh row would strand them).
 * Guarded to an open, expired close-out; null when it is not one any more.
 */
export async function renewCloseoutRequest(token: string): Promise<{ expiresAt: string } | null> {
  await ensureUploadRequestsTable();
  const rows = await query<{ expires_at: string }>(
    `UPDATE upload_requests SET expires_at = now() + interval '14 days'
      WHERE token = $1 AND kind = 'closeout' AND status = 'open' AND expires_at <= now()
      RETURNING expires_at`,
    [token]
  );
  return rows[0] ? { expiresAt: rows[0].expires_at } : null;
}

/**
 * The chosen lead (or a super) reopens a signed-off wrap-up: back to 'submitted',
 * waiting on that lead again, so they can edit, send it back or approve it again.
 * What approval already wrote to the project stays. The screenshots list keeps only
 * keys the project still uses: approval deleted the rest from storage. The status
 * guard is in the UPDATE so two reopens (or a delete) can't both act.
 */
export async function reopenApprovedCloseout(token: string): Promise<boolean> {
  await ensureUploadRequestsTable();
  const rows = await query<{ token: string }>(
    `UPDATE upload_requests u
        SET status = 'submitted',
            images = ARRAY(SELECT k FROM unnest(u.images) AS k
                            WHERE k = ANY(coalesce((SELECT p.images FROM projects p WHERE p.id = u.project_id), '{}')))
      WHERE u.token = $1 AND u.kind = 'closeout' AND u.status = 'approved'
      RETURNING u.token`,
    [token]
  );
  return rows.length > 0;
}

// --- PM-started close-outs (/closeout, 010) ----------------------------------

/**
 * A close-out a signed-in PM started on /closeout. `projectId` null = the project
 * is not in Atlas (yet); `org` is the server-configured team either way and scopes
 * the row for admins until a project exists. The draft starts with what they typed.
 */
export async function createSelfStartedCloseout(r: {
  projectId: string | null;
  org: string;
  term: string;
  startedBy: string;
  proposed: { title: string; pdUrl: string; matchId?: string } | null;
}): Promise<string> {
  await ensureUploadRequestsTable();
  const token = randomUUID();
  await query(
    `INSERT INTO upload_requests (token, project_id, recipient, kind, term, org, proposed, started_by, draft)
     VALUES ($1, $2, $3, 'closeout', $4, $5, $6::jsonb, $3, $7::jsonb)`,
    [
      token,
      r.projectId,
      r.startedBy,
      canonicalTerm(r.term) || r.term,
      r.org,
      r.proposed ? JSON.stringify(r.proposed) : null,
      JSON.stringify(r.proposed ? { title: r.proposed.title, pdUrl: r.proposed.pdUrl } : {}),
    ]
  );
  return token;
}

/** The project's newest close-out for a term (any status), as the admin list picks it. */
export async function latestCloseoutForProject(projectId: string, term: string): Promise<UploadRequest | null> {
  await ensureUploadRequestsTable();
  const rows = await query<UploadReqRow>(
    `SELECT ${UPLOAD_REQ_COLS} FROM upload_requests
      WHERE project_id = $1 AND kind = 'closeout' AND term = $2
      ORDER BY created_at DESC LIMIT 1`,
    [projectId, canonicalTerm(term) || term]
  );
  return rows[0] ? rowToUploadRequest(rows[0]) : null;
}

/** Live (unexpired, not yet approved) project-less close-outs this PM started for a term. */
export async function listOpenSelfStarted(email: string, term: string, org: string): Promise<UploadRequest[]> {
  await ensureUploadRequestsTable();
  const rows = await query<UploadReqRow>(
    `SELECT ${UPLOAD_REQ_COLS} FROM upload_requests
      WHERE kind = 'closeout' AND project_id IS NULL AND started_by = $1 AND term = $2 AND org = $3
        AND status <> 'approved' AND expires_at > now()
      ORDER BY created_at DESC LIMIT 50`,
    [email, canonicalTerm(term) || term, org]
  );
  return rows.map(rowToUploadRequest);
}

/** This PM's expired, still-open project-less close-outs for a term, newest first. */
export async function listExpiredSelfStarted(email: string, term: string, org: string): Promise<UploadRequest[]> {
  await ensureUploadRequestsTable();
  const rows = await query<UploadReqRow>(
    `SELECT ${UPLOAD_REQ_COLS} FROM upload_requests
      WHERE kind = 'closeout' AND project_id IS NULL AND started_by = $1 AND term = $2 AND org = $3
        AND status = 'open' AND expires_at <= now()
      ORDER BY created_at DESC LIMIT 50`,
    [email, canonicalTerm(term) || term, org]
  );
  return rows.map(rowToUploadRequest);
}

/**
 * Starting again after a link expired used to mint a fresh, empty request and strand
 * the saved draft. This gives the expired one another 14 days instead — only when
 * this account started it, so nobody can extend a link that was emailed to someone
 * else. False when the row is not an expired, open close-out this email started.
 */
export async function reviveSelfStarted(token: string, email: string): Promise<boolean> {
  await ensureUploadRequestsTable();
  const rows = await query<{ token: string }>(
    `UPDATE upload_requests SET expires_at = now() + interval '14 days'
      WHERE token = $1 AND started_by = $2 AND kind = 'closeout' AND status = 'open' AND expires_at <= now()
      RETURNING token`,
    [token, email]
  );
  return rows.length > 0;
}

/** Close-outs started by this account in the last day — a DB-side cap that holds even
 *  when the Upstash limiter is not configured (it ships dormant). */
export async function countRecentSelfStarts(email: string): Promise<number> {
  await ensureUploadRequestsTable();
  const rows = await query<{ n: number }>(
    `SELECT count(*)::int AS n FROM upload_requests
      WHERE started_by = $1 AND created_at > now() - interval '1 day'`,
    [email]
  );
  return rows[0]?.n ?? 0;
}

export interface MyCloseout {
  token: string;
  title: string;
  term: string | null;
  status: string;
  expiresAt: string;
  newProject: boolean;
  /** This PM started it and never submitted it, so they may discard it. */
  discardable: boolean;
}

/**
 * SQL (alias `u`, email `$1`): a close-out this PM may discard — one they started
 * and never submitted. submitted_at alone is not enough: a send-back and a pull-back
 * both clear it, and a sent-back row carries the lead's note and edits.
 * reviewed_at also covers rows sent back before first_submitted_at existed.
 */
export const DISCARDABLE_SQL = `(u.kind = 'closeout' AND u.status = 'open' AND u.submitted_at IS NULL
  AND u.first_submitted_at IS NULL AND u.reviewed_at IS NULL AND u.started_by = $1)`;

/**
 * "Your close-outs" on /closeout: ONLY rows this email started, or that a link was
 * minted for / sent to. Title, term and status — nothing else from the row.
 */
export async function listMyCloseouts(email: string): Promise<MyCloseout[]> {
  await ensureUploadRequestsTable();
  const rows = await query<{ token: string; title: string | null; term: string | null; status: string; expires_at: string; new_project: boolean; discardable: boolean }>(
    `SELECT u.token, coalesce(p.title, u.proposed->>'title') AS title, u.term, u.status, u.expires_at,
            (u.project_id IS NULL) AS new_project,
            ${DISCARDABLE_SQL} AS discardable
       FROM upload_requests u LEFT JOIN projects p ON p.id = u.project_id
      WHERE u.kind = 'closeout'
        AND (u.started_by = $1 OR lower(u.recipient) = $1 OR lower(u.last_emailed_to) = $1)
      ORDER BY u.created_at DESC LIMIT 50`,
    [email]
  );
  return rows.map((r) => ({
    token: r.token,
    title: r.title || "Untitled project",
    term: r.term,
    status: r.status,
    expiresAt: new Date(r.expires_at).toISOString(),
    newProject: r.new_project,
    discardable: r.discardable,
  }));
}

/**
 * A PM discards a wrap-up they started themselves and never submitted. Close-outs
 * an admin sent, or ones a lead has seen (submitted at least once), are never
 * deleted here. Pending screenshots go too, except any key a project already uses.
 */
export async function discardCloseout(token: string, email: string): Promise<boolean> {
  await ensureUploadRequestsTable();
  const rows = await query<{ images: string[] }>(
    `DELETE FROM upload_requests u
      WHERE u.token = $2 AND ${DISCARDABLE_SQL}
      RETURNING u.images`,
    [email, token]
  );
  if (!rows[0]) return false;
  await dropUnusedImages(rows[0].images ?? []);
  return true;
}

/**
 * Best-effort cleanup of orphaned R2 objects after a DB write commits. Accepts raw
 * object keys or internal `/api/img/<key>` URLs, skips external URLs, and verifies
 * no live project or active upload request still references each key before deleting.
 * Never throws, so a failed R2 delete never breaks a committed mutation.
 */
export async function cleanupOrphanedImages(keys: string[]): Promise<void> {
  const rawKeys = [...new Set(keys.map(rawImageKey).filter((k): k is string => !!k))];
  if (!rawKeys.length) return;
  try {
    const used = await query<{ k: string }>(
      `SELECT k FROM unnest($1::text[]) AS k
        WHERE EXISTS (SELECT 1 FROM projects WHERE k = ANY(images))
           OR EXISTS (SELECT 1 FROM upload_requests WHERE status IN ('open', 'submitted') AND k = ANY(images))`,
      [rawKeys]
    );
    const keep = new Set(used.map((r) => r.k));
    for (const k of rawKeys) {
      if (!keep.has(k)) {
        try {
          await deleteObject(k);
        } catch {
          /* orphan tolerated, never fail caller */
        }
      }
    }
  } catch (error) {
    console.warn("cleanupOrphanedImages failed", dbErrorFields(error));
  }
}

/** Delete the stored screenshots of a removed request, except any key a project uses. */
async function dropUnusedImages(keys: string[]): Promise<void> {
  await cleanupOrphanedImages(keys);
}

/**
 * An admin deletes a wrap-up that is not signed off (open or waiting on the lead).
 * A signed-off one stays: it is the record of sign-off and its changes are already
 * on the project. The status guard is in the DELETE so a sign-off that lands between
 * the caller's check and here wins. One waiting on sign-off goes only when
 * allowSubmitted (the actor may sign it off), checked here too so a PM submit that
 * lands after the caller's read wins. Returns false when nothing was deleted.
 */
export async function deleteCloseout(token: string, allowSubmitted: boolean): Promise<boolean> {
  await ensureUploadRequestsTable();
  const rows = await query<{ images: string[] }>(
    `DELETE FROM upload_requests WHERE token = $1 AND kind = 'closeout'
        AND (status = 'open' OR ($2::boolean AND status = 'submitted')) RETURNING images`,
    [token, allowSubmitted]
  );
  if (!rows[0]) return false;
  await dropUnusedImages(rows[0].images ?? []);
  return true;
}

/** PM saves their draft. Only an open, unexpired close-out link may write. */
export async function saveCloseoutDraft(token: string, draft: unknown): Promise<boolean> {
  await ensureUploadRequestsTable();
  const rows = await query<{ token: string }>(
    `UPDATE upload_requests SET draft = $2::jsonb
      WHERE token = $1 AND kind = 'closeout' AND status = 'open' AND expires_at > now()
      RETURNING token`,
    [token, JSON.stringify(draft)]
  );
  return rows.length > 0;
}

/**
 * The program lead edits a SUBMITTED close-out before signing it off. Pinned to the
 * submission on screen (same rule as approveCloseout), so it never writes over a
 * version the lead has not seen. Status and submitted_at are left alone. `edited`
 * (the draft keys the lead actually changed) is added to lead_edited, so a send-back
 * shows the PM which fields are no longer as they left them.
 */
export async function editSubmittedCloseout(
  token: string,
  draft: unknown,
  submittedAt: string,
  edited: readonly string[] = [],
  expectedUpdatedAt?: string
): Promise<boolean> {
  await ensureUploadRequestsTable();
  const params: unknown[] = [token, JSON.stringify(draft), submittedAt || null, [...edited]];
  let updatedGuard = "";
  if (expectedUpdatedAt) {
    params.push(expectedUpdatedAt);
    updatedGuard = ` AND date_trunc('milliseconds', coalesce(CASE WHEN to_jsonb(upload_requests) ? 'updated_at' THEN (to_jsonb(upload_requests)->>'updated_at')::timestamptz END, reviewed_at, submitted_at, created_at)) = date_trunc('milliseconds', $${params.length}::timestamptz)`;
  }
  const rows = await query<{ token: string }>(
    `UPDATE upload_requests
        SET draft = $2::jsonb,
            lead_edited = ARRAY(SELECT DISTINCT unnest(lead_edited || $4::text[]))
      WHERE token = $1 AND kind = 'closeout' AND status = 'submitted'
        AND date_trunc('milliseconds', submitted_at) = $3::timestamptz${updatedGuard}
      RETURNING token`,
    params
  );
  return rows.length > 0;
}

/** PM submits: draft + chosen lead stored, status → submitted, in one guarded write.
 *  A new round starts: the lead's edits from the last one are the PM's own now. */
export async function submitCloseout(
  token: string,
  draft: unknown,
  programLead: string,
  /** The signed-in submitter's email, or null for an anonymous token submit. */
  submittedBy: string | null = null
): Promise<boolean> {
  await ensureUploadRequestsTable();
  const rows = await query<{ token: string }>(
    `UPDATE upload_requests
        SET draft = $2::jsonb, program_lead = $3, status = 'submitted', submitted_at = now(),
            submitted_by = $4, first_submitted_at = coalesce(first_submitted_at, now()),
            lead_edited = '{}'
      WHERE token = $1 AND kind = 'closeout' AND status = 'open' AND expires_at > now()
      RETURNING token`,
    [token, JSON.stringify(draft), programLead, submittedBy]
  );
  return rows.length > 0;
}

/**
 * Claim the "waiting for you" email to the program lead for a submitted close-out.
 * A PM can reopen and resubmit on their own, as often as they like, and the lead's
 * first email already points at the latest version. So it goes again only when the
 * lead changed, or the lead sent it back since the last one.
 * ponytail: a PM alternating two leads still emails each time; add a time window if seen.
 */
export async function claimLeadNotice(token: string): Promise<boolean> {
  await ensureUploadRequestsTable();
  const rows = await query<{ token: string }>(
    `UPDATE upload_requests
        SET lead_notified_at = now(), lead_notified_to = program_lead
      WHERE token = $1 AND kind = 'closeout' AND status = 'submitted'
        AND (lead_notified_at IS NULL OR lead_notified_to IS DISTINCT FROM program_lead
             OR reviewed_at > lead_notified_at)
      RETURNING token`,
    [token]
  );
  return rows.length > 0;
}

/** Release a claimed lead notice when Resend fails, so a subsequent submit retries. */
export async function releaseLeadNotice(token: string): Promise<void> {
  await ensureUploadRequestsTable();
  await query(
    `UPDATE upload_requests
        SET lead_notified_at = NULL, lead_notified_to = NULL
      WHERE token = $1 AND kind = 'closeout' AND status = 'submitted'`,
    [token]
  );
}

export interface CloseoutApply {
  blurb: string;
  tech: string[];
  topics: string[];
  repoUrl: string;
  prodUrl: string;
  contributors: ContributorInput[];
  images: string[]; // the final ordered set the approver chose
  submittedAt: string; // ISO time of the submission the approver reviewed
  /** Client + final-link answers. Undefined for a draft submitted before the form
   *  asked them (see answeredClientQuestions) — those project fields are left alone. */
  client?: {
    contacts: CloseoutClientContact[];
    clientUrl: string;
    clientDesc: string;
    /** null = not answered, leave code_private as it is. */
    codePrivate: boolean | null;
    /** Stored on the run for the close-out's term, not on the project. */
    presentationUrl: string;
    reportUrl: string;
    /** The PD link for that run. Empty leaves the stored one alone. */
    pdUrl?: string;
    /** Course for that run if the project has none for the term yet. */
    course: string;
  };
}

/**
 * Where a close-out lands. `existing`: the request already has a project. For a
 * PM-started request with NO project: `attach` to one the lead picked (same org as
 * the request), or `create` it — hidden, status complete, owned by the request's org.
 * `run` is added to the project when it has none for the request's term.
 */
export type CloseoutTarget =
  | { kind: "existing" }
  | { kind: "attach"; projectId: string; run: Run }
  | { kind: "create"; title: string; partner: string; run: Run };

/**
 * Sign-off. ONE transaction: claim the request (submitted → approved), write only
 * the whitelisted fields + status 'complete', replace the term's contributors.
 * Never touches visibility, published, owner_org, surfaces or featured.
 *
 * The caller has already checked canApprove and validated the values; this
 * re-checks the parts that only the locked rows can answer (status, org, images).
 * Images follow approveUploadRequest exactly: every key must be the project's or
 * this request's, at most 4, and un-kept pending uploads are deleted afterwards.
 */
export async function approveCloseout(
  token: string,
  actor: Actor,
  v: CloseoutApply,
  target: CloseoutTarget = { kind: "existing" }
): Promise<{ ok: true; projectId: string } | { ok: false; error: string }> {
  await ensureUploadRequestsTable();
  await ensureContributorsTable();
  await ensurePersonRolesTable();
  const { client, release } = await acquireClient();
  let pending: string[] = [];
  let previousProjectImages: string[] = [];
  let keys: string[] = [];
  let projectId = "";
  try {
    await client.query("BEGIN");
    // Pre-lock the target project row (when existing/attach) BEFORE updating
    // upload_requests so lock order stays projects -> upload_requests (matching
    // mergeProjects and preventing AB-BA deadlocks).
    if (target.kind === "existing" || target.kind === "attach") {
      const preId =
        target.kind === "attach"
          ? target.projectId
          : (
              await client.query<{ project_id: string | null }>(
                `SELECT project_id FROM upload_requests WHERE token = $1 AND kind = 'closeout' AND status = 'submitted'`,
                [token]
              )
            ).rows[0]?.project_id;
      if (preId) {
        await client.query(`SELECT id FROM projects WHERE id = $1 FOR UPDATE`, [preId]);
      }
    }
    const claim = await client.query<{ project_id: string | null; term: string | null; images: string[]; org: string }>(
      `UPDATE upload_requests u
          SET status = 'approved', reviewed_at = now(), reviewed_by = $2
        WHERE u.token = $1 AND u.kind = 'closeout' AND u.status = 'submitted'
          AND ($4 OR coalesce((SELECT p.owner_org FROM projects p WHERE p.id = u.project_id), u.org) = $3)
          -- ms precision: that is all a JS Date round-trip keeps.
          AND date_trunc('milliseconds', u.submitted_at) = $5::timestamptz
          -- attach/create only for a project-less request, and never for one with a project.
          AND (u.project_id IS NULL) = $6
        RETURNING u.project_id, u.term, u.images,
                  coalesce((SELECT p.owner_org FROM projects p WHERE p.id = u.project_id), u.org) AS org`,
      [token, actor.email, actor.org, actor.isSuper, v.submittedAt || null, target.kind !== "existing"]
    );
    const req = claim.rows[0];
    if (!req) {
      await client.query("ROLLBACK").catch(() => {});
      return { ok: false, error: "Close-out not found, not awaiting sign-off, or resubmitted since you opened it — reload the page." };
    }
    pending = req.images ?? [];
    if (target.kind === "existing") {
      projectId = req.project_id as string;
    } else if (target.kind === "attach") {
      projectId = target.projectId;
    } else {
      // Created inside this transaction: if anything below fails, no project exists.
      // Hidden + complete; owner_org is the REQUEST's org (server config at start),
      // never the approver's. insertOnly: an id race fails instead of overwriting.
      projectId = await uniqueProjectId(target.title, client);
      await addProject(
        {
          id: projectId,
          title: target.title,
          blurb: "",
          clientType: "",
          partner: target.partner,
          tech: [],
          images: [],
          runs: [target.run],
          custom: false,
          ownerOrg: req.org,
          visibility: "hidden",
          status: "complete",
        },
        { client, insertOnly: true }
      );
    }
    const cur = await client.query<{
      images: string[]; runs: Run[]; owner_org: string;
      contacts: ProjectContact[] | null; client_url: string | null; client_desc: string | null;
      code_private: boolean;
    }>(
      `SELECT images, runs, owner_org, contacts, client_url, client_desc, code_private
         FROM projects WHERE id = $1 FOR UPDATE`,
      [projectId]
    );
    if (!cur.rows[0] || (target.kind !== "existing" && cur.rows[0].owner_org !== req.org)) {
      // Attach: the project vanished, or belongs to another team than the request.
      await client.query("ROLLBACK").catch(() => {});
      return { ok: false, error: "That project no longer exists or belongs to another team." };
    }
    previousProjectImages = cur.rows[0].images ?? [];
    let runs: Run[] = cur.rows[0].runs ?? [];
    let runsChanged = false;
    if (target.kind === "attach") {
      const r = ensureRunForTerm(runs, req.term ?? "", target.run.course, target.run.pdUrl);
      if (r.added) {
        runs = r.runs;
        runs[runs.length - 1] = { ...runs[runs.length - 1], pm: target.run.pm ?? null };
        runsChanged = true;
      }
    }
    // Final presentation / report belong to the SEMESTER: they go on the run for the
    // close-out's term. Same rule as the other client answers — ATTACH only fills gaps.
    if (v.client) {
      // ponytail: a project with no run for this term gets one; course falls back to the
      // latest run's (a continuation keeps its course) so the editor's term+course filter
      // can't drop it. Wrong only if the course changed; the admin can fix it per run.
      const latestCourse = [...runs].sort((a, b) => semesterRank(b.term) - semesterRank(a.term))[0]?.course ?? "";
      const next = applyRunDeliverables(runs, req.term ?? "", v.client, {
        fillOnly: target.kind === "attach",
        course: v.client.course.trim() || latestCourse,
      });
      if (next) { runs = next; runsChanged = true; }
    }
    if (runsChanged) {
      const cleaned = cleanRuns(runs);
      await client.query(`UPDATE projects SET runs = $2::jsonb WHERE id = $1`, [projectId, JSON.stringify(cleaned)]);
      await syncProjectPersonRoles(projectId, cleaned, client);
    } else if (target.kind === "create") {
      await syncProjectPersonRoles(projectId, cleanRuns(runs), client);
    }
    if (target.kind !== "existing") {
      await client.query(`UPDATE upload_requests SET project_id = $2 WHERE token = $1`, [token, projectId]);
    }
    const allowed = new Set([...previousProjectImages, ...pending]);
    if (v.images.some((k) => !allowed.has(k))) {
      await client.query("ROLLBACK").catch(() => {});
      return { ok: false, error: "An image is not part of this project or request." };
    }
    keys = [...new Set(v.images)].slice(0, UPLOAD_REQ_CAP);

    await client.query(
      `UPDATE projects
          SET blurb = $2, tech = $3, topics = $4, repo_url = $5, prod_url = $6,
              images = $7, status = 'complete',
              -- A lead-approved description must not be overwritten by the next PD sync.
              blurb_locked = true
        WHERE id = $1`,
      [projectId, v.blurb, v.tech, v.topics, v.repoUrl || null, v.prodUrl || null, keys]
    );

    // Client fields. Whitelisted like the rest: never visibility, owner_org,
    // surfaces, published or featured. ATTACH (the PM never saw this project) only
    // fills gaps and adds contacts — a blank answer does not clear what is on file.
    if (v.client) {
      const c = v.client;
      const row = cur.rows[0];
      const attach = target.kind === "attach";
      const pick = (next: string, prev: string | null) => (attach ? next || prev : next) || null;
      await client.query(
        `UPDATE projects
            SET contacts = $2::jsonb, client_url = $3, client_desc = $4,
                code_private = coalesce($5, code_private)
          WHERE id = $1`,
        [
          projectId,
          JSON.stringify(cleanContacts(mergeClientContacts(row.contacts ?? [], c.contacts, attach))),
          pick(c.clientUrl, row.client_url),
          pick(c.clientDesc, row.client_desc),
          c.codePrivate,
        ]
      );
    }

    // Replace this term's team only. Stored terms predate the canonical spelling,
    // so match with termsEqual rather than SQL equality, then delete by id.
    // ATTACH is different: the PM started without seeing the existing team, and the
    // sign-off diff shows only what they typed, so attaching only ADDS people —
    // anyone already on that term's team is kept, and duplicates are skipped.
    const existing = await client.query<{ id: string; term: string | null; first_name: string | null; last_name: string | null; email: string | null }>(
      `SELECT id, term, first_name, last_name, email FROM contributors WHERE project_id = $1`,
      [projectId]
    );
    const sameTerm = existing.rows.filter((r) => termsEqual(r.term, req.term));
    const personKey = (first?: string | null, last?: string | null, email?: string | null) =>
      (email || "").trim().toLowerCase() || `${(first || "").trim()} ${(last || "").trim()}`.toLowerCase().trim();
    const have = new Set(sameTerm.map((r) => personKey(r.first_name, r.last_name, r.email)));
    const attaching = target?.kind === "attach";
    if (!attaching) {
      const drop = sameTerm.map((r) => r.id);
      if (drop.length) await client.query(`DELETE FROM contributors WHERE id = ANY($1::bigint[])`, [drop]);
    }
    for (const c of v.contributors) {
      if (attaching && have.has(personKey(c.firstName, c.lastName, c.email))) continue;
      await client.query(
        `INSERT INTO contributors (project_id, term, first_name, last_name, github_username, email)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [projectId, req.term, nz(c.firstName), nz(c.lastName), nz(c.githubUsername), nz(c.email)]
      );
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await release();
  }
  const kept = new Set(keys);
  const removed = [...new Set([...pending, ...previousProjectImages])].filter((k) => !kept.has(k));
  await cleanupOrphanedImages(removed);
  return { ok: true, projectId };
}

// --- Close-out reminders + Ready to publish (009) ----------------------------

export interface CloseoutReminder {
  token: string;
  projectTitle: string;
  to: string;
  term: string | null;
  expiresAt: string;
}

// Still open (not submitted), expiring within 7 days, never reminded. Keyed on
// last_emailed_to like the nudge row: a link nobody sent has no one to remind,
// and its "reminder" would be the PM's first contact.
const REMINDER_DUE = `u.kind = 'closeout' AND u.status = 'open'
  AND u.expires_at > now() AND u.expires_at <= now() + interval '7 days'
  AND u.reminded_at IS NULL AND u.last_emailed_to IS NOT NULL
  AND coalesce(p.owner_org, u.org) = $1`;

const reminderRow = (r: { token: string; title: string; last_emailed_to: string; term: string | null; expires_at: string }): CloseoutReminder => ({
  token: r.token,
  projectTitle: r.title,
  to: r.last_emailed_to,
  term: r.term,
  expiresAt: new Date(r.expires_at).toISOString(),
});

/** Dry run: who WOULD be reminded. Writes nothing. */
export async function listDueCloseoutReminders(org: string): Promise<CloseoutReminder[]> {
  await ensureUploadRequestsTable();
  const rows = await query<{ token: string; title: string; last_emailed_to: string; term: string | null; expires_at: string }>(
    `SELECT u.token, coalesce(p.title, u.proposed->>'title', 'your project') AS title,
            u.last_emailed_to, u.term, u.expires_at
       FROM upload_requests u LEFT JOIN projects p ON p.id = u.project_id
      WHERE ${REMINDER_DUE}
      ORDER BY u.expires_at LIMIT 200`,
    [org]
  );
  return rows.map(reminderRow);
}

/**
 * Claim the due reminders (sets reminded_at) BEFORE sending, so two overlapping
 * runs can't both mail the same PM — the claim is the at-most-once guarantee.
 * A failed send is handed back with releaseCloseoutReminders so next week retries.
 */
export async function claimCloseoutReminders(org: string): Promise<CloseoutReminder[]> {
  await ensureUploadRequestsTable();
  const rows = await query<{ token: string; title: string; last_emailed_to: string; term: string | null; expires_at: string }>(
    // The title subquery, not an UPDATE … FROM join: a project-less request has no
    // projects row, and FROM would silently drop it.
    `UPDATE upload_requests u SET reminded_at = now()
      WHERE u.token IN (
              SELECT u.token FROM upload_requests u LEFT JOIN projects p ON p.id = u.project_id
               WHERE ${REMINDER_DUE} ORDER BY u.expires_at LIMIT 200)
        AND u.reminded_at IS NULL
      RETURNING u.token,
                coalesce((SELECT p.title FROM projects p WHERE p.id = u.project_id),
                         u.proposed->>'title', 'your project') AS title,
                u.last_emailed_to, u.term, u.expires_at`,
    [org]
  );
  return rows.map(reminderRow);
}

export async function releaseCloseoutReminders(tokens: string[]): Promise<void> {
  if (!tokens.length) return;
  await query(`UPDATE upload_requests SET reminded_at = NULL WHERE token = ANY($1::text[])`, [tokens]);
}

/**
 * Submitted close-outs per chosen lead (EMAIL — the caller maps it to a name and
 * never puts the address in a message). One team, like the digest.
 */
export async function closeoutsWaitingByLead(org: string): Promise<{ lead: string | null; count: number }[]> {
  await ensureUploadRequestsTable();
  return query<{ lead: string | null; count: number }>(
    `SELECT lower(u.program_lead) AS lead, count(*)::int AS count
       FROM upload_requests u LEFT JOIN projects p ON p.id = u.project_id
      WHERE u.kind = 'closeout' AND u.status = 'submitted' AND coalesce(p.owner_org, u.org) = $1
      GROUP BY 1`,
    [org]
  );
}

// The row "Decide who sees" reads (lib/queries/home.ts decideRows): the project's
// LATEST close-out, by created_at. Stamping any other row would leave the prompt up.
const PUBLISH_PROMPT_ROW = `token = (
        SELECT token FROM upload_requests
         WHERE project_id = $1 AND kind = 'closeout'
         ORDER BY created_at DESC LIMIT 1)
        AND status = 'approved'`;

/**
 * "Not now" on Ready to publish: stamp the project's latest close-out, if it is
 * signed off. The next close-out is a new row, so the prompt comes back then.
 */
export async function dismissPublishPrompt(projectId: string): Promise<boolean> {
  await ensureUploadRequestsTable();
  const rows = await query<{ token: string }>(
    `UPDATE upload_requests SET publish_dismissed_at = now()
      WHERE ${PUBLISH_PROMPT_ROW}
      RETURNING token`,
    [projectId]
  );
  return rows.length > 0;
}

/**
 * Undo "Not now" / "Put back": clear the stamp. False when there is nothing to put
 * back: already back (a teammate did it) or a newer close-out has started since.
 */
export async function restorePublishPrompt(projectId: string): Promise<boolean> {
  await ensureUploadRequestsTable();
  const rows = await query<{ token: string }>(
    `UPDATE upload_requests SET publish_dismissed_at = NULL
      WHERE ${PUBLISH_PROMPT_ROW} AND publish_dismissed_at IS NOT NULL
      RETURNING token`,
    [projectId]
  );
  return rows.length > 0;
}

// --- Saved one-pagers (/admin/one-pager?saved=<id>) ------------------------------
// The edited wording of a topic one-pager, so a reload or a teammate sees the same
// page. Admin-only, scoped to the saving admin's team. content: OnePagerContent.

const ensureOnePagersTable = createSchemaGuard("one_pagers", async () => {
  await query(
    `CREATE TABLE IF NOT EXISTS one_pagers (
       id          bigserial PRIMARY KEY,
       topic       text NOT NULL,
       project_ids text[] NOT NULL DEFAULT '{}',
       content     jsonb NOT NULL,
       owner_org   text NOT NULL,
       created_by  text NOT NULL,
       created_at  timestamptz NOT NULL DEFAULT now(),
       updated_at  timestamptz NOT NULL DEFAULT now()
     )`
  );
});


type Scope = Pick<Actor, "isSuper" | "org">;
const ONE_PAGER_COLS = `id, topic, project_ids AS "projectIds", content, updated_at::text AS "updatedAt"`;

/** The actor's team's saved one-pagers (supers: all), newest first, without content. */
export async function listOnePagers(a: Scope): Promise<Omit<SavedOnePager, "content">[]> {
  await ensureOnePagersTable();
  return query(
    `SELECT id, topic, project_ids AS "projectIds", updated_at::text AS "updatedAt"
       FROM one_pagers WHERE ($1 OR owner_org = $2)
      ORDER BY updated_at DESC LIMIT 200`,
    [a.isSuper, a.org]
  );
}

/** One saved one-pager, or null when missing or another team's (never says which). */
export async function getOnePager(a: Scope, id: string): Promise<SavedOnePager | null> {
  await ensureOnePagersTable();
  const rows = await query<SavedOnePager>(
    `SELECT ${ONE_PAGER_COLS} FROM one_pagers WHERE id = $1 AND ($2 OR owner_org = $3)`,
    [id, a.isSuper, a.org]
  );
  return rows[0] ?? null;
}

export async function createOnePager(a: Scope & { email: string }, v: OnePagerInput): Promise<SavedOnePager> {
  await ensureOnePagersTable();
  const rows = await query<SavedOnePager>(
    `INSERT INTO one_pagers (topic, project_ids, content, owner_org, created_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING ${ONE_PAGER_COLS}`,
    [v.topic, v.projectIds, JSON.stringify(v.content), a.org, a.email]
  );
  return rows[0];
}

/**
 * Overwrite a saved one-pager, only if nobody saved it since `seen` (its updatedAt
 * when this admin opened it). "missing" = gone or another team's; "stale" = a
 * teammate saved first.
 */
export async function updateOnePager(
  a: Scope, id: string, seen: string, v: OnePagerInput
): Promise<SavedOnePager | "missing" | "stale"> {
  await ensureOnePagersTable();
  const rows = await query<SavedOnePager>(
    `UPDATE one_pagers SET topic = $4, project_ids = $5, content = $6, updated_at = now()
      WHERE id = $1 AND ($2 OR owner_org = $3) AND updated_at = $7::timestamptz
      RETURNING ${ONE_PAGER_COLS}`,
    [id, a.isSuper, a.org, v.topic, v.projectIds, JSON.stringify(v.content), seen]
  );
  if (rows[0]) return rows[0];
  return (await getOnePager(a, id)) ? "stale" : "missing";
}

export async function deleteOnePager(a: Scope, id: string): Promise<boolean> {
  await ensureOnePagersTable();
  const rows = await query<{ id: string }>(
    `DELETE FROM one_pagers WHERE id = $1 AND ($2 OR owner_org = $3) RETURNING id`,
    [id, a.isSuper, a.org]
  );
  return rows.length > 0;
}

/** The lazy DDL behind Home's queue (lib/queries/home.ts), so its SQL never hits a
 *  table a fresh database has not created yet. Sequential: each may ALTER. */
export async function ensureHomeTables(): Promise<void> {
  await ensureIngestTables();
  await ensureUploadRequestsTable();
  await ensureSuggestionsTable();
  await ensurePdCompletionTable();
  await ensurePeopleTable();
}

// --- Escalation queue + weekly digest ---------------------------------------
// One list of everything currently waiting on a human, plus the standing
// data-quality backlog. Both live here rather than in a lib/approvals.ts because
// the lazy-DDL helpers (ensureIngestTables, ensureUploadRequestsTable) are
// module-private, and a fresh database would otherwise query tables that don't
// exist yet.

/** What kind of stall an approval item represents. Drives the page's grouping. */
export type ApprovalKind = "screenshots" | "closeout" | "publish" | "nudge" | "inbox" | "draft" | "suggestion";

export interface ApprovalItem {
  kind: ApprovalKind;
  /** Token, inbox id, or project id — whatever identifies the thing to act on. */
  ref: string;
  title: string;
  /** Short "what's stuck / who's it on" line. */
  detail: string;
  org: string;
  /** ISO timestamp this became someone's problem. */
  waitingSince: string;
}

/**
 * Everything waiting on a person, oldest first.
 *
 * Scoped to the actor's team (supers see all). Unlike the projects list — where
 * foreign rows stay visible so a mis-filed project is noticeable — a worklist must
 * only contain rows you can act on, matching listUploadRequests.
 *
 * One round trip: the five sources are UNION ALLed so the ordering is done once, in
 * SQL, rather than merged and re-sorted per source in JS.
 */
export async function listOpenApprovals(scope: {
  org: string;
  isSuper: boolean;
}): Promise<ApprovalItem[]> {
  await ensureIngestTables();
  await ensureUploadRequestsTable();
  await ensureSuggestionsTable();
  const rows = await query<{
    kind: ApprovalKind;
    ref: string;
    title: string;
    detail: string;
    org: string;
    waiting_since: string;
  }>(
    `SELECT kind, ref, title, detail, org, waiting_since FROM (
       -- A PM delivered screenshots; an admin has to approve or reject them.
       SELECT 'screenshots'::text AS kind, u.token AS ref, p.title,
              coalesce(u.last_emailed_to, u.recipient, 'someone') || ' sent '
                || coalesce(array_length(u.images, 1), 0)::text || ' image(s)' AS detail,
              p.owner_org AS org, coalesce(u.submitted_at, u.created_at) AS waiting_since
         FROM upload_requests u JOIN projects p ON p.id = u.project_id
        WHERE u.status = 'submitted' AND u.kind = 'screenshots' AND ($1 OR p.owner_org = $2)

       UNION ALL
       -- A PM submitted their end-of-semester close-out; their program lead (or a
       -- super) signs off. Shown to the whole org — the detail page says who it is
       -- waiting on, and is read-only for anyone else.
       -- LEFT JOIN: a PM-started close-out for a project not in Atlas yet has no
       -- project until sign-off; its title and org live on the request.
       SELECT 'closeout', u.token,
              coalesce(p.title, coalesce(u.proposed->>'title', 'Untitled') || ' (new project)'),
              coalesce(u.term, '') || ' close-out from '
                || coalesce(u.submitted_by, u.last_emailed_to, u.started_by, u.recipient, 'the PM')
                || ' — sign-off: ' || coalesce(u.program_lead, 'no lead chosen'),
              coalesce(p.owner_org, u.org), coalesce(u.submitted_at, u.created_at)
         FROM upload_requests u LEFT JOIN projects p ON p.id = u.project_id
        WHERE u.status = 'submitted' AND u.kind = 'closeout'
          AND ($1 OR coalesce(p.owner_org, u.org) = $2)

       UNION ALL
       -- Signed off, so complete with a fresh description and screenshots — but the
       -- gallery is opt-in, so approval never publishes. Offer the one click instead.
       -- Only the LATEST close-out counts (a newer open one means a new semester is
       -- under way), and "Not now" stamps that row, so the next approval asks again.
       -- 'restricted' is excluded: that is a deliberate decision to keep it closed.
       -- The blocker test mirrors publishBlockers() in lib/project.ts, like 'draft'.
       -- No client-consent filter: clients agree to be showcased when they work with
       -- Spark, and going public is the program lead's call.
       SELECT 'publish', p.id, p.title,
              coalesce(c.term || ' close-out', 'Close-out') || ' signed off — currently '
                || CASE p.visibility WHEN 'hidden' THEN 'a draft' ELSE 'BU-only' END,
              p.owner_org, coalesce(c.reviewed_at, c.created_at)
         FROM projects p
         JOIN LATERAL (
              SELECT u.status, u.term, u.reviewed_at, u.created_at, u.publish_dismissed_at
                FROM upload_requests u
               WHERE u.project_id = p.id AND u.kind = 'closeout'
               ORDER BY u.created_at DESC LIMIT 1) c ON true
        WHERE c.status = 'approved' AND c.publish_dismissed_at IS NULL
          AND p.visibility IN ('hidden', 'internal')
          AND coalesce(btrim(p.blurb), '') <> ''
          AND coalesce(btrim(p.partner), '') <> ''
          AND EXISTS (SELECT 1 FROM jsonb_array_elements(p.runs) r
                       WHERE coalesce(btrim(r->>'term'), '') <> ''
                         AND coalesce(btrim(r->>'course'), '') <> '')
          AND ($1 OR p.owner_org = $2)

       UNION ALL
       -- Link EMAILED, nothing delivered, and it expires soon. The escalation
       -- case: silence here looks identical to "not asked yet" unless surfaced.
       --
       -- Keyed on last_emailed_at, never created_at. Generating a link no longer
       -- emails anyone, so an unsent link is exactly "not asked yet" — chasing a
       -- PM over one blames them for an email that was never sent, and this feeds
       -- the weekly digest, so it escalates by mail too.
       -- ref is the project id, not the token: Chase opens the edit page,
       -- whose upload widget can re-email the open link.
       SELECT 'nudge', u.project_id, p.title,
              'No upload yet from ' || coalesce(u.last_emailed_to, u.recipient, 'the recipient')
                || ' — link expires ' || to_char(u.expires_at, 'Mon DD'),
              p.owner_org, u.last_emailed_at
         FROM upload_requests u JOIN projects p ON p.id = u.project_id
        WHERE u.status = 'open' AND u.expires_at > now() AND u.kind = 'screenshots'
          AND u.last_emailed_at IS NOT NULL
          AND u.last_emailed_at < now() - interval '7 days'
          AND ($1 OR p.owner_org = $2)

       UNION ALL
       -- Tracker rows the importer could not match to a project.
       SELECT 'inbox', i.id::text, i.raw_name,
              'Seen ' || i.seen_count::text || '× in the '
                || coalesce(nullif(btrim(i.term), ''), 'tracker') || ' feed',
              i.org, i.first_seen
         FROM import_inbox i
        WHERE i.status = 'pending' AND ($1 OR i.org = $2)

       UNION ALL
       -- Unpublished projects. Split on whether they'd publish right now, because
       -- "click publish" and "go find a description" are different jobs. Mirrors
       -- publishBlockers() in lib/project.ts — keep the two in step.
       SELECT 'draft', p.id, p.title,
              CASE WHEN coalesce(btrim(p.blurb), '') <> ''
                     AND coalesce(btrim(p.partner), '') <> '' AND EXISTS (
                     SELECT 1 FROM jsonb_array_elements(p.runs) r
                      WHERE coalesce(btrim(r->>'term'), '') <> ''
                        AND coalesce(btrim(r->>'course'), '') <> '')
                   THEN 'Ready to publish — nothing blocking it'
                   ELSE 'Blocked: needs '
                        || concat_ws(' and ',
                             nullif(CASE WHEN coalesce(btrim(p.blurb), '') = ''
                                         THEN 'a description' END, ''),
                             nullif(CASE WHEN coalesce(btrim(p.partner), '') = ''
                                         THEN 'a client organisation' END, ''),
                             nullif(CASE WHEN NOT EXISTS (
                                      SELECT 1 FROM jsonb_array_elements(p.runs) r
                                       WHERE coalesce(btrim(r->>'term'), '') <> ''
                                         AND coalesce(btrim(r->>'course'), '') <> '')
                                         THEN 'a course & term' END, ''))
              END,
              p.owner_org, p.created_at
         FROM projects p
        -- 'hidden' is the draft state; reads the source of truth rather than the
        -- legacy published boolean it supersedes. Equivalent today (they are
        -- dual-written) but it won't rot when that column is finally dropped.
        --
        -- Deliberately does NOT include 'internal'. Those 140 projects are the
        -- opt-in backlog, not work waiting on a person — surfacing them here would
        -- bury the handful of rows someone can actually clear, which is the same
        -- anti-noise rule that keeps data gaps out of this queue. The Visibility
        -- filter on /admin/projects is where that list belongs.
        WHERE p.visibility = 'hidden' AND ($1 OR p.owner_org = $2)

       UNION ALL
       -- A BU viewer offered information on a project. Folded in here rather than
       -- kept behind its own rail entry: it is the same job as every other row —
       -- something a person has to decide on — and a queue nobody is prompted to
       -- visit is a queue nobody works. /admin/suggestions remains where the
       -- deciding happens, exactly like screenshots and inbox rows.
       SELECT 'suggestion', s.id::text, p.title,
              'Suggested by ' || s.submitted_by,
              p.owner_org, s.created_at
         FROM project_suggestions s JOIN projects p ON p.id = s.project_id
        WHERE s.status = 'pending' AND ($1 OR p.owner_org = $2)
     ) q
     ORDER BY waiting_since ASC`,
    [scope.isSuper, scope.org]
  );
  return rows.map((r) => ({
    kind: r.kind,
    ref: r.ref,
    title: r.title,
    detail: r.detail,
    org: r.org,
    waitingSince: new Date(r.waiting_since).toISOString(),
  }));
}

/**
 * Standing data-quality counts, keyed by the same labels missingInfo() produces so
 * the digest and the projects-list gap chips can't disagree about what a gap is.
 * One exception: 'PD link' has no gap chip (admin-only data), so the approvals page
 * shows it as a plain count rather than a filter link.
 *
 * Deliberately separate from listOpenApprovals: these are conditions, not queued
 * work. Nothing is "waiting" on a missing tech stack — 100% of the catalog has no
 * images today — so mixing them into the queue would bury the actionable rows.
 */
export async function backlogCounts(scope: {
  org: string;
  isSuper: boolean;
}): Promise<Record<string, number>> {
  const rows = await query<{ label: string; n: number }>(
    `SELECT 'Description' AS label, count(*)::int AS n FROM projects
       WHERE ($1 OR owner_org = $2) AND coalesce(btrim(blurb), '') = ''
     UNION ALL SELECT 'GitHub repo', count(*)::int FROM projects
       WHERE ($1 OR owner_org = $2) AND coalesce(btrim(repo_url), '') = ''
     UNION ALL SELECT 'Images', count(*)::int FROM projects
       WHERE ($1 OR owner_org = $2)
         AND coalesce(array_length(array_remove(images, NULL), 1), 0) = 0
     UNION ALL SELECT 'Tech stack', count(*)::int FROM projects
       WHERE ($1 OR owner_org = $2) AND coalesce(array_length(tech, 1), 0) = 0
     UNION ALL SELECT 'Course', count(*)::int FROM projects
       WHERE ($1 OR owner_org = $2)
         AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(runs) r
                          WHERE coalesce(btrim(r->>'course'), '') <> '')
     -- The importer writes PD links onto runs[], not projects.pd_url, and the admin
     -- view reads the run first, so a link on either counts as present.
     UNION ALL SELECT 'PD link', count(*)::int FROM projects
       WHERE ($1 OR owner_org = $2) AND coalesce(btrim(pd_url), '') = ''
         AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(runs) r
                          WHERE coalesce(btrim(r->>'pdUrl'), '') <> '')
     UNION ALL SELECT 'Topics', count(*)::int FROM projects
       WHERE ($1 OR owner_org = $2) AND coalesce(array_length(topics, 1), 0) = 0
     UNION ALL SELECT 'Contributors', count(*)::int FROM projects p
       WHERE ($1 OR p.owner_org = $2)
         AND NOT EXISTS (SELECT 1 FROM contributors c WHERE c.project_id = p.id)`,
    [scope.isSuper, scope.org]
  );
  return Object.fromEntries(rows.map((r) => [r.label, r.n]));
}

// --- PD completion submissions -------------------------------------------------
// One row per end-of-semester form submission (see app/api/pd-complete/route.ts):
// what was checked, what failed, and whether it was accepted. Append-only, so a
// project that comes back twice leaves both attempts — the history is the point,
// since "this was rejected in January and again in May" is the signal a supervisor
// needs and a single mutable row would erase.
const ensurePdCompletionTable = createSchemaGuard("pd_completions", async () => {
  await query(
    `CREATE TABLE IF NOT EXISTS pd_completions (
       id           bigserial PRIMARY KEY,
       project_id   text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
       org          text NOT NULL,
       submitted_by text,
       term         text,
       accepted     boolean NOT NULL,
       findings     jsonb NOT NULL DEFAULT '[]'::jsonb,
       created_at   timestamptz NOT NULL DEFAULT now()
     )`
  );
  // The queries that matter are "latest for this project" and "recent rejections".
  await query(
    `CREATE INDEX IF NOT EXISTS idx_pd_completions_project
       ON pd_completions (project_id, created_at DESC)`
  );
});

export interface PdCompletion {
  projectId: string;
  org: string;
  submittedBy: string | null;
  term: string | null;
  accepted: boolean;
  findings: unknown[];
}

export async function recordPdCompletion(c: PdCompletion): Promise<void> {
  await ensurePdCompletionTable();
  await query(
    `INSERT INTO pd_completions (project_id, org, submitted_by, term, accepted, findings)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
    [c.projectId, c.org, c.submittedBy, c.term, c.accepted, JSON.stringify(c.findings)]
  );
}

/** Latest submission per project, for the admin list / a future review screen. */
export async function latestPdCompletions(
  actor: Actor
): Promise<Record<string, { accepted: boolean; at: string; findings: unknown[] }>> {
  await ensurePdCompletionTable();
  const rows = await query<{
    project_id: string; accepted: boolean; created_at: string; findings: unknown[];
  }>(
    `SELECT DISTINCT ON (c.project_id)
            c.project_id, c.accepted, c.created_at, c.findings
       FROM pd_completions c
       JOIN projects p ON p.id = c.project_id
      WHERE ($1 OR p.owner_org = $2)
      ORDER BY c.project_id, c.created_at DESC`,
    [actor.isSuper, actor.org]
  );
  return Object.fromEntries(
    rows.map((r) => [r.project_id, { accepted: r.accepted, at: r.created_at, findings: r.findings }])
  );
}

const ensureDigestTable = createSchemaGuard("digest_snapshots", async () => {
  await query(
    `CREATE TABLE IF NOT EXISTS digest_snapshots (
       id      bigserial PRIMARY KEY,
       org     text NOT NULL,
       counts  jsonb NOT NULL,
       sent_at timestamptz NOT NULL DEFAULT now()
     )`
  );
});

/**
 * The previous run's backlog counts for this org, or null on the first ever run.
 *
 * The whole reason this table exists: absolute counts alone make the digest
 * byte-identical week after week (26 no-repo, 52 no-tech, 170 no-images) until
 * someone does bulk data work, which is how a digest earns a mute. A delta at least
 * distinguishes "nothing moved" from "nobody looked".
 */
export async function lastDigestCounts(org: string): Promise<Record<string, number> | null> {
  await ensureDigestTable();
  const rows = await query<{ counts: Record<string, number> }>(
    `SELECT counts FROM digest_snapshots WHERE org = $1 ORDER BY sent_at DESC LIMIT 1`,
    [org]
  );
  return rows[0]?.counts ?? null;
}

export async function saveDigestCounts(
  org: string,
  counts: Record<string, number>
): Promise<void> {
  await ensureDigestTable();
  await query(`INSERT INTO digest_snapshots (org, counts) VALUES ($1, $2)`, [
    org,
    JSON.stringify(counts),
  ]);
}

// ─── Community suggestions ────────────────────────────────────────────────────
// A signed-in BU viewer proposes missing metadata; an admin accepts or rejects it.
//
// Lazily created, mirroring upload_requests and pd_completions rather than adding a
// migration — the convention for tables outside scripts/db-setup.ts (see CLAUDE.md).
//
// APPEND-ONLY IN SPIRIT: `payload` is never rewritten. Review sets status/reviewed_*
// and leaves the original proposal intact, so "this was suggested and refused" stays
// answerable. Same reasoning as pd_completions — a mutable row erases the history a
// supervisor needs.
//
// The payload is a whitelisted subset (lib/suggest.ts), NOT a ProjectPatch. Nothing
// in here can carry visibility, status or featured, so accepting a suggestion cannot
// escalate privilege even if the reviewer skims.
const ensureSuggestionsTable = createSchemaGuard("project_suggestions", async () => {
  await query(
    `CREATE TABLE IF NOT EXISTS project_suggestions (
       id           bigserial PRIMARY KEY,
       project_id   text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
       submitted_by text NOT NULL,
       payload      jsonb NOT NULL,
       status       text NOT NULL DEFAULT 'pending',
       created_at   timestamptz NOT NULL DEFAULT now(),
       reviewed_at  timestamptz,
       reviewed_by  text,
       review_note  text
     )`
  );
  // Partial index: the only hot query is "what is pending", and pending rows are a
  // small minority once the queue is worked. Keeps the index off reviewed history.
  await query(
    `CREATE INDEX IF NOT EXISTS idx_project_suggestions_pending
       ON project_suggestions (created_at)
      WHERE status = 'pending'`
  );
  // What an accept wrote: { field: the project's value BEFORE the write }. The value
  // written is payload[field]. NULL = accepted before this was recorded (or the
  // record failed after the project write). Migration 016.
  await query(`ALTER TABLE project_suggestions ADD COLUMN IF NOT EXISTS applied jsonb`);
});

// status: 'pending' | 'accepted' | 'rejected' (declined, suggester emailed) |
// 'dismissed' (declined as spam, nobody emailed) | 'withdrawn' (by the suggester;
// reviewed_by = the suggester). Rows dismissed before 016 are 'rejected'.

export interface ProjectSuggestion {
  id: number;
  projectId: string;
  projectTitle?: string;
  ownerOrg?: string;
  /**
   * The project's CURRENT values for the suggestable fields, so the review UI can
   * show which proposals would actually be written. applicableFields() skips
   * anything already populated, and a queue that hides that would have the reviewer
   * click accept expecting six changes and get two.
   */
  current?: Record<string, unknown>;
  submittedBy: string;
  payload: Record<string, unknown>;
  status: string;
  createdAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewNote: string | null;
  /** Accepted: { field: value before the write }. Null when not recorded. */
  applied?: Record<string, unknown> | null;
}

/** Record a proposal. Returns the new row's id. */
export async function createSuggestion(s: {
  projectId: string;
  submittedBy: string;
  // `object`, not Record<string, unknown>: the caller passes a SuggestionPayload
  // (an interface without an index signature), and widening here is safer than
  // casting there — the cast would also silence a genuinely wrong argument.
  payload: object;
}): Promise<number> {
  await ensureSuggestionsTable();
  const rows = await query<{ id: string }>(
    `INSERT INTO project_suggestions (project_id, submitted_by, payload)
     VALUES ($1, $2, $3::jsonb) RETURNING id`,
    [s.projectId, s.submittedBy, JSON.stringify(s.payload)]
  );
  return Number(rows[0].id);
}

/**
 * How many pending suggestions this person already has on this project. The route
 * uses it to refuse a flood — one signed-in account should not be able to fill the
 * review queue for a project it merely has read access to.
 */
export async function countPendingSuggestions(projectId: string, email: string): Promise<number> {
  await ensureSuggestionsTable();
  const rows = await query<{ n: string }>(
    `SELECT count(*) n FROM project_suggestions
      WHERE project_id = $1 AND lower(submitted_by) = lower($2) AND status = 'pending'`,
    [projectId, email]
  );
  return Number(rows[0]?.n ?? 0);
}

const SUGGESTION_COLS = `s.id, s.project_id, s.submitted_by, s.payload, s.status, s.created_at,
            s.reviewed_at, s.reviewed_by, s.review_note, s.applied, p.title, p.owner_org,
            p.blurb, p.repo_url, p.prod_url, p.tech, p.topics, p.client_desc`;

function suggestionRow(r: Record<string, unknown>): ProjectSuggestion {
  return {
    id: Number(r.id),
    projectId: String(r.project_id),
    projectTitle: r.title ? String(r.title) : undefined,
    ownerOrg: r.owner_org ? String(r.owner_org) : undefined,
    submittedBy: String(r.submitted_by),
    payload: (r.payload ?? {}) as Record<string, unknown>,
    status: String(r.status),
    createdAt: String(r.created_at),
    reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
    reviewedBy: r.reviewed_by ? String(r.reviewed_by) : null,
    reviewNote: r.review_note ? String(r.review_note) : null,
    applied: (r.applied ?? null) as Record<string, unknown> | null,
    current: {
      blurb: r.blurb ?? "",
      repoUrl: r.repo_url ?? null,
      prodUrl: r.prod_url ?? null,
      tech: r.tech ?? [],
      topics: r.topics ?? [],
      clientDesc: r.client_desc ?? null,
    },
  };
}

/**
 * Review queue, org-scoped like every other admin worklist. `status: "decided"` is
 * the history: everything not pending, newest decision first.
 */
export async function listSuggestions(
  status: string,
  actor?: { org: string; isSuper: boolean }
): Promise<ProjectSuggestion[]> {
  await ensureSuggestionsTable();
  const decided = status === "decided";
  // ponytail: newest 200 decisions, no paging; add a cursor when history outgrows it.
  const rows = await query<Record<string, unknown>>(
    `SELECT ${SUGGESTION_COLS}
       FROM project_suggestions s
       JOIN projects p ON p.id = s.project_id
      WHERE ${decided ? "s.status <> 'pending'" : "s.status = $3"} AND ($1 OR p.owner_org = $2)
      ORDER BY ${decided ? "coalesce(s.reviewed_at, s.created_at) DESC LIMIT 200" : "s.created_at ASC"}`,
    [actor?.isSuper ?? true, actor?.org ?? "spark", ...(decided ? [] : [status])]
  );
  return rows.map(suggestionRow);
}

/** One suggestion with its project's org, for the route guard. */
export async function getSuggestion(id: number): Promise<ProjectSuggestion | null> {
  await ensureSuggestionsTable();
  const rows = await query<Record<string, unknown>>(
    `SELECT ${SUGGESTION_COLS}
       FROM project_suggestions s JOIN projects p ON p.id = s.project_id
      WHERE s.id = $1`,
    [id]
  );
  return rows[0] ? suggestionRow(rows[0]) : null;
}

/**
 * Close out a suggestion. Guarded on `status = 'pending'` in SQL so two admins
 * clicking accept at the same moment cannot both apply it — the second UPDATE
 * matches zero rows and returns false, rather than double-writing the project.
 * The same guard makes an accept and the suggester's withdraw exclusive.
 */
export async function reviewSuggestion(
  id: number,
  verdict: "accepted" | "rejected" | "dismissed",
  reviewedBy: string,
  note?: string | null
): Promise<boolean> {
  await ensureSuggestionsTable();
  const rows = await query<{ id: string }>(
    `UPDATE project_suggestions
        SET status = $1, reviewed_at = now(), reviewed_by = $2, review_note = $3
      WHERE id = $4 AND status = 'pending'
      RETURNING id`,
    [verdict, reviewedBy, note ?? null, id]
  );
  return rows.length > 0;
}

/**
 * After an accept's project write: record which fields it wrote and what they held
 * before, so history can show it and someone can put a value back by hand. Guarded
 * on this reviewer's accept, like reopenSuggestion.
 */
export async function recordSuggestionApplied(
  id: number,
  reviewedBy: string,
  before: Record<string, unknown>
): Promise<void> {
  await ensureSuggestionsTable();
  await query(
    `UPDATE project_suggestions SET applied = $3::jsonb
      WHERE id = $1 AND status = 'accepted' AND reviewed_by = $2`,
    [id, reviewedBy, JSON.stringify(before)]
  );
}

/**
 * A declined or dismissed suggestion goes back to the queue. Who declined it and
 * the note are cleared (it is undecided again). Guarded in SQL: false when it is
 * no longer declined (reopened by someone else, or never was).
 */
export async function reopenDeclinedSuggestion(id: number): Promise<boolean> {
  await ensureSuggestionsTable();
  const rows = await query<{ id: string }>(
    `UPDATE project_suggestions
        SET status = 'pending', reviewed_at = NULL, reviewed_by = NULL, review_note = NULL
      WHERE id = $1 AND status IN ('rejected', 'dismissed')
      RETURNING id`,
    [id]
  );
  return rows.length > 0;
}

/**
 * The signed-in suggester's own pending suggestions on one project: ids, dates and
 * which fields they proposed. Nothing about anyone else's.
 */
export async function listOwnPendingSuggestions(
  projectId: string,
  email: string
): Promise<{ id: number; createdAt: string; fields: string[] }[]> {
  await ensureSuggestionsTable();
  const rows = await query<{ id: string; created_at: string; fields: string[] | null }>(
    `SELECT id, created_at, ARRAY(SELECT jsonb_object_keys(payload)) AS fields
       FROM project_suggestions
      WHERE project_id = $1 AND lower(submitted_by) = lower($2) AND status = 'pending'
      ORDER BY created_at ASC`,
    [projectId, email]
  );
  return rows.map((r) => ({ id: Number(r.id), createdAt: String(r.created_at), fields: r.fields ?? [] }));
}

/**
 * The suggester takes back their own pending suggestion. One guarded UPDATE: false
 * when it isn't theirs, doesn't exist, or was already decided — the caller says the
 * same thing for all three, so this can't be used to probe other people's ids.
 */
export async function withdrawSuggestion(id: number, email: string): Promise<boolean> {
  await ensureSuggestionsTable();
  const rows = await query<{ id: string }>(
    `UPDATE project_suggestions
        SET status = 'withdrawn', reviewed_at = now(), reviewed_by = submitted_by
      WHERE id = $1 AND lower(submitted_by) = lower($2) AND status = 'pending'
      RETURNING id`,
    [id, email]
  );
  return rows.length > 0;
}

/**
 * Undo this reviewer's accept when the project write behind it failed, so the
 * suggestion goes back to pending and can be accepted again. Guarded on the same
 * reviewer and on 'accepted', so it can only undo the claim this request made.
 */
export async function reopenSuggestion(id: number, reviewedBy: string): Promise<void> {
  await ensureSuggestionsTable();
  await query(
    `UPDATE project_suggestions
        SET status = 'pending', reviewed_at = NULL, reviewed_by = NULL, review_note = NULL
      WHERE id = $1 AND status = 'accepted' AND reviewed_by = $2`,
    [id, reviewedBy]
  );
}

/** Pending count for the admin rail badge. */
export async function countPendingSuggestionsAll(
  actor?: { org: string; isSuper: boolean }
): Promise<number> {
  await ensureSuggestionsTable();
  const rows = await query<{ n: string }>(
    `SELECT count(*) n FROM project_suggestions s JOIN projects p ON p.id = s.project_id
      WHERE s.status = 'pending' AND ($1 OR p.owner_org = $2)`,
    [actor?.isSuper ?? true, actor?.org ?? "spark"]
  );
  return Number(rows[0]?.n ?? 0);
}
