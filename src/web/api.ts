const TOKEN_KEY = 'netmon.apiToken';

export function getApiToken(): string {
  if (typeof localStorage === 'undefined') return '';
  return localStorage.getItem(TOKEN_KEY) ?? '';
}

export function setApiToken(token: string): void {
  if (typeof localStorage === 'undefined') return;
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  const token = getApiToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init?.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  const response = await fetch(path, { ...init, headers });
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const body = (await response.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // keep the status-based message
    }
    if (response.status === 401) message = `${message} — set a valid API token above`;
    throw new Error(message);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

function parseHeaderLines(text: string): Record<string, string> | undefined {
  const headers: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const separator = trimmed.indexOf(':');
    if (separator < 1) throw new Error(`Invalid header "${trimmed}" — use "Name: value"`);
    headers[trimmed.slice(0, separator).trim()] = trimmed.slice(separator + 1).trim();
  }
  return Object.keys(headers).length > 0 ? headers : undefined;
}

export const api = {
  authStatus: () => request<{ enabled: boolean }>('/api/auth'),
  streamUrl: () => {
    const token = getApiToken();
    return token ? `/api/stream?token=${encodeURIComponent(token)}` : '/api/stream';
  },
  summary: () => request<import('./types').Summary>('/api/summary'),
  devices: () => request<import('./types').DeviceView[]>('/api/devices'),
  incidents: () => request<import('./types').Incident[]>('/api/incidents'),
  checks: (deviceId?: string, limit = 200) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (deviceId) params.set('deviceId', deviceId);
    return request<import('./types').CheckResult[]>(`/api/checks?${params.toString()}`);
  },
  addDevice: (draft: import('./types').DeviceDraft) => {
    const httpCheck = draft.checkType === 'http' || draft.checkType === 'https';
    return request<import('./types').DeviceView>('/api/devices', {
      method: 'POST',
      body: JSON.stringify({
        name: draft.name,
        host: draft.host,
        site: draft.site,
        kind: draft.kind,
        checkType: draft.checkType,
        ...(draft.checkType === 'simulated'
          ? { simProfile: draft.simProfile }
          : { port: draft.port ? Number(draft.port) : undefined }),
        ...(httpCheck
          ? {
              path: draft.path,
              headers: parseHeaderLines(draft.headersText),
              expectedStatus: draft.expectedStatus ? Number(draft.expectedStatus) : undefined,
              expectedBodyContains: draft.expectedBodyContains || undefined,
              ...(draft.checkType === 'https' ? { tlsVerify: draft.tlsVerify } : {}),
            }
          : {}),
        intervalMs: Number(draft.intervalMs),
        latencyWarnMs: Number(draft.latencyWarnMs),
      }),
    });
  },
  patchDevice: (id: string, patch: Record<string, unknown>) =>
    request<import('./types').DeviceView>(`/api/devices/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  checkDevice: (id: string) =>
    request<import('./types').DeviceView>(`/api/devices/${encodeURIComponent(id)}/check`, { method: 'POST' }),
  deleteDevice: (id: string) =>
    request<void>(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  acknowledge: (id: string) =>
    request<import('./types').Incident>(`/api/incidents/${encodeURIComponent(id)}/ack`, { method: 'POST' }),
};
