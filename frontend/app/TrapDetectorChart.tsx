"use client";

import { memo, useMemo, useState } from "react";
import { Shell } from "./OiCharts";

// Chart 9 - Trap Detector (standalone; does not modify Charts 1, 2, 3, 6, 7 or 8)
// It recomputes Added/Closed/Net per strike from OI history (same method as
// Chart 6) and then filters that flow by where spot sits relative to each
// strike, so "green PE bars" only count as support when spot is ABOVE the
// strike. PE building at/above spot = trapped put writers (liquidation risk).

export type TrapDetectorSignal =
  | "TRAP_LIQUIDATION"
  | "TRAP_SHORT_SQUEEZE"
  | "CEILING_REJECTION"
  | "CONFIRMED_SUPPORT"
  | "CONFIRMED_RESISTANCE"
  | "CONFIRMED_RANGE"
  | "NEUTRAL"
  | null;

type TrapRow = {
  strike: number;
  label: string;
  isATM: boolean;
  ceNet: number;
  peNet: number;
  ceAdded: number;
  ceClosed: number;
  peAdded: number;
  peClosed: number;
};

const fmt = (n: number) => {
  if (Math.abs(n) >= 100000) return `${(n / 100000).toFixed(2)}L`;
  return n.toLocaleString();
};

function rowVerdict(r: TrapRow, spot: number): { label: string; className: string } {
  const peBuilding = r.peNet > 0;
  const ceBuilding = r.ceNet > 0;

  // Writers trapped on the wrong side of spot
  const peTrapped = peBuilding && r.strike >= spot;
  const ceTrapped = ceBuilding && r.strike <= spot;
  // Writers safely on their side of spot
  const peTrueSupport = peBuilding && r.strike < spot;
  const ceTrueResistance = ceBuilding && r.strike > spot;

  if (peTrapped && ceTrapped)
    return { label: "BOTH TRAPPED", className: "bg-orange-600 text-white" };
  if (peTrapped)
    return { label: "TRAPPED PUTS", className: "bg-orange-600 text-white" };
  if (ceTrapped)
    return { label: "TRAPPED CALLS", className: "bg-orange-600 text-white" };
  if (peTrueSupport)
    return { label: "TRUE SUPPORT", className: "bg-green-600 text-white" };
  if (ceTrueResistance)
    return { label: "TRUE RESISTANCE", className: "bg-red-700 text-white" };
  if (r.peNet < 0 && r.ceNet < 0)
    return { label: "UNWINDING", className: "bg-zinc-500 text-white" };
  return { label: "—", className: "bg-zinc-200 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400" };
}

