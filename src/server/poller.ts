import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { connect as netConnect } from 'node:net';
import { performance } from 'node:perf_hooks';
import { config } from './config.js';
import type { Store } from './store.js';
import { pinnedLookup, resolveAllowedTarget } from './target-policy.js';
import type { Device } from './types.js';
import { hashString, mapLimit, mulberry32, nowIso } from './util.js';

export interface ProbeResult {
  ok: boolean;
  latencyMs: number | null;
  statusCode?: number;
  error?: string;
}

const MAX_RESPONSE_BYTES = 1_000_000;
const MAX_REDIRECTS = 5;

/** Simulated probes make the prototype demonstrate real-looking health behaviour without live hosts. */
function simulatedProbe(device: Device, tick: number): ProbeResult {
  const random = mulberry32(hashString(device.id) ^ Math.imul(tick + 1, 0x9e3779b1));
  const value = random();
  const warn = device.latencyWarnMs;
  const profile = device.simProfile ?? 'healthy';

  if (profile === 'down' || (profile === 'flaky' && value < 0.16)) {
    return { ok: false, latencyMs: null, error: profile === 'down' ? 'Simulated outage' : 'Simulated packet loss' };
  }
  if (profile === 'flaky' && value < 0.34) {
    return { ok: true, latencyMs: Math.round(warn * (1.2 + random() * 0.8)) };
  }
  if (profile === 'healthy' && value < 0.03) {
    return { ok: true, latencyMs: Math.round(warn * (1.1 + random() * 0.4)) };
  }
  return { ok: true, latencyMs: Math.round(12 + random() * 55) };
}

async function tcpProbe(device: Device): Promise<ProbeResult> {
  const started = performance.now();
  const port = device.port ?? 443;

  try {
    const addresses = await resolveAllowedTarget(device.host);
    return await new Promise<ProbeResult>((resolve) => {
      const socket = netConnect({ host: device.host, port, lookup: pinnedLookup(addresses) });
      let settled = false;

      const finish = (result: ProbeResult): void => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(result);
      };

      socket.setTimeout(device.timeoutMs);
      socket.once('connect', () => finish({ ok: true, latencyMs: Math.round(performance.now() - started) }));
      socket.once('timeout', () => finish({ ok: false, latencyMs: null, error: `TCP connect to ${device.host}:${port} timed out` }));
      socket.once('error', (error: NodeJS.ErrnoException) =>
        finish({ ok: false, latencyMs: null, error: error.message || 'TCP connect failed' }),
      );
    });
  } catch (error) {
    return {
      ok: false,
      latencyMs: null,
      error: error instanceof Error ? error.message : `TCP probe to ${device.host} failed`,
    };
  }
}

/** Header values may reference environment variables, e.g. "${HEALTHCHECK_TOKEN}". */
function resolveHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  const resolved: Record<string, string> = { 'User-Agent': 'NetMon-HealthCheck/0.1' };
  for (const [key, value] of Object.entries(headers ?? {})) {
    resolved[key] = value.replace(/\$\{([A-Z0-9_]+)\}/gi, (_match, name: string) => {
      const fromEnv = process.env[name];
      if (fromEnv === undefined) {
        throw new Error(`Missing environment variable ${name} required by header ${key}`);
      }
      return fromEnv;
    });
  }
  return resolved;
}

interface HttpReply {
  statusCode: number;
  headers: IncomingHttpHeaders;
  body: string;
}

async function requestOnce(url: URL, device: Device, headers: Record<string, string>): Promise<HttpReply> {
  // Validate each hop before opening a socket, including redirect targets.
  const addresses = await resolveAllowedTarget(url.hostname);
  const options = {
    method: 'GET',
    headers,
    timeout: device.timeoutMs,
    lookup: pinnedLookup(addresses),
  };

  return new Promise((resolve, reject) => {
    const onResponse = (res: IncomingMessage): void => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size <= MAX_RESPONSE_BYTES) chunks.push(chunk);
      });
      res.on('end', () => resolve({
        statusCode: res.statusCode ?? 0,
        headers: res.headers,
        // Body is only used for the optional substring assertion.
        body: Buffer.concat(chunks).toString('utf8'),
      }));
      res.on('error', reject);
    };

    const req = url.protocol === 'https:'
      ? httpsRequest(url, { ...options, rejectUnauthorized: device.tlsVerify ?? true }, onResponse)
      : httpRequest(url, options, onResponse);
    req.once('timeout', () => req.destroy(new Error(`Request to ${url.host} timed out after ${device.timeoutMs}ms`)));
    req.once('error', reject);
    req.end();
  });
}

