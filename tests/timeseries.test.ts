import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { appendCheck, purgeChecks, readChecks } from '../src/server/timeseries.js';
import type { CheckResult } from '../src/server/types.js';

function check(deviceId: string, ok: boolean, timestamp: string): CheckResult {
  return { deviceId, timestamp, ok, latencyMs: ok ? 12 : null };
}

test('checks are appended as JSON lines and read back newest-first', () => {
  const dir = mkdtempSync(join(tmpdir(), 'netmon-timeseries-'));
  const file = join(dir, 'checks.jsonl');
  try {
    appendCheck(check('device-a', true, '2026-01-01T00:00:00.000Z'), file);
    appendCheck(check('device-b', true, '2026-01-01T00:00:01.000Z'), file);
    appendCheck(check('device-a', false, '2026-01-01T00:00:02.000Z'), file);

    const lines = readFileSync(file, 'utf8').trim().split('\n');
    assert.equal(lines.length, 3);

    const all = readChecks({}, file);
    assert.deepEqual(all.map((entry) => entry.timestamp), [
      '2026-01-01T00:00:00.000Z',
      '2026-01-01T00:00:01.000Z',
      '2026-01-01T00:00:02.000Z',
    ]);

    const filtered = readChecks({ deviceId: 'device-a', limit: 1 }, file);
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0]!.timestamp, '2026-01-01T00:00:02.000Z');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('purge removes only the deleted device and corrupt lines are skipped', () => {
  const dir = mkdtempSync(join(tmpdir(), 'netmon-timeseries-purge-'));
  const file = join(dir, 'checks.jsonl');
  try {
    appendCheck(check('device-a', true, '2026-01-01T00:00:00.000Z'), file);
    appendCheck(check('device-b', true, '2026-01-01T00:00:01.000Z'), file);
    writeFileSync(file, `${readFileSync(file, 'utf8')}{ invalid json\n`, 'utf8');

    purgeChecks('device-a', file);
    const remaining = readChecks({}, file);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0]!.deviceId, 'device-b');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
