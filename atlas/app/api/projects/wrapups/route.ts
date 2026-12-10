// Admin: the "Wrap-up" column of the Projects list. One entry per project that has
// a wrap-up, keyed by project id: the derived state (lib/labels wrapUpState), a
// link to the review page when it waits on sign-off and the actor may act on it,
// and whether it is addressed to the signed-in lead (the "Mine" view).
// Names only, never emails: labels fall back to "the PM" / "the program lead", and
// a token leaves the server only as a review link on a project the actor can edit.
import { requireAdmin } from "@/lib/actor";
import { canEdit } from "@/lib/authz";
import { getProgramLeads } from "@/lib/db";
import { wrapUpState, type WrapUpState } from "@/lib/labels";
import { latestWrapUpPerProject } from "@/lib/queries/projects-list";
import { termsEqual } from "@/lib/semester";
import { shortName } from "@/app/admin/projects/list-logic";

export interface ListWrapUp extends WrapUpState {
  href: string | null;
  leadIsMe: boolean;
}

const iso = (v: string | Date | null) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

export async function GET() {
  const g = await requireAdmin();
  if (!g.ok) return g.res;
  try {
    const [rows, leads] = await Promise.all([latestWrapUpPerProject(), getProgramLeads()]);
    const leadName = new Map(leads.map((l) => [l.email, l.name]));
    const me = g.actor.email.toLowerCase();
    const wrapUps: Record<string, ListWrapUp> = {};
    for (const r of rows) {
      const leadEmail = (r.program_lead ?? "").toLowerCase();
      const pm = (r.runs ?? []).find((x) => termsEqual(x.term, r.term))?.pm;
      const state = wrapUpState(
        {
          status: r.status,
          reviewNote: r.review_note,
          expiresAt: iso(r.expires_at),
          emailedAt: iso(r.last_emailed_at),
          startedBy: r.started_by,
        },
        {
          pm: shortName(pm) || "the PM",
          lead: shortName(leadName.get(leadEmail)) || "the program lead",
        }
      );
      wrapUps[r.project_id] = {
        ...state,
        href: r.status === "submitted" && canEdit(g.actor, r.owner_org ?? "spark")
          ? `/admin/closeout/${encodeURIComponent(r.token)}`
          : null,
        leadIsMe: !!leadEmail && leadEmail === me,
      };
    }
    return Response.json({ wrapUps });
  } catch (e) {
    console.error("wrap-up states failed", e instanceof Error ? e.message : e);
    return Response.json({ error: "Couldn't load wrap-up states." }, { status: 500 });
  }
}
