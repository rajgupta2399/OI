"use client";

import { memo, useState, useMemo } from "react";
import { Shell } from "./OiCharts";

export type MarketStructureSignal = "BUY_FLOW" | "SELL_FLOW" | "NEUTRAL" | null;

export const MarketStructureChart = memo(function MarketStructureChart({
  allHistory,
  spotPrice,
  atmStrike,
}: {
  allHistory: { time: number; oi: Record<string, number> }[];
  spotPrice?: number;
  atmStrike: number | null;
}) {
  const [windowMinutes, setWindowMinutes] = useState(5);
  const lookbackOptions = [5, 10, 15, 20, 30];

  const chartData = useMemo(() => {
    if (!atmStrike || !spotPrice || allHistory.length < 2) return [];

    const targetTime = Date.now() - windowMinutes * 60 * 1000;
    const recent = allHistory.filter((s) => s.time >= targetTime);
    if (recent.length < 2) return [];

    const startSnap = recent[0];
    const endSnap = recent[recent.length - 1];

    const symbols = Object.keys(endSnap.oi);
    // Extract last 5 digits as strike. Adjust regex if Fyers symbols have different strike lengths
    const strikes = Array.from(new Set(symbols.map(s => parseInt(s.slice(-7, -2))))).sort((a, b) => a - b);

    return strikes.map(strike => {
      // Look for symbols ending in the strike number
      const ceSym = symbols.find(s => s.includes(`${strike}CE`));
      const peSym = symbols.find(s => s.includes(`${strike}PE`));

      const ceAdded = ceSym ? Math.max(0, (endSnap.oi[ceSym] || 0) - (startSnap.oi[ceSym] || 0)) : 0;
      const ceClosed = ceSym ? Math.max(0, (startSnap.oi[ceSym] || 0) - (endSnap.oi[ceSym] || 0)) : 0;
      const peAdded = peSym ? Math.max(0, (endSnap.oi[peSym] || 0) - (startSnap.oi[peSym] || 0)) : 0;
      const peClosed = peSym ? Math.max(0, (startSnap.oi[peSym] || 0) - (endSnap.oi[peSym] || 0)) : 0;

      const netCe = ceAdded - ceClosed;
      const netPe = peAdded - peClosed;

      const isITM_PE = strike < spotPrice; // For Puts, strike < spot is ITM
      const isITM_CE = strike > spotPrice; // For Calls, strike > spot is ITM

      let signal: MarketStructureSignal = "NEUTRAL";

      // BUY LOGIC: PE Adding + CE Unwinding (ITM Strength)
      if (netPe > 0 && netCe < 0) signal = "BUY_FLOW";
      // SELL LOGIC: CE Adding + PE Unwinding (ITM Strength)
      else if (netCe > 0 && netPe < 0) signal = "SELL_FLOW";

      return { strike, ceAdded, ceClosed, peAdded, peClosed, netCe, netPe, isITM_PE, isITM_CE, signal };
    });
  }, [allHistory, windowMinutes, atmStrike, spotPrice]);

  const fmt = (n: number) => Math.abs(n) >= 100000 ? `${(n / 100000).toFixed(2)}L` : n.toLocaleString();

  return (
    <Shell title="Chart 8 - Market Structure (Price/OI Flow)" subtitle="Analyze ITM vs OTM flow to detect institutional bias.">
      <div className="mb-4 flex items-center gap-4">
        <label className="text-sm text-zinc-400">Time Window:</label>
        <select value={windowMinutes} onChange={(e) => setWindowMinutes(Number(e.target.value))} className="bg-zinc-800 rounded px-2 py-1 text-sm text-white border border-zinc-700">
          {lookbackOptions.map(m => <option key={m} value={m}>{m} min</option>)}
        </select>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-xs text-zinc-300">
          <thead>
            <tr className="border-b border-zinc-700">
              <th className="p-2 text-left">Strike</th>
              <th className="p-2">PE (Added/Closed)</th>
              <th className="p-2">CE (Added/Closed)</th>
              <th className="p-2">Bias</th>
            </tr>
          </thead>
          <tbody>
            {chartData.map(d => (
              <tr key={d.strike} className={`border-b border-zinc-800 ${d.strike === atmStrike ? "bg-zinc-900" : ""}`}>
                <td className="p-2 font-mono">
                  {d.strike}
                  {d.isITM_PE && <span className="ml-1 text-[10px] text-green-500">(ITM PE)</span>}
                  {d.isITM_CE && <span className="ml-1 text-[10px] text-red-500">(ITM CE)</span>}
                </td>
                <td className="p-2 text-right">
                  <span className="text-green-400">{fmt(d.peAdded)}A</span> / <span className="text-red-400">{fmt(d.peClosed)}C</span>
                </td>
                <td className="p-2 text-right">
                  <span className="text-green-400">{fmt(d.ceAdded)}A</span> / <span className="text-red-400">{fmt(d.ceClosed)}C</span>
                </td>
                <td className="p-2 text-center">
                  {d.signal === "BUY_FLOW" && <span className="px-2 py-0.5 rounded bg-green-900/50 text-green-300 font-bold">BUY</span>}
                  {d.signal === "SELL_FLOW" && <span className="px-2 py-0.5 rounded bg-red-900/50 text-red-300 font-bold">SELL</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
});
