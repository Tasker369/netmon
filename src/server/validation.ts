import type { CheckType, DeviceInput, DeviceKind } from './types.js';

const checkTypes: CheckType[] = ['tcp', 'http', 'https', 'simulated'];
const deviceKinds: DeviceKind[] = ['router', 'switch', 'firewall', 'server', 'service'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseDeviceInput(raw: unknown): DeviceInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Expected a JSON object');
  const body = raw as Record<string, unknown>;
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const host = typeof body.host === 'string' ? body.host.trim() : '';
  if (!name || !host) throw new Error('name and host are required');
  if (name.length > 80 || host.length > 200) throw new Error('name or host is too long');

  const input: DeviceInput = { name, host };
  if (body.site !== undefined) input.site = String(body.site).slice(0, 120);
  if (body.kind !== undefined) {
    if (!deviceKinds.includes(body.kind as DeviceKind)) throw new Error(`kind must be one of ${deviceKinds.join(', ')}`);
    input.kind = body.kind as DeviceKind;
  }
  if (body.checkType !== undefined) {
    if (!checkTypes.includes(body.checkType as CheckType)) throw new Error(`checkType must be one of ${checkTypes.join(', ')}`);
    input.checkType = body.checkType as CheckType;
  }
  for (const key of ['port', 'intervalMs', 'timeoutMs', 'latencyWarnMs'] as const) {
    if (body[key] !== undefined) {
      const value = Number(body[key]);
      if (!Number.isFinite(value) || value <= 0) throw new Error(`${key} must be a positive number`);
      if (key === 'port' && value > 65_535) throw new Error('port must be between 1 and 65535');
      input[key] = Math.round(value);
    }
  }
  if (body.path !== undefined) input.path = String(body.path).slice(0, 200);
  if (body.enabled !== undefined) input.enabled = Boolean(body.enabled);

  if (body.simProfile !== undefined) {
    const profile = String(body.simProfile);
    if (!['healthy', 'flaky', 'down'].includes(profile)) throw new Error('simProfile must be healthy, flaky, or down');
    input.simProfile = profile as 'healthy' | 'flaky' | 'down';
  }

  if (body.headers !== undefined) {
    if (!isRecord(body.headers)) throw new Error('headers must be an object');
    const entries = Object.entries(body.headers);
    if (entries.length > 20) throw new Error('headers may contain at most 20 entries');
    const headers: Record<string, string> = Object.create(null) as Record<string, string>;
    for (const [key, value] of entries) {
      if (!/^[A-Za-z0-9-]+$/.test(key)) throw new Error(`Invalid header name: ${key}`);
      if (typeof value !== 'string' || value.length === 0 || value.length > 500) {
        throw new Error(`Header ${key} must be a non-empty string of at most 500 characters`);
      }
      headers[key] = value;
    }
    input.headers = headers;
  }

  if (body.expectedStatus !== undefined) {
    const status = Number(body.expectedStatus);
    if (!Number.isInteger(status) || status < 100 || status > 599) {
      throw new Error('expectedStatus must be an integer between 100 and 599');
    }
    input.expectedStatus = status;
  }
  if (body.expectedBodyContains !== undefined) {
    input.expectedBodyContains = String(body.expectedBodyContains).slice(0, 500);
  }
  if (body.tlsVerify !== undefined) input.tlsVerify = Boolean(body.tlsVerify);

  return input;
}
