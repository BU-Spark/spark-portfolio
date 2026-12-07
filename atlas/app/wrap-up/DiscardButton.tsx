"use client";

// Posts to /api/closeout/discard after a confirm. A plain form, so it still works
// as a normal POST; the confirm is the only reason this is a client component.
export default function DiscardButton({ token, title }: { token: string; title: string }) {
  return (
    <form
      method="post"
      action="/api/closeout/discard"
      style={{ display: "inline" }}
      onSubmit={(e) => {
        if (!window.confirm(`Discard your draft for "${title}"? This deletes it and any screenshots you uploaded to it.`)) {
          e.preventDefault();
        }
      }}
    >
      <input type="hidden" name="token" value={token} />
      <button
        type="submit"
        style={{ background: "none", border: 0, padding: 0, font: "inherit", fontSize: 13, color: "var(--danger)", textDecoration: "underline", cursor: "pointer" }}
        aria-label={`Discard draft: ${title}`}
      >
        Discard
      </button>
    </form>
  );
}
