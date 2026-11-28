import { config } from './config.js';
import type { CheckResult, Device, Incident, Severity, Streak } from './types.js';
import { newId, nowIso } from './util.js';

export interface AlertEvaluation {
  streak: Streak;
  incidents: Incident[];
  changed: boolean;
}

/**
 * Pure incident rules:
 *  - `failureThreshold` consecutive failed checks open a critical "down" incident.
 *  - one successful check clears it.
 *  - `latencyStrikes` consecutive slow successes open a warning "degraded" incident.
 * Incidents are deduplicated: at most one open incident per device and type.
 */
export function evaluateAlerts(
  device: Device,
  result: CheckResult,
  previous: Streak,
  currentIncidents: Incident[],
): AlertEvaluation {
  const streak: Streak = { ...previous };
  let incidents = currentIncidents;
  let changed = false;

  const findOpen = (type: Incident['type']): Incident | undefined =>
    incidents.find((incident) => incident.deviceId === device.id && incident.type === type && !incident.resolvedAt);

  const open = (type: Incident['type'], severity: Severity, message: string): void => {
    if (findOpen(type)) return;
    incidents = [
      {
        id: newId(),
        deviceId: device.id,
        deviceName: device.name,
        type,
        severity,
        message,
        openedAt: nowIso(),
      },
      ...incidents,
    ].slice(0, config.maxIncidents);
    changed = true;
  };

  const resolve = (type: Incident['type'], message: string): void => {
    const target = findOpen(type);
    if (!target) return;
    incidents = incidents.map((incident) =>
      incident.id === target.id
        ? { ...incident, resolvedAt: nowIso(), message: `${incident.message} — ${message}` }
        : incident,
    );
    changed = true;
  };

  if (!result.ok) {
    streak.failures += 1;
    streak.successes = 0;
    streak.highLatency = 0;
    if (streak.failures >= config.failureThreshold) {
      open('down', 'critical', `Unreachable after ${streak.failures} failed checks: ${result.error ?? 'probe failed'}`);
    }
  } else {
    streak.successes += 1;
    streak.failures = 0;
    if (findOpen('down')) resolve('down', 'Device responded to a health check');

    if (result.latencyMs !== null && result.latencyMs > device.latencyWarnMs) {
      streak.highLatency += 1;
      if (streak.highLatency >= config.latencyStrikes) {
        open(
          'degraded',
          'warning',
          `Latency ${result.latencyMs}ms exceeds threshold ${device.latencyWarnMs}ms for ${streak.highLatency} checks`,
        );
      }
    } else {
      streak.highLatency = 0;
      if (findOpen('degraded')) resolve('degraded', 'Latency back within threshold');
    }
  }

  return { streak, incidents, changed };
}

export function emptyStreak(): Streak {
  return { failures: 0, successes: 0, highLatency: 0, simTick: 0 };
}
