import { lookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import { isIP, type LookupFunction } from 'node:net';
import { config } from './config.js';

function ipv4Parts(address: string): number[] | null {
  if (isIP(address) !== 4) return null;
  const parts = address.split('.').map(Number);
  return parts.length === 4 && parts.every((part) => part >= 0 && part <= 255) ? parts : null;
}

function blockedIpv4(parts: number[]): boolean {
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b! >= 64 && b! <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b! >= 16 && b! <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224 ||
    (a === 198 && (b === 18 || b === 19))
  );
}

function blockedIpv6(address: string): boolean {
  const lower = address.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  if (/^f[cd]/.test(lower) || /^fe[89ab]/.test(lower) || lower.startsWith('ff')) return true;
  if (lower.startsWith('2001:db8')) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (mapped) {
    const parts = ipv4Parts(mapped[1]!);
    return parts ? blockedIpv4(parts) : true;
  }
  return false;
}

function matchesPattern(host: string, pattern: string): boolean {
  const lower = host.toLowerCase().replace(/\.$/, '');
  const rule = pattern.startsWith('.') ? pattern.slice(1) : pattern;
  return lower === rule || lower.endsWith(`.${rule}`);
}

function hostListBlocks(host: string): string | null {
  if (config.hostDenylist.some((pattern) => matchesPattern(host, pattern))) {
    return `Host ${host} is blocked by NETMON_HOST_DENYLIST`;
  }
  if (config.hostAllowlist.length > 0 && !config.hostAllowlist.some((pattern) => matchesPattern(host, pattern))) {
    return `Host ${host} is not in NETMON_HOST_ALLOWLIST`;
  }
  return null;
}

function addressBlocked(address: string): boolean {
  if (config.allowPrivateTargets) return false;
  return isIP(address) === 4
    ? blockedIpv4(ipv4Parts(address) ?? [0, 0, 0, 0])
    : blockedIpv6(address);
}

/** Resolve a target and reject it before any socket is opened. */
export async function resolveAllowedTarget(host: string): Promise<LookupAddress[]> {
  const listed = hostListBlocks(host);
  if (listed) throw new Error(listed);

  const addresses = isIP(host)
    ? [{ address: host, family: isIP(host) as 4 | 6 }]
    : (await lookup(host, { all: true })) as LookupAddress[];

  if (addresses.length === 0) throw new Error(`No DNS records for ${host}`);
  const blocked = addresses.find((entry) => addressBlocked(entry.address));
  if (blocked) {
    throw new Error(`Target ${host} resolves to blocked address ${blocked.address}; set NETMON_ALLOW_PRIVATE_TARGETS=true only for a controlled lab`);
  }
  return addresses;
}

/** Pin the HTTP client to the addresses we already validated, avoiding a second DNS lookup. */
export function pinnedLookup(addresses: LookupAddress[]): LookupFunction {
  return ((_hostname: string, options: { family?: number; all?: boolean } | number, callback: (
    error: Error | null,
    address?: string | LookupAddress[],
    family?: number,
  ) => void) => {
    const opts = typeof options === 'number' ? { family: options } : options;
    const matching = opts.family ? addresses.filter((entry) => entry.family === opts.family) : addresses;
    const chosen = matching.length > 0 ? matching : addresses;
    if (opts.all) callback(null, chosen);
    else callback(null, chosen[0]!.address, chosen[0]!.family);
  }) as LookupFunction;
}
