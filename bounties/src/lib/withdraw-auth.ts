/**
 * Authorization for bounty withdrawal (`POST /api/withdraw`).
 *
 * Withdrawal deletes another person's `bounty_interest` row and clears their
 * Mailchimp tags, and previously returned `removed` (0 vs 1), creating both an
 * arbitrary-withdrawal flaw and an email-enumeration oracle.
 *
 * Two authorized caller paths:
 *   1. An authenticated admin (`Authorization: Bearer <ADMIN_KEY>` or the
 *      `spark-admin` cookie, with same-origin check on cookie requests).
 *   2. A signed HMAC-SHA256 withdrawal token bound to `(bountySlug, email)`
 *      with an expiration timestamp (`<expSec>.<hexHmac>`).
 */
import { requireAdmin } from './admin.ts';

const DEFAULT_TTL_SEC = 30 * 24 * 60 * 60;
const TOKEN_RE = /^(\d{1,12})\.([0-9a-f]{64})$/i;

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return toHex(mac);
}

function tokenPayload(bountySlug: string, email: string, expSec: string): string {
  return `withdraw:v1:${bountySlug}:${email.trim().toLowerCase()}:${expSec}`;
}

export function resolveWithdrawSecret(locals: unknown): string | undefined {
  const runtime = (locals as { runtime?: { env?: Record<string, string> } })?.runtime?.env;
  const viteEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
  const procEnv = typeof process !== 'undefined' ? process.env : undefined;
  return (
    runtime?.WITHDRAW_SECRET ??
    viteEnv?.WITHDRAW_SECRET ??
    procEnv?.WITHDRAW_SECRET ??
    runtime?.ADMIN_KEY ??
    viteEnv?.ADMIN_KEY ??
    procEnv?.ADMIN_KEY
  );
}

export async function signWithdrawToken(opts: {
  email: string;
  bountySlug: string;
  secret: string;
  expSec?: number;
}): Promise<string> {
  const exp = String(opts.expSec ?? Math.floor(Date.now() / 1000) + DEFAULT_TTL_SEC);
  const mac = await hmacHex(opts.secret, tokenPayload(opts.bountySlug, opts.email, exp));
  return `${exp}.${mac}`;
}

export async function verifyWithdrawToken(opts: {
  token: string;
  email: string;
  bountySlug: string;
  secret: string;
  nowSec?: number;
}): Promise<boolean> {
  const m = TOKEN_RE.exec(opts.token.trim());
  if (!m) return false;
  const expStr = m[1];
  const providedHex = m[2].toLowerCase();
  const exp = Number(expStr);
  const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(exp) || exp < now) return false;

  const expectedHex = await hmacHex(
    opts.secret,
    tokenPayload(opts.bountySlug, opts.email, expStr)
  );
  return timingSafeEqual(providedHex, expectedHex);
}

export type WithdrawAuthResult =
  | { ok: true; mode: 'admin' | 'token' }
  | { ok: false; response: Response };

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function authorizeWithdraw(opts: {
  request: Request;
  locals: unknown;
  cookieValue?: string;
  email: string;
  bountySlug: string;
  token?: string;
  nowSec?: number;
}): Promise<WithdrawAuthResult> {
  const hasBearerToken = /^Bearer\s+\S+/i.test((opts.request.headers.get('authorization') ?? '').trim());
  const adminDenied = requireAdmin(opts.request, opts.locals, opts.cookieValue);
  if (!adminDenied) {
    // Cookie-authenticated admin calls must pass same-origin check if Origin is sent.
    if (!hasBearerToken && opts.cookieValue) {
      const origin = opts.request.headers.get('origin');
      if (origin) {
        try {
          if (new URL(origin).origin !== new URL(opts.request.url).origin) {
            return { ok: false, response: json({ error: 'Forbidden' }, 403) };
          }
        } catch {
          return { ok: false, response: json({ error: 'Forbidden' }, 403) };
        }
      }
    }
    return { ok: true, mode: 'admin' };
  }

  const secret = resolveWithdrawSecret(opts.locals);
  if (!secret && adminDenied.status === 503) {
    return { ok: false, response: adminDenied };
  }

  if (opts.token && secret) {
    const valid = await verifyWithdrawToken({
      token: opts.token,
      email: opts.email,
      bountySlug: opts.bountySlug,
      secret,
      nowSec: opts.nowSec,
    });
    if (valid) return { ok: true, mode: 'token' };
  }

  return { ok: false, response: json({ error: 'Unauthorized' }, 401) };
}
