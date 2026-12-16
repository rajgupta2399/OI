"use client";

import { memo, useState, useMemo } from "react";
import { Shell, RED, GREEN } from "./OiCharts";
import type { GexDexRow } from "./GexDexWallChart";

export type WallProfileSignal = "RESISTANCE_BUILDING" | "SUPPORT_BUILDING" | "BULLISH_BREAKOUT" | "BEARISH_BREAKDOWN" | "UNWINDING" | null;

// Per-strike GEX/DEX wall verdict (same regime set as Chart 10)
export type GexWallVerdict =
  | "FLOOR_MAGNET" | "FLOOR_AWAY" | "CEILING_MAGNET" | "CEILING_AWAY"
  | "TRAPPED_PUTS" | "TRAPPED_CALLS" | "PIN_RANGE" | "NO_DATA";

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
  signal?: WallProfileSignal;
  // GEX/DEX (live OI + greeks, terminal convention: /1e9 GEX, /1e7 DEX, in Cr)
  ceGex: number | null;
  peGex: number | null;
  netGex: number;
  ceDex: number | null;
  peDex: number | null;
  netDex: number;
  gexWall: GexWallVerdict;
  // Window net-OI totals across ATM + 2 strikes: CE OTM side / PE ITM side (ATM row only)
  ceOtmNet: number;
  peItmNet: number;
};

const fmt = (n: number) => {
  if (Math.abs(n) >= 100000) return `${(n / 100000).toFixed(2)}L`;
  return n.toLocaleString();
};
const fmtCr = (n: number | null) =>
  n === null ? "-" : `${n > 0 ? "+" : ""}${n.toFixed(1)}Cr`;

// Minimum |net GEX| (Cr) to call a strike a wall (same threshold as Chart 10)
const WALL_THRESHOLD = 250;

function gexWallVerdict(
  d: { netGex: number; strike: number },
  spot: number,
  netDexTotal: number
): GexWallVerdict {
  const engineUp = netDexTotal > 0;
  if (d.netGex < -WALL_THRESHOLD) {
    return d.strike < spot
      ? engineUp ? "FLOOR_AWAY" : "FLOOR_MAGNET"
      : "TRAPPED_PUTS";
  }
  if (d.netGex > WALL_THRESHOLD) {
    return d.strike > spot
      ? engineUp ? "CEILING_MAGNET" : "CEILING_AWAY"
      : "TRAPPED_CALLS";
  }
  // Distinguish NO_DATA (no greeks at all) vs genuine PIN range
  return "PIN_RANGE";
}

const GEX_WALL_META: Record<GexWallVerdict, { label: string; cls: string }> = {
  FLOOR_MAGNET:    { label: "FLOOR + MAGNET (DRIFTS HERE)", cls: "bg-green-600 text-white" },
  FLOOR_AWAY:      { label: "FLOOR (ENGINE AWAY)", cls: "bg-green-700 text-white" },
  CEILING_MAGNET:  { label: "CEILING + MAGNET (DRIFTS HERE)", cls: "bg-red-600 text-white" },
  CEILING_AWAY:    { label: "CEILING (ENGINE AWAY)", cls: "bg-red-700 text-white" },
  TRAPPED_PUTS:    { label: "TRAPPED PUTS (ABOVE SPOT)", cls: "bg-orange-600 text-white" },
  TRAPPED_CALLS:   { label: "TRAPPED CALLS (BELOW SPOT)", cls: "bg-orange-600 text-white" },
  PIN_RANGE:       { label: "PIN / CHOP", cls: "bg-zinc-500 text-white" },
  NO_DATA:         { label: "NO GREEKS", cls: "bg-zinc-200 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400" },
};

