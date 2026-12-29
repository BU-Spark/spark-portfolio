/**
 * Withdrawal authorization & token binding tests.
 *
 *   node --experimental-strip-types src/lib/withdraw-auth.test.ts
 */
import assert from 'node:assert/strict';
import {
  authorizeWithdraw,
  signWithdrawToken,
  verifyWithdrawToken,
} from './withdraw-auth.ts';

let failed = 0;
async function check(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    console.log(`  ok   ${name}`);
  } catch (e) {
    console.error(`  FAIL ${name}\n       ${(e as Error).message.split('\n')[0]}`);
    failed++;
  }
}

const SECRET = 'test-secret-key-12345';
const locals = { runtime: { env: { ADMIN_KEY: SECRET } } };

await check('rejects unauthenticated withdrawal requests with 401', async () => {
  const req = new Request('https://bounties.buspark.io/api/withdraw', { method: 'POST' });
  const res = await authorizeWithdraw({
    request: req,
    locals,
    email: 'student@bu.edu',
    bountySlug: 'plate-gallery',
  });
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.response.status, 401);
});

await check('returns 503 when server secret is unconfigured', async () => {
  const req = new Request('https://bounties.buspark.io/api/withdraw', { method: 'POST' });
  const res = await authorizeWithdraw({
    request: req,
    locals: { runtime: { env: {} } },
    email: 'student@bu.edu',
    bountySlug: 'plate-gallery',
  });
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.response.status, 503);
});

await check('accepts admin Bearer token', async () => {
  const req = new Request('https://bounties.buspark.io/api/withdraw', {
    method: 'POST',
    headers: { Authorization: `Bearer ${SECRET}` },
  });
  const res = await authorizeWithdraw({
    request: req,
    locals,
    email: 'student@bu.edu',
    bountySlug: 'plate-gallery',
  });
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.mode, 'admin');
});

await check('accepts same-origin cookie admin, rejects cross-origin cookie CSRF', async () => {
  const sameOriginReq = new Request('https://bounties.buspark.io/api/withdraw', {
    method: 'POST',
    headers: { Origin: 'https://bounties.buspark.io' },
  });
  const ok = await authorizeWithdraw({
    request: sameOriginReq,
    locals,
    cookieValue: SECRET,
    email: 'student@bu.edu',
    bountySlug: 'plate-gallery',
  });
  assert.equal(ok.ok, true);

  const crossOriginReq = new Request('https://bounties.buspark.io/api/withdraw', {
    method: 'POST',
    headers: { Origin: 'https://evil.example' },
  });
  const denied = await authorizeWithdraw({
    request: crossOriginReq,
    locals,
    cookieValue: SECRET,
    email: 'student@bu.edu',
    bountySlug: 'plate-gallery',
  });
  assert.equal(denied.ok, false);
  if (!denied.ok) assert.equal(denied.response.status, 403);
});

await check('signed token authorizes matching (email, bountySlug) case-insensitively', async () => {
  const token = await signWithdrawToken({
    email: 'Student@BU.EDU',
    bountySlug: 'plate-gallery',
    secret: SECRET,
    expSec: 2_000_000_000,
  });
  assert.equal(
    await verifyWithdrawToken({
      token,
      email: 'student@bu.edu',
      bountySlug: 'plate-gallery',
      secret: SECRET,
      nowSec: 1_900_000_000,
    }),
    true
  );

  const req = new Request('https://bounties.buspark.io/api/withdraw', { method: 'POST' });
  const auth = await authorizeWithdraw({
    request: req,
    locals,
    email: 'student@bu.edu',
    bountySlug: 'plate-gallery',
    token,
    nowSec: 1_900_000_000,
  });
  assert.equal(auth.ok, true);
  if (auth.ok) assert.equal(auth.mode, 'token');
});

await check('signed token rejects different email, different slug, or expired token', async () => {
  const token = await signWithdrawToken({
    email: 'alice@bu.edu',
    bountySlug: 'plate-gallery',
    secret: SECRET,
    expSec: 1_900_000_100,
  });

  assert.equal(
    await verifyWithdrawToken({
      token,
      email: 'bob@bu.edu',
      bountySlug: 'plate-gallery',
      secret: SECRET,
      nowSec: 1_900_000_000,
    }),
    false
  );
  assert.equal(
    await verifyWithdrawToken({
      token,
      email: 'alice@bu.edu',
      bountySlug: 'other-bounty',
      secret: SECRET,
      nowSec: 1_900_000_000,
    }),
    false
  );
  assert.equal(
    await verifyWithdrawToken({
      token,
      email: 'alice@bu.edu',
      bountySlug: 'plate-gallery',
      secret: SECRET,
      nowSec: 1_900_000_200,
    }),
    false
  );
});

console.log(failed === 0 ? '\nall passed' : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
