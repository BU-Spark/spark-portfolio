"use client";
// Error page for any admin route (design: global.html). Renders inside the shell,
// so the rail stays and Home is one click away. Retry re-fetches and re-renders
// the segment without a full reload, so client-side form state above it survives.
// It must be `retry`, not `reset`: reset only clears the error state and never
// re-fetches, so it cannot recover from a Server Component error (a DB blip).
// app/error.tsx reuses this for failures in the admin layout itself.
import Link from "next/link";

export default function AdminError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="content">
      <div role="alert" style={{ maxWidth: 560, background: "#fff", border: "1px solid var(--line)", borderRadius: 8, padding: 24 }}>
        <h2 style={{ font: "600 24px var(--display)", margin: "0 0 6px" }}>This page didn&rsquo;t load.</h2>
        <p style={{ margin: "0 0 14px", color: "var(--ink-2)" }}>
          Nothing was changed. If you were editing, your unsaved text is still in the form when you retry.
        </p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-primary" onClick={retry}>Retry</button>
          <Link href="/admin" className="btn btn-secondary">Go to Home</Link>
        </div>
      </div>
    </div>
  );
}
