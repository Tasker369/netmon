import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyStreak, evaluateAlerts } from '../src/server/alerts.js';
import { deriveStatus } from '../src/server/service.js';
import type { CheckResult, Device, Incident, Streak } from '../src/server/types.js';

function makeDevice(overrides: Partial<Device> = {}): Device {
  return {
    id: 'test-device',
    name: 'test-device',
    host: '192.0.2.1',
    site: 'Lab',
    kind: 'server',
    checkType: 'simulated',
    intervalMs: 5000,
    timeoutMs: 1000,
    latencyWarnMs: 200,
    enabled: true,
    simProfile: 'healthy',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeResult(ok: boolean, latencyMs: number | null = null): CheckResult {
  return {
    deviceId: 'test-device',
    timestamp: new Date().toISOString(),
    ok,
    latencyMs,
    error: ok ? undefined : 'connection refused',
  };
}

function apply(
  device: Device,
  streak: Streak,
  incidents: Incident[],
  result: CheckResult,
): { streak: Streak; incidents: Incident[] } {
  const next = evaluateAlerts(device, result, streak, incidents);
  return { streak: next.streak, incidents: next.incidents };
}

test('down incident opens after two consecutive failures and is deduplicated', () => {
  const device = makeDevice();
  let state = apply(device, emptyStreak(), [], makeResult(false));
  assert.equal(state.incidents.length, 0, 'first failure is below threshold');

  state = apply(device, state.streak, state.incidents, makeResult(false));
  assert.equal(state.incidents.length, 1);
  assert.equal(state.incidents[0]!.type, 'down');
  assert.equal(state.incidents[0]!.severity, 'critical');

  state = apply(device, state.streak, state.incidents, makeResult(false));
  assert.equal(state.incidents.filter((incident) => !incident.resolvedAt).length, 1);
});

test('a successful check resolves an open down incident', () => {
  const device = makeDevice();
  let state = apply(device, emptyStreak(), [], makeResult(false));
  state = apply(device, state.streak, state.incidents, makeResult(false));
  const openedId = state.incidents[0]!.id;

  state = apply(device, state.streak, state.incidents, makeResult(true, 25));
  const resolved = state.incidents.find((incident) => incident.id === openedId)!;
  assert.ok(resolved.resolvedAt);
  assert.equal(state.streak.failures, 0);
});

test('degraded incident needs three slow checks and clears when latency recovers', () => {
  const device = makeDevice({ latencyWarnMs: 100 });
  let state = apply(device, emptyStreak(), [], makeResult(true, 150));
  assert.equal(state.incidents.length, 0);
  state = apply(device, state.streak, state.incidents, makeResult(true, 160));
  assert.equal(state.incidents.length, 0);

  state = apply(device, state.streak, state.incidents, makeResult(true, 170));
  assert.equal(state.incidents.length, 1);
  assert.equal(state.incidents[0]!.type, 'degraded');
  assert.equal(state.incidents[0]!.severity, 'warning');

  state = apply(device, state.streak, state.incidents, makeResult(true, 40));
  assert.ok(state.incidents[0]!.resolvedAt);
});

test('status derivation reflects incidents, fresh checks, and disabled devices', () => {
  const device = makeDevice();
  const healthy = [makeResult(true, 20)];
  assert.equal(deriveStatus(device, healthy, []), 'up');
  assert.equal(deriveStatus(device, [makeResult(false)], [], 1), 'failing');
  assert.equal(deriveStatus(device, [makeResult(false)], [], 2), 'down');
  assert.equal(deriveStatus(device, [], []), 'unknown');
  assert.equal(deriveStatus({ ...device, enabled: false }, healthy, []), 'disabled');
  const openDown: Incident = {
    id: 'incident-1',
    deviceId: device.id,
    deviceName: device.name,
    type: 'down',
    severity: 'critical',
    message: 'unreachable',
    openedAt: new Date().toISOString(),
  };
  assert.equal(deriveStatus(device, healthy, [openDown]), 'down');
});
