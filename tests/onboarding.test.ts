import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { createApp, type NetMonApp } from '../src/server/app.js';
import { config } from '../src/server/config.js';
import { loadStarterDevices, onboard } from '../src/server/starter.js';
import { Store } from '../src/server/store.js';
import type { DeviceView } from '../src/server/types.js';

let base = '';
let app: NetMonApp;
let tempDir: string;
let previousDevicesFile: string;

before(async () => {
  previousDevicesFile = config.devicesFile;
  config.devicesFile = '';
  tempDir = mkdtempSync(join(tmpdir(), 'netmon-onboard-'));
  const store = new Store(join(tempDir, 'state.json'), join(tempDir, 'checks.jsonl'));
  app = createApp({ store, webRoot: join(tempDir, 'no-web-assets'), tickMs: 60_000, port: 0 });
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});

after(async () => {
  app.stop();
  await new Promise((resolve) => setTimeout(resolve, 25));
  config.devicesFile = previousDevicesFile;
  rmSync(tempDir, { recursive: true, force: true });
});

async function devices(): Promise<DeviceView[]> {
  const response = await fetch(`${base}/api/devices`);
  assert.equal(response.status, 200);
  return (await response.json()) as DeviceView[];
}

test('onboarding removes demo devices and creates the starter set', async () => {
  assert.equal((await devices()).length, 8);

  const result = await onboard(base, { routerHost: '198.51.100.99' });
  assert.equal(result.removed.length, 8);
  assert.equal(result.skipped.length, 0);
  assert.deepEqual(result.created.sort(), [
    'cloudflare-trace', 'github-status', 'google-204', 'home-router', 'vscode',
  ]);

  const current = await devices();
  assert.equal(current.length, 5);
  const router = current.find((device) => device.name === 'home-router')!;
  assert.equal(router.host, '198.51.100.99');
  assert.equal(router.checkType, 'tcp');
  assert.equal(router.intervalMs, 30_000);

  const google = current.find((device) => device.name === 'google-204')!;
  assert.equal(google.expectedStatus, 204);
  assert.equal(google.checkType, 'https');
  assert.equal(google.intervalMs, 60_000);
});

test('re-running skips existing devices and preserves UI edits', async () => {
  const router = (await devices()).find((device) => device.name === 'home-router')!;
  const patched = await fetch(`${base}/api/devices/${router.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: false, latencyWarnMs: 123 }),
  });
  assert.equal(patched.status, 200);

  const result = await onboard(base, { removeDemo: false });
  assert.deepEqual(result.created, []);
  assert.equal(result.removed.length, 0);
  assert.equal(result.skipped.length, 5);

  const current = await devices();
  assert.equal(current.length, 5);
  const edited = current.find((device) => device.name === 'home-router')!;
  assert.equal(edited.enabled, false);
  assert.equal(edited.latencyWarnMs, 123);
});

test('router host comes from NETMON_ROUTER_HOST or defaults to 192.0.2.1', () => {
  delete process.env.NETMON_ROUTER_HOST;
  assert.equal(loadStarterDevices()[0]!.host, '192.0.2.1');
  process.env.NETMON_ROUTER_HOST = '198.51.100.7';
  try {
    assert.equal(loadStarterDevices()[0]!.host, '198.51.100.7');
  } finally {
    delete process.env.NETMON_ROUTER_HOST;
  }
});

test('onboarding reports API failures', async () => {
  await assert.rejects(onboard('http://127.0.0.1:45999'), /Reading devices failed|fetch failed/);
});
