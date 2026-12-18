interface HeavyChartProps {
  points: number[];
}

export default function HeavyChart({ points }: HeavyChartProps) {
  return (
    <ol>
      {points.map((point) => (
        <li key={point}>{point}</li>
      ))}
    </ol>
  );
}
