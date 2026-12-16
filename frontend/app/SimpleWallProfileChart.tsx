"use client";

import { memo, useState, useMemo } from "react";
import { Shell, RED, GREEN } from "./OiCharts";

export type WallProfileSignal = "RESISTANCE_BUILDING" | "SUPPORT_BUILDING" | "BULLISH_BREAKOUT" | "BEARISH_BREAKDOWN" | "UNWINDING" | null;

export type WallProfileData = {
  strike: number;
  label: string;
  isATM: boolean;
  ceNet: number;
  peNet: number;
  ceAdded: number;
  ceClosed: number;
  peAdded: number;
  peClosed: number;
  peItmNet: number;
  ceOtmNet: number;
  signal?: WallProfileSignal;
};

const fmt = (n: number) => {
  if (Math.abs(n) >= 100000) return `${(n / 100000).toFixed(2)}L`;
  return n.toLocaleString();
};

export const SimpleWallProfileChart = memo(function WallProfileChart({
  allHistory,
  currentOi,
  atmStrike,
  spotPrice,
  strikeStep = 50,
  depth = 4,
}: {
  allHistory: { time: number; oi: Record<string, number> }[];
  currentOi?: Record<string, number>;
  atmStrike: number | null;
  spotPrice?: number;
  strikeStep?: number;
  depth?: number;
}) {
  const history = allHistory;
  const [windowMinutes, setWindowMinutes] = useState(10);
  const [depthStrikes, setDepthStrikes] = useState(depth);
  const REFRESH_SECONDS = 10;
  const [secondsToNextRefresh, setSecondsToNextRefresh] =
    useState(REFRESH_SECONDS);
  const lookbackOptions = [5, 10, 15, 20, 30];
  const depthOptions = [2, 3, 4, 5];

  const getSymbol = (strike: number, type: "CE" | "PE") => {
    for (const snap of history) {
      for (const sym of Object.keys(snap.oi)) {
        if (sym.includes(`${strike}${type}`) || sym.includes(`${strike}00${type}`)) {
          return sym;
        }
      }
    }
    return null;
  };

  const wallData = useMemo((): WallProfileData[] => {
    if (!atmStrike || history.length < 2) return [];

    const targetTime = Date.now() - windowMinutes * 60 * 1000;
    const recent = history.filter((s) => s.time >= targetTime);
    if (recent.length < 2) return [];

    const strikes: number[] = [];
    for (let i = depthStrikes; i >= 1; i--) strikes.push(atmStrike - i * strikeStep);
    strikes.push(atmStrike);
    for (let i = 1; i <= depthStrikes; i++) strikes.push(atmStrike + i * strikeStep);

    return strikes.map((strike) => {
      const ceSym = getSymbol(strike, "CE");
      const peSym = getSymbol(strike, "PE");

      let ceAdded = 0, ceClosed = 0, peAdded = 0, peClosed = 0;

      if (ceSym && peSym) {
        for (let i = 1; i < recent.length; i++) {
          const prev = recent[i - 1];
          const curr = recent[i];
          const ceDelta = (curr.oi[ceSym] ?? 0) - (prev.oi[ceSym] ?? 0);
          const peDelta = (curr.oi[peSym] ?? 0) - (prev.oi[peSym] ?? 0);

          if (ceDelta > 0) ceAdded += ceDelta; else ceClosed += -ceDelta;
          if (peDelta > 0) peAdded += peDelta; else peClosed += -peDelta;
        }
      }

      const isATM = strike === atmStrike;
      return {
        strike,
        label: `${strike}`,
        isATM,
        ceNet: ceAdded - ceClosed,
        peNet: peAdded - peClosed,
        ceAdded,
        ceClosed,
        peAdded,
        peClosed,
        peItmNet: peAdded - peClosed,
        ceOtmNet: ceAdded - ceClosed,
      };
    });
  }, [history, windowMinutes, atmStrike, strikeStep, depthStrikes]);

  const signals = useMemo(() => {
    const data = wallData;
    if (data.length === 0) return { center: null as WallProfileSignal, top: null as WallProfileSignal, bottom: null as WallProfileSignal };
    if (atmStrike === null) return { center: null as WallProfileSignal, top: null as WallProfileSignal, bottom: null as WallProfileSignal };

    const atmIdx = data.findIndex(d => d.isATM);
    if (atmIdx === -1) return { center: null, top: null, bottom: null };

    const resistanceStrikes = data.slice(atmIdx + 1, atmIdx + 4);
    const ceBuilding = resistanceStrikes.filter(d => d.ceNet > 0).length >= 2;

    const supportStrikes = data.slice(Math.max(0, atmIdx - 3), atmIdx);
    const peBuilding = supportStrikes.filter(d => d.peNet > 0).length >= 2;

    const priceUp = spotPrice !== undefined && spotPrice > atmStrike;
    const priceDown = spotPrice !== undefined && spotPrice < atmStrike;

    const atmData = data[atmIdx];
    const atmCeClosing = atmData.ceNet < 0;
    const atmPeClosing = atmData.peNet < 0;
    const atmCeAdding = atmData.ceNet > 0;
    const atmPeAdding = atmData.peNet > 0;

    let center: WallProfileSignal = null;
    if (priceUp && atmCeClosing && atmPeAdding) center = "BULLISH_BREAKOUT";
    else if (priceDown && atmPeClosing && atmCeAdding) center = "BEARISH_BREAKDOWN";
    else if (atmCeClosing && atmPeClosing) center = "UNWINDING";

    let top: WallProfileSignal = null;
    if (ceBuilding) top = "RESISTANCE_BUILDING";

    let bottom: WallProfileSignal = null;
    if (peBuilding) bottom = "SUPPORT_BUILDING";

    return { center, top, bottom };
  }, [wallData, atmStrike, spotPrice]);

  const dataWithSignals = useMemo(() => {
    if (wallData.length === 0) return wallData;
    const atmIdx = wallData.findIndex(d => d.isATM);
    return wallData.map((d, i) => {
      let signal: WallProfileSignal = null;
      if (i === atmIdx) signal = signals.center;
      else if (i > atmIdx && signals.top) signal = signals.top;
      else if (i < atmIdx && signals.bottom) signal = signals.bottom;
      return { ...d, signal };
    });
  }, [wallData, signals]);

  if (!atmStrike) {
    return (
      <Shell title="Chart 6 - Wall Profile (Resistance vs Support Flow)">
        <div className="flex h-[300px] items-center justify-center text-zinc-500">
          Waiting for ATM strike...
        </div>
      </Shell>
    );
  }

  const maxVal = Math.max(
    ...dataWithSignals.flatMap(d => [Math.abs(d.ceNet), Math.abs(d.peNet)]),
    1
  );

  return (
    <Shell
      title="Chart 6 - Wall Profile: Resistance (CE) vs Support (PE) Flow"
      subtitle="Bars extend right (CE/Resistance) and left (PE/Support) from ATM center. Length = Net Added over window."
    >
      <div className="mb-3 flex flex-wrap items-center gap-4">
        <label className="text-sm text-zinc-600 dark:text-zinc-400">Window:</label>
        <select
          value={windowMinutes}
          onChange={(e) => setWindowMinutes(Number(e.target.value))}
          className="rounded border border-zinc-300 bg-white px-3 py-1 text-sm dark:border-zinc-600 dark:bg-zinc-800"
        >
          {lookbackOptions.map((m) => (
            <option key={m} value={m}>{m} min</option>
          ))}
        </select>

        <label className="text-sm text-zinc-600 dark:text-zinc-400">Depth:</label>
        <select
          value={depthStrikes}
          onChange={(e) => setDepthStrikes(Number(e.target.value))}
          className="rounded border border-zinc-300 bg-white px-3 py-1 text-sm dark:border-zinc-600 dark:bg-zinc-800"
        >
          {depthOptions.map((d) => (
            <option key={d} value={d}>{d} strikes each side</option>
          ))}
        </select>

        {signals.top && (
          <span className="ml-auto px-3 py-1 rounded-full bg-red-100 text-red-700 text-sm font-medium dark:bg-red-900/30 dark:text-red-400">
            🔴 RESISTANCE BUILDING (CE adding at ATM+)
          </span>
        )}
        {signals.bottom && (
          <span className="ml-auto px-3 py-1 rounded-full bg-green-100 text-green-700 text-sm font-medium dark:bg-green-900/30 dark:text-green-400">
            🟢 SUPPORT BUILDING (PE adding at ATM-)
          </span>
        )}
        {signals.center === "BULLISH_BREAKOUT" && (
          <span className="ml-auto px-3 py-1 rounded-full bg-green-100 text-green-700 text-sm font-medium dark:bg-green-900/30 dark:text-green-400">
            🟢 BULLISH BREAKOUT: Price↑ + CE closing + PE adding at ATM
          </span>
        )}
        {signals.center === "BEARISH_BREAKDOWN" && (
          <span className="ml-auto px-3 py-1 rounded-full bg-red-100 text-red-700 text-sm font-medium dark:bg-red-900/30 dark:text-red-400">
            🔴 BEARISH BREAKDOWN: Price↓ + PE closing + CE adding at ATM
          </span>
        )}
        {signals.center === "UNWINDING" && (
          <span className="ml-auto px-3 py-1 rounded-full bg-zinc-100 text-zinc-700 text-sm font-medium dark:bg-zinc-800 dark:text-zinc-400">
            ⚪ UNWINDING: Both CE & PE closing at ATM
          </span>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[1000px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-zinc-200 dark:border-zinc-800">
              <th className="w-24 text-left py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">Strike</th>
              <th className="w-1/2 text-left py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">PE Support (←)</th>
              <th className="w-16 text-center py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">ATM</th>
              <th className="w-1/2 text-left py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">CE Resistance (→)</th>
              <th className="w-36 text-center py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">Net OI</th>
            </tr>
          </thead>
          <tbody>
            {dataWithSignals.map((d) => (
              <tr
                key={d.strike}
                className={`border-b border-zinc-100 dark:border-zinc-800/50 ${d.isATM ? "bg-zinc-50 dark:bg-zinc-900/50" : ""}`}
              >
                <td className="py-2 px-3 font-mono font-medium text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                  {d.label} {d.isATM && <span className="ml-1 px-1.5 py-0.5 text-xs rounded bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400">ATM</span>}
                  {d.signal === "RESISTANCE_BUILDING" && <span className="ml-1 px-1.5 py-0.5 text-xs rounded bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400">🔴</span>}
                  {d.signal === "SUPPORT_BUILDING" && <span className="ml-1 px-1.5 py-0.5 text-xs rounded bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400">🟢</span>}
                  {d.signal === "BULLISH_BREAKOUT" && <span className="ml-1 px-1.5 py-0.5 text-xs rounded bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400">🟢⬆</span>}
                  {d.signal === "BEARISH_BREAKDOWN" && <span className="ml-1 px-1.5 py-0.5 text-xs rounded bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400">🔴⬇</span>}
                  {d.signal === "UNWINDING" && <span className="ml-1 px-1.5 py-0.5 text-xs rounded bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-400">⚪</span>}
                </td>

                <td className="py-2 px-3">
                  <div className="relative h-8 flex items-center justify-end">
                    {d.peNet !== 0 && (
                      <div
                        className={`h-full rounded-l transition-all duration-300 flex items-center justify-end pr-2 ${d.peNet > 0 ? "bg-gradient-to-r from-green-600 to-green-400" : "bg-gradient-to-r from-red-600 to-red-400"
                          }`}
                        style={{
                          width: `${Math.min(Math.abs(d.peNet) / maxVal * 100, 100)}%`,
                          minWidth: Math.abs(d.peNet) > 0 ? "8px" : "0",
                        }}
                        title={`PE Added: ${fmt(d.peAdded)} | PE Closed: ${fmt(d.peClosed)} | Net: ${fmt(d.peNet)}`}
                      />
                    )}
                    <span className="absolute right-2 z-10 bg-black/70 backdrop-blur text-white text-xs font-mono font-medium px-2 py-0.5 rounded shadow-sm pointer-events-none">
                      {fmt(d.peAdded)}A / {fmt(d.peClosed)}C / {fmt(d.peNet)}
                    </span>
                  </div>
                </td>

                <td className="py-2 px-3 text-center relative">
                  <div className="relative">
                    <div className="absolute left-1/2 top-0 bottom-0 w-px bg-zinc-300 dark:bg-zinc-700" />
                    {d.isATM && (
                      <div className="relative z-10 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-200 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700">
                        <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">SPOT</span>
                        {spotPrice !== undefined && <span className="text-xs font-mono text-zinc-700 dark:text-zinc-300">{spotPrice}</span>}
                      </div>
                    )}
                  </div>
                </td>

                <td className="py-2 px-3">
                  <div className="relative h-8 flex items-center justify-start">
                    {d.ceNet !== 0 && (
                      <div
                        className={`h-full rounded-r transition-all duration-300 flex items-center justify-start pl-2 ${d.ceNet > 0 ? "bg-gradient-to-r from-red-600 to-red-400" : "bg-gradient-to-r from-green-600 to-green-400"
                          }`}
                        style={{
                          width: `${Math.min(Math.abs(d.ceNet) / maxVal * 100, 100)}%`,
                          minWidth: Math.abs(d.ceNet) > 0 ? "8px" : "0",
                        }}
                        title={`CE Added: ${fmt(d.ceAdded)} | CE Closed: ${fmt(d.ceClosed)} | Net: ${fmt(d.ceNet)}`}
                      />
                    )}
                    <span className="absolute left-2 z-10 bg-black/70 backdrop-blur text-white text-xs font-mono font-medium px-2 py-0.5 rounded shadow-sm pointer-events-none">
                      {fmt(d.ceAdded)}A / {fmt(d.ceClosed)}C / {fmt(d.ceNet)}
                    </span>
                  </div>
                </td>

                {/* Net OI: window flow totals — PE ITM side (ATM, ATM-1, ATM-2) / CE OTM side (ATM, ATM+1, ATM+2) */}
                <td className="py-2 px-3 text-center">
                  {d.isATM ? (
                    <div
                      className="inline-flex items-center gap-2 px-2 py-0.5 rounded-full bg-zinc-200 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700"
                      title={`PE Net OI (ATM + ATM-${strikeStep} + ATM-${2 * strikeStep}, ITM): ${fmt(d.peItmNet)} · CE Net OI (ATM + ATM+${strikeStep} + ATM+${2 * strikeStep}, OTM): ${fmt(d.ceOtmNet)} — sums of window Added − Closed flow`}
                    >
                      <span className="text-xs font-mono text-green-700 dark:text-green-400">
                        PE: {fmt(d.peItmNet)}
                      </span>
                      <span className="text-xs font-mono text-red-700 dark:text-red-400">
                        CE: {fmt(d.ceOtmNet)}
                      </span>
                    </div>
                  ) : (
                    <span className="text-xs text-zinc-400 dark:text-zinc-600">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-6 text-xs text-zinc-600 dark:text-zinc-400">
        <div className="flex items-center gap-2">
          <div className="w-6 h-3 rounded-l bg-gradient-to-r from-green-600 to-green-400" />
          <span>PE Support Building (Net Added ▲)</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-6 h-3 rounded-l bg-gradient-to-r from-red-600 to-red-400" />
          <span>PE Support Unwinding (Net Closed ▼)</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-6 h-3 rounded-r bg-gradient-to-r from-red-600 to-red-400" />
          <span>CE Resistance Building (Net Added ▲)</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-6 h-3 rounded-r bg-gradient-to-r from-green-600 to-green-400" />
          <span>CE Resistance Unwinding (Net Closed ▼)</span>
        </div>
      </div>
    </Shell>
  );
});
