"use client";

import { PmHeader, PmPage } from "./PmChrome";

// A failed /wrap-up render (session or database). Retry re-renders the segment.
export default function WrapUpError({ reset }: { error: Error; reset: () => void }) {
  return (
    <PmPage header={<PmHeader home />}>
      <main className="pm-main">
        <div role="alert">
          <h1 className="pm-h1 detail">This page didn&rsquo;t load.</h1>
          <p style={{ margin: "0 0 16px", fontSize: 16, color: "var(--ink-2)" }}>
            Nothing you saved is lost. Wrap-ups save as you go.
          </p>
          <button type="button" className="btn btn-primary" onClick={reset}>Retry</button>
        </div>
      </main>
    </PmPage>
  );
}
