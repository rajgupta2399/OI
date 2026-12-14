"use client";

import { memo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export type ChartRow = {
  strike: number;
  ceOi: number | null;
  ceOich: number | null;
  peOi: number | null;
  peOich: number | null;
};

export type DeltaRow = {
  strike: number;
  ceDelta: number | null;
  peDelta: number | null;
  net: number | null; // peDelta - ceDelta (positive = bullish)
};

// For DEX/GEX Exposure Charts
export type ExposureRow = {
  strike: number;
  ceOi: number | null;
  peOi: number | null;
  ceDelta: number | null;
  peDelta: number | null;
  ceGamma: number | null;
  peGamma: number | null;
  // Derived exposure metrics
  ceDex: number | null; // CE Delta Exposure = CE OI × CE Delta
  peDex: number | null; // PE Delta Exposure = PE OI × PE Delta
  ceGex: number | null; // CE Gamma Exposure = CE OI × CE Gamma
  peGex: number | null; // PE Gamma Exposure = PE OI × PE Gamma
  netDex: number; // Net DEX = PE Dex - CE Dex (positive = bullish bias)
  netGex: number; // Net GEX = PE GEX - CE GEX (positive = bullish gamma)
};

// For Chart 4: history of 5-min delta snapshots
export type DeltaHistoryItem = {
  time: Date;
  ceDelta: number;
  peDelta: number;
  net: number; // peDelta - ceDelta
};

export const RED = "#ef4444";
export const RED_LIGHT = "#fca5a5";
export const GREEN = "#22c55e";
export const GREEN_LIGHT = "#86efac";

function fmt(n: number | null | undefined) {
  if (n === null || n === undefined) return "-";
  const abs = Math.abs(n);
  if (abs >= 10000000) return `${(n / 10000000).toFixed(2)}Cr`;
  if (abs >= 100000) return `${(n / 100000).toFixed(2)}L`;
  return n.toLocaleString();
}

export function Shell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="mb-3 flex items-center justify-between text-sm">
        <span className="font-medium text-zinc-700 dark:text-zinc-300">
          {title}
        </span>
        {subtitle && <span className="text-zinc-500">{subtitle}</span>}
      </div>
      {children}
    </div>
  );
}

function Common({
  atmStrike,
  spotPrice,
}: {
  atmStrike: number | null;
  spotPrice?: number;
}) {
  return (
    <>
      <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
      <XAxis
        dataKey="strike"
        tick={{ fontSize: 11, fill: "#a1a1aa" }}
        interval={0}
      />
      <YAxis tick={{ fontSize: 11, fill: "#a1a1aa" }} tickFormatter={fmt} />
      <Tooltip
        labelFormatter={(l) => `Strike ${l}`}
        formatter={(v: any) => fmt(Number(v))}
        contentStyle={{
          backgroundColor: "#18181b",
          border: "none",
          borderRadius: 8,
          color: "#fff",
        }}
      />
      <Legend wrapperStyle={{ fontSize: 12 }} />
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
    </>
  );
}

// ---------- Chart 1: 4 bars per strike, fully static ----------
export const OiAndChangeChart = memo(function OiAndChangeChart({
  rows,
  spotPrice,
  atmStrike,
}: {
  rows: ChartRow[];
  spotPrice?: number;
  atmStrike: number | null;
}) {
  return (
    <Shell title="Chart 1 - OI + OI Change (since prev close)">
      <ResponsiveContainer width="100%" height={340}>
        <BarChart data={rows} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
          <Common atmStrike={atmStrike} spotPrice={spotPrice} />
          <Bar dataKey="ceOi" name="CE OI" fill={RED} isAnimationActive={false} />
          <Bar dataKey="ceOich" name="CE OI Chg" fill={RED_LIGHT} isAnimationActive={false} />
          <Bar dataKey="peOi" name="PE OI" fill={GREEN} isAnimationActive={false} />
          <Bar dataKey="peOich" name="PE OI Chg" fill={GREEN_LIGHT} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </Shell>
  );
});

