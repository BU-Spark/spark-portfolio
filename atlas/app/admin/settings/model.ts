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

/**
 * What saving these rows means: the clean list, and which saved values were
 * renamed (to retag projects). A rename into a name another rename is moving
 * away from would retag in the wrong order, so it is refused, as are blanks
 * and duplicates.
 */
export function vocabEdits(
  items: VocabItem[],
  noun: string
): { values: string[]; renames: { from: string; to: string }[]; error: string | null } {
  const kept = items
    .map((i) => ({ orig: i.orig, value: i.value.trim() }))
    .filter((i) => i.orig !== null || i.value);
  const values = kept.map((i) => i.value);
  const renames = kept.filter((i) => i.orig !== null && i.value && i.value !== i.orig).map((i) => ({ from: i.orig!, to: i.value }));
  let error: string | null = null;
  const blank = kept.find((i) => !i.value);
  const seen = new Set<string>();
  const dup = values.find((v) => (seen.has(v.toLowerCase()) ? true : (seen.add(v.toLowerCase()), false)));
  const chain = renames.find((r) => renames.some((o) => o !== r && o.from.toLowerCase() === r.to.toLowerCase()));
  if (blank) error = `A ${noun} name can't be blank. Type a name, or delete "${blank.orig}".`;
  else if (dup) error = `"${dup}" is in the ${noun} list twice.`;
  else if (chain) error = `Save the rename of "${chain.from}" on its own first, then rename the others.`;
  return { values, renames, error };
}
