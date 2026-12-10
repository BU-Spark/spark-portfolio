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

export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  const pathname = usePathname() || "";
  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    return (
      <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: "48px 16px", background: "var(--page)" }}>
        <AdminError error={error} retry={retry} />
      </main>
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
