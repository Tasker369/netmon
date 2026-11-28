import type { DeviceStatus } from '../types';

const labels: Record<DeviceStatus, string> = {
  up: 'Up',
  failing: 'Failing',
  down: 'Down',
  degraded: 'Degraded',
  unknown: 'Unknown',
  disabled: 'Disabled',
};

export function StatusPill({ status, title }: { status: DeviceStatus; title?: string }) {
  return (
    <span className={`status-pill status-${status}`} title={title}>
      <span className="status-dot" />
      {labels[status]}
    </span>
  );
}
