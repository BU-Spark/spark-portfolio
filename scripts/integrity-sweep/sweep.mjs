#!/usr/bin/env node
// Weekly Atlas data-integrity sweep: reconcile GET /api/ops/integrity into the
// per-cause `data-integrity` GitHub issues (#338–#348).
//
// The issue body IS the state. For each issue:
//   • a finding not yet listed       → append "- [ ] `id` (field): problem <!-- sweep:KEY -->"
//   • a line the sweep wrote whose finding is gone → "- [ ]" becomes "- [x]"
//   • nothing is ever deleted, and a line is only touched if it is an UNEDITED sweep
//     line (KEY is a hash of its own text, so any human edit makes it foreign).
//   • a ticked line whose finding came back gets a fresh unticked line; the ticked
//     one is left alone (it may have been ticked by a person).
// Running twice changes nothing.
//
// Lines from the manual sweep are never ticked: their wording differs from the
// rules', so "not found by a rule" does not mean "fixed". To avoid listing the same
// row twice, a finding is not appended while an open human line names that project.
// ponytail: suppression is per project id per issue, not per problem; a second
// problem on the same project surfaces once the human line is ticked.
//
//   node scripts/integrity-sweep/sweep.mjs --self-check  # logic only, no network
//   node scripts/integrity-sweep/sweep.mjs --dry-run     # read everything, print, write nothing
//   node scripts/integrity-sweep/sweep.mjs               # CI: write issues
//
// Env: INTEGRITY_URL, DIGEST_TOKEN, GITHUB_TOKEN, GITHUB_REPOSITORY (set by Actions).
import { createHash } from "node:crypto";

const DRY = process.argv.includes("--dry-run");
const SELF_CHECK = process.argv.includes("--self-check");
const REPO = process.env.GITHUB_REPOSITORY || "BU-Spark/spark-portfolio";
const LABEL = "data-integrity";

// cause (from lib/integrity.ts and the `<!-- atlas-integrity:<cause>:… -->` marker
// in each issue) → issue number. Anything not listed goes to the catch-all issue.
const CAUSE_ISSUES = {
  blurb_overwritten: 338,
  contact_in_text: 339,
  tech_note: 340,
  partner: 341,
  roles: 342,
  blurb_text: 343,
  runs: 344,
  urls: 345,
  dupes: 346,
  tech: 347,
  people: 348,
};
const CATCH_ALL_MARKER = "<!-- atlas-integrity:other -->";
const MAX_BODY = 65536; // GitHub's issue body limit

// ── Pure reconciliation ──────────────────────────────────────────────────

