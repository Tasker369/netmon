import assert from 'node:assert/strict';
import { test } from 'node:test';
import { probe } from '../src/server/poller.js';
import type { Device } from '../src/server/types.js';

function makeDevice(overrides: Partial<Device> = {}): Device {
  return {
    id: 'probe-test',
    name: 'probe-test',
    host: '127.0.0.1',
    site: 'Lab',
    kind: 'server',
    checkType: 'simulated',
    intervalMs: 5000,
    timeoutMs: 200,
    latencyWarnMs: 1000,
    enabled: true,
    simProfile: 'healthy',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

test('simulated down profile always fails', async () => {
  const result = await probe(makeDevice({ simProfile: 'down' }), 4);
  assert.equal(result.ok, false);
  assert.equal(result.latencyMs, null);
  assert.match(result.error ?? '', /outage/);
});

test('simulated probes are deterministic for the same device and tick', async () => {
  const device = makeDevice({ simProfile: 'flaky' });
  const first = await probe(device, 7);
  const second = await probe(device, 7);
  assert.deepEqual(first, second);
});

test('healthy simulated probe reports a sensible latency', async () => {
  const result = await probe(makeDevice(), 0);
  assert.equal(result.ok, true);
  assert.ok(result.latencyMs !== null && result.latencyMs >= 0 && result.latencyMs <= 1000);
});

test('TCP probe fails cleanly on a closed local port', async () => {
  const result = await probe(makeDevice({ checkType: 'tcp', port: 1, timeoutMs: 300 }), 0);
  assert.equal(result.ok, false);
  assert.ok(result.error);
});
