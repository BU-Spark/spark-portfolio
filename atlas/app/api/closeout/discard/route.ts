// Public, SESSION-gated: a PM discards a wrap-up draft from /wrap-up. A plain form
// posts here and always gets a 303 back to /wrap-up. discardCloseout only deletes a
// close-out THIS account started and never submitted, so a token alone is useless.
import { discardCloseout } from "@/lib/db";
import { sessionEmail } from "@/lib/closeout-server";
import { checkRateLimit, clientIp } from "@/lib/ratelimit";

function base(req: Request): string {
  const explicit = process.env.NEXT_PUBLIC_BASE_URL;
  return explicit ? explicit.replace(/\/$/, "") : new URL(req.url).origin;
}

// A top-level form post: an uncaught throw (a DB blip) would show the browser's bare
// "HTTP ERROR 500", so every failure still answers with a 303 back to /wrap-up.
export async function POST(req: Request) {
  try {
    return await discard(req);
  } catch (e) {
    console.error("closeout discard failed:", e);
    return Response.redirect(`${base(req)}/wrap-up?e=down`, 303);
  }
}

async function discard(req: Request) {
  const back = (q = "") => Response.redirect(`${base(req)}/wrap-up${q}`, 303);
  // Same-origin form posts only (closes the CSRF gap for a state-changing POST).
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return back("?e=input");

  const email = await sessionEmail();
  if (!email) return back();
  if (!(await checkRateLimit(`closeout-discard:ip:${clientIp(req)}`))) return back("?e=busy");

  const text = await req.text();
  if (text.length > 500) return back();
  const token = new URLSearchParams(text).get("token") ?? "";
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(token)) return back();
  await discardCloseout(token, email);
  return back();
}
