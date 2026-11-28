import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DeviceInput } from './types.js';

const starterFile = fileURLToPath(new URL('../../devices.starter.json', import.meta.url));

/** The eight devices created by seedDevices(); deliberately created simulated devices are left alone. */
export const DEMO_DEVICE_NAMES = [
  'core-sw-01',
  'edge-rtr-01',
  'fw-perimeter',
  'branch-sw-04',
  'api-gateway',
  'db-primary',
  'wifi-controller',
  'backup-rtr-02',
];

export interface OnboardResult {
  created: string[];
  skipped: string[];
  removed: string[];
}

export interface OnboardOptions {
  removeDemo?: boolean;
  routerHost?: string;
}

interface ApiDevice {
  id: string;
  name: string;
}

/** Load the checked-in starter list, substituting the local router host. */
export function loadStarterDevices(
  routerHost = process.env.NETMON_ROUTER_HOST ?? '192.0.2.1',
): DeviceInput[] {
  const parsed = JSON.parse(readFileSync(starterFile, 'utf8')) as DeviceInput[];
  return parsed.map((device) => device.name === 'home-router' ? { ...device, host: routerHost } : device);
}

async function errorMessage(response: Response, action: string): Promise<string> {
  const detail = await response.text().catch(() => '');
  return `${action} failed (HTTP ${response.status})${detail ? `: ${detail}` : ''}`;
}

/**
 * Add the starter devices to a running NetMon instance.
 * Existing names are skipped so UI/API edits survive; demo devices are removed first.
 */
export async function onboard(baseUrl: string, options: OnboardOptions = {}): Promise<OnboardResult> {
  const { removeDemo = true, routerHost } = options;
  const result: OnboardResult = { created: [], skipped: [], removed: [] };

  const response = await fetch(`${baseUrl}/api/devices`);
  if (!response.ok) throw new Error(await errorMessage(response, 'Reading devices'));
  const devices = (await response.json()) as ApiDevice[];
  let remaining = [...devices];

  if (removeDemo) {
    for (const device of devices) {
      if (!DEMO_DEVICE_NAMES.includes(device.name)) continue;
      const deleted = await fetch(`${baseUrl}/api/devices/${encodeURIComponent(device.id)}`, { method: 'DELETE' });
      if (!deleted.ok) throw new Error(await errorMessage(deleted, `Removing demo device ${device.name}`));
      result.removed.push(device.name);
    }
    const removedIds = new Set(devices.filter((device) => result.removed.includes(device.name)).map((device) => device.id));
    remaining = remaining.filter((device) => !removedIds.has(device.id));
  }

  const existing = new Set(remaining.map((device) => device.name.toLowerCase()));
  for (const device of loadStarterDevices(routerHost)) {
    if (existing.has(device.name.toLowerCase())) {
      result.skipped.push(device.name);
      continue;
    }
    const created = await fetch(`${baseUrl}/api/devices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(device),
    });
    if (!created.ok) throw new Error(await errorMessage(created, `Creating device ${device.name}`));
    result.created.push(device.name);
  }

  return result;
}
