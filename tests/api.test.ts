import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { createApp, type NetMonApp } from '../src/server/app.js';
import { Store } from '../src/server/store.js';
import type { CheckResult, DeviceView, Incident, Summary } from '../src/server/types.js';

let base = '';
let app: NetMonApp;
let store: Store;
let tempDir: string;

interface ApiResponse<T> {
  status: number;
  body: T;
}

async function api<T>(path: string, init?: RequestInit): Promise<ApiResponse<T>> {
  const response = await fetch(`${base}${path}`, init);
  const text = await response.text();
  return {
    status: response.status,
    body: text ? (JSON.parse(text) as T) : (undefined as T),
  };
}

function jsonInit(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

function failedCheck(deviceId: string): CheckResult {
  return {
    deviceId,
    timestamp: new Date().toISOString(),
    ok: false,
    latencyMs: null,
    error: 'api test failure',
  };
}

before(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'netmon-api-'));
  store = new Store(join(tempDir, 'state.json'), join(tempDir, 'checks.jsonl'));
  app = createApp({
    store,
    webRoot: join(tempDir, 'no-web-assets'),
    tickMs: 60_000,
    port: 0,
  });
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});

after(async () => {
  app.stop();
  await new Promise((resolve) => setTimeout(resolve, 25));
  rmSync(tempDir, { recursive: true, force: true });
});

test('summary is seeded and exposes the failing status', async () => {
  const { status, body } = await api<Summary>('/api/summary');
  assert.equal(status, 200);
  assert.equal(body.total, 8);
  assert.equal(typeof body.failing, 'number');
});

