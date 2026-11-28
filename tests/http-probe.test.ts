import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { generate } from 'selfsigned';
import { probe } from '../src/server/poller.js';
import type { Device } from '../src/server/types.js';

let httpServer: Server;
let httpsServer: Server;
let crossServer: Server;
let httpPort = 0;
let httpsPort = 0;
let crossPort = 0;
let lastAuthorization: string | undefined;

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

function send(res: ServerResponse, status: number, body: string, headers?: Record<string, string>): void {
  res.writeHead(status, { 'Content-Type': 'text/plain', ...headers });
  res.end(body);
}

function handler(req: IncomingMessage, res: ServerResponse): void {
  lastAuthorization = req.headers.authorization;
  switch (req.url) {
    case '/ok':
      send(res, 200, '{"status":"ok"}');
      break;
    case '/bad':
      send(res, 500, 'boom');
      break;
    case '/body':
      send(res, 200, 'hello world');
      break;
    case '/redirect':
      send(res, 302, 'moved', { Location: '/ok' });
      break;
    case '/cross-redirect':
      send(res, 302, 'moved', { Location: `http://127.0.0.1:${crossPort}/ok` });
      break;
    case '/slow':
      res.on('error', () => undefined);
      setTimeout(() => send(res, 200, 'late'), 800);
      break;
    default:
      send(res, 404, 'missing');
  }
}

function makeDevice(overrides: Partial<Device> = {}): Device {
  return {
    id: 'probe-test',
    name: 'probe-test',
    host: '127.0.0.1',
    site: 'lab',
    kind: 'service',
    checkType: 'http',
    port: httpPort,
    path: '/ok',
    intervalMs: 10_000,
    timeoutMs: 2_000,
    latencyWarnMs: 300,
    enabled: true,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

before(async () => {
  httpServer = createServer(handler);
  httpPort = await listen(httpServer);
  crossServer = createServer(handler);
  crossPort = await listen(crossServer);

  const pems = await generate(
    [{ name: 'commonName', value: 'localhost' }],
    {
      keySize: 2048,
      algorithm: 'sha256',
      extensions: [
        { name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }] },
      ],
    },
  );
  httpsServer = createHttpsServer({ key: pems.private, cert: pems.cert }, handler);
  httpsPort = await listen(httpsServer);
});

after(async () => {
  await Promise.all([close(httpServer), close(httpsServer), close(crossServer)]);
});

test('HTTP probe accepts 2xx and resolves bearer tokens from environment variables', async () => {
  process.env.NETMON_TEST_TOKEN = 'example-token-value';
  try {
    const result = await probe(makeDevice({
      path: '/ok',
      expectedStatus: 200,
      expectedBodyContains: '"status":"ok"',
      headers: { Authorization: 'Bearer ${NETMON_TEST_TOKEN}' },
    }));
    assert.equal(result.ok, true);
    assert.equal(result.statusCode, 200);
    assert.ok(result.latencyMs !== null && result.latencyMs >= 0);
    assert.equal(lastAuthorization, 'Bearer example-token-value');
  } finally {
    delete process.env.NETMON_TEST_TOKEN;
  }
});

test('HTTP probe reports an unexpected status and a body mismatch', async () => {
  const badStatus = await probe(makeDevice({ path: '/bad', expectedStatus: 200 }));
  assert.equal(badStatus.ok, false);
  assert.equal(badStatus.statusCode, 500);
  assert.match(badStatus.error ?? '', /expected 200/);

  const badBody = await probe(makeDevice({ path: '/body', expectedBodyContains: 'goodbye' }));
  assert.equal(badBody.ok, false);
  assert.match(badBody.error ?? '', /does not contain/);
});

test('HTTP probe follows redirects and times out slow endpoints', async () => {
  const redirect = await probe(makeDevice({ path: '/redirect' }));
  assert.equal(redirect.ok, true);
  assert.equal(redirect.statusCode, 200);

  const timeout = await probe(makeDevice({ path: '/slow', timeoutMs: 150 }));
  assert.equal(timeout.ok, false);
  assert.match(timeout.error ?? '', /timed out/);
  assert.equal(timeout.latencyMs, null);
});

test('credentials are not forwarded across a cross-origin redirect', async () => {
  process.env.NETMON_TEST_TOKEN = 'cross-origin-test-token';
  lastAuthorization = 'sentinel';
  try {
    const result = await probe(makeDevice({
      path: '/cross-redirect',
      headers: { Authorization: 'Bearer ${NETMON_TEST_TOKEN}' },
    }));
    assert.equal(result.ok, true);
    assert.equal(lastAuthorization, undefined);
  } finally {
    delete process.env.NETMON_TEST_TOKEN;
  }
});

test('missing environment variables produce a clear failed check', async () => {
  delete process.env.NETMON_MISSING_TOKEN_XYZ;
  const result = await probe(makeDevice({ headers: { 'X-Token': '${NETMON_MISSING_TOKEN_XYZ}' } }));
  assert.equal(result.ok, false);
  assert.match(result.error ?? '', /Missing environment variable NETMON_MISSING_TOKEN_XYZ/);
});

test('HTTPS verifies certificates by default and supports an explicit opt-out', async () => {
  const verified = await probe(makeDevice({ checkType: 'https', port: httpsPort, path: '/ok' }));
  assert.equal(verified.ok, false);
  assert.match(verified.error ?? '', /certificate|self.signed|unable to verify/i);

  const unverified = await probe(makeDevice({
    checkType: 'https', port: httpsPort, path: '/ok', tlsVerify: false,
  }));
  assert.equal(unverified.ok, true);
  assert.equal(unverified.statusCode, 200);
});
