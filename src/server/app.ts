import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { authenticate, authEnabled, roleAllows } from './auth.js';
import { Poller } from './poller.js';
import { buildDeviceView, buildSummary } from './service.js';
import type { Store } from './store.js';
import { readChecks } from './timeseries.js';
import { parseDeviceInput } from './validation.js';

export interface AppOptions {
  store: Store;
  webRoot: string;
  tickMs: number;
  port: number;
}

export interface NetMonApp {
  server: Server;
  start: () => void;
  stop: () => void;
}

const mimeTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

const securityHeaders: Record<string, string> = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

function applySecurityHeaders(res: ServerResponse): void {
  for (const [name, value] of Object.entries(securityHeaders)) res.setHeader(name, value);
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > 1_000_000) throw new Error('Request body too large');
    chunks.push(buffer);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

export function createApp({ store, webRoot, tickMs, port }: AppOptions): NetMonApp {
  const sseClients = new Set<ServerResponse>();

  function broadcastSnapshot(): void {
    const payload = `event: snapshot\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  }

  const poller = new Poller(store, broadcastSnapshot, tickMs);

  async function handleApi(
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string,
    queryToken: string | null,
  ): Promise<void> {
    const method = req.method ?? 'GET';

    // Public discovery and container liveness endpoints must stay unauthenticated.
    if (pathname === '/api/auth' && method === 'GET') {
      json(res, 200, { enabled: authEnabled() });
      return;
    }

    if (pathname === '/api/health' && method === 'GET') {
      json(res, 200, { ok: true, uptimeSec: Math.round(process.uptime()), clients: sseClients.size });
      return;
    }

    const auth = authenticate(req, queryToken);
    if (!auth) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      json(res, 401, { error: 'Unauthorized — provide a Bearer API token' });
      return;
    }
    if (!roleAllows(auth.role, method, pathname)) {
      json(res, 403, { error: 'Forbidden — this role cannot perform that action' });
      return;
    }

    if (pathname === '/api/summary' && method === 'GET') {
      json(res, 200, buildSummary(store));
      return;
    }

    if (pathname === '/api/export' && method === 'GET') {
      json(res, 200, store.exportState());
      return;
    }

    if (pathname === '/api/checks' && method === 'GET') {
      const deviceId = new URL(req.url ?? '/', 'http://localhost').searchParams.get('deviceId') ?? undefined;
      const limit = Number(new URL(req.url ?? '/', 'http://localhost').searchParams.get('limit') ?? 200);
      json(res, 200, readChecks({ deviceId, limit }, store.timeseriesFile));
      return;
    }

    if (pathname === '/api/devices' && method === 'GET') {
      json(res, 200, store.devices.map((device) => buildDeviceView(device, store)));
      return;
    }

    if (pathname === '/api/devices' && method === 'POST') {
      const device = store.addDevice(parseDeviceInput(await readJson(req)));
      json(res, 201, buildDeviceView(device, store));
      return;
    }

    const deviceMatch = /^\/api\/devices\/([^/]+)(?:\/(check))?$/.exec(pathname);
    if (deviceMatch) {
      const [, id, action] = deviceMatch;
      const device = store.getDevice(id!);
      if (!device) {
        json(res, 404, { error: 'Device not found' });
        return;
      }
      if (action === 'check' && method === 'POST') {
        await poller.checkDevice(device);
        broadcastSnapshot();
        json(res, 200, buildDeviceView(store.getDevice(id!)!, store));
        return;
      }
      if (!action && method === 'PATCH') {
        const body = await readJson(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw new Error('Expected a JSON object');
        }
        // Merge with the stored device so partial updates still satisfy validation.
        const patch = parseDeviceInput({ ...device, ...(body as Record<string, unknown>) });
        const updated = store.updateDevice(id!, patch);
        json(res, 200, buildDeviceView(updated!, store));
        return;
      }
      if (!action && method === 'DELETE') {
        store.removeDevice(id!);
        res.writeHead(204);
        res.end();
        return;
      }
    }

    if (pathname === '/api/incidents' && method === 'GET') {
      json(res, 200, store.incidents);
      return;
    }

    const incidentMatch = /^\/api\/incidents\/([^/]+)\/ack$/.exec(pathname);
    if (incidentMatch && method === 'POST') {
      const incident = store.acknowledgeIncident(incidentMatch[1]!);
      json(res, incident ? 200 : 404, incident ?? { error: 'Incident not found' });
      return;
    }

    if (pathname === '/api/stream' && method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write('event: connected\ndata: {"ok":true}\n\n');
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    json(res, 404, { error: 'Not found' });
  }

  function serveStatic(res: ServerResponse, pathname: string): void {
    if (!existsSync(webRoot)) {
      json(res, 404, {
        error: 'Web assets not built. Run `npm run dev` for development or `npm run build` first.',
      });
      return;
    }

    const decoded = decodeURIComponent(pathname).replace(/\\/g, '/');
    const requested = resolve(webRoot, `.${decoded}`);
    if (!requested.startsWith(webRoot)) {
      json(res, 403, { error: 'Forbidden' });
      return;
    }

    const indexPath = resolve(webRoot, 'index.html');
    const target = existsSync(requested) && statSync(requested).isFile() ? requested : indexPath;
    if (!existsSync(target)) {
      json(res, 404, { error: 'Not found' });
      return;
    }

    res.writeHead(200, { 'Content-Type': mimeTypes[extname(target)] ?? 'application/octet-stream' });
    createReadStream(target).pipe(res);
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    applySecurityHeaders(res);
    void (async () => {
      try {
        if (url.pathname.startsWith('/api/')) {
          await handleApi(req, res, url.pathname, url.searchParams.get('token'));
        } else {
          serveStatic(res, url.pathname === '/' ? '/index.html' : url.pathname);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unexpected error';
        if (!res.headersSent) json(res, 400, { error: message });
        else res.end();
      }
    })();
  });

  const heartbeat = setInterval(() => {
    for (const client of sseClients) client.write(': keep-alive\n\n');
  }, 20_000);
  heartbeat.unref();

  return {
    server,
    start() {
      server.listen(port, () => {
        console.log(`NetMon API listening on http://localhost:${port}`);
        poller.start();
      });
    },
    stop() {
      poller.stop();
      clearInterval(heartbeat);
      server.close();
    },
  };
}
