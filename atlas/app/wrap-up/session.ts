// Who is signed in on the PM side: identity only, never authority (see
// lib/closeout-server.ts sessionEmail). A non-BU account reads as signed out.
import "server-only";
import { auth } from "@/auth";
import { buEmail } from "@/lib/closeout-start";
import { shortName } from "@/lib/wrap-up-pm";

export async function pmSession(): Promise<{ email: string; name: string } | null> {
  const s = await auth();
  const email = buEmail(s?.user?.email);
  return email ? { email, name: shortName(s?.user?.name, email) } : null;
}
