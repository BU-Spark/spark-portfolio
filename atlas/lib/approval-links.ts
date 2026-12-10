// Where each Home row goes (README map.html): every row opens the exact item, never
// a list of items. Used by lib/queries/home.ts to build the rows.
const enc = encodeURIComponent;

export const HOME_HREF = {
  /** Review wrap-up, and "Wrap-up has no lead who can sign in": the review page. */
  review: (token: string) => `/admin/closeout/${enc(token)}`,
  /** Decide who sees: the project page, whose header holds the visibility control. */
  decide: (projectId: string) => `/admin/projects/${enc(projectId)}`,
  /** Match tracker rows: the old inbox URL, which redirects to Add projects, step 3. */
  match: () => "/admin/inbox",
  suggestion: (id: string) => `/admin/suggestions?id=${enc(id)}`,
  /** Screenshot review still lives on the uploads page (its old URL redirects). */
  screenshots: (token: string) => `/admin/uploads?token=${enc(token)}`,
  /** Completion check failed: the project's History section. */
  checkFailed: (projectId: string) => `/admin/projects/${enc(projectId)}#history`,
  /** A waiting row: that semester on the Wrap-ups board. */
  waiting: (term: string | null) => (term ? `/admin/closeout?term=${enc(term)}` : "/admin/closeout"),
  /** "N projects are missing info": the Projects list's Missing info view. */
  missingInfo: "/admin/projects?tab=needsInfo",
} as const;
