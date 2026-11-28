import { config } from './config.js';
import type { Store } from './store.js';
import type { CheckResult, Device, DeviceStatus, DeviceView, Incident, Summary } from './types.js';

export function deriveStatus(
  device: Device,
  history: CheckResult[],
  incidents: Incident[],
  failureCount = 0,
): DeviceStatus {
  if (!device.enabled) return 'disabled';
  const open = incidents.filter(
    (incident) => incident.deviceId === device.id && !incident.resolvedAt,
  );
  if (open.some((incident) => incident.type === 'down')) return 'down';
  if (open.some((incident) => incident.type === 'degraded')) return 'degraded';

  const latest = history.at(-1);
  if (!latest) return 'unknown';
  if (!latest.ok) {
    return failureCount >= config.failureThreshold ? 'down' : 'failing';
  }
  if (latest.latencyMs !== null && latest.latencyMs > device.latencyWarnMs) return 'degraded';
  return 'up';
}

export function buildDeviceView(device: Device, store: Store): DeviceView {
  const history = store.historyFor(device.id);
  const okCount = history.filter((check) => check.ok).length;
  return {
    ...device,
    status: deriveStatus(device, history, store.incidents, store.streakFor(device.id).failures),
    lastCheck: history.at(-1),
    uptimePct: history.length > 0 ? Math.round((okCount / history.length) * 1000) / 10 : null,
    history,
    openIncidentIds: store.incidents
      .filter((incident) => incident.deviceId === device.id && !incident.resolvedAt)
      .map((incident) => incident.id),
    failureCount: store.streakFor(device.id).failures,
  };
}

export function buildSummary(store: Store): Summary {
  const views = store.devices.map((device) => buildDeviceView(device, store));
  const count = (status: DeviceStatus): number => views.filter((view) => view.status === status).length;
  const latencies = views
    .filter((view) => view.enabled && view.lastCheck?.ok && view.lastCheck.latencyMs !== null)
    .map((view) => view.lastCheck!.latencyMs!);

  return {
    total: views.length,
    enabled: views.filter((view) => view.enabled).length,
    up: count('up'),
    failing: count('failing'),
    down: count('down'),
    degraded: count('degraded'),
    unknown: count('unknown'),
    disabled: count('disabled'),
    openIncidents: store.incidents.filter((incident) => !incident.resolvedAt).length,
    avgLatencyMs:
      latencies.length > 0
        ? Math.round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length)
        : null,
    lastPollAt: store.lastPollAt,
  };
}