// ---------- Chart 2: OI change only; animates only when values change ----------
export const OiChangeOnlyChart = memo(function OiChangeOnlyChart({
  rows,
  spotPrice,
  atmStrike,
}: {
  rows: ChartRow[];
  spotPrice?: number;
  atmStrike: number | null;
}) {
  return (
    <Shell title="Chart 2 - OI Change only (since prev close)">
      <ResponsiveContainer width="100%" height={300}>
        <BarChart data={rows} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
          <Common atmStrike={atmStrike} spotPrice={spotPrice} />
          <Bar dataKey="ceOich" name="CE OI Chg" fill={RED} animationDuration={500} />
          <Bar dataKey="peOich" name="PE OI Chg" fill={GREEN} animationDuration={500} />
        </BarChart>
      </ResponsiveContainer>
    </Shell>
  );
});

// ---------- Chart 3: 5-min OI delta per strike (2 bars: CE & PE) ----------
export const DeltaChart = memo(function DeltaChart({
  rows,
  spotPrice,
  atmStrike,
  minutes,
  ready,
  collected,
}: {
  rows: DeltaRow[];
  spotPrice?: number;
  atmStrike: number | null;
  minutes: number;
  ready: boolean;
  collected: number;
}) {
  const title = `Chart 3 - 5-min OI delta per strike (last ${minutes} min)`;

  if (!ready) {
    return (
      <Shell title={title}>
        <div className="flex h-[300px] items-center justify-center text-sm text-zinc-500">
          Collecting data... {Math.min(collected, minutes).toFixed(0)} / {minutes} min
        </div>
      </Shell>
    );
  }

  return (
    <Shell
      title={title}
      subtitle="2 bars per strike: CE delta (red = Call building/bearish) & PE delta (green = Put building/bullish)"
    >
      <ResponsiveContainer width="100%" height={320}>
        <BarChart data={rows} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
          <Common atmStrike={atmStrike} spotPrice={spotPrice} />
          <Bar dataKey="ceDelta" name="CE delta (last 5m)" fill={RED} animationDuration={500} />
          <Bar dataKey="peDelta" name="PE delta (last 5m)" fill={GREEN} animationDuration={500} />
        </BarChart>
      </ResponsiveContainer>
    </Shell>
  );
});

// ---------- Chart 7: SmartFlow Signal Matrix ----------
// export type SmartFlowData = {
//   strike: number;
//   label: string;
//   isATM: boolean;
//   gex: number;
//   conviction: number;
//   ivSkew: number;
//   pcr: number;
//   score: number;
//   signal: string | null;
// };

// export const SmartFlowSignalChart = memo(function SmartFlowSignalChart({
//   rows,
//   spotPrice,
//   atmStrike,
// }: {
//   rows: any[];
//   spotPrice?: number;
//   atmStrike: number | null;
// }) {
//   if (!spotPrice || !atmStrike || rows.length === 0) {
//     return (
//       <Shell title="Chart 7 - SmartFlow Signal Matrix">
//         <div className="flex h-[300px] items-center justify-center text-zinc-500">
//           Waiting for spot &amp; ATM...
//         </div>
//       </Shell>
//     );
//   }

//   const contractMultiplier = 50;
//   const gex = (gamma: number | null, oi: number | null) =>
//     gamma && oi ? gamma * oi * spotPrice! * spotPrice! * contractMultiplier * 0.01 : 0;
//   const sign = (n: number | null) => (n === null || n === 0 ? 0 : n > 0 ? 1 : -1);

//   const perStrike = rows.map((r) => {
//     const ceGamma = r.ceGamma ?? 0;
//     const peGamma = r.peGamma ?? 0;
//     const ceOi = r.ceOi ?? 0;
//     const peOi = r.peOi ?? 0;
//     const ceOich = r.ceOich ?? 0;
//     const peOich = r.peOich ?? 0;
//     const gexNet = gex(ceGamma, ceOi) - gex(peGamma, peOi);
//     const spotMove = sign(spotPrice - atmStrike);
//     const conviction = (sign(ceOich) * spotMove * Math.abs(ceOich) / 1000) + (sign(peOich) * spotMove * Math.abs(peOich) / 1000);
//     const ivSkew = r.ceIv !== null && r.peIv !== null ? r.peIv - r.ceIv : (peOi - ceOi) / 1000;
//     const pcr = ceOi > 0 ? peOi / ceOi : 0;