// Diverging bar for GEX/DEX: extends right of center for +, left for -
function DivergeBar({ value, max, color }: { value: number; max: number; color: string }) {
  const pct = Math.min(Math.abs(value) / Math.max(1, max) * 50, 50);
  return (
    <div className="relative h-5 w-full">
      <div className="absolute left-1/2 top-0 bottom-0 w-px bg-zinc-300 dark:bg-zinc-700" />
      {value !== 0 && (
        <div
          className="absolute top-0.5 bottom-0.5 rounded"
          style={{
            [value > 0 ? "left" : "right"]: "50%",
            width: `${Math.max(pct, 2)}%`,
            background: color,
          }}
        />
      )}
    </div>
  );
}

export const WallProfileChart = memo(function WallProfileChart({
  allHistory,
  currentOi,
  rows,
  atmStrike,
  spotPrice,
  strikeStep = 50,
  depth = 4,
}: {
  allHistory: { time: number; oi: Record<string, number> }[];
  currentOi?: Record<string, number>;
  rows?: GexDexRow[];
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

  // Live OI + greeks lookup by strike (from chartRows passed in as `rows`)
  const liveByStrike = useMemo(
    () => new Map((rows || []).map((r) => [r.strike, r])),
    [rows]
  );

  const wallData = useMemo((): WallProfileData[] => {
    if (!atmStrike || history.length < 2) return [];

    const targetTime = Date.now() - windowMinutes * 60 * 1000;
    const recent = history.filter((s) => s.time >= targetTime);
    if (recent.length < 2) return [];

    const strikes: number[] = [];
    for (let i = depthStrikes; i >= 1; i--) strikes.push(atmStrike - i * strikeStep);
    strikes.push(atmStrike);
    for (let i = 1; i <= depthStrikes; i++) strikes.push(atmStrike + i * strikeStep);

    const spot = spotPrice ?? atmStrike;
    const spotSq = spot * spot;

    // Per-strike window OI-flow (Added − Closed), computed once, reused for net totals
    const flowByStrike = new Map<
      number,
      { ceNet: number; peNet: number; ceAdded: number; ceClosed: number; peAdded: number; peClosed: number }
    >();
    for (const strike of strikes) {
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
      flowByStrike.set(strike, {
        ceNet: ceAdded - ceClosed,
        peNet: peAdded - peClosed,
        ceAdded, ceClosed, peAdded, peClosed,
      });
    }
    const flowNet = (strike: number, side: "ce" | "pe") => {
      const f = flowByStrike.get(strike);
      return side === "ce" ? (f?.ceNet ?? 0) : (f?.peNet ?? 0);
    };

    // Net OI totals over ATM + 2 strikes (window flow): CE OTM side up, PE ITM side down
    const ceOtmNet = flowNet(atmStrike, "ce") + flowNet(atmStrike + strikeStep, "ce") + flowNet(atmStrike + 2 * strikeStep, "ce");
    const peItmNet = flowNet(atmStrike, "pe") + flowNet(atmStrike - strikeStep, "pe") + flowNet(atmStrike - 2 * strikeStep, "pe");

    return strikes.map((strike) => {
      const flow = flowByStrike.get(strike) ?? { ceNet: 0, peNet: 0, ceAdded: 0, ceClosed: 0, peAdded: 0, peClosed: 0 };

      const isATM = strike === atmStrike;

      // GEX / DEX from live OI + greeks (terminal convention: GEX /1e9, DEX /1e7, in Cr)
      const live = liveByStrike.get(strike);
      const ceGex =
        live?.ceGamma != null && live?.ceOi != null
          ? (live.ceGamma * live.ceOi * spotSq) / 1e9
          : null;
      const peGex =
        live?.peGamma != null && live?.peOi != null
          ? -(Math.abs(live.peGamma) * live.peOi * spotSq) / 1e9
          : null;
      const ceDex =
        live?.ceOptDelta != null && live?.ceOi != null
          ? (live.ceOptDelta * live.ceOi * spot) / 1e7
          : null;
      const peDex =
        live?.peOptDelta != null && live?.peOi != null
          ? (live.peOptDelta * live.peOi * spot) / 1e7 // PE delta negative -> negative DEX
          : null;

      return {
        strike,
        label: `${strike}`,
        isATM,
        ceNet: flow.ceNet,
        peNet: flow.peNet,
        ceAdded: flow.ceAdded,
        ceClosed: flow.ceClosed,
        peAdded: flow.peAdded,
        peClosed: flow.peClosed,
        ceGex,
        peGex,
        netGex: (ceGex ?? 0) + (peGex ?? 0),
        ceDex,
        peDex,
        netDex: (ceDex ?? 0) + (peDex ?? 0),
        gexWall: "PIN_RANGE", // placeholder, filled after netDexTotal is known
        ceOtmNet,
        peItmNet,
      };
    });
  }, [history, windowMinutes, atmStrike, strikeStep, depthStrikes, spotPrice, liveByStrike]);

  // Dealer hedging engine = net DEX across the whole window
  const netDexTotal = useMemo(
    () => wallData.reduce((s, d) => s + d.netDex, 0),
    [wallData]
  );

  // Fill in per-strike GEX wall verdict now that netDexTotal is known
  const wallDataFull = useMemo(() => {
    const spot = spotPrice ?? atmStrike ?? 0;
    return wallData.map((d) => {
      const hasGreeks = d.ceGex !== null || d.peGex !== null;
      const gexWall: GexWallVerdict = hasGreeks
        ? gexWallVerdict(d, spot, netDexTotal)
        : "NO_DATA";
      return { ...d, gexWall };
    });
  }, [wallData, netDexTotal, spotPrice, atmStrike]);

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
    if (wallDataFull.length === 0) return wallDataFull;
    const atmIdx = wallDataFull.findIndex(d => d.isATM);
    return wallDataFull.map((d, i) => {
      let signal: WallProfileSignal = null;
      if (i === atmIdx) signal = signals.center;
      else if (i > atmIdx && signals.top) signal = signals.top;
      else if (i < atmIdx && signals.bottom) signal = signals.bottom;
      return { ...d, signal };
    });
  }, [wallDataFull, signals]);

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
  const maxGex = Math.max(1, ...dataWithSignals.map((d) => Math.max(Math.abs(d.ceGex ?? 0), Math.abs(d.peGex ?? 0), Math.abs(d.netGex))));
  const maxDex = Math.max(1, ...dataWithSignals.map((d) => Math.max(Math.abs(d.ceDex ?? 0), Math.abs(d.peDex ?? 0), Math.abs(d.netDex))));

  const engineUp = netDexTotal > 0;

  // Top banner verdict: strongest GEX wall in view → magnet or reject
  // (same logic as Chart 10's topLabel/topDesc)
  const spot = spotPrice ?? atmStrike;
  const walls = dataWithSignals.filter((d) => Math.abs(d.netGex) > WALL_THRESHOLD && d.gexWall !== "NO_DATA");
  const magnet = walls.length
    ? walls.reduce((best, d) => (Math.abs(d.netGex) > Math.abs(best.netGex) ? d : best))
    : null;
  let wallBanner: { text: string; cls: string } | null = null;
  if (magnet) {
    const isFloor = magnet.netGex < 0;
    const towardWall = isFloor ? !engineUp : engineUp; // engine pushing INTO the wall?
    wallBanner = towardWall
      ? {
          text: `${isFloor ? "MAGNET DOWN" : "MAGNET UP"} → ${magnet.strike}`,
          cls: isFloor ? "bg-red-600 text-white" : "bg-green-600 text-white",
        }
      : {
          text: `REJECT AT ${magnet.strike}`,
          cls: "bg-amber-500 text-black",
        };
  }

  return (
    <Shell
      title="Chart 6 - Wall Profile: Resistance (CE) vs Support (PE) Flow"
      subtitle="Bars extend right (CE/Resistance) and left (PE/Support) from ATM center. Length = Net Added over window. + GEX/DEX wall verdict."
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

      {/* GEX/DEX wall banner (new) */}
      {wallBanner && (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className={`px-3 py-1 rounded-full text-sm font-bold ${wallBanner.cls}`}>
            {wallBanner.text}
          </span>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            Wall net GEX {fmtCr(magnet?.netGex ?? null)} · Engine DEX {fmtCr(netDexTotal)}{" "}
            {engineUp ? "▲ up-push" : "▼ down-push"}
          </span>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[1150px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-zinc-200 dark:border-zinc-800">
              <th className="w-24 text-left py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">Strike</th>
              <th className="w-1/4 text-left py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">PE Support (←)</th>
              <th className="w-16 text-center py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">ATM</th>
              <th className="w-1/4 text-left py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">CE Resistance (→)</th>
              <th className="w-36 text-center py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">Net OI (PE ITM / CE OTM, ATM±2)</th>
              <th className="w-32 text-center py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">GEX Wall (Cr)</th>
              <th className="w-32 text-center py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">DEX Engine (Cr)</th>
              {/* <th className="w-44 text-center py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">Where Price Moves</th> */}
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

                {/* GEX Wall: diverging bar + CE/PE breakdown */}
                <td className="py-2 px-3 text-center">
                  <div className="flex flex-col items-center gap-1">
                    <div className="text-[10px] text-zinc-400 dark:text-zinc-500">GEX</div>
                    <div className="w-full">
                      <DivergeBar value={d.netGex} max={maxGex} color={d.netGex >= 0 ? "#22c55e" : "#ef4444"} />
                    </div>
                    <div className="text-[11px] font-mono text-zinc-600 dark:text-zinc-400">
                      {fmtCr(d.netGex)}
                      <span className="text-zinc-400 dark:text-zinc-600">
                        (CE {fmtCr(d.ceGex ?? 0)} / PE {fmtCr(d.peGex ?? 0)})
                      </span>
                    </div>
                  </div>
                </td>

                {/* DEX Engine: diverging bar + CE/PE breakdown */}
                <td className="py-2 px-3 text-center">
                  <div className="flex flex-col items-center gap-1">
                    <div className="text-[10px] text-zinc-400 dark:text-zinc-500">DEX</div>
                    <div className="w-full">
                      <DivergeBar value={d.netDex} max={maxDex} color={d.netDex >= 0 ? "#22c55e" : "#ef4444"} />
                    </div>
                    <div className="text-[11px] font-mono text-zinc-600 dark:text-zinc-400">
                      {fmtCr(d.netDex)}
                      <span className="text-zinc-400 dark:text-zinc-600">
                        (CE {fmtCr(d.ceDex ?? 0)} / PE {fmtCr(d.peDex ?? 0)})
                      </span>
                    </div>
                  </div>
                </td>

                {/* Where Price Moves: per-strike regime badge */}
                {/* <td className="py-2 px-3 text-center">
                  <span className={`inline-block px-2 py-0.5 rounded text-xs font-bold whitespace-nowrap ${GEX_WALL_META[d.gexWall].cls}`}>
                    {GEX_WALL_META[d.gexWall].label}
                  </span>
                </td> */}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-zinc-600 dark:text-zinc-400">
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
        <div className="flex items-center gap-2">
          <div className="w-6 h-3 rounded bg-green-500" />
          <span>GEX Wall ≥ +250Cr = Ceiling</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-6 h-3 rounded bg-red-500" />
          <span>GEX Wall ≤ −250Cr = Floor</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-6 h-3 rounded bg-orange-500" />
          <span>Trapped Calls/Puts = Fakeout Zone</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-6 h-3 rounded bg-zinc-500" />
          <span>|GEX| &lt; 250Cr = Pin / Chop</span>
        </div>
      </div>
    </Shell>
  );
});
