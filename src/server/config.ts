import { fileURLToPath } from 'node:url';

function positiveEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.round(value) : fallback;
}

export const config = {
  port: positiveEnv('PORT', 8787),
  dataFile: process.env.NETMON_DATA_FILE ?? fileURLToPath(new URL('../../data/state.json', import.meta.url)),
  webRoot: fileURLToPath(new URL('../../dist-web', import.meta.url)),
  pollIntervalMs: positiveEnv('NETMON_POLL_INTERVAL_MS', 5_000),
  failureThreshold: positiveEnv('NETMON_FAILURE_THRESHOLD', 2),
  latencyStrikes: positiveEnv('NETMON_LATENCY_STRIKES', 3),
  maxHistory: positiveEnv('NETMON_MAX_HISTORY', 120),
  maxIncidents: positiveEnv('NETMON_MAX_INCIDENTS', 200),
  maxConcurrency: positiveEnv('NETMON_MAX_CONCURRENCY', 8),
  devicesFile: process.env.NETMON_DEVICES_FILE ?? '',
  seedDemo: process.env.NETMON_SEED_DEMO !== 'false',
};

export const STATE_VERSION = 1;
