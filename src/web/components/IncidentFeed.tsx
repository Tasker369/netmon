import type { Incident } from '../types';
import { relativeTime } from '../format';

export function IncidentFeed({
  incidents,
  onAcknowledge,
}: {
  incidents: Incident[];
  onAcknowledge: (id: string) => void;
}) {
  const sorted = [...incidents].sort((a, b) => {
    const aOpen = a.resolvedAt ? 1 : 0;
    const bOpen = b.resolvedAt ? 1 : 0;
    return aOpen - bOpen || Date.parse(b.openedAt) - Date.parse(a.openedAt);
  });

  if (sorted.length === 0) {
    return <div className="empty-state compact">No incidents recorded yet.</div>;
  }

  return (
    <ul className="incident-list">
      {sorted.slice(0, 12).map((incident) => (
        <li key={incident.id} className={`incident ${incident.resolvedAt ? 'resolved' : ''}`}>
          <div className="incident-top">
            <span className={`severity severity-${incident.severity}`}>
              {incident.resolvedAt ? 'RESOLVED' : incident.severity.toUpperCase()}
            </span>
            <span className="muted">{relativeTime(incident.openedAt)}</span>
          </div>
          <div className="incident-device">{incident.deviceName}</div>
          <div className="incident-message">{incident.message}</div>
          {!incident.resolvedAt && (
            <button
              className="text-button"
              disabled={Boolean(incident.acknowledgedAt)}
              onClick={() => onAcknowledge(incident.id)}
            >
              {incident.acknowledgedAt ? 'Acknowledged' : 'Acknowledge'}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
