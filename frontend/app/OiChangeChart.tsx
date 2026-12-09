"use client";

import {
  Bar,
  BarChart,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

type ChartRow = {
  strike: number;
  ceOich: number | null;
  peOich: number | null;
};

const TEAL = "#14b8a6"; // positive / OI increasing
const ORANGE = "#f97316"; // negative / OI decreasing

function colorFor(value: number | null) {
  if (value === null) return "#71717a"; // no data for this strike/side
  return value >= 0 ? TEAL : ORANGE;
}

export default function OiChangeChart({
  rows,
  spotPrice,
}: {
  rows: ChartRow[];
  spotPrice?: number;
}) {
  // Find the strike closest to the current spot price, to draw a
  // vertical reference line/label like "NIFTY 25743.75".
  let atmStrike: number | null = null;
  if (spotPrice !== undefined && rows.length > 0) {
    atmStrike = rows.reduce((closest, row) =>
      Math.abs(row.strike - spotPrice) < Math.abs(closest.strike - spotPrice)
        ? row
        : closest
    ).strike;
  }

  const totalCe = rows.reduce((sum, r) => sum + (r.ceOich || 0), 0);
  const totalPe = rows.reduce((sum, r) => sum + (r.peOich || 0), 0);

  function formatLakhs(n: number) {
    const lakhs = n / 100000;
    return `${lakhs.toFixed(2)}L`;
  }

  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="mb-3 flex items-center justify-between text-sm">
        <span className="font-medium text-zinc-700 dark:text-zinc-300">
          Cumulative OI Change
        </span>
        <div className="flex gap-4">
          <span style={{ color: ORANGE }}>Call: {formatLakhs(totalCe)}</span>
          <span style={{ color: TEAL }}>Put: {formatLakhs(totalPe)}</span>
        </div>
      </div>

      <ResponsiveContainer width="100%" height={320}>
        <BarChart data={rows} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
          <XAxis
            dataKey="strike"
            tick={{ fontSize: 11, fill: "#a1a1aa" }}
            angle={-45}
            textAnchor="end"
            height={60}
            interval={0}
          />
          <YAxis tick={{ fontSize: 11, fill: "#a1a1aa" }} />
          <Tooltip
            labelFormatter={(label) => `Strike ${label}`}
            contentStyle={{
              backgroundColor: "#18181b",
              border: "none",
              borderRadius: 8,
              color: "#fff",
            }}
          />
          <ReferenceLine y={0} stroke="#52525b" />
          {atmStrike !== null && (
            <ReferenceLine
              x={atmStrike}
              stroke="#e4e4e7"
              strokeDasharray="4 4"
              label={{
                value: spotPrice ? `NIFTY ${spotPrice}` : "Spot",
                position: "insideTop",
                fill: "#e4e4e7",
                fontSize: 11,
              }}
            />
          )}
          <Bar dataKey="ceOich" name="Call OI Chg">
            {rows.map((row, i) => (
              <Cell key={`ce-${i}`} fill={colorFor(row.ceOich)} />
            ))}
          </Bar>
          <Bar dataKey="peOich" name="Put OI Chg">
            {rows.map((row, i) => (
              <Cell key={`pe-${i}`} fill={colorFor(row.peOich)} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}