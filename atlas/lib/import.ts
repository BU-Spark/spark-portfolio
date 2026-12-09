// PD-sync ingestion core, shared by the two entry points that feed it:
//   • POST /api/import          — Google Apps Script, shared-secret token, org from IMPORT_ORG
//   • POST /api/admin/import-csv — admin CSV paste, org from the signed-in admin
//
// It lives here rather than in the route because the CSV path used to reach the
// importer by HTTP-fetching /api/import with the machine IMPORT_TOKEN, which threw
// away the admin's identity: any admin could push rows that patched ANY project in
// either org, and no permission check on /api/import could see it. Calling this
// function directly is what closes that hole — the org is now an argument, decided
// server-side by each caller.
import "server-only";
import { revalidateTag } from "next/cache";
import {
  getAllProjects,
  getBlurbTermMap,
  getAliasMap,
  getPeopleAliasMap,
  upsertInboxRow,
  updateProject,
  upsertPersonRole,
  getProjectRuns,
  type ProjectPatch,
} from "@/lib/db";
import {
  extractPdBlurb,
  extractTechStack,
  extractContacts,
  extractDriveFolder,
  cleanClientName,
  cleanPersonName,
  normalizeName,
  splitClientProject,
} from "@/lib/gdocs";
// IncomingRow/coerceRows live in import-match.ts because this module is
// `server-only` and therefore untestable; re-exported so the feed contract still
// reads as belonging to the importer.
import { buildIndex, findMatch, ensureRunForTerm, type IncomingRow } from "@/lib/import-match";
export { coerceRows, type IncomingRow } from "@/lib/import-match";
import { semesterRank } from "@/lib/semester";
import { parseTechStack } from "@/lib/tech";
import { syncHolds } from "@/lib/pd-check";
import type { Run } from "@/lib/types";

/** One field the sync would change, for the dry-run preview. */
export interface ImportChange {
  /** Project id the change lands on. */
  project: string;
  /** Tracker row that produced it, since the two names often differ. */
  tracker: string;
  /** `blurb`, `partner`, or `runs[Spring 2026].pm` for a per-run role. */
  field: string;
  from: string;
  to: string;
}

export interface ImportResult {
  ok: true;
  received: number;
  updated: number;
  skippedCount: number;
  skipped: string[];
  /** Matched a project owned by the OTHER team. Reported, never inboxed. */
  crossOrg: string[];
  inboxed: number;
  /** Of `inboxed`, how many rows did not exist before. The rest were re-seen —
   *  the upsert bumps seen_count and leaves a dismissed row dismissed, so a
   *  repeat sync queues nothing new even though `inboxed` is large. */
  inboxedNew: number;
  /** Unmatched names that were NOT queued: an email address or a one-character
   *  cell read as a project name, or a name that normalises to nothing. They
   *  are in `skipped` but nobody will find them in the inbox. */
  notInboxed: string[];
  noBlurb: string[];
  /** A description or tech note the PD had but the sync refused to write, because
   *  it holds an email, meeting logistics, template text, a double paste, or
   *  contact details/credentials. The stored value is left as it was. */
  held: { project: string; field: "description" | "tech note"; why: string }[];
  fuzzyMatched: string[];
  /** True when nothing was written. */
  dry?: boolean;
  /**
   * Populated ONLY on a dry run. Every field the sync would overwrite, with its
   * current value — the point being that resolveRole below clobbers staffing
   * unconditionally, so a hand-correction is invisible until it is already gone.
   * Omitted on a real run rather than computed and discarded.
   */
  changes?: ImportChange[];
}

/**
 * Apply tracker rows to the catalog, scoped to one org.
 *
 * `org` is the authority boundary and must always be decided server-side — from
 * IMPORT_ORG for the token path, or the session for the admin path. It is never
 * read from the request body: a shared secret that can nominate its own scope is
 * the original bypass one layer down.
 */