test('API responses include hardening headers and no-store caching', async () => {
  const response = await fetch(`${base}/api/health`);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.match(response.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('invalid device payloads are rejected', async () => {
  const missing = await api<{ error: string }>('/api/devices', jsonInit('POST', { name: 'incomplete' }));
  assert.equal(missing.status, 400);
  assert.match(missing.body.error, /name and host/);

  const badKind = await api<{ error: string }>('/api/devices', jsonInit('POST', {
    name: 'bad-kind', host: '192.0.2.2', kind: 'toaster',
  }));
  assert.equal(badKind.status, 400);
  assert.match(badKind.body.error, /kind must be one of/);

  const badInterval = await api<{ error: string }>('/api/devices', jsonInit('POST', {
    name: 'bad-interval', host: '192.0.2.3', port: 8080, intervalMs: -1,
  }));
  assert.equal(badInterval.status, 400);
  assert.match(badInterval.body.error, /intervalMs must be a positive number/);

  const badPort = await api<{ error: string }>('/api/devices', jsonInit('POST', {
    name: 'bad-port', host: '192.0.2.4', port: 99_999,
  }));
  assert.equal(badPort.status, 400);
  assert.match(badPort.body.error, /port must be between/);
});

test('device CRUD and partial PATCH validation work', async () => {
  const created = await api<DeviceView>('/api/devices', jsonInit('POST', {
    name: 'api-test-device',
    host: '203.0.113.1',
    checkType: 'simulated',
    simProfile: 'healthy',
  }));
  assert.equal(created.status, 201);
  assert.equal(created.body.status, 'unknown');
  assert.equal(created.body.failureCount, 0);
  const id = created.body.id;

  const patched = await api<DeviceView>(`/api/devices/${id}`, jsonInit('PATCH', { enabled: false }));
  assert.equal(patched.status, 200);
  assert.equal(patched.body.enabled, false);
  assert.equal(patched.body.status, 'disabled');

  const badPatch = await api<{ error: string }>(`/api/devices/${id}`, jsonInit('PATCH', { kind: 'invalid' }));
  assert.equal(badPatch.status, 400);

  const missingPatch = await api<{ error: string }>('/api/devices/does-not-exist', jsonInit('PATCH', { enabled: true }));
  assert.equal(missingPatch.status, 404);
});

test('HTTPS device options are accepted through the API', async () => {
  const created = await api<DeviceView>('/api/devices', jsonInit('POST', {
    name: 'api-https',
    host: 'secure.internal',
    checkType: 'https',
    port: 8443,
    path: '/healthz',
    headers: { 'X-Token': '${NETMON_TOKEN}' },
    expectedStatus: 200,
    expectedBodyContains: 'ok',
    tlsVerify: false,
  }));
  assert.equal(created.status, 201);
  assert.equal(created.body.checkType, 'https');
  assert.equal(created.body.port, 8443);
  assert.equal(created.body.tlsVerify, false);
  assert.equal(created.body.headers?.['X-Token'], '${NETMON_TOKEN}');
  await api(`/api/devices/${created.body.id}`, { method: 'DELETE' });
});

test('forced check skips disabled devices and works once enabled', async () => {
  const devices = await api<DeviceView[]>('/api/devices');
  const device = devices.body.find((candidate) => candidate.name === 'api-test-device')!;

  const disabledCheck = await api<DeviceView>(`/api/devices/${device.id}/check`, { method: 'POST' });
  assert.equal(disabledCheck.body.history.length, 0);
  assert.equal(disabledCheck.body.status, 'disabled');

  await api(`/api/devices/${device.id}`, jsonInit('PATCH', { enabled: true }));
  const enabledCheck = await api<DeviceView>(`/api/devices/${device.id}/check`, { method: 'POST' });
  assert.equal(enabledCheck.status, 200);
  assert.equal(enabledCheck.body.history.length, 1);
  assert.equal(enabledCheck.body.lastCheck?.ok, true);
});

test('check log exposes recent results and supports device filtering', async () => {
  const devices = await api<DeviceView[]>('/api/devices');
  const device = devices.body.find((candidate) => candidate.name === 'api-test-device')!;
  const { status, body } = await api<CheckResult[]>(`/api/checks?deviceId=${device.id}&limit=5`);
  assert.equal(status, 200);
  assert.ok(body.length >= 1);
  assert.ok(body.every((entry) => entry.deviceId === device.id));
});

test('incidents can be acknowledged and are purged with their device', async () => {
  const devices = await api<DeviceView[]>('/api/devices');
  const device = devices.body.find((candidate) => candidate.name === 'api-test-device')!;

  store.recordCheck(device, failedCheck(device.id));
  store.recordCheck(device, failedCheck(device.id));

  const incidents = await api<Incident[]>('/api/incidents');
  const incident = incidents.body.find((candidate) => candidate.deviceId === device.id)!;
  assert.equal(incident.type, 'down');
  assert.equal(incident.resolvedAt, undefined);

  const acked = await api<Incident>(`/api/incidents/${incident.id}/ack`, { method: 'POST' });
  assert.equal(acked.status, 200);
  assert.ok(acked.body.acknowledgedAt);

  const unknownAck = await api<{ error: string }>('/api/incidents/nope/ack', { method: 'POST' });
  assert.equal(unknownAck.status, 404);

  const deleted = await api(`/api/devices/${device.id}`, { method: 'DELETE' });
  assert.equal(deleted.status, 204);
  const after = await api<Incident[]>('/api/incidents');
  assert.equal(after.body.some((candidate) => candidate.deviceId === device.id), false);
});

test('export endpoint returns a versioned state snapshot', async () => {
  const { status, body } = await api<{ version: number; devices: unknown[] }>('/api/export');
  assert.equal(status, 200);
  assert.equal(body.version, 1);
  assert.equal(body.devices.length, 8);
});

test('SSE stream sends an initial connected event', async () => {
  const response = await fetch(`${base}/api/stream`, { signal: AbortSignal.timeout(2_000) });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/);
  const reader = response.body!.getReader();
  const { value } = await reader.read();
  assert.match(new TextDecoder().decode(value), /event: connected/);
  await reader.cancel();
});

test('static assets return a helpful error when not built', async () => {
  const { status, body } = await api<{ error: string }>('/');
  assert.equal(status, 404);
  assert.match(body.error, /Web assets not built/);
});

test('Vite proxy matches only /api/ routes, never /api.ts', async () => {
  const viteConfig = (await import('../vite.config.js')).default as {
    server?: { proxy?: Record<string, unknown> };
  };
  const proxy = viteConfig.server?.proxy ?? {};
  assert.ok(proxy['^/api/'], 'expected a regex proxy rule for API routes');
  assert.equal(proxy['/api'], undefined, 'a bare /api prefix would swallow /api.ts');
});
