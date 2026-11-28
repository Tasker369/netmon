import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { test } from 'node:test';

delete process.env.NETMON_API_TOKEN;
delete process.env.NETMON_API_TOKENS;

const { authEnabled, authenticate } = await import('../src/server/auth.js');

test('no configured tokens keeps the localhost demo open', () => {
  assert.equal(authEnabled(), false);
  assert.deepEqual(authenticate({ headers: {} } as IncomingMessage, null), { role: 'admin', demo: true });
});