//     let score = 0;
//     const gexNorm = gexNet / 1_000_000_000;
//     if (gexNorm > 50 && r.strike > spotPrice) score += 25;
//     if (gexNorm < -50 && r.strike < spotPrice) score += 25;
//     if (gexNorm < -50 && r.strike > spotPrice) score -= 25;
//     if (gexNorm > 50 && r.strike < spotPrice) score -= 25;
//     if (conviction > 10 && r.strike > spotPrice) score += 25;
//     if (conviction < -10 && r.strike < spotPrice) score += 25;
//     if (ivSkew < -5 && r.strike > spotPrice) score += 25;
//     if (ivSkew > 5 && r.strike < spotPrice) score += 25;
//     if (pcr > 1.2 && r.strike < spotPrice) score += 25;
//     if (pcr < 0.8 && r.strike > spotPrice) score += 25;
//     if (spotPrice > atmStrike && r.strike >= spotPrice) score += 25;
//     if (spotPrice < atmStrike && r.strike <= spotPrice) score -= 25;

//     score = Math.max(-100, Math.min(100, score));
//     let signal: string | null = null;
//     if (score >= 40 && spotPrice > atmStrike) signal = "BUY";
//     else if (score <= -40 && spotPrice < atmStrike) signal = "SELL";
//     else if (score >= 30 && r.strike > spotPrice && gexNorm > 0) signal = "RESIST";
//     else if (score <= -30 && r.strike < spotPrice && gexNorm < 0) signal = "SUPPORT";
//     else signal = "—";

//     return { strike: r.strike, label: `${r.strike}`, isATM: r.strike === atmStrike, gex: gexNorm, conviction, ivSkew, pcr, score, signal };
//   });

//   const totalScore = perStrike.reduce((s, d) => s + d.score, 0) / perStrike.length;
//   const badge = totalScore >= 30 ? "BULLISH_SIGNAL" : totalScore <= -30 ? "BEARISH_SIGNAL" : "NEUTRAL";
//   const badgeStyle = badge === "BULLISH_SIGNAL" ? "bg-green-100 text-green-800" : badge === "BEARISH_SIGNAL" ? "bg-red-100 text-red-800" : "bg-zinc-200 text-zinc-700";

//   return (
//     <Shell title="Chart 7 - SmartFlow Signal Matrix">
//       <div className="mb-3 flex items-center gap-4 text-sm">
//         <span className={`px-3 py-1 rounded-full font-semibold ${badgeStyle}`}>{badge}</span>
//         {spotPrice !== undefined && <span className="text-zinc-500 dark:text-zinc-400">Spot {spotPrice.toFixed(2)}</span>}
//       </div>
//       <div className="overflow-x-auto">
//         <table className="w-full min-w-[700px] border-collapse text-sm">
//           <thead>
//             <tr className="border-b border-zinc-200 dark:border-zinc-800">
//               <th className="w-20 text-left py-2 px-3 font-medium text-zinc-500">Strike</th>
//               <th className="w-24 text-left py-2 px-3 font-medium text-zinc-500">GEX (B)</th>
//               <th className="w-24 text-left py-2 px-3 font-medium text-zinc-500">Flow</th>
//               <th className="w-20 text-left py-2 px-3 font-medium text-zinc-500">PCR</th>
//               <th className="w-32 text-left py-2 px-3 font-medium text-zinc-500">Signal</th>
//             </tr>
//           </thead>
//           <tbody>
//             {perStrike.map((d) => (
//               <tr key={d.strike} className={`border-b border-zinc-100 dark:border-zinc-800/50 ${d.isATM ? "bg-zinc-50 dark:bg-zinc-900/50" : ""}`}>
//                 <td className="py-2 px-3 font-mono font-medium text-zinc-700 dark:text-zinc-300">{d.label} {d.isATM && <span className="text-xs text-blue-500 ml-1">ATM</span>}</td>
//                 <td className="py-2 px-3 font-mono text-zinc-700 dark:text-zinc-300">{d.gex.toFixed(1)}</td>
//                 <td className="py-2 px-3 font-mono text-zinc-700 dark:text-zinc-300">{d.conviction.toFixed(0)}</td>
//                 <td className="py-2 px-3 font-mono text-zinc-700 dark:text-zinc-300">{d.pcr.toFixed(1)}</td>
//                 <td className="py-2 px-3 font-bold">
//                   <span className={d.signal === "BUY" ? "text-green-600" : d.signal === "SELL" ? "text-red-600" : "text-zinc-400"}>&#160;{d.signal}&#160;</span>
//                 </td>
//               </tr>
//             ))}
//           </tbody>
//         </table>
//       </div>
//     </Shell>
//   );
// });