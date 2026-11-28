import type { CheckResult, DeviceView } from '../types';

export function HistoryChart({ device }: { device: DeviceView }) {
  const checks: CheckResult[] = device.history.slice(-40);
  const values = checks.map((check) => check.latencyMs ?? 0);
  const max = Math.max(device.latencyWarnMs, ...values, 1) * 1.1;
  const width = 720;
  const height = 150;
  const point = (value: number, index: number): string => {
    const x = checks.length < 2 ? width / 2 : (index / (checks.length - 1)) * (width - 8) + 4;
    const y = height - 8 - (value / max) * (height - 20);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  };
  const line = values.map(point).join(' ');
  const thresholdY = (height - 8 - (device.latencyWarnMs / max) * (height - 20)).toFixed(1);

  return (
    <div className="history-chart">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="Latency history">
        <line x1="0" y1={thresholdY} x2={width} y2={thresholdY} className="chart-threshold" strokeDasharray="5 5" />
        {line && <polyline points={line} className="chart-line" fill="none" />}
        {checks.map((check, index) => (
          <circle
            key={`${check.timestamp}-${index}`}
            cx={Number(point(values[index]!, index).split(',')[0])}
            cy={Number(point(values[index]!, index).split(',')[1])}
            r={check.ok ? 2 : 3.4}
            className={check.ok ? 'chart-point' : 'chart-point chart-point-failed'}
          />
        ))}
      </svg>
      <div className="chart-legend">
        <span>Last {checks.length} checks</span>
        <span className="legend-threshold">Warning threshold: {device.latencyWarnMs}ms</span>
        <span>Peak: {values.length ? Math.max(...values) : 0}ms</span>
      </div>
    </div>
  );
}
