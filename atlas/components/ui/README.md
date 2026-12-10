# components/ui — the redesign's building blocks

Everything a redesigned screen needs to look like `atlas-design-screens/components.html`.
Import from one place:

```tsx
import { PageTitle, QueueRow, StatePill, LoadState, ResultCard } from "@/components/ui";
```

All are client components styled with inline style objects over the CSS variables in
`app/globals.css` (except `PageTitle`/`Breadcrumb`, which have no hooks and also work in
server components). This folder, `app/globals.css` and `app/admin/spark-control.css` are
foundation-owned: need a new style? Put an inline style object in your own file.

## Ground rules (README of the design)

- **Words** come from `lib/labels.ts` (`WORDS`, `VISIBILITY_LABEL`, `VISIBILITY_VERB`, …).
  Never "Published", "close-out", "blurb", "partner", "inbox", "Remove". PM and public
  screens say "BU Spark! project gallery", never "Atlas".
- **Results stay on the page**: `ResultCard` (role=status) or a role=alert line. No toasts
  (`useToast`) for anything the user must read, copy or act on.
- **Every list** has loading, empty-with-a-next-step and error-with-Retry: `LoadState`.
- **Confirm** anything public, permanent, or emailing more than one person: `ConfirmDialog`,
  with the count in the title and the primary button.
- **Edit screens** save explicitly: `SaveBar` (⌘S / Ctrl+S) + `useUnsavedGuard(dirty, { onSave })`.

## Page scaffolding and CSS you can rely on

| What | Where |
|---|---|
| Admin page body | `<div className="content">` (48px 56px; 28px at tablet). The rail is already there. |
| Non-admin redesigned page (PM, public project page, sign-in, not-found) | wrap the root in `className="atlas"` (page background, ink text, 14px/1.45 body, teal-deep focus ring). Do **not** use it on `/` or `/cds`. |
| Buttons | `className="btn btn-primary"`, `"btn btn-secondary"` (or just `"btn"`), `"btn btn-danger"`. 36px (44 tablet, 48 phone). `disabled` styles itself; always write the reason beside it. Old `.btn-dark/.btn-teal/.btn-ghost/.btn-sm/.btn-accent` still work as aliases. |
| Inputs | `className="fld"` on `<input>`, `<select>`, `<textarea>`; `aria-invalid="true"` for the red border. |
| Text link | `className="link"` (teal-deep, 500) or `className="tlink"` on a `<button>` that reads as a link. |
| Whole-row link hover/focus | `className="row-hover"` |
| Mono label / eyebrow | `className="eyebrow"`, or spread `monoLabel` into a style object |
| Skeleton bar | `className="sk"` (pulse, off under reduced motion) |

Tokens: `--teal --teal-deep --teal-ink --rail-tile --rail-text --ink --ink-2 --ink-3 --ink-4
--field --line --line-soft --page --hover --teal-tint --teal-tint-2 --amber-ink --amber-fill
--red-ink --red-fill --danger`; type `--fs-title (44) --fs-title-detail (40) --fs-title-phone (30)
--fs-section (18) --fs-row (16) --fs-body (14) --fs-help (13) --fs-mono (11) --fs-hero (64)
--fs-public-title (56)`; shape `--r-btn --r-input (6) --r-card (8) --r-dialog (10) --r-chip (4)
--r-tag (3) --r-pill (999) --shadow-dialog --btn-h --input-h`; fonts `--display --body --mono`.

## Helpers in lib/

- `lib/labels.ts` — `WORDS`; `VISIBILITY_LABEL / _MEANING / _VERB`, `visibilityMoves(v)`,
  `visibilityNeedsConfirm(v)`; `wrapUpState(row, { pm, lead })` →
  `{ key: "not_started"|"with_pm"|"with_lead"|"signed_off", label, tags: ("sent_back"|"link_expired"|"started_by_pm")[] }`
  (pass any `UploadRequest`); `ageLabel(date)` → "3 days".
- `lib/missing-info.ts` — `MISSING_FIELDS` (7), `missingFields(project)`,
  `requiredToLeaveDraft(project)` (Public summary, Client organisation, a semester with course
  and term). `publishBlockers()` in `lib/project.ts` now wraps it and is the server gate;
  `missingInfo()` / `GAP_FIELDS` there are legacy (old labels) for unconverted screens.
- `components/admin/ActorContext` — `useActor()` now also has `name` and `isLead`;
  `roleLabel(actor)`.

---

## Marks (`marks.tsx`)

### `VisibilityLabel`
`{ value: Visibility }` — Draft (dashed), BU-visible (teal outline), Public (teal-ink fill),
Restricted (ink outline + lock).
```tsx
<VisibilityLabel value={project.visibility ?? "hidden"} />
```

