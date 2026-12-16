"use client";
// Last-resort boundary if the root layout itself throws. Must render <html>/<body>,
// and the root layout (fonts, globals.css) is gone, so it imports the tokens itself.
// `retry`, not `reset`: reset never re-fetches (see app/error.tsx).
import "./globals.css";

export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body
        className="atlas"
        style={{
          minHeight: "100vh",
          margin: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 16,
          padding: "0 24px",
          textAlign: "center",
          background: "var(--page)",
          color: "var(--ink)",
        }}
      >
        <h1 style={{ margin: 0, font: "600 28px/1.1 var(--display)", letterSpacing: "-.02em" }}>
          Something went wrong
        </h1>
        <p style={{ fontSize: 16, color: "var(--ink-2)", maxWidth: 440, lineHeight: 1.55, margin: 0 }}>
          We hit a temporary problem. Please try again in a moment.
        </p>
        <button type="button" className="btn btn-primary" onClick={retry}>
          Try again
        </button>
      </body>
    </html>
  );
}
