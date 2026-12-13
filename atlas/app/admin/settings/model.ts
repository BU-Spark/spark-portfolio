// Pure helpers behind Settings → Team and Settings → Lists (tested in model.test.ts).

// ── Team ─────────────────────────────────────────────────────────────────────
export interface AdminUserLite { id: number; email: string; name: string | null; org: string; isSuper: boolean }
export interface Lead { name: string; email: string }

export interface TeamRow {
  key: string;
  /** null for a program lead who is not an admin (cannot sign off). */
  adminId: number | null;
  name: string;
  email: string;
  org: string | null;
  isSuper: boolean;
  isMe: boolean;
  isLead: boolean;
  /** Open wrap-ups addressed to this person as program lead. */
  assigned: number;
  /** Why a program lead can't sign in to sign off, or null. */
  cannotSignIn: null | "not_bu" | "not_admin";
}

const local = (email: string) => email.split("@")[0];

/** One row per admin, plus one per program lead who is not an admin. You first,
 *  then admins by name, then the leads who can't sign in. */
export function teamRows(
  admins: AdminUserLite[],
  leads: Lead[],
  assigned: Record<string, number>,
  me: string | null | undefined
): TeamRow[] {
  const lc = (s: string) => s.trim().toLowerCase();
  const leadBy = new Map(leads.map((l) => [lc(l.email), l]));
  const mine = lc(me ?? "");
  const rows: TeamRow[] = admins.map((u) => {
    const e = lc(u.email);
    const lead = leadBy.get(e);
    return {
      key: `a${u.id}`, adminId: u.id, name: lead?.name || u.name || local(u.email), email: u.email,
      org: u.org, isSuper: u.isSuper, isMe: !!mine && e === mine, isLead: !!lead,
      assigned: assigned[e] ?? 0, cannotSignIn: null,
    };
  });
  const adminEmails = new Set(admins.map((u) => lc(u.email)));
  const orphans: TeamRow[] = leads
    .filter((l) => !adminEmails.has(lc(l.email)))
    .map((l) => ({
      key: `l${lc(l.email)}`, adminId: null, name: l.name, email: l.email, org: null, isSuper: false,
      isMe: false, isLead: true, assigned: assigned[lc(l.email)] ?? 0,
      cannotSignIn: lc(l.email).endsWith("@bu.edu") ? "not_admin" : "not_bu",
    }));
  const byName = (a: TeamRow, b: TeamRow) => a.name.localeCompare(b.name);
  return [...rows.filter((r) => r.isMe), ...rows.filter((r) => !r.isMe).sort(byName), ...orphans.sort(byName)];
}

