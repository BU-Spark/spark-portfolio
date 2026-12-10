// Sign-in providers. Google (BU Workspace) always; a dev-only "type any email"
// provider for local verification, so a tester can be an admin, a lead or a PM
// without their Google account.
//
// The dev provider can never exist in a production build. devLoginEnabled reads
// process.env.NODE_ENV literally, which Next inlines as "production" at build
// time, so the whole branch is dead code there — no runtime env var can turn it
// on. Locally it also needs ATLAS_DEV_LOGIN=1, so `next dev` alone stays Google-only.
import Google from "next-auth/providers/google";
import Credentials from "next-auth/providers/credentials";

export const DEV_LOGIN_ID = "dev-login";

export function devLoginEnabled(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  flag: string | undefined = process.env.ATLAS_DEV_LOGIN
): boolean {
  return nodeEnv !== "production" && flag === "1";
}

function devCredentials() {
  return Credentials({
    id: DEV_LOGIN_ID,
    name: "Dev sign-in",
    credentials: { email: { label: "Email", type: "email" } },
    // Re-checked per request, not just at module load.
    authorize(credentials) {
      if (!devLoginEnabled()) return null;
      const email = String(credentials?.email ?? "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
      return { id: email, email, name: email };
    },
  });
}

/** The provider list auth.ts uses. Pass `env` only from tests. */
export function authProviders(env?: { NODE_ENV?: string; ATLAS_DEV_LOGIN?: string }) {
  const dev = env ? devLoginEnabled(env.NODE_ENV, env.ATLAS_DEV_LOGIN) : devLoginEnabled();
  return [
    Google({
      // Force the account chooser so signing in as the wrong Google identity is
      // a deliberate choice, not a silent cookie reuse.
      authorization: { params: { prompt: "select_account" } },
    }),
    ...(dev ? [devCredentials()] : []),
  ];
}
