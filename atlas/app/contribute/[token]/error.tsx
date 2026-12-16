"use client";

import { PmHeader, PmPage } from "../../wrap-up/PmChrome";

// A failed /contribute/[token] render (session or database). `retry`, not `reset`: reset never
// re-fetches, so it cannot recover from a Server Component error (see app/error.tsx).
export default function ContributeError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <PmPage header={<PmHeader />}>
      <main className="pm-main">
        <div role="alert">
          <h1 className="pm-h1 detail">This page didn&rsquo;t load.</h1>
          <p style={{ margin: "0 0 16px", fontSize: 16, color: "var(--ink-2)" }}>
            Nothing you saved is lost. Wrap-ups save as you go.
          </p>
          <button type="button" className="btn btn-primary" onClick={retry}>Retry</button>
        </div>
      </main>
    </PmPage>
  );
}