export async function runImport(
  rows: IncomingRow[],
  org: string,
  /**
   * Render what the sync would do and write NOTHING — no project update, no inbox
   * row, no person_role, no cache revalidation. Mirrors `?dry=1` on the digest.
   *
   * This exists because the write path is not idempotent from a human's point of
   * view: `resolveRole` overwrites staffing whenever the tracker supplies a value,
   * so correcting a PM by hand and then re-syncing silently reverts it. A preview
   * is the only way to see that before it happens.
   */
  dry = false
): Promise<ImportResult> {
  const changes: ImportChange[] = [];
  const [all, blurbTermById, aliasMap, peopleAliasMap] = await Promise.all([
    getAllProjects(),
    getBlurbTermMap(),
    getAliasMap(),
    getPeopleAliasMap(),
  ]);

  // The org boundary. `index` is the only thing we match or write against;
  // `otherIndex` exists purely so a miss can be reported as "belongs to the other
  // team" instead of the misleading "no such project".
  const index = buildIndex(all.filter((p) => (p.ownerOrg ?? "spark") === org));
  const otherIndex = buildIndex(all.filter((p) => (p.ownerOrg ?? "spark") !== org));

  const updated: string[] = [];
  const skipped: string[] = []; // name didn't match any project in this org
  const crossOrg: string[] = []; // matched, but the other org owns it
  const noBlurb: string[] = []; // matched, but PD text had no extractable block
  const fuzzyMatched: string[] = []; // resolved via edit-distance fallback
  const held: ImportResult["held"] = []; // PD values refused by syncHolds
  // The PD's description / tech note, or null when syncHolds refuses it (recorded in `held`).
  const safeBlurb = (name: string, text: string): string | null => {
    const why = text ? syncHolds(text, "").blurb : [];
    if (why.length) held.push({ project: name, field: "description", why: why.join(" ") });
    return text && !why.length ? text : null;
  };
  const safeTech = (name: string, note: string): boolean => {
    const why = note ? syncHolds("", note).tech : [];
    if (why.length) held.push({ project: name, field: "tech note", why: why.join(" ") });
    return !why.length;
  };
  let inboxed = 0;
  let inboxedNew = 0;
  const notInboxed: string[] = []; // skipped AND not queued for triage

  for (const r of rows) {
    // Strip newline-appended bundle metadata ("ProjectName\nBundle N: SE/UX: X")
    // that some tracker tabs concatenate into a single cell.
    const name = (r.project || "").trim().split(/\n/)[0].trim();
    if (!name) continue;

    const hit = findMatch(index, name, aliasMap);
    if (!hit) {
      // Before treating this as unknown, check whether the other team owns it.
      const otherHit = findMatch(otherIndex, name, aliasMap);
      if (otherHit && !otherHit.fuzzy) {
        // Deliberately NOT inboxed. An inbox row invites an admin to "create" a
        // project that already exists under the other org, producing a permanent
        // duplicate plus a project_aliases row that binds this tracker name to the
        // wrong record — which would defeat the org pre-filter on every future sync.
        crossOrg.push(name);
        continue;
      }
      // Only an EXACT cross-org hit is strong enough to suppress the inbox row. A
      // fuzzy hit is a guess with an edit-distance-2 tolerance, so a genuinely new
      // project whose name merely resembles one of the other team's would otherwise
      // be neither imported nor inboxed — silently dropped, with recovery depending
      // on someone reading the crossOrg list. Report the resemblance, still triage it.
      if (otherHit) crossOrg.push(name);
      skipped.push(name);
      // Never silently dropped: capture the unmatched row for admin triage. Skip
      // obvious noise — a header/contact cell read as a project name.
      if (!/@/.test(name) && name.length >= 2) {
        let inboxLead = cleanPersonName(r.programLead || "");
        if (inboxLead) inboxLead = peopleAliasMap[normalizeName(inboxLead)] || inboxLead;
        const parsedTech0 =
          r.techText && r.techText.trim() ? parseTechStack(r.techText) : null;
        const parsedTech = parsedTech0 && safeTech(name, parsedTech0.raw) ? parsedTech0 : null;
        const pd = (r.pdUrl || "").trim();
        const repo = (r.github || "").trim();
        // A dry run still COUNTS what it would inbox (inboxed++ below) but writes no
        // row — otherwise previewing a sync would leave triage work behind.
        const outcome = dry
          ? "inserted"
          : await upsertInboxRow(
          {
            rawName: name,
            partner: cleanClientName(r.client || "") || splitClientProject(name).client,
            course: r.course || null,
            term: r.semester || null,
            blurb: safeBlurb(name, extractPdBlurb(r.pdText || "")),
            pdUrl: pd && /^https?:\/\//i.test(pd) ? pd : null,
            techNote: parsedTech?.raw ?? null,
            tech: parsedTech?.tags ?? [],
            repoUrl: repo && /^https?:\/\//i.test(repo) ? repo : null,
            roles: {
              sparkProgramLead: inboxLead || null,
              pm: cleanPersonName(r.pm || "") || null,
              tpm: cleanPersonName(r.tpm || "") || null,
              seniorAdvisor: cleanPersonName(r.seniorAdvisor || "") || null,
              techAdvisor: cleanPersonName(r.techAdvisor || "") || null,
              eir: cleanPersonName(r.eir || "") || null,
            },
          },
          // Stamped with the FEED's org, so triage can decide ownership without
          // trusting whoever later opens the inbox.
          org
        );
        if (outcome === "ignored") {
          // matchKey() found nothing usable in the name, so no row exists.
          notInboxed.push(name);
        } else {
          inboxed++;
          if (outcome === "inserted") inboxedNew++;
        }
      } else {
        // Failed the noise filter above — an email address or a single
        // character. Recorded so the UI can say it was ignored rather than
        // listing it under "queued in inbox".
        notInboxed.push(name);
      }
      continue;
    }

    const match = hit.project;
    if (hit.fuzzy) fuzzyMatched.push(`${name} → ${match.title}`);

    const patch: ProjectPatch = {};

    // Keep the LATEST semester's data: only overwrite if this row's semester is
    // newer-or-equal to the one the stored blurb came from (or none yet).
    const incoming = semesterRank(r.semester);
    const stored = semesterRank(blurbTermById.get(match.id));
    const rawBlurb = extractPdBlurb(r.pdText || "");
    if (incoming >= stored) {
      // Don't overwrite a blurb an admin has locked (hand-curated). Checked only
      // here, so `held` lists only values the sync would otherwise have written.
      const blurb = rawBlurb && !match.blurbLocked ? safeBlurb(name, rawBlurb) : null;
      if (blurb) {
        patch.blurb = blurb;
        patch.blurbTerm = r.semester || null;
      }
    }
    if (!rawBlurb && r.pdText) noBlurb.push(name); // had a doc, but no recognizable block

    // Project Drive folder (admin-only). Prefer the direct "GFolder" URL; fall back
    // to the PD text. Fill-not-clobber.
    const gfolderDirect = (r.gfolder || "").trim();
    const drive =
      (gfolderDirect && /^https?:\/\//i.test(gfolderDirect) ? gfolderDirect : null) ??
      extractDriveFolder(r.pdText || "");
    if (drive && !match.driveUrl) patch.driveUrl = drive;

    // Client from the Organization cell, else from the "Client:" name prefix.
    // Fill-not-clobber: that cell often holds the point of contact, so a client an
    // admin corrected to the organisation must not be overwritten on the next sync.
    const client = cleanClientName(r.client || "") || splitClientProject(name).client;
    if (client && !(match.partner ?? "").trim()) patch.partner = client;

    // Only fill the repo link if we don't already have one (don't clobber).
    const repo = (r.github || "").trim();
    if (repo && /^https?:\/\//i.test(repo) && !match.repoUrl) {
      patch.repoUrl = repo;
    }

    // Tech stack: keep the raw cell as an admin-only note, and only auto-fill the
    // public tech[] tags when the project has NONE yet.
    const techRaw =
      r.techText && r.techText.trim() ? r.techText : extractTechStack(r.pdText || "");
    if (techRaw && techRaw.trim()) {
      const parsed = parseTechStack(techRaw);
      if (safeTech(name, parsed.raw)) {
        patch.techNote = parsed.raw;
        if (parsed.tags.length && !(match.tech && match.tech.length)) {
          patch.tech = parsed.tags;
        }
      }
    }

    // Spark! team roles, per-semester. The tracker cell usually holds only a FIRST
    // name; the PD's contact table holds the full name + email, so prefer the PD
    // full name when it's the same person, else keep the tracker value.
    const storedRuns = await getProjectRuns(match.id);
    // Only attribute per-run roles/PD when the tracker semester is unambiguous — a
    // blank/unreadable semester must NOT silently land on an arbitrary run. A
    // readable semester with no run yet gets one (it used to drop the roles).
    const ensured =
      semesterRank(r.semester) > 0
        ? ensureRunForTerm(storedRuns, r.semester as string, r.course)
        : { runs: storedRuns, idx: -1, added: false };
    const rawRuns = ensured.runs;
    const runIdx = ensured.idx;
    const roleUpdates: Partial<Run> = {};
    const contacts = extractContacts(r.pdText || "");
    const resolveRole = async (
      field: "sparkProgramLead" | "pm" | "tpm" | "seniorAdvisor" | "techAdvisor" | "eir",
      roleLabel: string,
      trackerRaw: string | undefined,
      isLead = false
    ) => {
      let personName = cleanPersonName(trackerRaw || "");
      if (isLead && personName) {
        personName = peopleAliasMap[normalizeName(personName)] || personName;
      }
      const pd = contacts[field];
      let email: string | null = null;
      if (pd) {
        const sameFirst =
          !!personName &&
          pd.name.split(" ")[0].toLowerCase() === personName.split(" ")[0].toLowerCase();
        if (!personName) personName = pd.name; // no tracker value → adopt the PD name
        else if (sameFirst) personName = pd.name; // same person → upgrade to full name
        // else: different first names → keep the tracker value
        if (pd.email && pd.name === personName) email = pd.email;
      }
      if (personName) {
        (roleUpdates[field] as string) = personName;
        // The dated timeline row is independent of where the run lives. People are
        // shared across orgs by design, so this is not org-scoped.
        if (!dry) await upsertPersonRole(personName, match.id, r.semester || "", roleLabel, email);
      }
    };
    await resolveRole("sparkProgramLead", "Program Lead", r.programLead, true);
    await resolveRole("pm", "PM", r.pm);
    await resolveRole("tpm", "TPM", r.tpm);
    await resolveRole("seniorAdvisor", "Senior Advisor", r.seniorAdvisor);
    await resolveRole("techAdvisor", "Tech Advisor", r.techAdvisor);
    await resolveRole("eir", "EIR", r.eir);

    // Per-semester PD doc link — fill-not-clobber.
    const pdLink = (r.pdUrl || "").trim();
    if (runIdx >= 0 && pdLink && /^https?:\/\//i.test(pdLink) && !rawRuns[runIdx].pdUrl) {
      roleUpdates.pdUrl = pdLink;
    }
    // A new run is only worth writing if it carries something beyond the term.
    if (
      runIdx >= 0 &&
      (Object.keys(roleUpdates).length || (ensured.added && rawRuns[runIdx].course))
    ) {
      patch.runs = rawRuns.map((rn, i) => (i === runIdx ? { ...rn, ...roleUpdates } : rn));
    }

    if (Object.keys(patch).length) {
      if (dry) {
        // Record the delta instead of writing it. `runs` is skipped as a whole and
        // reported per changed role field instead — dumping the entire array would
        // bury the one field that actually differs.
        for (const [k, v] of Object.entries(patch)) {
          if (k === "runs") continue;
          changes.push({
            project: match.id,
            tracker: name,
            field: k,
            from: String((match as unknown as Record<string, unknown>)[k] ?? ""),
            to: String(v ?? ""),
          });
        }
        if (patch.runs && ensured.added) {
          changes.push({
            project: match.id,
            tracker: name,
            field: `runs[${rawRuns[runIdx].term}]`,
            from: "",
            to: `new run${rawRuns[runIdx].course ? ` (${rawRuns[runIdx].course})` : ""}`,
          });
        }
        if (patch.runs) {
          const before = (ensured.added ? {} : rawRuns[runIdx]) as unknown as Record<string, unknown>;
          for (const [k, v] of Object.entries(roleUpdates)) {
            const from = String(before[k] ?? "");
            const to = String(v ?? "");
            if (from === to) continue;
            changes.push({
              project: match.id,
              tracker: name,
              field: `runs[${rawRuns[runIdx].term}].${k}`,
              from,
              to,
            });
          }
        }
      } else {
        await updateProject(match.id, patch);
      }
      updated.push(name);
    }
  }

  // No cache bust on a dry run — nothing changed, and busting would make a preview
  // cost every visitor a cold render.
  if (updated.length && !dry) revalidateTag("projects", { expire: 0 }); // refresh cached public pages

  return {
    ok: true,
    received: rows.length,
    updated: updated.length,
    skippedCount: skipped.length,
    skipped,
    crossOrg,
    inboxed,
    inboxedNew,
    notInboxed,
    noBlurb,
    held,
    fuzzyMatched,
    ...(dry ? { dry: true as const, changes } : {}),
  };
}
