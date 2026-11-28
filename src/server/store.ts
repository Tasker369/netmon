import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { config, STATE_VERSION } from './config.js';
import { emptyStreak, evaluateAlerts } from './alerts.js';
import { notifyIncident, type IncidentEvent } from './notifier.js';
import { seedDevices } from './seed.js';
import { appendCheck, purgeChecks } from './timeseries.js';
import type { CheckResult, Device, DeviceInput, Incident, PersistedState, Streak } from './types.js';
import { newId, nowIso } from './util.js';
import { parseDeviceInput } from './validation.js';

const defaults: PersistedState = {
  version: STATE_VERSION,
  devices: [],
  incidents: [],
  history: {},
  streaks: {},
  lastPollAt: null,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deviceFromInput(input: DeviceInput): Device {
  const checkType = input.checkType ?? 'tcp';
  return {
    id: newId(),
    name: input.name.trim(),
    host: input.host.trim(),
    site: input.site?.trim() || 'Unassigned',
    kind: input.kind ?? 'server',
    checkType,
    port: input.port ?? (checkType === 'http' ? 80 : 443),
    path: input.path ?? '/',
    headers: input.headers,
    expectedStatus: input.expectedStatus,
    expectedBodyContains: input.expectedBodyContains,
    tlsVerify: input.tlsVerify ?? (checkType === 'https' ? true : undefined),
    intervalMs: input.intervalMs ?? config.pollIntervalMs,
    timeoutMs: input.timeoutMs ?? 3_000,
    latencyWarnMs: input.latencyWarnMs ?? 300,
    enabled: input.enabled ?? true,
    simProfile: input.simProfile ?? 'healthy',
    createdAt: nowIso(),
  };
}

export class Store {
  private state: PersistedState;
  private writeTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly file: string,
    readonly timeseriesFile = config.timeseriesFile,
  ) {
    this.state = this.load();
  }

  private notifyChanges(before: Incident[], after: Incident[]): void {
    const previous = new Map(before.map((incident) => [incident.id, incident]));
    const current = new Set(after.map((incident) => incident.id));
    const events: Array<{ event: IncidentEvent; incident: Incident }> = [];

    for (const incident of after) {
      const prior = previous.get(incident.id);
      if (!prior) events.push({ event: 'opened', incident });
      else if (!prior.resolvedAt && incident.resolvedAt) events.push({ event: 'resolved', incident });
    }
    for (const [id, incident] of previous) {
      if (!current.has(id) && !incident.resolvedAt) events.push({ event: 'resolved', incident });
    }

    for (const { event, incident } of events) {
      const device = this.getDevice(incident.deviceId);
      if (device) notifyIncident(event, incident, device);
    }
  }

  private normalise(parsed: Record<string, unknown>): PersistedState {
    const version = typeof parsed.version === 'number' ? parsed.version : 0;
    if (version > STATE_VERSION) {
      console.warn(`NetMon: state version ${version} is newer than supported version ${STATE_VERSION}; loading best-effort.`);
    }
    return {
      version: STATE_VERSION,
      devices: Array.isArray(parsed.devices) ? (parsed.devices as Device[]) : [],
      incidents: Array.isArray(parsed.incidents) ? (parsed.incidents as Incident[]) : [],
      history: isRecord(parsed.history) ? (parsed.history as Record<string, CheckResult[]>) : {},
      streaks: isRecord(parsed.streaks) ? (parsed.streaks as Record<string, Streak>) : {},
      lastPollAt: typeof parsed.lastPollAt === 'string' ? parsed.lastPollAt : null,
    };
  }

  private initialDevices(): Device[] {
    return config.seedDemo ? seedDevices() : [];
  }

  /** Add devices declared in NETMON_DEVICES_FILE without overwriting devices already in state. */
  private applyInventory(state: PersistedState): { state: PersistedState; added: number } {
    if (!config.devicesFile) return { state, added: 0 };

    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(config.devicesFile, 'utf8'));
    } catch (error) {
      console.warn(`NetMon: could not read device inventory ${config.devicesFile}: ${error instanceof Error ? error.message : String(error)}`);
      return { state, added: 0 };
    }

    const entries: unknown[] = Array.isArray(parsed)
      ? parsed
      : isRecord(parsed) && Array.isArray(parsed.devices)
        ? (parsed.devices as unknown[])
        : [];
    if (entries.length === 0) {
      console.warn(`NetMon: device inventory ${config.devicesFile} is empty or not a device array`);
      return { state, added: 0 };
    }

    const devices = [...state.devices];
    let added = 0;
    for (const entry of entries) {
      try {
        const input = parseDeviceInput(entry);
        const exists = devices.some((device) => device.name.toLowerCase() === input.name.toLowerCase());
        if (exists) continue;
        devices.push(deviceFromInput(input));
        added += 1;
      } catch (error) {
        console.warn(`NetMon: skipping invalid inventory device: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (added > 0) console.log(`NetMon: imported ${added} device(s) from ${config.devicesFile}`);
    return { state: { ...state, devices }, added };
  }

  private load(): PersistedState {
    let state: PersistedState = { ...defaults, devices: this.initialDevices() };
    let needsPersist = !existsSync(this.file);

    if (!needsPersist) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(this.file, 'utf8'));
      } catch {
        const quarantined = `${this.file.replace(/\.json$/i, '')}.corrupt-${Date.now()}.json`;
        renameSync(this.file, quarantined);
        console.warn(`NetMon: corrupt state file quarantined at ${quarantined}; starting from a clean state.`);
        state = { ...defaults, devices: this.initialDevices() };
        needsPersist = true;
        parsed = null;
      }
      if (parsed !== null) {
        if (isRecord(parsed)) state = this.normalise(parsed);
        else {
          state = { ...defaults, devices: this.initialDevices() };
          needsPersist = true;
        }
      }
    }

    const inventory = this.applyInventory(state);
    state = inventory.state;
    if (needsPersist || inventory.added > 0) this.persistNow(state);
    return state;
  }

  /** Atomic write: temp file + fsync + rename, so a crash cannot leave truncated state. */
  private persistNow(state: PersistedState = this.state): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    const fd = openSync(temp, 'w');
    try {
      writeSync(fd, JSON.stringify(state, null, 2), null, 'utf8');
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, this.file);
  }

  /** Coalesce writes from a burst of poll results into one disk write. */
  private schedulePersist(): void {
    if (this.writeTimer) return;
    this.writeTimer = setTimeout(() => {
      this.writeTimer = undefined;
      this.persistNow();
    }, 300);
    this.writeTimer.unref();
  }

  get devices(): Device[] {
    return this.state.devices;
  }

  get incidents(): Incident[] {
    return this.state.incidents;
  }

  get lastPollAt(): string | null {
    return this.state.lastPollAt;
  }

  getDevice(id: string): Device | undefined {
    return this.state.devices.find((device) => device.id === id);
  }

  historyFor(id: string): CheckResult[] {
    return this.state.history[id] ?? [];
  }

  streakFor(id: string): Streak {
    return this.state.streaks[id] ?? emptyStreak();
  }

  setLastPollAt(timestamp: string): void {
    this.state.lastPollAt = timestamp;
    this.schedulePersist();
  }

  /** Records a probe result, updates the rolling history, and evaluates alert rules. */
  recordCheck(device: Device, result: CheckResult): boolean {
    const history = [...this.historyFor(device.id), result].slice(-config.maxHistory);
    this.state.history[device.id] = history;
    appendCheck(result, this.timeseriesFile);

    const beforeIncidents = this.state.incidents;
    const evaluation = evaluateAlerts(device, result, this.streakFor(device.id), beforeIncidents);
    this.state.streaks[device.id] = { ...evaluation.streak, simTick: evaluation.streak.simTick + 1 };
    this.state.incidents = evaluation.incidents;
    this.notifyChanges(beforeIncidents, evaluation.incidents);
    this.schedulePersist();
    return evaluation.changed;
  }

  addDevice(input: DeviceInput): Device {
    const device = deviceFromInput(input);
    this.state.devices.push(device);
    this.schedulePersist();
    return device;
  }

  updateDevice(id: string, patch: Partial<Device>): Device | undefined {
    const index = this.state.devices.findIndex((device) => device.id === id);
    if (index < 0) return undefined;
    const updated: Device = { ...this.state.devices[index]!, ...patch, id, createdAt: this.state.devices[index]!.createdAt };
    this.state.devices[index] = updated;
    this.schedulePersist();
    return updated;
  }

  /** Removes the device and all of its history, streaks, and incidents. */
  removeDevice(id: string): boolean {
    const before = this.state.devices.length;
    this.state.devices = this.state.devices.filter((device) => device.id !== id);
    delete this.state.history[id];
    delete this.state.streaks[id];
    this.state.incidents = this.state.incidents.filter((incident) => incident.deviceId !== id);
    purgeChecks(id, this.timeseriesFile);
    const removed = this.state.devices.length !== before;
    if (removed) this.schedulePersist();
    return removed;
  }

  acknowledgeIncident(id: string): Incident | undefined {
    let acknowledged: Incident | undefined;
    this.state.incidents = this.state.incidents.map((incident) => {
      if (incident.id !== id || incident.acknowledgedAt) return incident;
      acknowledged = { ...incident, acknowledgedAt: nowIso() };
      return acknowledged;
    });
    if (acknowledged) {
      const device = this.getDevice(acknowledged.deviceId);
      if (device) notifyIncident('acknowledged', acknowledged, device);
      this.schedulePersist();
    }
    return acknowledged;
  }

  /** Snapshot for the export endpoint; callers cannot mutate internal state. */
  exportState(): PersistedState {
    return JSON.parse(JSON.stringify(this.state)) as PersistedState;
  }
}