export const TrapDetectorChart = memo(function TrapDetectorChart({
  allHistory,
  atmStrike,
  spotPrice,
  strikeStep = 50,
  depth = 4,
}: {
  allHistory: { time: number; oi: Record<string, number> }[];
  atmStrike: number | null;
  spotPrice?: number;
  strikeStep?: number;
  depth?: number;
}) {
  const history = allHistory;
  const [windowMinutes, setWindowMinutes] = useState(5);
  const [depthStrikes, setDepthStrikes] = useState(depth);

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

  const rows = useMemo((): TrapRow[] => {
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

      return {
        strike,
        label: `${strike}`,
        isATM: strike === atmStrike,
        ceNet: ceAdded - ceClosed,
        peNet: peAdded - peClosed,
        ceAdded,
        ceClosed,
        peAdded,
        peClosed,
      };
    });
  }, [history, windowMinutes, atmStrike, strikeStep, depthStrikes]);

  // Aggregate net OI across 1 ATM + 2 ITM + 2 OTM strikes (5 strikes total).
  // Shown only on the ATM row, e.g. "PE: 2.10L / CE: -1.4L".
  const atmIdx = rows.findIndex(r => r.isATM);
  const subset = atmIdx !== -1 ? rows.slice(Math.max(0, atmIdx - 2), Math.min(rows.length, atmIdx + 3)) : [];
  const totalPeNet = subset.reduce((s, d) => s + d.peNet, 0);
  const totalCeNet = subset.reduce((s, d) => s + d.ceNet, 0);

  if (!atmStrike || spotPrice === undefined) {
    return (
      <Shell title="Chart 9 - Trap Detector: True Support vs False Support">
        <div className="flex h-[300px] items-center justify-center text-zinc-500">
          Waiting for spot & ATM...
        </div>
      </Shell>
    );
  }

  const spot = spotPrice;
  const maxVal = Math.max(1, ...rows.flatMap((d) => [Math.abs(d.ceNet), Math.abs(d.peNet)]));

  const atmRow = rows.find((d) => d.isATM);
  const atmPeTrapped = !!atmRow && atmRow.peNet > 0 && atmRow.strike >= spot;
  const atmCeTrapped = !!atmRow && atmRow.ceNet > 0 && atmRow.strike <= spot;

  const trappedPeRows = rows.filter((d) => d.peNet > 0 && d.strike >= spot);
  const trappedCeRows = rows.filter((d) => d.ceNet > 0 && d.strike <= spot);
  const trappedPeNet = trappedPeRows.reduce((s, d) => s + d.peNet, 0);
  const trappedCeNet = trappedCeRows.reduce((s, d) => s + d.ceNet, 0);

  const trueSupportNet = rows
    .filter((d) => d.strike < spot && d.peNet > 0)
    .reduce((s, d) => s + d.peNet, 0);
  const trueResistanceNet = rows
    .filter((d) => d.strike > spot && d.ceNet > 0)
    .reduce((s, d) => s + d.ceNet, 0);

  // Call writers stacked within 2 strikes above spot = ceiling over any bounce
  const ceilingNet = rows
    .filter((d) => d.strike > spot && d.strike <= spot + strikeStep * 2 && d.ceNet > 0)
    .reduce((s, d) => s + d.ceNet, 0);

  // ---- Overall verdict (priority order) ----
  let overall: TrapDetectorSignal = "NEUTRAL";
  let overallLabel = "NEUTRAL";
  let overallClass = "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300";
  let overallDesc =
    "No confirmed wall on either side. Wait for building above/below spot to appear.";

  if (atmPeTrapped) {
    overall = "TRAP_LIQUIDATION";
    overallLabel = "TRAP: LONG LIQUIDATION IMMINENT";
    overallClass = "bg-red-600 text-white";
    overallDesc =
      "Spot is at/below the ATM put-writing strike: those put sellers are underwater and may buy back to exit, accelerating the fall. Do not buy the dip on PE bars alone." +
      (ceilingNet > 0 ? " Call writers are also stacked just above spot, capping any bounce." : "");
  } else if (atmCeTrapped) {
    overall = "TRAP_SHORT_SQUEEZE";
    overallLabel = "TRAP: SHORT SQUEEZE IMMINENT";
    overallClass = "bg-amber-500 text-black";
    overallDesc =
      "Spot is at/above the ATM call-writing strike: those call sellers are underwater and may buy back to exit, fueling a sharp up-move.";
  } else if (trueSupportNet > 0 && ceilingNet > 0) {
    overall = "CEILING_REJECTION";
    overallLabel = "CEILING REJECTION (False Support)";
    overallClass = "bg-orange-600 text-white";
    overallDesc =
      "Real PE support exists below spot, but call writers are building within 2 strikes above spot (net " +
      fmt(ceilingNet) +
      "). Bounces are likely to be capped — support alone is not a buy signal here.";
  } else if (trueSupportNet > 0 && trueResistanceNet > 0) {
    overall = "CONFIRMED_RANGE";
    overallLabel = "CONFIRMED RANGE (Support + Resistance)";
    overallClass = "bg-zinc-700 text-white";
    overallDesc =
      "PE building below spot and CE building above spot, with writers on the safe side of spot. Expect range behaviour between the walls.";
  } else if (trueSupportNet > 0) {
    overall = "CONFIRMED_SUPPORT";
    overallLabel = "TRUE SUPPORT (Confirmed)";
    overallClass = "bg-green-600 text-white";
    overallDesc =
      "Puts are building BELOW spot and no call ceiling is stacked just above. Put writers are still in profit — support is credible.";
  } else if (trueResistanceNet > 0) {
    overall = "CONFIRMED_RESISTANCE";
    overallLabel = "TRUE RESISTANCE (Confirmed)";
    overallClass = "bg-red-700 text-white";
    overallDesc =
      "Calls are building ABOVE spot and put writers are not trapped at ATM. Call writers are still in profit — resistance is credible.";
  }

  const spotDist = spot - atmStrike;

  return (
    <Shell
      title="Chart 9 - Trap Detector: True Support vs False Support"
      subtitle="PE building below spot = TRUE support (green). PE building at/above spot = TRAPPED puts (orange). CE building above spot = TRUE resistance. CE at/below spot = TRAPPED calls."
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

        <span className="text-sm text-zinc-500 dark:text-zinc-400">
          Spot {spot} (ATM {atmStrike}, {spotDist > 0 ? "+" : ""}{spotDist.toFixed(2)})
        </span>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <span className={`px-3 py-1 rounded-full text-sm font-bold ${overallClass}`}>
          {overallLabel}
        </span>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          Trapped PE writers: {trappedPeRows.length} strike(s), net {fmt(trappedPeNet)} |
          Trapped CE writers: {trappedCeRows.length} strike(s), net {fmt(trappedCeNet)}
        </span>
      </div>
      <p className="mb-4 text-xs text-zinc-500 dark:text-zinc-400">{overallDesc}</p>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-zinc-200 dark:border-zinc-800">
              <th className="w-24 text-left py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">Strike</th>
              <th className="w-1/3 text-left py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">PE Support (←)</th>
              <th className="w-16 text-center py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">Spot</th>
              <th className="w-1/3 text-left py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">CE Resistance (→)</th>
              <th className="w-40 text-center py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">Net OI (ATM+ITM+OTM)</th>
              <th className="w-36 text-center py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">Trap Verdict</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => {
              const verdict = rowVerdict(d, spot);
              const peTrapped = d.peNet > 0 && d.strike >= spot;
              const ceTrapped = d.ceNet > 0 && d.strike <= spot;
              return (
                <tr
                  key={d.strike}
                  className={`border-b border-zinc-100 dark:border-zinc-800/50 ${d.isATM ? "bg-zinc-50 dark:bg-zinc-900/50" : ""}`}
                >
                  <td className="py-2 px-3 font-mono font-medium text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                    {d.label}
                    {d.isATM && (
                      <span className="ml-1 px-1.5 py-0.5 text-xs rounded bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400">
                        ATM
                      </span>
                    )}
                  </td>

                  <td className="py-2 px-3">
                    <div className="relative h-8 flex items-center justify-end">
                      {d.peNet !== 0 && (
                        <div
                          className={`h-full rounded-l transition-all duration-300 flex items-center justify-end pr-2 ${
                            d.peNet > 0
                              ? peTrapped
                                ? "bg-gradient-to-r from-orange-600 to-orange-400"
                                : "bg-gradient-to-r from-green-600 to-green-400"
                              : "bg-gradient-to-r from-red-600 to-red-400"
                          }`}
                          style={{
                            width: `${Math.min(Math.abs(d.peNet) / maxVal * 100, 100)}%`,
                            minWidth: Math.abs(d.peNet) > 0 ? "8px" : "0",
                          }}
                          title={`PE Added: ${fmt(d.peAdded)} | PE Closed: ${fmt(d.peClosed)} | Net: ${fmt(d.peNet)} | ${peTrapped ? "Trapped puts (strike at/above spot)" : "True support (strike below spot)"}`}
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
                          <span className="text-xs font-mono text-zinc-700 dark:text-zinc-300">{spot}</span>
                        </div>
                      )}
                    </div>
                  </td>

                  <td className="py-2 px-3">
                    <div className="relative h-8 flex items-center justify-start">
                      {d.ceNet !== 0 && (
                        <div
                          className={`h-full rounded-r transition-all duration-300 flex items-center justify-start pl-2 ${
                            d.ceNet > 0
                              ? ceTrapped
                                ? "bg-gradient-to-r from-orange-600 to-orange-400"
                                : "bg-gradient-to-r from-red-600 to-red-400"
                              : "bg-gradient-to-r from-green-600 to-green-400"
                          }`}
                          style={{
                            width: `${Math.min(Math.abs(d.ceNet) / maxVal * 100, 100)}%`,
                            minWidth: Math.abs(d.ceNet) > 0 ? "8px" : "0",
                          }}
                          title={`CE Added: ${fmt(d.ceAdded)} | CE Closed: ${fmt(d.ceClosed)} | Net: ${fmt(d.ceNet)} | ${ceTrapped ? "Trapped calls (strike at/below spot)" : "True resistance (strike above spot)"}`}
                        />
                      )}
                      <span className="absolute left-2 z-10 bg-black/70 backdrop-blur text-white text-xs font-mono font-medium px-2 py-0.5 rounded shadow-sm pointer-events-none">
                        {fmt(d.ceAdded)}A / {fmt(d.ceClosed)}C / {fmt(d.ceNet)}
                      </span>
                    </div>
                  </td>

                  <td className="py-2 px-3 text-center">
                    {d.isATM && (
                      <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-200 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700">
                        <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                          PE: {fmt(totalPeNet)} / CE: {fmt(totalCeNet)}
                        </span>
                      </div>
                    )}
                  </td>

                  <td className="py-2 px-3 text-center">
                    <span className={`inline-block px-2 py-0.5 rounded text-xs font-bold whitespace-nowrap ${verdict.className}`}>
                      {verdict.label}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-zinc-600 dark:text-zinc-400">
        <div className="flex items-center gap-2">
          <div className="w-6 h-3 rounded-l bg-gradient-to-r from-green-600 to-green-400" />
          <span>PE True Support (building below spot)</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-6 h-3 rounded-l bg-gradient-to-r from-orange-600 to-orange-400" />
          <span>Trapped writers (building on wrong side of spot)</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-6 h-3 rounded-l bg-gradient-to-r from-red-600 to-red-400" />
          <span>PE Unwinding / CE True Resistance (above spot)</span>
        </div>
      </div>
    </Shell>
  );
});
