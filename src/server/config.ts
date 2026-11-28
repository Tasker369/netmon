import { fileURLToPath } from 'node:url';

function positiveEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.round(value) : fallback;
}

function listEnv(name: string): string[] {
  return (process.env[name] ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

const authConfigured = Boolean(process.env.NETMON_API_TOKEN || process.env.NETMON_API_TOKENS);

export const config = {
  port: positiveEnv('PORT', 8787),
  dataFile: process.env.NETMON_DATA_FILE ?? fileURLToPath(new URL('../../data/state.json', import.meta.url)),
  timeseriesFile: process.env.NETMON_TIMESERIES_FILE ?? fileURLToPath(new URL('../../data/checks.jsonl', import.meta.url)),
  webRoot: process.env.NETMON_WEB_ROOT ?? fileURLToPath(new URL('../../dist-web', import.meta.url)),
  pollIntervalMs: positiveEnv('NETMON_POLL_INTERVAL_MS', 5_000),
  failureThreshold: positiveEnv('NETMON_FAILURE_THRESHOLD', 2),
  latencyStrikes: positiveEnv('NETMON_LATENCY_STRIKES', 3),
  maxHistory: positiveEnv('NETMON_MAX_HISTORY', 120),
  maxIncidents: positiveEnv('NETMON_MAX_INCIDENTS', 200),
  maxConcurrency: positiveEnv('NETMON_MAX_CONCURRENCY', 8),
  devicesFile: process.env.NETMON_DEVICES_FILE ?? '',
  seedDemo: process.env.NETMON_SEED_DEMO !== 'false',

  // Authentication: no tokens configured means localhost demo mode.
  apiToken: process.env.NETMON_API_TOKEN ?? '',
  apiTokensJson: process.env.NETMON_API_TOKENS ?? '',

  // SSRF policy. Demo mode permits lab/private targets; authenticated mode is strict
  // unless NETMON_ALLOW_PRIVATE_TARGETS=true is explicitly set.
  allowPrivateTargets: process.env.NETMON_ALLOW_PRIVATE_TARGETS === 'true' || !authConfigured,
  hostAllowlist: listEnv('NETMON_HOST_ALLOWLIST'),
  hostDenylist: listEnv('NETMON_HOST_DENYLIST'),

  // Outbound incident webhook.
  webhookUrl: process.env.NETMON_WEBHOOK_URL ?? '',
  webhookToken: process.env.NETMON_WEBHOOK_TOKEN ?? '',
};

export const STATE_VERSION = 1;