function redirectTarget(headers: IncomingHttpHeaders): string | undefined {
  const location = headers.location;
  return Array.isArray(location) ? location[0] : location;
}

async function httpProbe(device: Device): Promise<ProbeResult> {
  const started = performance.now();
  const scheme = device.checkType === 'https' ? 'https' : 'http';
  const port = device.port ?? (scheme === 'https' ? 443 : 80);
  const path = device.path?.startsWith('/') ? device.path : `/${device.path ?? ''}`;
  let url = new URL(`${scheme}://${device.host}:${port}${path}`);

  try {
    let headers = resolveHeaders(device.headers);
    let reply = await requestOnce(url, device, headers);
    let redirects = 0;
    let location = redirectTarget(reply.headers);

    while (reply.statusCode >= 300 && reply.statusCode < 400 && location && redirects < MAX_REDIRECTS) {
      const next = new URL(location, url);
      if (next.protocol !== 'http:' && next.protocol !== 'https:') {
        return {
          ok: false,
          latencyMs: Math.round(performance.now() - started),
          statusCode: reply.statusCode,
          error: `Unsupported redirect protocol: ${next.protocol}`,
        };
      }
      if (next.origin !== url.origin) {
        // Never forward credentials to a different origin after a redirect.
        headers = Object.fromEntries(
          Object.entries(headers).filter(([key]) =>
            !['authorization', 'cookie', 'proxy-authorization'].includes(key.toLowerCase()),
          ),
        );
      }
      url = next;
      redirects += 1;
      reply = await requestOnce(url, device, headers);
      location = redirectTarget(reply.headers);
    }

    const latencyMs = Math.round(performance.now() - started);
    if (redirects === MAX_REDIRECTS && location) {
      return { ok: false, latencyMs, statusCode: reply.statusCode, error: `Too many redirects from ${url}` };
    }

    const statusOk = device.expectedStatus !== undefined
      ? reply.statusCode === device.expectedStatus
      : reply.statusCode >= 200 && reply.statusCode < 400;
    const bodyOk = !device.expectedBodyContains || reply.body.includes(device.expectedBodyContains);

    let error: string | undefined;
    if (!statusOk) {
      error = device.expectedStatus !== undefined
        ? `HTTP ${reply.statusCode} from ${url}; expected ${device.expectedStatus}`
        : `HTTP ${reply.statusCode} from ${url}`;
    } else if (!bodyOk) {
      error = `Response body does not contain "${device.expectedBodyContains}"`;
    }

    return { ok: statusOk && bodyOk, latencyMs, statusCode: reply.statusCode, error };
  } catch (error) {
    return {
      ok: false,
      latencyMs: null,
      error: error instanceof Error ? error.message : `HTTP probe to ${url} failed`,
    };
  }
}

export async function probe(device: Device, simTick = 0): Promise<ProbeResult> {
  switch (device.checkType) {
    case 'tcp':
      return tcpProbe(device);
    case 'http':
    case 'https':
      return httpProbe(device);
    case 'simulated':
      return simulatedProbe(device, simTick);
  }
}

export class Poller {
  private timer: NodeJS.Timeout | undefined;
  private lastAttempt = new Map<string, number>();
  private inFlight = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly onCycle: () => void,
    private readonly tickMs: number,
  ) {}

  start(): void {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.tickMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Disabled devices are never probed, including via the forced-check endpoint. */
  async checkDevice(device: Device): Promise<void> {
    if (!device.enabled || this.inFlight.has(device.id)) return;
    this.inFlight.add(device.id);
    this.lastAttempt.set(device.id, Date.now());
    try {
      const result = await probe(device, this.store.streakFor(device.id).simTick);
      this.store.recordCheck(device, {
        deviceId: device.id,
        timestamp: nowIso(),
        ...result,
      });
    } catch (error) {
      // A broken probe must not abort the rest of the poll cycle.
      this.store.recordCheck(device, {
        deviceId: device.id,
        timestamp: nowIso(),
        ok: false,
        latencyMs: null,
        error: error instanceof Error ? error.message : 'Unexpected probe error',
      });
    } finally {
      this.inFlight.delete(device.id);
    }
  }

  private async tick(): Promise<void> {
    const now = Date.now();
    const due = this.store.devices.filter(
      (device) => device.enabled && now - (this.lastAttempt.get(device.id) ?? 0) >= device.intervalMs,
    );
    try {
      await mapLimit(due, config.maxConcurrency, (device) => this.checkDevice(device));
    } catch (error) {
      console.error('NetMon: poll cycle failed:', error);
    } finally {
      this.store.setLastPollAt(nowIso());
      this.onCycle();
    }
  }
}
