import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { config } from './config.js';

export type Role = 'viewer' | 'operator' | 'admin';

export interface AuthResult {
  role: Role;
  demo: boolean;
}

interface TokenEntry {
  token: string;
  role: Role;
}

const roles: Role[] = ['viewer', 'operator', 'admin'];

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function parseTokenEntries(): TokenEntry[] {
  const entries: TokenEntry[] = [];
  if (config.apiTokensJson) {
    try {
      const parsed = JSON.parse(config.apiTokensJson) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'object' && item !== null) {
            const candidate = item as { token?: unknown; role?: unknown };
            if (typeof candidate.token === 'string' && roles.includes(candidate.role as Role)) {
              entries.push({ token: candidate.token, role: candidate.role as Role });
            }
          }
        }
      } else if (typeof parsed === 'object' && parsed !== null) {
        for (const [token, role] of Object.entries(parsed)) {
          if (roles.includes(role as Role)) entries.push({ token, role: role as Role });
        }
      }
    } catch (error) {
      console.warn(`NetMon: invalid NETMON_API_TOKENS JSON; ignoring it: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (config.apiToken) entries.push({ token: config.apiToken, role: 'admin' });
  return entries;
}

const tokenEntries = parseTokenEntries();

export function authEnabled(): boolean {
  return tokenEntries.length > 0;
}

function bearer(req: IncomingMessage, queryToken: string | null): string | undefined {
  const header = req.headers.authorization;
  if (typeof header === 'string' && /^Bearer\s+/i.test(header)) {
    return header.replace(/^Bearer\s+/i, '').trim();
  }
  return queryToken ?? undefined;
}

/** Returns the authenticated role, or null when credentials are missing/invalid. */
export function authenticate(req: IncomingMessage, queryToken: string | null): AuthResult | null {
  if (!authEnabled()) return { role: 'admin', demo: true };
  const presented = bearer(req, queryToken);
  if (!presented) return null;
  for (const entry of tokenEntries) {
    if (safeEqual(presented, entry.token)) return { role: entry.role, demo: false };
  }
  return null;
}

export function roleAllows(role: Role, method: string, pathname: string): boolean {
  if (method === 'GET') return true;
  const operatorAction = /^\/api\/(devices\/[^/]+\/check|incidents\/[^/]+\/ack)$/.test(pathname);
  return role === 'admin' || (role === 'operator' && operatorAction);
}