### `StatePill`
`{ state: WrapUpState; withTags?: boolean }` — Not started / With {PM} / With {lead} / ✓ Signed off.
```tsx
<StatePill state={wrapUpState(req, { pm: pmName, lead: leadName })} withTags />
```

### `Tag`
`{ kind?: WrapUpTag; tone?: "amber"|"red"|"neutral"; children? }` — 20px mono tag.
```tsx
<Tag kind="sent_back" />  <Tag kind="link_expired" />  <Tag tone="neutral">Super admins only</Tag>
```

### `FieldPill`
`{ kind: "required" | "heads-up" }` — beside a field label. Required blocks submit (red field
border via `aria-invalid`, red help text); Heads-up does not.
```tsx
<label htmlFor="repo" style={{ fontWeight: 600 }}>Repository</label> <FieldPill kind="required" />
<input id="repo" className="fld" aria-invalid="true" />
<span style={{ color: "var(--red-ink)", fontSize: 13 }}>Paste the link to your code. Blocks sending.</span>
```

### `MissingChips`
`{ fields: MissingField[]; hrefFor?: (f) => string; compact?: boolean }` — amber chips, each a
link (default `#field-…` on the same page); "Complete" when empty. Give your field wrappers the
ids in `MISSING_FIELDS[].anchor`.
```tsx
<MissingChips fields={missingFields(p)} hrefFor={(f) => `/admin/projects/${p.id}#${f.anchor}`} compact />
```

### `AdminOnly`, `LockIcon`, `monoLabel`
`AdminOnly { iconOnly?: boolean; label?: string }` — lock + "Admin-only" on every field never
shown publicly. `LockIcon { color?, style? }` for other teams' rows. `monoLabel` is the
11px uppercase style object.

## `ResultCard`, `CopyLinkButton`, `copyText`

`ResultCard { title; children?; link?; tone?: "success"|"neutral"|"error" }` — role=status
(role=alert for "error"). Teal tint when someone was emailed; with `link` it turns neutral and
adds "Send them this link: …" plus Copy link. Keep it rendered until the user's next action.
```tsx
<ResultCard title="Sent back. R. Haddad was emailed.">
  Your note went to r.haddad@bu.edu today at 10:42. The wrap-up is now With R. Haddad.
</ResultCard>
<ResultCard title="Wrap-up started for P. Singh. Nobody was emailed." link={`${origin}/wrap-up`} />
```

## `QueueRow`, `SectionHeading`

`QueueRow { href; verb; children?; age?; state?; action? }` — the whole row is a link. With
`state` it becomes the "waiting" row: link on the text, state pill (+ tags), one action.
```tsx
<SectionHeading count={3} note="Addressed to you, M. Chen">Needs you</SectionHeading>
<QueueRow href={`/admin/closeout/${t}`} verb="Review wrap-up" age={ageLabel(item.since)}>
  from A. Rivera: City of Boston: Bus Equity
</QueueRow>
<QueueRow href="/admin/closeout" verb="Waiting 9 days" state={wrapUpState(req)}
  action={<button className="btn" disabled={reminded}>{reminded ? "Reminded" : "Remind"}</button>}>
  on T. Alvarez <span style={{ color: "var(--ink-3)" }}>·</span> MAPC: Climate Events
