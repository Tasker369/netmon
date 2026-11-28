export type CheckType = 'tcp' | 'http' | 'https' | 'simulated';
export type DeviceKind = 'router' | 'switch' | 'firewall' | 'server' | 'service';
export type SimProfile = 'healthy' | 'flaky' | 'down';
export type DeviceStatus = 'up' | 'failing' | 'down' | 'degraded' | 'unknown' | 'disabled';
export type IncidentType = 'down' | 'degraded';
export type Severity = 'critical' | 'warning';

export interface Device {
  id: string;
  name: string;
  host: string;
  site: string;
  kind: DeviceKind;
  checkType: CheckType;
  port?: number;
  path?: string;
  headers?: Record<string, string>;
  expectedStatus?: number;
  expectedBodyContains?: string;
  tlsVerify?: boolean;
  intervalMs: number;
  timeoutMs: number;
  latencyWarnMs: number;
  enabled: boolean;
  simProfile?: SimProfile;
  createdAt: string;
}

export interface CheckResult {
  deviceId: string;
  timestamp: string;
  ok: boolean;
  latencyMs: number | null;
  statusCode?: number;
  error?: string;
}

export interface Incident {
  id: string;
  deviceId: string;
  deviceName: string;
  type: IncidentType;
  severity: Severity;
  message: string;
  openedAt: string;
  resolvedAt?: string;
  acknowledgedAt?: string;
}

export interface Streak {
  failures: number;
  successes: number;
  highLatency: number;
  simTick: number;
}

export interface DeviceView extends Device {
  status: DeviceStatus;
  lastCheck?: CheckResult;
  uptimePct: number | null;
  history: CheckResult[];
  openIncidentIds: string[];
  failureCount: number;
}

export interface Summary {
  total: number;
  enabled: number;
  up: number;
  failing: number;
  down: number;
  degraded: number;
  unknown: number;
  disabled: number;
  openIncidents: number;
  avgLatencyMs: number | null;
  lastPollAt: string | null;
}

export interface PersistedState {
  version: number;
  devices: Device[];
  incidents: Incident[];
  history: Record<string, CheckResult[]>;
  streaks: Record<string, Streak>;
  lastPollAt: string | null;
}

export type DeviceInput = Partial<Omit<Device, 'id' | 'createdAt'>> & Pick<Device, 'name' | 'host'>;
