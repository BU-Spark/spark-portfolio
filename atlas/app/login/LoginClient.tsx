"use client";
// Sign in (design: signin.html). One button, one provider, and the five failure
// states Auth.js can send back, each saying whose problem it is.
import { signIn } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import { safeCallback } from "@/lib/callback";

export default function LoginClient() {
  const params = useSearchParams();
  // Resolved inside the click handler, NOT during render: a "use client" component
  // is still server-rendered first, and touching window there throws
  // ReferenceError: window is not defined. React recovers on the client so the page
  // still returns 200, which is exactly why this survived a smoke test.
  //
  // No explicit destination -> /after-login, a server route that resolves the actor
  // and sends admins to /admin and everyone else to the gallery. When Auth.js DID
  // supply a callbackUrl (bounced off a protected page), that wins: returning
  // someone to the page they asked for beats a role-appropriate guess.
  const rawCallback = params.get("callbackUrl");
  // Auth.js appends ?error=<code> on any failed sign-in; see signInError below.
  // /api/auth/error with no ?error= forwards "undefined" (the literal string): treat
  // it like no code, so the box never reads "Code: undefined".
  const error = params.get("error");
  const code = error && error !== "undefined" ? error : null;
  const shown = error !== null ? signInError(code ?? "") : null;

  return (
    <main className="si-main">
      <style>{CSS}</style>
      <h1 className="si-title">Sign in with your BU account</h1>
      <p style={{ margin: "0 0 24px", fontSize: 16, color: "var(--ink-2)" }}>
        Only @bu.edu Google accounts work here. That is how we keep student work that
        isn&rsquo;t public yet inside BU.
      </p>
      <button
        type="button"
        className="btn btn-primary si-go"
        onClick={() =>
          signIn("google", {
            callbackUrl: safeCallback(rawCallback, window.location.origin, "/after-login"),
          })
        }
      >
        Continue with BU Google
      </button>

      {shown && (
        <div
          role="alert"
          style={{ marginTop: 20, padding: "12px 16px", background: "var(--red-fill)", borderRadius: 6, color: "var(--red-ink)" }}
        >
          <div style={{ fontWeight: 600 }}>✕ {shown.title}</div>
          <div style={{ marginTop: 4 }}>{shown.body}</div>
          {/* The raw code whenever there is one. It is what makes a bug report actionable. */}
          {code && <div style={{ marginTop: 8, font: "400 12px var(--mono)", overflowWrap: "anywhere" }}>Code: {code}</div>}
        </div>
      )}
    </main>
  );
}

/**
 * The five sign-in failures. Rendering the specific reason matters: the default
 * Auth.js page says only "Try again", which can't tell "your address is the wrong
 * domain" (the person's to fix) from "the server's OAuth secret is missing" (ours).
 * Anything unrecognised falls to the last case, with its raw code shown; no code
 * at all ("") gets a generic line and no code.
 */
function signInError(code: string): { title: string; body: React.ReactNode } {
  switch (code) {
    case "AccessDenied":
      return {
        title: "That isn't a @bu.edu account.",
        body: (
          <>
            Try again with your @bu.edu address. A personal Gmail won&rsquo;t work, and
            neither will a BU subdomain address like @alum.bu.edu or @med.bu.edu. If that
            is the only address you have, tell the BU Spark! team.
          </>
        ),
      };
    case "Configuration":
      return {
        title: "Sign-in isn't set up correctly on our side.",
        body: <>This isn&rsquo;t your account. Please report it to the BU Spark! team; nothing you do here will fix it.</>,
      };
    case "OAuthCallback":
      return {
        title: "Google sign-in didn't complete.",
        body: <>Try again. If it keeps failing, the problem is on our side: please report it.</>,
      };
    case "OAuthSignin":
      return {
        title: "Couldn't start Google sign-in.",
        body: <>Something went wrong before reaching Google. Try again, or report it.</>,
      };
    case "":
      return {
        title: "Sign-in didn't complete.",
        body: <>Try again. If it keeps failing, report it to the BU Spark! team.</>,
      };
    default:
      return {
        title: "Sign-in failed.",
        body: <>Try again. If it keeps failing, report it with the code below.</>,
      };
  }
}

// ponytail: page-scoped CSS for the phone breakpoint (inline styles can't carry it).
const CSS = `
.si-main { box-sizing: border-box; width: min(720px, 100%); margin: 0 auto; padding: 72px 96px 80px; }
.si-title { margin: 0 0 10px; font: 600 40px/1.05 var(--display); letter-spacing: -.02em; }
.si-go { height: 48px; padding: 0 20px; font-size: 16px; }
@media (max-width: 600px) {
  .si-main { padding: 36px 20px 44px; }
  .si-title { margin: 8px 0 16px; font-size: 30px; line-height: 1.1; }
  .si-go { width: 100%; }
}
`;
