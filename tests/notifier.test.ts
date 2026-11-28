import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { Device, Incident } from '../src/server/types.js';

interface Received {
  body: { event: string; incident: { id: string }; device: { name: string } };
  authorization: string | undefined;
  eventHeader: string | undefined;
}

const server = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => {
    resolveRequest({
      body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Received['body'],
      authorization: req.headers.authorization,
      eventHeader: req.headers['x-netmon-event'] as string | undefined,
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
  });
});

let resolveRequest!: (received: Received) => void;
const received = new Promise<Received>((resolve) => { resolveRequest = resolve; });

await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = (server.address() as AddressInfo).port;
process.env.NETMON_WEBHOOK_URL = `http://127.0.0.1:${port}/hook`;
process.env.NETMON_WEBHOOK_TOKEN = 'test-webhook-token';

const { notifyIncident } = await import('../src/server/notifier.js');

const device: Device = {
  id: 'device-1',
  name: 'web-01',
  host: '192.0.2.10',
  site: 'Lab',
  kind: 'server',
  checkType: 'simulated',
  intervalMs: 5000,
  timeoutMs: 1000,
  latencyWarnMs: 300,
  enabled: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const incident: Incident = {
  id: 'incident-1',
  deviceId: device.id,
  deviceName: device.name,
  type: 'down',
  severity: 'critical',
  message: 'Unreachable',
  openedAt: '2026-01-01T00:00:00.000Z',
};

test('incident webhook posts a sanitised payload with bearer auth', async () => {
  notifyIncident('opened', incident, device);
  const payload = await received;
  assert.equal(payload.body.event, 'opened');
  assert.equal(payload.body.incident.id, 'incident-1');
  assert.equal(payload.body.device.name, 'web-01');
  assert.equal(payload.authorization, 'Bearer test-webhook-token');
  assert.equal(payload.eventHeader, 'opened');
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
