const colors: Record<string, string> = {
  up: '#34d399',
  down: '#f87171',
  degraded: '#fbbf24',
  unknown: '#94a3b8',
  disabled: '#64748b',
};

export function Sparkline({
  values,
  status = 'up',
  width = 104,
  height = 30,
}: {
  values: Array<number | null>;
  status?: string;
  width?: number;
  height?: number;
}) {
  const numbers = values.filter((value): value is number => typeof value === 'number');
  if (numbers.length < 2) {
    return <div className="sparkline-empty">no data</div>;
  }

  const max = Math.max(...numbers, 1);
  const min = Math.min(...numbers, 0);
  const span = Math.max(1, max - min);
  const points = numbers
    .map((value, index) => {
      const x = (index / (numbers.length - 1)) * (width - 2) + 1;
      const y = height - 3 - ((value - min) / span) * (height - 7);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const color = colors[status] ?? colors.up!;

  return (
    <svg className="sparkline" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <polyline points={points} fill="none" stroke={color} strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={width - 1} cy={Number(points.split(' ').at(-1)!.split(',')[1])} r="2.2" fill={color} />
    </svg>
  );
}
