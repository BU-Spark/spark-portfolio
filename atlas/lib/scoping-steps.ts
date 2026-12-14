// Where a scoping card stands, and what to do next.
//
// Built on the Airtable card's own pipeline (G.I. PD status, 1–11) plus the
// Scoping Engine's latest request for the card. Five steps:
//
//   Inputs → First draft → Internal review → Client review → Ready
//
//   Inputs           intake form or client meeting notes on the card
//   First draft      PD status 1–2 (SI drafting); an AI draft counts as a start
//   Internal review  3–6  Post-Bacc, Tech Team, final Post-Bacc
//   Client review    7–8
//   Ready            9–10 approved by the client, ready for the student team
//
// Pure (no imports) so it is unit-tested and shared by server and client.

export const STEPS = ["Inputs", "First draft", "Internal review", "Client review", "Ready"] as const;

export type Lane =
  | "attention"   // something failed or is missing: fix it
  | "review-ai"   // an AI draft is ready: review it and adopt it
  | "start"       // has inputs, no draft: start one
  | "drafting"    // AI drafting, or an SI is writing
  | "review"      // with Post-Bacc, Tech Team or the client
  | "done"        // approved / ready for the student team
  | "parked";     // inactive or no action needed

export const LANES: { key: Lane; title: string; note: string }[] = [
  { key: "review-ai", title: "Review the AI draft", note: "A draft is ready. Check it and make it the card's PD." },
  { key: "start", title: "Ready to draft", note: "The card has what the engine needs. Start with an AI draft." },
  { key: "attention", title: "Needs attention", note: "Missing inputs or a failed draft." },
  { key: "drafting", title: "Being drafted", note: "By the engine or an SI." },
  { key: "review", title: "In review", note: "With a Post-Bacc, the Tech Team or the client." },
  { key: "done", title: "Ready for students", note: "" },
  { key: "parked", title: "On hold or no action", note: "" },
];

export interface StepCard {
  pdLink: string | null;
  pdStatus: string;
  projectStatus: string;
  hasIntake: boolean;
  hasNotes: boolean;
}

export interface StepRequest {
  status: string; // Requested | Drafting | Done | Needs info | Failed
  draft: string | null;
}

export interface Stage {
  /** Index into STEPS of the current step; -1 when parked. */
  step: number;
  /** True when the current step itself is finished (only for Ready at 10). */
  complete: boolean;
  lane: Lane;
  /** What to do next, one sentence. */
  next: string;
  /** Which button the card should lead with. */
  primary: "draft" | "open-draft" | "retry" | "open-pd" | "airtable" | "none";
  /** Whether a (re)draft makes sense, and what to tell people before they do it. */
  redraft: { allowed: boolean; hint: string };
}

/** 1–11 from "4. Draft PD Sent to TT for Review"; 0 when blank or unrecognised. */
export function pdStatusNumber(s: string): number {
  const m = (s || "").match(/^\s*(\d+)\./);
  return m ? Number(m[1]) : 0;
}

const REVIEW_NEXT: Record<number, string> = {
  3: "With the Post-Bacc for review.",
  4: "With the Tech Team for review.",
  5: "Ready for the final Post-Bacc review.",
  6: "In final Post-Bacc review.",
  7: "Ready to send to the client for review.",
  8: "With the client. Waiting on their feedback.",
};

export function stageOf(card: StepCard, latest: StepRequest | undefined): Stage {
  const pd = pdStatusNumber(card.pdStatus);
  const inputs = card.hasIntake || card.hasNotes;
  const inFlight = latest && (latest.status === "Requested" || latest.status === "Drafting");

  if (pd === 11 || /^Inactive/i.test(card.projectStatus)) {
    return {
      step: -1, complete: false, lane: "parked",
      next: pd === 11 ? "No action needed. See the card's notes." : `${card.projectStatus}.`,
      primary: "airtable", redraft: { allowed: false, hint: "" },
    };
  }
  if (pd >= 9) {
    return {
      step: 4, complete: pd === 10, lane: "done",
      next: pd === 10 ? "Done. The PD is ready for the student team." : "Approved by the client. Mark it ready for the student team (PD status 10).",
      primary: card.pdLink ? "open-pd" : "airtable",
      redraft: { allowed: false, hint: "" },
    };
  }
  if (pd >= 3) {
    return {
      step: pd >= 7 ? 3 : 2, complete: false, lane: "review",
      next: REVIEW_NEXT[pd],
      primary: card.pdLink ? "open-pd" : "airtable",
      redraft: {
        allowed: true,
        hint: "This PD is already in review. A new AI draft is a separate Doc for comparison; it won't replace the PD.",
      },
    };
  }

  // PD status 1–2 or blank: the first draft.
  if (inFlight) {
    return {
      step: 1, complete: false, lane: "drafting",
      next: "The engine is drafting. It usually takes 5–30 minutes.",
      primary: "none", redraft: { allowed: false, hint: "" },
    };
  }
  if (latest?.status === "Failed") {
    return {
      step: 1, complete: false, lane: "attention",
      next: "The AI draft failed. Retry it.",
      primary: "retry", redraft: { allowed: false, hint: "" },
    };
  }
  if (!inputs || latest?.status === "Needs info") {
    return {
      step: 0, complete: false, lane: "attention",
      next: inputs
        ? "The card has notes now. Retry the draft."
        : "Add the intake form or client meeting notes (F. Running Notes) to the card in Airtable.",
      primary: inputs && latest ? "retry" : "airtable",
      redraft: { allowed: false, hint: "" },
    };
  }
  if (latest?.status === "Done") {
    return {
      step: 1, complete: false, lane: "review-ai",
      next: card.pdLink
        ? "Compare the AI draft with the SI's PD, merge what helps, then set PD status to 3 (Sent to PB)."
        : "Review the AI draft and fix every [To confirm]. Then put its link in the card's PD field and set PD status to 3 (Sent to PB).",
      primary: "open-draft",
      redraft: {
        allowed: true,
        hint: "Redraft only if the card has new meeting notes or this draft missed the mark. Otherwise edit the Doc.",
      },
    };
  }
  if (card.pdLink || pd === 2) {
    return {
      step: 1, complete: false, lane: "drafting",
      next: "An SI is writing the PD. When it's ready, set PD status to 3 (Sent to PB).",
      primary: card.pdLink ? "open-pd" : "airtable",
      redraft: { allowed: true, hint: "An AI draft gives the SI research and a second take. It's a separate Doc." },
    };
  }
  return {
    step: 1, complete: false, lane: "start",
    next: "Start the PD. Draft it with AI, then review it.",
    primary: "draft", redraft: { allowed: true, hint: "" },
  };
}

export function airtableCardUrl(id: string): string {
  return `https://airtable.com/app7XHhDfsNPzR7YD/tblTELImRcQDn0vXd/${id}`;
}
