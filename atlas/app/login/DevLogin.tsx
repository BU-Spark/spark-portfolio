"use client";
// Local-only sign-in as any typed email (lib/auth-providers.ts). Rendered by
// login/page.tsx only when devLoginEnabled(), which is always false in a
// production build. Pinned to the corner so it never reads as part of the page.
import { useState } from "react";
import { signIn } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import { safeCallback } from "@/lib/callback";

export default function DevLogin() {
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        // "dev-login" = DEV_LOGIN_ID in lib/auth-providers.ts (not imported: that module
        // pulls the server-side providers into the client bundle).
        signIn("dev-login", {
          email,
          callbackUrl: safeCallback(params.get("callbackUrl"), window.location.origin, "/after-login"),
        });
      }}
      style={{
        position: "fixed", right: 16, bottom: 16, zIndex: 50, width: 300, maxWidth: "calc(100vw - 32px)",
        boxSizing: "border-box", padding: 16, background: "#fff", border: "1px dashed var(--ink-4)",
        borderRadius: 8, display: "flex", flexDirection: "column", gap: 8, font: "400 14px var(--body)",
      }}
    >
      <label htmlFor="dev-email" style={{ font: "500 11px var(--mono)", letterSpacing: ".08em", textTransform: "uppercase", color: "var(--ink-3)" }}>
        Dev sign-in · local only
      </label>
      <input
        id="dev-email"
        className="fld"
        type="email"
        required
        placeholder="anyone@bu.edu"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <button type="submit" className="btn btn-secondary">Sign in as this email</button>
    </form>
  );
}
