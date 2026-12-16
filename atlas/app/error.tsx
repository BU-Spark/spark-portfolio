"use client";
// Route-level error boundary for the public app. A transient DB/S3 hiccup (e.g.
// a cold Railway proxy) used to crash the whole page with Next's bare error
// screen; this renders a branded, retryable fallback instead.
//
// It is also the boundary for app/admin/layout.tsx: a segment's error.tsx cannot
// catch its own layout, so when the admin shell fails (actor()/auth() threw) the
// error lands here. On /admin paths this renders the admin error page (design:
// global.html) without the rail, since the actor could not be resolved.
//
// `retry`, not `reset`: reset never re-fetches, so it cannot recover from a
// Server Component error.
import { usePathname } from "next/navigation";
import AdminError from "./admin/error";
import PublicHeader from "@/components/PublicHeader";

export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  const pathname = usePathname() || "";
  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    return (
      <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: "48px 16px", background: "var(--page)" }}>
        <AdminError error={error} retry={retry} />
      </main>
    );
  }
  // The public gallery and /cds keep their old look (atlas/CLAUDE.md "Redesign
  // foundation"); every other public page is a redesigned `.atlas` page.
  if (pathname !== "/" && pathname !== "/cds") {
    return (
      <div className="atlas">
        <PublicHeader />
        <main role="alert" style={{ width: "min(620px, calc(100% - 40px))", boxSizing: "border-box", margin: "0 auto", padding: "72px 0 80px" }}>
          <h1 style={{ margin: "0 0 10px", font: "600 clamp(30px, 6vw, 40px)/1.05 var(--display)", letterSpacing: "-.02em" }}>
            This page didn&rsquo;t load.
          </h1>
          <p style={{ margin: "0 0 24px", fontSize: 16, color: "var(--ink-2)" }}>
            We hit a temporary problem. It&rsquo;s usually a brief blip, so try again in a moment.
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="button" className="btn btn-primary" onClick={retry}>Try again</button>
            <a href="/" className="btn btn-secondary">Back to the project gallery</a>
          </div>
        </main>
      </div>
    );
  }
  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 16,
        padding: "0 24px",
        textAlign: "center",
        background: "#f4f5f4",
      }}
    >
      <div style={{ fontFamily: "var(--display)", fontWeight: 700, fontSize: 22, color: "#16191c" }}>
        Something went wrong
      </div>
      <p style={{ fontSize: 15, color: "#6a6f74", maxWidth: 440, lineHeight: 1.55, margin: 0 }}>
        We hit a temporary problem loading this page. It&rsquo;s usually a brief
        blip — try again in a moment.
      </p>
      <button
        onClick={retry}
        style={{
          padding: "11px 22px",
          border: "none",
          borderRadius: 7,
          cursor: "pointer",
          background: "#0fa392",
          color: "#fff",
          fontFamily: "var(--display)",
          fontSize: 14.5,
          fontWeight: 600,
        }}
      >
        Try again
      </button>
    </div>
  );
}
