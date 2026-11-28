import type { DeviceView } from '../types';
import { relativeTime } from '../format';
import { Sparkline } from './Sparkline';
import { StatusPill } from './StatusPill';

export function DeviceTable({
  devices,
  selectedId,
  busyId,
  onSelect,
  onCheck,
  onToggle,
  onDelete,
}: {
  devices: DeviceView[];
  selectedId: string | null;
  busyId: string | null;
  onSelect: (id: string) => void;
  onCheck: (id: string) => void;
  onToggle: (device: DeviceView) => void;
  onDelete: (id: string) => void;
}) {
  if (devices.length === 0) {
    return <div className="empty-state">No devices match this view. Try another filter or add a device.</div>;
  }

  return (
    <div className="table-scroll">
      <table className="device-table">
        <thead>
          <tr>
            <th>Device</th>
            <th>Site</th>
            <th>Type</th>
            <th>Status</th>
            <th>Latency / trend</th>
            <th>Uptime</th>
            <th>Last check</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {devices.map((device) => (
            <tr
              key={device.id}
              className={selectedId === device.id ? 'selected' : ''}
              onClick={() => onSelect(device.id)}
            >
              <td>
                <div className="device-name">{device.name}</div>
                <div className="device-host">
                  {device.host}
                  {device.checkType !== 'simulated' && device.port ? `:${device.port}` : ''}
                </div>
              </td>
              <td>{device.site}</td>
              <td>
                <span className="kind-tag">{device.checkType === 'simulated' ? `sim · ${device.simProfile}` : device.checkType}</span>
              </td>
              <td>
                <StatusPill
                  status={device.status}
                  title={
                    device.status === 'failing'
                      ? `${device.failureCount} consecutive failure(s) — incident opens after 2`
                      : undefined
                  }
                />
                {device.lastCheck && !device.lastCheck.ok && (
                  <div className="error-hint" title={device.lastCheck.error}>
                    {device.lastCheck.error}
                  </div>
                )}
              </td>
              <td>
                <div className="latency-cell">
                  <Sparkline
                    values={device.history.map((check) => check.latencyMs)}
                    status={device.status}
                  />
                  <span className="latency-value">
                    {device.lastCheck?.latencyMs !== null && device.lastCheck?.latencyMs !== undefined
                      ? `${device.lastCheck.latencyMs}ms`
                      : '—'}
                  </span>
                </div>
              </td>
              <td>{device.uptimePct === null ? '—' : `${device.uptimePct}%`}</td>
              <td className="muted">{relativeTime(device.lastCheck?.timestamp)}</td>
              <td>
                <div className="row-actions">
                  <button
                    className="icon-button"
                    title="Run check now"
                    disabled={busyId === device.id}
                    onClick={(event) => {
                      event.stopPropagation();
                      onCheck(device.id);
                    }}
                  >
                    ↻
                  </button>
                  <button
                    className="icon-button"
                    title={device.enabled ? 'Disable device' : 'Enable device'}
                    onClick={(event) => {
                      event.stopPropagation();
                      onToggle(device);
                    }}
                  >
                    {device.enabled ? '⏸' : '▶'}
                  </button>
                  <button
                    className="icon-button danger"
                    title="Delete device"
                    onClick={(event) => {
                      event.stopPropagation();
                      onDelete(device.id);
                    }}
                  >
                    ✕
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
