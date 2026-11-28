import assert from 'node:assert/strict';
import { test } from 'node:test';

// Simulate an authenticated deployment: strict target policy by default.
delete process.env.NETMON_ALLOW_PRIVATE_TARGETS;
process.env.NETMON_API_TOKEN = 'policy-test-token';
process.env.NETMON_HOST_ALLOWLIST = '';
process.env.NETMON_HOST_DENYLIST = '';

const { resolveAllowedTarget } = await import('../src/server/target-policy.js');

test('private, loopback, link-local, and documentation-forbidden ranges are blocked', async () => {
  for (const host of ['127.0.0.1', '10.0.0.1', '192.168.1.1', '172.16.0.1', '169.254.169.254', '::1', 'fd00::1']) {
    await assert.rejects(resolveAllowedTarget(host), /blocked address|blocked/, `expected ${host} to be blocked`);
  }
});

test('RFC 5737 documentation hosts remain usable in demo examples', async () => {
  for (const host of ['192.0.2.10', '198.51.100.1', '203.0.113.5']) {
    const addresses = await resolveAllowedTarget(host);
    assert.equal(addresses[0]!.address, host);
  }
});