// Server text is ours, but it lands in markdown: keep each finding on one line and
// unable to forge a marker or break out of the code span.
const clean = (s) => String(s ?? "").replace(/[\r\n]+/g, " ").replace(/<!--|-->|`/g, "").trim();
const keyOf = (id, field, problem) => createHash("sha256").update(`${id}|${field}|${problem}`).digest("hex").slice(0, 12);
const render = (f, done = false) =>
  `- [${done ? "x" : " "}] \`${f.projectId}\` (${f.field}): ${f.problem} <!-- sweep:${keyOf(f.projectId, f.field, f.problem)} -->`;

const SWEEP_LINE = /^- \[([ xX])\] `([^`]+)` \(([^)]*)\): (.*) <!-- sweep:([0-9a-f]{12}) -->$/;
const ANY_BOX = /^- \[([ xX])\] `([^`]+)`/;

export function normalizeFindings(findings) {
  return findings
    .map((f) => ({ cause: clean(f.cause), projectId: clean(f.projectId), field: clean(f.field).replace(/[()]/g, ""), problem: clean(f.problem) }))
    .filter((f) => f.cause && f.projectId && f.field && f.problem);
}

/** New body for one issue given the findings routed to it. Pure. */
export function reconcile(body, findings) {
  const lines = (body || "").replace(/\r\n/g, "\n").split("\n");
  const current = new Map(findings.map((f) => [keyOf(f.projectId, f.field, f.problem), f]));
  const openKeys = new Set();
  const humanOpenIds = new Set();
  let lastBox = -1;
  let ticked = 0;

  lines.forEach((line, i) => {
    const box = line.match(ANY_BOX);
    if (!box) return;
    lastBox = i;
    const m = line.match(SWEEP_LINE);
    const ours = m && keyOf(m[2], m[3], m[4]) === m[5];
    if (!ours) {
      if (box[1] === " ") humanOpenIds.add(box[2]);
      return;
    }
    if (m[1] !== " ") return; // ticked: never touched
    if (current.has(m[5])) openKeys.add(m[5]);
    else {
      lines[i] = line.replace("- [ ]", "- [x]");
      ticked++;
    }
  });

  const added = [];
  for (const [k, f] of current) {
    if (openKeys.has(k) || humanOpenIds.has(f.projectId)) continue;
    added.push(render(f));
  }
  if (added.length) {
    if (lastBox >= 0) lines.splice(lastBox + 1, 0, ...added);
    else lines.push("", "### Found by the weekly sweep", ...added);
  }
  return { body: lines.join("\n"), ticked, added: added.length };
}

/** issue number (or "other") → findings. */
export function route(findings) {
  const out = new Map();
  for (const f of findings) {
    const n = CAUSE_ISSUES[f.cause] ?? "other";
    if (!out.has(n)) out.set(n, []);
    out.get(n).push(f);
  }
  return out;
}

// ── Network ──────────────────────────────────────────────────────────────

async function fetchWithTimeout(url, opts = {}, ms = 60000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

async function gh(path, opts = {}) {
  const token = process.env.GITHUB_TOKEN;
  const res = await fetchWithTimeout(`https://api.github.com${path}`, {
    ...opts,
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (!res.ok) throw new Error(`GitHub ${opts.method || "GET"} ${path} → ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

async function fetchFindings() {
  const url = process.env.INTEGRITY_URL;
  const token = process.env.DIGEST_TOKEN;
  if (!url || !token) throw new Error("INTEGRITY_URL and DIGEST_TOKEN must be set.");
  const res = await fetchWithTimeout(url, { headers: { Authorization: `Bearer ${token}` } }, 120000);
  if (res.status !== 200) throw new Error(`Integrity endpoint returned HTTP ${res.status}`);
  const data = await res.json();
  // Fail closed: an empty or malformed read must never tick every line as fixed.
  if (!Array.isArray(data.findings)) throw new Error("Integrity response has no findings array.");
  if (!(data.projectCount > 0)) throw new Error("Integrity endpoint read zero projects; refusing to reconcile.");
  return { projectCount: data.projectCount, findings: normalizeFindings(data.findings) };
}

async function findCatchAll() {
  for (let page = 1; page <= 10; page++) {
    const list = await gh(`/repos/${REPO}/issues?labels=${LABEL}&state=all&per_page=100&page=${page}`);
    const hit = list.find((i) => !i.pull_request && (i.body || "").includes(CATCH_ALL_MARKER));
    if (hit) return hit;
    if (list.length < 100) return null;
  }
  return null;
}

async function main() {
  const { projectCount, findings } = await fetchFindings();
  console.log(`${findings.length} finding(s) across ${projectCount} project(s).`);
  const routed = route(findings);

  // Every mapped issue is reconciled even with zero findings, so fixed lines tick.
  const targets = Object.values(CAUSE_ISSUES).map((n) => ({ n, findings: routed.get(n) ?? [] }));
  const other = routed.get("other") ?? [];
  let catchAll = await findCatchAll();
  if (!catchAll && other.length) {
    const causes = [...new Set(other.map((f) => f.cause))].join(", ");
    if (DRY) console.log(`[dry-run] would create the catch-all issue for: ${causes}`);
    else {
      catchAll = await gh(`/repos/${REPO}/issues`, {
        method: "POST",
        body: JSON.stringify({
          title: "[Atlas integrity] Other findings from the weekly sweep",
          labels: [LABEL],
          body: `${CATCH_ALL_MARKER}\n**What:** Findings from the weekly integrity sweep whose cause has no dedicated issue (for example credentials or secrets pasted into a free-text field). Rows are referenced by project id and field only, because this repository is public.\n\n**How to resolve:** Fix the record in Atlas; the sweep ticks the line on its next run.\n\n### Affected`,
        }),
      });
      console.log(`Created catch-all issue #${catchAll.number}.`);
    }
  }
  if (catchAll) targets.push({ n: catchAll.number, findings: other });

  let failed = 0;
  for (const { n, findings: fs } of targets) {
    try {
      const issue = await gh(`/repos/${REPO}/issues/${n}`);
      const { body, ticked, added } = reconcile(issue.body || "", fs);
      if (body === (issue.body || "").replace(/\r\n/g, "\n")) {
        console.log(`#${n}: no change`);
        continue;
      }
      if (body.length > MAX_BODY) throw new Error(`body would be ${body.length} chars (limit ${MAX_BODY})`);
      const reopen = added > 0 && issue.state === "closed";
      console.log(`#${n}: tick ${ticked}, add ${added}${reopen ? ", reopen" : ""}`);
      if (DRY) continue;
      // ponytail: read-modify-write without a lock; a human edit in the second
      // between GET and PATCH is lost. Fine for a weekly job.
      await gh(`/repos/${REPO}/issues/${n}`, {
        method: "PATCH",
        body: JSON.stringify({ body, ...(reopen ? { state: "open" } : {}) }),
      });
    } catch (e) {
      failed++;
      console.error(`#${n}: ${e.message}`);
    }
  }
  if (failed) throw new Error(`${failed} issue(s) failed to reconcile.`);
}

