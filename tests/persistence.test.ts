import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { config } from '../src/server/config.js';
import { seedDevices } from '../src/server/seed.js';
import { Store } from '../src/server/store.js';
import type { CheckResult } from '../src/server/types.js';

function withTempDir(run: (dir: string, file: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'netmon-persist-'));
  try {
    run(dir, join(dir, 'state.json'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function failedCheck(deviceId: string): CheckResult {
  return {
    deviceId,
    timestamp: new Date().toISOString(),
    ok: false,
    latencyMs: null,
    error: 'test failure',
  };
}

test('new state is seeded with a version and written atomically', () => {
  withTempDir((dir, file) => {
    const store = new Store(file, join(dir, 'checks.jsonl'));
    const snapshot = store.exportState();
    assert.equal(snapshot.version, 1);
    assert.equal(snapshot.devices.length, 8);
  });
});

test('debounced write produces valid JSON and leaves no temp file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'netmon-persist-'));
  const file = join(dir, 'state.json');
  try {
    const store = new Store(file, join(dir, 'checks.jsonl'));
    store.addDevice({ name: 'persist-test', host: '192.0.2.9' });
    await new Promise((resolve) => setTimeout(resolve, 450));
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { version: number; devices: unknown[] };
    assert.equal(parsed.version, 1);
    assert.equal(parsed.devices.length, 9);
    assert.equal(existsSync(`${file}.tmp`), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('corrupt state is quarantined instead of being silently discarded', () => {
  withTempDir((dir, file) => {
    writeFileSync(file, '{ this is not json', 'utf8');
    const store = new Store(file, join(dir, 'checks.jsonl'));
    const quarantined = readdirSync(dir).filter((name) => name.startsWith('state.corrupt-'));
    assert.equal(quarantined.length, 1);
    assert.match(readFileSync(join(dir, quarantined[0]!), 'utf8'), /not json/);
    assert.equal(store.devices.length, 8);
    assert.equal(store.exportState().version, 1);
  });
});

test('legacy state without a version is migrated while keeping devices', () => {
  withTempDir((dir, file) => {
    const legacy = { devices: [seedDevices()[0]], incidents: [], history: {}, streaks: {}, lastPollAt: null };
    writeFileSync(file, JSON.stringify(legacy), 'utf8');
    const store = new Store(file, join(dir, 'checks.jsonl'));
    assert.equal(store.exportState().version, 1);
    assert.equal(store.devices.length, 1);
    assert.equal(store.devices[0]!.name, 'core-sw-01');
  });
});

test('deleting a device purges its incidents', () => {
  withTempDir((dir, file) => {
    const store = new Store(file, join(dir, 'checks.jsonl'));
    const device = store.devices[0]!;
    store.recordCheck(device, failedCheck(device.id));
    store.recordCheck(device, failedCheck(device.id));
    assert.equal(store.incidents.length, 1);
    store.removeDevice(device.id);
    assert.equal(store.incidents.length, 0);
    assert.equal(store.historyFor(device.id).length, 0);
  });
});

test('export returns a detached snapshot', () => {
  withTempDir((dir, file) => {
    const store = new Store(file, join(dir, 'checks.jsonl'));
    const snapshot = store.exportState();
    snapshot.devices.length = 0;
    assert.equal(store.devices.length, 8);
  });
});

test('seed demo devices can be disabled for a real deployment', () => {
  const previousSeedDemo = config.seedDemo;
  try {
    config.seedDemo = false;
    withTempDir((dir, file) => {
      const store = new Store(file, join(dir, 'checks.jsonl'));
      assert.equal(store.devices.length, 0);
      assert.equal(store.exportState().version, 1);
    });
  } finally {
    config.seedDemo = previousSeedDemo;
  }
});

test('inventory file creates missing devices but never overwrites existing edits', async () => {
  const previousFile = config.devicesFile;
  const previousSeedDemo = config.seedDemo;
  try {
    config.seedDemo = false;
    const dir = mkdtempSync(join(tmpdir(), 'netmon-inventory-'));
    const stateFile = join(dir, 'state.json');
    const inventoryFile = join(dir, 'devices.json');
    try {
      writeFileSync(inventoryFile, JSON.stringify([
        {
          name: 'real-api', host: 'api.internal', checkType: 'https', port: 8443,
          path: '/healthz', expectedStatus: 200, latencyWarnMs: 250,
        },
        { name: 'broken-entry' },
      ]), 'utf8');
      config.devicesFile = inventoryFile;

      const store = new Store(stateFile, join(dir, 'checks.jsonl'));
      assert.equal(store.devices.length, 1);
      const imported = store.devices[0]!;
      assert.equal(imported.name, 'real-api');
      assert.equal(imported.checkType, 'https');
      assert.equal(imported.port, 8443);
      assert.equal(imported.expectedStatus, 200);

      // Simulate a UI edit, then wait for the debounced write to land.
      store.updateDevice(imported.id, { enabled: false, latencyWarnMs: 999 });
      await new Promise((resolve) => setTimeout(resolve, 400));

      // Change the inventory declaration and add another device.
      writeFileSync(inventoryFile, JSON.stringify([
        {
          name: 'real-api', host: 'api.internal', checkType: 'https',
          port: 9443, latencyWarnMs: 100,
        },
        { name: 'edge-switch', host: '192.0.2.2', checkType: 'tcp', port: 22 },
      ]), 'utf8');

      const reloaded = new Store(stateFile, join(dir, 'checks.jsonl'));
      assert.equal(reloaded.devices.length, 2);
      const api = reloaded.devices.find((device) => device.name === 'real-api')!;
      assert.equal(api.enabled, false);
      assert.equal(api.latencyWarnMs, 999);
      assert.equal(api.port, 8443);
      assert.ok(reloaded.devices.some((device) => device.name === 'edge-switch'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    config.devicesFile = previousFile;
    config.seedDemo = previousSeedDemo;
  }
});