/** The lead list with `email` set to `name` (added, or renamed), or removed when name is null. */
export function withLead(leads: Lead[], email: string, name: string | null): Lead[] {
  const e = email.trim().toLowerCase();
  const rest = leads.filter((l) => l.email.trim().toLowerCase() !== e);
  if (name === null) return rest;
  const i = leads.findIndex((l) => l.email.trim().toLowerCase() === e);
  const next = { name: name.trim(), email: e };
  return i < 0 ? [...rest, next] : [...rest.slice(0, i), next, ...rest.slice(i)];
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

// ── Lists ────────────────────────────────────────────────────────────────────
/** An editable vocabulary row: `orig` is the saved value (null for a new row). */
export interface VocabItem { orig: string | null; value: string }

export const toItems = (values: string[]): VocabItem[] => values.map((v) => ({ orig: v, value: v }));

/** A deleted saved value that projects use, and what happens to them on save:
 *  `to` is the saved name of the value replacing it, or null to remove it. */
/** `at`: the row's place in the list, so Undo puts it back there (UI only). */
export interface VocabRemoval { from: string; to: string | null; at?: number }
/** One change to the projects: rename/replace `from` with `to`, or remove it (null). */
export interface VocabChange { from: string; to: string | null }

/**
 * What saving these rows means: the clean list, and what changes on the projects
 * (renamed values, and deleted values replaced or removed). A rename into a name
 * another rename is moving away from would retag in the wrong order, so it is
 * refused, as are blanks and duplicates. `fixed` are values always on the list
 * that aren't rows (the "Other" topic).
 */
export function vocabEdits(
  items: VocabItem[],
  noun: string,
  removals: VocabRemoval[] = [],
  fixed: string[] = []
): { values: string[]; changes: VocabChange[]; error: string | null } {
  const kept = items
    .map((i) => ({ orig: i.orig, value: i.value.trim() }))
    .filter((i) => i.orig !== null || i.value);
  const values = kept.map((i) => i.value);
  const renames = kept.filter((i) => i.orig !== null && i.value && i.value !== i.orig).map((i) => ({ from: i.orig!, to: i.value }));
  // A replacement follows its target's rename, so the changes don't depend on order.
  // A deleted value that is back on the list (re-added, or renamed into) stays on projects.
  let lost: VocabRemoval | undefined;
  const removed = removals
    .filter((r) => !values.includes(r.from))
    .map((r) => {
      const to = r.to === null || fixed.includes(r.to) ? r.to : kept.find((i) => i.orig === r.to)?.value || null;
      if (r.to !== null && !to) lost = r;
      return { from: r.from, to };
    });
  let error: string | null = null;
  const blank = kept.find((i) => !i.value);
  const seen = new Set<string>();
  const dup = values.find((v) => (seen.has(v.toLowerCase()) ? true : (seen.add(v.toLowerCase()), false)));
  const chain = renames.find((r) => renames.some((o) => o !== r && o.from.toLowerCase() === r.to.toLowerCase()));
  if (blank) error = `A ${noun} name can't be blank. Type a name, or delete "${blank.orig}".`;
  else if (dup) error = `"${dup}" is in the ${noun} list twice.`;
  else if (chain) error = `Save the rename of "${chain.from}" on its own first, then rename the others.`;
  else if (lost) error = `"${lost.from}" is set to be replaced with "${lost.to}", which you also deleted. Undo one of them.`;
  return { values, changes: [...renames, ...removed], error };
}

// ── Programs (course code → program name) ────────────────────────────────────
/** A built-in code (`isDefault`) can be renamed and reset; an added one can be deleted. */
export interface ProgramRow { code: string; name: string; isDefault: boolean }

const codeKey = (c: string) => c.trim().replace(/\s+/g, "").toUpperCase();

/** Built-in codes in their own order (with any saved name), then added codes A–Z. */
export function programRows(defaults: Record<string, string>, overrides: Record<string, string> = {}): ProgramRow[] {
  const builtIn = Object.entries(defaults).map(([code, name]) => ({ code, name: overrides[code] ?? name, isDefault: true }));
  const added = Object.entries(overrides)
    .filter(([code]) => !(code in defaults))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([code, name]) => ({ code, name, isDefault: false }));
  return [...builtIn, ...added];
}

/**
 * What saving these rows stores as settings.courseNames: only names that differ
 * from the built-in default, plus added codes. Blank names, a name with no code
 * and a code listed twice are refused.
 */
export function programEdits(
  rows: ProgramRow[],
  defaults: Record<string, string>
): { courseNames: Record<string, string>; error: string | null } {
  const courseNames: Record<string, string> = {};
  const seen = new Set<string>();
  for (const r of rows) {
    const code = r.code.trim();
    const name = r.name.trim();
    if (!r.isDefault && !code && !name) continue; // an untouched "+ Add" row
    if (!code) return { courseNames, error: `"${name}" needs a course code.` };
    if (!name) return { courseNames, error: `${code} needs a program name${r.isDefault ? ". Press Reset to use the built-in one" : ", or delete it"}.` };
    if (seen.has(codeKey(code))) return { courseNames, error: `${code} is in the program list twice.` };
    seen.add(codeKey(code));
    if (defaults[code] !== name) courseNames[code] = name;
  }
  return { courseNames, error: null };
}

/** Same overrides regardless of key order. */
export const sameNames = (a: Record<string, string> = {}, b: Record<string, string> = {}) =>
  JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