// ── Self-check ───────────────────────────────────────────────────────────

function selfCheck() {
  const assert = (c, msg) => {
    if (!c) throw new Error(`self-check failed: ${msg}`);
  };
  const f1 = { cause: "roles", projectId: "demo-a", field: "runs[Fall 2025].pm", problem: "The Fall 2025 run's PM field holds more than one person." };
  const f2 = { cause: "roles", projectId: "demo-b", field: "runs[Fall 2025].eir", problem: "The Fall 2025 run's EIR field holds a placeholder, not a person." };
  const base = "<!-- atlas-integrity:roles:2026-11-11 -->\n**What:** x\n\n### Affected (1)\n- [ ] `demo-c`: human line.\n\nfooter";

  // Append after the last checkbox, not after the footer.
  const r1 = reconcile(base, [f1, f2]);
  assert(r1.added === 2 && r1.ticked === 0, "two new findings appended");
  assert(r1.body.split("\n").at(-1) === "footer", "appended inside the list");
  // Idempotent.
  const r2 = reconcile(r1.body, [f1, f2]);
  assert(r2.body === r1.body && r2.added === 0 && r2.ticked === 0, "second run changes nothing");
  // Gone finding ticks; human line untouched.
  const r3 = reconcile(r2.body, [f2]);
  assert(r3.ticked === 1 && r3.body.includes(render(f1, true)) && r3.body.includes("- [ ] `demo-c`: human line."), "gone → ticked");
  assert(reconcile(r3.body, [f2]).body === r3.body, "ticked stays ticked");
  // Never edits a line a human changed.
  const edited = r1.body.replace("holds more than one person.", "holds two people (checked with staff).");
  const r4 = reconcile(edited, []);
  assert(r4.body.includes("- [ ] `demo-a` (runs[Fall 2025].pm): The Fall 2025 run's PM field holds two people"), "edited line untouched");
  assert(r4.ticked === 1, "only the unedited line ticks");
  // Regression after a tick: a fresh line, the ticked one kept; then stable.
  const r5 = reconcile(r3.body, [f1, f2]);
  assert(r5.added === 1 && r5.body.includes(render(f1, true)) && r5.body.includes(render(f1)), "regression re-listed");
  assert(reconcile(r5.body, [f1, f2]).body === r5.body, "regression stable");
  // An open human line for the same project suppresses a duplicate.
  assert(reconcile(base, [{ ...f1, projectId: "demo-c" }]).added === 0, "human line suppresses");
  // Never deletes a line.
  assert(r3.body.split("\n").length === r2.body.split("\n").length, "line count preserved");
  // No list yet → a heading is added.
  assert(reconcile("intro", [f1]).body.includes("### Found by the weekly sweep"), "heading for empty body");
  // Routing.
  const routed = route([f1, { ...f1, cause: "credentials" }]);
  assert(routed.get(342).length === 1 && routed.get("other").length === 1, "routing");
  // Sanitising: no forged markers or broken spans.
  const [n] = normalizeFindings([{ ...f1, problem: "a\n<!-- sweep:000000000000 --> `x`" }]);
  assert(!n.problem.includes("\n") && !n.problem.includes("<!--") && !n.problem.includes("`"), "sanitised");
  console.log("self-check ok");
}

if (SELF_CHECK) selfCheck();
else
  main().catch((e) => {
    console.error(`::error::${e.message}`);
    process.exit(1);
  });
