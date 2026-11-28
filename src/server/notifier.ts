import { config } from './config.js';
import type { Device, Incident } from './types.js';

export type IncidentEvent = 'opened' | 'resolved' | 'acknowledged';

export interface IncidentNotification {
  event: IncidentEvent;
  at: string;
  incident: Incident;
  device: Pick<Device, 'id' | 'name' | 'host' | 'site' | 'kind'>;
}

/** Fire-and-forget webhook delivery. A broken webhook never affects monitoring. */
export function notifyIncident(event: IncidentEvent, incident: Incident, device: Device): void {
  if (!config.webhookUrl) return;
  const payload: IncidentNotification = {
    event,
    at: new Date().toISOString(),
    incident,
    device: {
      id: device.id,
      name: device.name,
      host: device.host,
      site: device.site,
      kind: device.kind,
    },
  };

  void fetch(config.webhookUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'NetMon-Notifier/0.2',
      'X-NetMon-Event': event,
      ...(config.webhookToken ? { Authorization: `Bearer ${config.webhookToken}` } : {}),
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(3_000),
  }).catch((error: unknown) => {
    console.warn(
      `NetMon: webhook notification failed (${event} ${incident.id}): ${error instanceof Error ? error.message : String(error)}`,
    );
  });
}
