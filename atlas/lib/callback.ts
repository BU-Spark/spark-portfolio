/**
 * Resolve a post-sign-in destination from an untrusted `callbackUrl`.
 *
 * Same-origin only — otherwise /login becomes an open redirect wearing BU's domain,
 * and Auth.js forwards whatever it is handed.
 *
 * Must accept ABSOLUTE urls, not just paths: Auth.js's middleware redirect writes
 * the full origin (`https://host/admin`), so a relative-only check silently sent
 * every bounced admin to the homepage instead of back to /admin. Pure and
 * origin-injected so it can be unit-tested without a browser.
 */
export function safeCallback(
  raw: string | null | undefined,
  origin: string,
  /** Where to go when there is no usable callbackUrl. */
  fallback = "/"
): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  // Protocol-relative ("//evil.com") and backslash-normalized ("/\evil.com", "\\evil.com")
  // paths inherit the page protocol or normalize off-origin in browsers; reject before parsing.
  if (
    raw.startsWith("/\\") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\") ||
    trimmed.startsWith("\\")
  ) {
    return fallback;
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return fallback;
  try {
    const base = new URL(origin);
    const u = new URL(trimmed, base);
    if (u.origin !== base.origin) return fallback;
    if (u.pathname.startsWith("//")) return fallback;
    return `${u.pathname}${u.search}${u.hash}` || fallback;
  } catch {
    return fallback;
  }
}