</QueueRow>
```
`SectionHeading { children; count?; note?; id? }` — 18px heading, mono count, 2px ink rule.

## `VisibilityControl`

`{ value; title; onChange(next) => Promise|void; blockers?; disabledReason?; previewHref?; preview?; screenshots? }`
Shows the label, its meaning and the two verbs that apply. Make BU-visible runs at once; Add to
public gallery and Back to draft open the inline confirmation (with your `preview` card). Throw
from `onChange` to show the error in place. It never changes visibility on its own, and
Restricted is not offered (Advanced only).
```tsx
<VisibilityControl
  value={p.visibility ?? "hidden"}
  title={p.title}
  blockers={requiredToLeaveDraft(p)}
  disabledReason={canEditHere(actor, p.ownerOrg) ? undefined : "Only Spark! admins can change this."}
  previewHref={`/projects/${p.id}`}
  preview={<PublicCard project={p} />}
  screenshots={p.images.filter(Boolean).length}
  onChange={async (visibility) => {
    const r = await fetch(`/api/projects/${p.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ visibility }) });
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? "Not changed. Try again.");
    setP({ ...p, visibility });
  }}
/>
```

## `SearchPicker`

`{ label; options: PickerOption[]; onSelect(o); placeholder?; initialQuery?; filter?; onQueryChange?; loading?; limit?; id? }`
Accessible combobox + listbox (↑ ↓, Enter, Esc). `PickerOption = { id; label; meta? }`.
Filters `options` by label + meta; pass `filter={false}` and update `options` from
`onQueryChange` for a server search.
```tsx
<SearchPicker label="This is…" options={projects.map((p) => ({ id: p.id, label: p.title, meta: `· ${terms(p)}` }))}
  onSelect={(o) => setTarget(o.id)} />
```

## `FieldDiff`

`{ label; before; after; last?; id? }` — word diff for long text (lib/worddiff), old → new for
short values (mono when it looks like a URL/handle), +/− chips for arrays, "new, nothing
before" when `before` is empty. `diffKind(before, after)` exposes the choice.
```tsx
<FieldDiff label="Public summary" before={project.blurb} after={draft.blurb} />
<FieldDiff label="Tech" before={project.tech} after={draft.tech} last />
```

## `ConfirmDialog`, `UnsavedDialog`, `changedSentence`

`ConfirmDialog { open; title; body?; confirmLabel?; cancelLabel?; danger?; busy?; error?; onConfirm; onCancel }`
role=alertdialog, Esc cancels, focus starts on the primary button and is trapped. The old
`components/admin/ConfirmModal` default export is this component.
```tsx
<ConfirmDialog open={asking} title="Send to all not started? 3 emails will go out."
  body="One to each PM who hasn't started. You can't unsend them."
  confirmLabel="Send 3 emails" busy={sending} error={sendError}
  onConfirm={sendAll} onCancel={() => setAsking(false)} />
```
`UnsavedDialog { open; changed?; subject?; saving?; error?; onSave; onDiscard; onKeepEditing }`
— normally you don't render it yourself; use the hook:
```tsx
const { guardedPush, dialog } = useUnsavedGuard(dirty, {
  onSave: save,                 // return false (or throw) when the save failed
  changed: changedLabels,       // ["Public summary", "Repository"]
  subject: form.title,
});
return <>{/* page */}{dialog}</>;
```
Without the options object the hook keeps its old `window.confirm` behaviour.

## `SaveBar`

`{ onSave; saving?; dirty?; savedAt?; savedNote?; error?; disabledReason?; children? }` —
sticky; binds ⌘S / Ctrl+S (via `useHotkey`). Shows "✓ Saved at 10:42. Nobody was emailed.",
"Unsaved changes", the blocked reason, or "✕ Not saved: {error}. Your edits are still here.
Press Save to try again." (role=alert). `children` sit on the right (e.g. the "Next project
missing …" link).
```tsx
<SaveBar onSave={save} saving={saving} dirty={dirty} savedAt={savedAt} error={saveError}
  disabledReason={runs.some((r) => !r.term) ? "A semester card has no semester. Pick one or delete the card." : null} />
```

## `LoadState`, `Skeleton`, `PartialLoad`

`LoadState { status: "loading"|"error"|"empty"|"ready"; what?; empty?: { title; body?; action? }; errorText?; onRetry?; children? }`
```tsx
<LoadState status={status} what="projects" onRetry={load}
  empty={{ title: "No projects match these filters.", body: "Try a different semester, or clear the filters to see all 390.",
           action: <button className="btn" onClick={clear}>Clear filters</button> }}>
  {rows}
</LoadState>
```
`Skeleton { lines?; label? }` for custom loading. `PartialLoad { what?; onRetry? }` for
"Part of this list didn't load."

## `PageTitle`, `Breadcrumb`

`PageTitle { eyebrow?; title; count?; lead?; actions?; size?: "page"|"detail" }`
```tsx
<PageTitle eyebrow="390 projects" title="Projects" actions={<Link href="/admin/import" className="btn btn-primary">Add projects</Link>} />
<PageTitle eyebrow="Wednesday 9 December · Fall 2026" title="Needs you" lead="7 things are waiting on you or your team. Oldest first." />
```
`Breadcrumb { items: { label; href? }[] }` — last item is the current page.
```tsx
<Breadcrumb items={[{ label: "Home", href: "/admin" }, { label: "Review wrap-up" }]} />
```

## Shell pieces (components/admin, app/admin)

- `AdminRail` — five entries + Tools; badge = approvals + tracker rows to match; lit entry
  from `components/admin/railNav.ts` (`activeEntry`). Add a new admin route's prefix there.
- `AdminShell` — renders `NoAccess` ("You don't have access to this.") for a signed-in
  non-admin instead of redirecting.
- `app/admin/loading.tsx` (skeleton) and `app/admin/error.tsx` ("This page didn't load." + Retry).

## Local sign-in for testing

`ATLAS_DEV_LOGIN=1 npm run dev`, then /login shows "Dev sign-in · local only": type any email
(an admin's, a program lead's, a PM's) to sign in as them. It is compiled out of production
builds (`lib/auth-providers.ts`).
