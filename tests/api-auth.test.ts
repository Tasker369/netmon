import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NetMonApp } from '../src/server/app.js';
import type { DeviceView, Summary } from '../src/server/types.js';

process.env.NETMON_API_TOKENS = JSON.stringify([
  { token: 'api-viewer-token', role: 'viewer' },
  { token: 'api-operator-token', role: 'operator' },
]);
process.env.NETMON_WEBHOOK_URL = '';

const [{ createApp }, { Store }] = await Promise.all([
  import('../src/server/app.js'),
  import('../src/server/store.js'),
]);

let base = '';
let app: NetMonApp;
let tempDir: string;

async function call<T>(path: string, token?: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as T) : (undefined as T) };
}

before(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'netmon-api-auth-'));
  const store = new Store(join(tempDir, 'state.json'), join(tempDir, 'checks.jsonl'));
  app = createApp({ store, webRoot: join(tempDir, 'no-web-assets'), tickMs: 60_000, port: 0 });
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});

after(async () => {
  app.stop();
  await new Promise((resolve) => setTimeout(resolve, 25));
  rmSync(tempDir, { recursive: true, force: true });
});

test('auth discovery and liveness remain public', async () => {
  const status = await call<{ enabled: boolean }>('/api/auth');
  assert.deepEqual(status.body, { enabled: true });
  const health = await call<{ ok: boolean }>('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.ok, true);
});

test('protected reads require a valid bearer token', async () => {
  const missing = await call<{ error: string }>('/api/summary');
  assert.equal(missing.status, 401);
  const invalid = await call<{ error: string }>('/api/summary', 'wrong-token');
  assert.equal(invalid.status, 401);
  const viewer = await call<Summary>('/api/summary', 'api-viewer-token');
  assert.equal(viewer.status, 200);
  assert.equal(viewer.body.total, 8);
});

test('viewers cannot write and operators can only run checks and acknowledge', async () => {
  const viewerWrite = await call<{ error: string }>('/api/devices', 'api-viewer-token', {
    method: 'POST',
    body: JSON.stringify({ name: 'forbidden', host: '192.0.2.50' }),
  });
  assert.equal(viewerWrite.status, 403);

  const operatorWrite = await call<{ error: string }>('/api/devices', 'api-operator-token', {
    method: 'POST',
    body: JSON.stringify({ name: 'forbidden', host: '192.0.2.50' }),
  });
  assert.equal(operatorWrite.status, 403);

  const devices = await call<DeviceView[]>('/api/devices', 'api-viewer-token');
  const device = devices.body[0]!;
  const check = await call<DeviceView>(`/api/devices/${device.id}/check`, 'api-operator-token', { method: 'POST' });
  assert.equal(check.status, 200);
});

test('a bearer token can also be supplied as a query parameter for SSE clients', async () => {
  const response = await fetch(`${base}/api/devices?token=${encodeURIComponent('api-viewer-token')}`);
  assert.equal(response.status, 200);
});
