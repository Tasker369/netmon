import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.NETMON_API_TOKEN = 'policy-list-test-token';
process.env.NETMON_ALLOW_PRIVATE_TARGETS = 'false';
process.env.NETMON_HOST_ALLOWLIST = '192.0.2.10';
process.env.NETMON_HOST_DENYLIST = '192.0.2.11';

const { resolveAllowedTarget } = await import('../src/server/target-policy.js');

test('denylist wins over allowlist', async () => {
  await assert.rejects(resolveAllowedTarget('192.0.2.11'), /NETMON_HOST_DENYLIST/);
});

test('allowlist rejects hosts that are not explicitly permitted', async () => {
  await assert.rejects(resolveAllowedTarget('198.51.100.1'), /NETMON_HOST_ALLOWLIST/);
});

test('allowlisted hosts resolve normally', async () => {
  const addresses = await resolveAllowedTarget('192.0.2.10');
  assert.equal(addresses[0]!.address, '192.0.2.10');
});
