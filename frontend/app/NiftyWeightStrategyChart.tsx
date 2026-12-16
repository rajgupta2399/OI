"use client";

import React, { useState, useEffect } from "react";
import type { WeightedData, StockRow } from "./types";

const TIER_GROUPS = [
  { tier: 1, label: "T1 LARGEST" },
  { tier: 2, label: "T2 MID" },
  { tier: 3, label: "T3 SMALL" },
];

type StrategyBadge =
  | "BULLISH CONFLUENCE"
  | "BEARISH CONFLUENCE"
  | "DIVERGENCE"
  | "RANGE";

export interface NiftyWeightStrategyChartProps {
  refreshInterval?: number; // milliseconds between refreshes
}

const BACKEND_URL =
  process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000";

export default function NiftyWeightStrategyChart({
  refreshInterval = 30000,
}: NiftyWeightStrategyChartProps) {
  const [data, setData] = useState<WeightedData | null>(null);
  const [loading, setLoading] = useState(true); // true only until first load
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"all" | 1 | 2 | 3 | "heatmap">("all");

  useEffect(() => {
    let mounted = true;

    async function fetchStrategyData() {
      try {
        const res = await fetch(`${BACKEND_URL}/api/nifty50-strategy`);
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || `Request failed (${res.status})`);
        }
        const json: WeightedData = await res.json();
        if (!mounted) return;
        setData(json);
        setError(null);
      } catch (err) {
        console.error("NiftyWeightStrategyChart error:", err);
        if (mounted) {
          setError(err instanceof Error ? err.message : "Unknown error");
        }
      } finally {
        if (mounted) setLoading(false);
      }
    }

    fetchStrategyData();
    const interval = setInterval(fetchStrategyData, refreshInterval);

    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, [refreshInterval]);

  if (loading)
    return (
      <div className="p-4 text-sm">Loading strategy data...</div>
    );
  if (!data)
    return (
      <div className="p-4 text-sm text-red-500">
        {error ? `Error: ${error}` : "No data available"}
      </div>
    );

  const { stocks, weights, tiers } = data;

  let netWeightScore = 0;
  let engineBullishCount = 0;
  let engineBearishCount = 0;
  const stockRows: StockRow[] = [];

  for (const [symbol, stock] of Object.entries(stocks)) {
    const weight = weights[symbol];
    if (!weight) continue;

    const ltp = stock.ltp ?? 0;
    const open = stock.open;

    // Simple intraday signal: price vs the day's open (no VWAP / MA50).
    const vsOpen: StockRow["vsOpen"] =
      open != null && open > 0 ? (ltp > open ? "ABOVE" : ltp < open ? "BELOW" : "n/a") : "n/a";

    let signal = 0;
    if (vsOpen === "ABOVE") signal = 1;
    else if (vsOpen === "BELOW") signal = -1;

    netWeightScore += signal * weight;

    stockRows.push({
      ...stock,
      symbol: symbol.replace("NSE:", "").replace("-EQ", ""),
      ltp,
      changePercent: stock.changePercent ?? 0,
      vsOpen,
      signal,
      paidWeight: weight,
      tier: tiers?.[symbol] ?? 0,
    });
  }

  // Heaviest first
  stockRows.sort((a, b) => b.paidWeight - a.paidWeight);

  // Engine = top 10 by weight
  const engineRows = stockRows.slice(0, 10);
  for (const r of engineRows) {
    if (r.signal === 1) engineBullishCount++;
    else if (r.signal === -1) engineBearishCount++;
  }

  const engineTierCounts: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
  for (const r of engineRows) {
    engineTierCounts[r.tier] = (engineTierCounts[r.tier] || 0) + 1;
  }

  const isStrongPositive = netWeightScore >= 15;
  const isStrongNegative = netWeightScore <= -15;
  const engineIsBullish = engineBullishCount >= 7;
  const engineIsBearish = engineBearishCount >= 7;

  let strategyBadge: StrategyBadge = "RANGE";
  if (isStrongPositive && engineIsBullish) strategyBadge = "BULLISH CONFLUENCE";
  else if (isStrongNegative && engineIsBearish) strategyBadge = "BEARISH CONFLUENCE";
  else if (isStrongPositive || isStrongNegative || engineIsBullish || engineIsBearish)
    strategyBadge = "DIVERGENCE";

  const badgeColor =
    strategyBadge === "BULLISH CONFLUENCE"
      ? "#16a34a"
      : strategyBadge === "BEARISH CONFLUENCE"
      ? "#dc2626"
      : strategyBadge === "DIVERGENCE"
      ? "#d97706"
      : "#6b7280";

  const pill = (state: string) =>
    state === "ABOVE"
      ? "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300"
      : state === "BELOW"
      ? "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300"
      : "bg-gray-100 text-gray-800 dark:bg-zinc-800 dark:text-zinc-300";

  // Tug-of-war: share of total weight on each side of the open
  const bullWeight = stockRows.reduce((s, r) => s + (r.signal === 1 ? r.paidWeight : 0), 0);
  const bearWeight = stockRows.reduce((s, r) => s + (r.signal === -1 ? r.paidWeight : 0), 0);
  const totalWeight = bullWeight + bearWeight || 1;
  const bullPct = (bullWeight / totalWeight) * 100;
  const bearPct = (bearWeight / totalWeight) * 100;

  // Per-tier net weighted score (for the tier separator bands)
  const tierTotals: Record<number, { net: number; n: number }> = {};
  for (const r of stockRows) {
    const t = r.tier || 0;
    if (!tierTotals[t]) tierTotals[t] = { net: 0, n: 0 };
    tierTotals[t].net += r.signal * r.paidWeight;
    tierTotals[t].n += 1;
  }

  // Where LTP sits inside the day's range: 0 = at day low, 1 = at day high
  const rangePos = (r: StockRow): number | null => {
    const h = r.high, l = r.low;
    if (h == null || l == null || h <= l) return null;
    return Math.min(1, Math.max(0, (r.ltp - l) / (h - l)));
  };

  const tierTheme: Record<number, { text: string; bg: string; chip: string }> = {
    1: {
      text: "text-blue-700 dark:text-blue-300",
      bg: "bg-blue-50 dark:bg-blue-500/10",
      chip: "bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-300",
    },
    2: {
      text: "text-violet-700 dark:text-violet-300",
      bg: "bg-violet-50 dark:bg-violet-500/10",
      chip: "bg-violet-100 text-violet-800 dark:bg-violet-500/20 dark:text-violet-300",
    },
    3: {
      text: "text-amber-700 dark:text-amber-300",
      bg: "bg-amber-50 dark:bg-amber-500/10",
      chip: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
    },
  };
  const tierThemeFor = (t: number) => tierTheme[t] ?? tierTheme[3];

  return (
    <div className="mb-6">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="font-bold text-gray-900 dark:text-zinc-100">
          Nifty Weight Strategy Chart (Test)
        </div>
        <div
          className="rounded px-3 py-1 text-xs font-semibold text-white"
          style={{ backgroundColor: badgeColor }}
        >
          {strategyBadge}
        </div>
        <div className="ml-auto text-xs text-gray-400">
          Refreshed {new Date(data.timestamp).toLocaleTimeString()}
        </div>
      </div>

      {error && (
        <div className="mb-2 text-xs text-amber-600">
          Refresh failed ({error}). Showing last good data.
        </div>
      )}

      {/* Top aggregate strip: verdict + net score + tug-of-war bar + engine */}
      <div className="mb-4 grid gap-3 rounded-lg border bg-white p-4 shadow-sm border-gray-200 dark:border-zinc-700 dark:bg-zinc-900 md:grid-cols-[auto_1fr_auto]">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 dark:text-zinc-500">
            Net Weighted Score
          </div>
          <div
            className={`text-3xl font-black leading-tight ${
              netWeightScore > 0
                ? "text-green-600 dark:text-green-400"
                : netWeightScore < 0
                ? "text-red-600 dark:text-red-400"
                : "text-gray-500 dark:text-zinc-400"
            }`}
          >
            {netWeightScore > 0 ? "+" : ""}
            {netWeightScore.toFixed(1)}
          </div>
          <div className="text-[11px] text-gray-500 dark:text-zinc-400">
            across 50 stocks · engine {engineBullishCount}▲ /{" "}
            {engineBearishCount}▼
          </div>
        </div>

        <div className="flex flex-col justify-center gap-1">
          <div className="flex items-center justify-between text-[11px] font-semibold">
            <span className="text-green-600 dark:text-green-400">BULL {bullPct.toFixed(1)}%</span>
            <span className="text-gray-400 dark:text-zinc-500">vs open</span>
            <span className="text-red-600 dark:text-red-400">{bearPct.toFixed(1)}% BEAR</span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-zinc-700">
            <div
              className="h-full bg-gradient-to-r from-green-500 to-green-400 transition-all duration-500"
              style={{ width: `${bullPct}%` }}
            />
          </div>
          <div className="text-center text-[10px] text-gray-400 dark:text-zinc-500">
            weight on each side of the day's open
          </div>
        </div>

        <div className="hidden flex-col items-end justify-center md:flex">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-gray-400 dark:text-zinc-500">
            Engine
          </div>
          <div
            className={`text-lg font-bold ${
              engineIsBullish
                ? "text-green-600 dark:text-green-400"
                : engineIsBearish
                ? "text-red-600 dark:text-red-400"
                : "text-gray-500 dark:text-zinc-400"
            }`}
          >
            {engineIsBullish
              ? "BULLISH"
              : engineIsBearish
              ? "BEARISH"
              : "NEUTRAL"}
          </div>
          <div className="text-[11px] text-gray-500 dark:text-zinc-400">
            top 10 · {engineBullishCount}/10 up
          </div>
        </div>
      </div>

      {/* Engine row: top 10 */}
      <div className="mb-4 border rounded overflow-hidden border-gray-200 dark:border-zinc-700">
        <div
          className="grid"
          style={{ gridTemplateColumns: "repeat(10, minmax(60px, 1fr))" }}
        >
          {engineRows.map((row) => (
            <div
              key={row.symbol}
              className={`flex items-center justify-center py-2 text-xs font-medium ${
                row.signal === 1
                  ? "bg-green-100 text-green-800 dark:bg-green-500/15 dark:text-green-400"
                  : row.signal === -1
                  ? "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-400"
                  : "bg-gray-100 text-gray-600 dark:bg-zinc-800 dark:text-zinc-400"
              }`}
              title={`${row.symbol} ${row.ltp.toFixed(2)}`}
            >
              {row.symbol.slice(0, 8)}
            </div>
          ))}
        </div>
        <div className="px-3 py-2 text-xs bg-gray-50 text-gray-600 flex flex-col sm:flex-row sm:items-center sm:justify-between border-t dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-400">
          <div>
            Engine (Top 10): {engineBullishCount}/10 bullish, {engineBearishCount}/10 bearish
          </div>
          <div className="mt-1 sm:mt-0">
            <span
              className={
                engineIsBullish
                  ? "text-green-600 dark:text-green-400"
                  : engineIsBearish
                  ? "text-red-600 dark:text-red-400"
                  : "text-gray-500 dark:text-zinc-400"
              }
            >
              {engineIsBullish
                ? "BULLISH ENGINE"
                : engineIsBearish
                ? "BEARISH ENGINE"
                : "NEUTRAL ENGINE"}
            </span>
          </div>
        </div>
      </div>

      {/* View Switch Buttons */}
      <div className="mb-4 flex gap-2">
        <button
          onClick={() => setActiveTab("all")}
          className={`rounded-xl px-4 py-2 text-xs font-bold transition-all ${
            activeTab === "all"
              ? "bg-emerald-500 text-white shadow-sm"
              : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
          }`}
        >
          Nifty 50
        </button>
        <button
          onClick={() => setActiveTab(1)}
          className={`rounded-xl px-4 py-2 text-xs font-bold transition-all ${
            activeTab === 1
              ? "bg-emerald-500 text-white shadow-sm"
              : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
          }`}
        >
          Top 15
        </button>
        <button
          onClick={() => setActiveTab(2)}
          className={`rounded-xl px-4 py-2 text-xs font-bold transition-all ${
            activeTab === 2
              ? "bg-emerald-500 text-white shadow-sm"
              : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
          }`}
        >
          2nd Tier
        </button>
        <button
          onClick={() => setActiveTab(3)}
          className={`rounded-xl px-4 py-2 text-xs font-bold transition-all ${
            activeTab === 3
              ? "bg-emerald-500 text-white shadow-sm"
              : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
          }`}
        >
          3rd Tier
        </button>
        <button
          onClick={() => setActiveTab("heatmap")}
          className={`rounded-xl px-4 py-2 text-xs font-bold transition-all ${
            activeTab === "heatmap"
              ? "bg-emerald-500 text-white shadow-sm"
              : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
          }`}
        >
          Heatmap
        </button>
      </div>

      {/* 50-stock table or Heatmap view */}
      {activeTab === "heatmap" ? (
        <div className="rounded-xl border border-gray-200 bg-white p-3 shadow-sm dark:border-zinc-700 dark:bg-zinc-900">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-6">
            {[...stockRows]
              .sort((a, b) => b.changePercent - a.changePercent)
              .map((row) => {
                const chg = row.changePercent;
                // Color scale matching screenshot
                let bgClass = "bg-[#b0b7c0]"; // Default grey for 0.00%
                if (chg >= 1.5) {
                  bgClass = "bg-[#0f9d58]"; // Dark green
                } else if (chg >= 1.0) {
                  bgClass = "bg-[#10b981]"; // Medium green
                } else if (chg > 0) {
                  bgClass = "bg-[#65c466]"; // Soft green
                } else if (chg === 0) {
                  bgClass = "bg-[#b0b7c0]"; // Grey
                } else if (chg > -1.0) {
                  bgClass = "bg-[#f87171]"; // Soft red/pink
                } else {
                  bgClass = "bg-[#dc2626]"; // Dark red
                }

                return (
                  <div
                    key={row.symbol}
                    className={`flex flex-col justify-between rounded-lg p-2.5 font-sans shadow-sm transition-transform hover:scale-105 ${bgClass}`}
                  >
                    <div className="text-xs font-bold text-white tracking-wide truncate">
                      {row.symbol}
                    </div>
                    <div className="mt-3 flex items-center justify-between text-xs font-bold text-white">
                      <span>{row.ltp.toFixed(2)}</span>
                      <span>
                        {chg > 0 ? "" : ""}
                        {chg.toFixed(2)}%
                      </span>
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      ) : (
        <div className="border border-gray-200 dark:border-zinc-700 rounded overflow-x-auto">
        <div
          className="grid min-w-[860px]"
          style={{ gridTemplateColumns: "1.2fr 0.9fr 0.6fr 1.4fr 0.9fr 0.7fr 1fr 0.5fr" }}
        >
          {["Symbol", "LTP", "Chg%", "Day Range", "vs Open", "Signal", "Weight", "Tier"].map((h) => (
            <div
              key={h}
              className="p-2 text-xs font-semibold uppercase bg-gray-50 text-gray-600 border-b dark:bg-zinc-800/60 dark:text-zinc-400 dark:border-zinc-700"
            >
              {h}
            </div>
          ))}
        </div>

        {TIER_GROUPS.filter((g) => activeTab === "all" || g.tier === activeTab).map((g) => {
          const tierRows = stockRows.filter((r) => (r.tier || 0) === g.tier);
          if (tierRows.length === 0) return null;
          const tot = tierTotals[g.tier];
          const theme = tierThemeFor(g.tier);
          return (
            <div key={g.tier}>
              {/* Tier separator band */}
              <div
                className={`grid min-w-[860px] items-center px-2 py-1.5 border-b ${theme.bg}`}
                style={{ gridTemplateColumns: "1.2fr 0.9fr 0.6fr 1.4fr 0.9fr 0.7fr 1fr 0.5fr" }}
              >
                <div className={`text-xs font-black tracking-wider ${theme.text}`}>
                  {g.label}
                </div>
                <div className="text-[11px] text-gray-500 dark:text-zinc-400">{tierRows.length} stocks</div>
                <div />
                <div className="text-[11px] text-gray-600 dark:text-zinc-400">
                  tier net:{" "}
                  <span
                    className={`font-bold ${
                      (tot?.net ?? 0) > 0
                        ? "text-green-600 dark:text-green-400"
                        : (tot?.net ?? 0) < 0
                        ? "text-red-600 dark:text-red-400"
                        : "text-gray-500 dark:text-zinc-400"
                    }`}
                  >
                    {(tot?.net ?? 0) > 0 ? "+" : ""}
                    {(tot?.net ?? 0).toFixed(1)}
                  </span>
                </div>
                <div />
                <div />
                <div>
                  <div className="h-1.5 w-full max-w-[90px] overflow-hidden rounded-full bg-gray-200 dark:bg-zinc-700">
                    <div
                      className="h-full rounded-full bg-blue-500"
                      style={{ width: `${Math.min(100, (Math.abs(tot?.net ?? 0) / 15) * 100)}%` }}
                    />
                  </div>
                </div>
                <div>
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${theme.chip}`}>
                    T{g.tier}
                  </span>
                </div>
              </div>

              {/* Tier rows */}
              {tierRows.map((row) => {
                const rp = rangePos(row);
                const ltpTone =
                  row.changePercent > 0
                    ? "text-green-600 dark:text-green-400"
                    : row.changePercent < 0
                    ? "text-red-600 dark:text-red-400"
                    : "text-gray-600 dark:text-zinc-400";
                return (
                  <div
                    key={row.symbol}
                    className={`grid min-w-[860px] items-center border-b text-xs hover:bg-gray-50 dark:border-zinc-800 dark:hover:bg-zinc-800/40 ${
                      g.tier === 1 ? "bg-white dark:bg-zinc-900" : ""
                    }`}
                    style={{
                      gridTemplateColumns:
                        "1.2fr 0.9fr 0.6fr 1.4fr 0.9fr 0.7fr 1fr 0.5fr",
                    }}
                  >
                    <div className="flex items-center gap-1.5 px-2 py-1.5">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          row.signal === 1
                            ? "bg-green-500"
                            : row.signal === -1
                            ? "bg-red-500"
                            : "bg-gray-300 dark:bg-zinc-600"
                        }`}
                      />
                      <span className="font-semibold text-gray-800 dark:text-zinc-200">{row.symbol}</span>
                    </div>
                    <div className={`px-2 py-1.5 font-mono font-semibold ${ltpTone}`}>
                      {row.ltp.toFixed(2)}
                    </div>
                    <div
                      className={`px-2 py-1.5 font-mono ${
                        row.changePercent > 0
                          ? "text-green-600 dark:text-green-400"
                          : row.changePercent < 0
                          ? "text-red-600 dark:text-red-400"
                          : "text-gray-500 dark:text-zinc-400"
                      }`}
                    >
                      {row.changePercent > 0 ? "+" : ""}
                      {row.changePercent.toFixed(2)}%
                    </div>
                    <div className="px-2 py-1.5">
                      {/* Day range: low ─●─ high, marker = LTP position */}
                      <div className="flex items-center gap-2" title={rp == null ? "" : `LTP at ${Math.round(rp * 100)}% of day range (low ${row.low?.toFixed(0)} → high ${row.high?.toFixed(0)})`}>
                        <span className="font-mono text-[10px] text-gray-400 dark:text-zinc-500">
                          {row.low?.toFixed(0)}
                        </span>
                        <div className="relative h-1.5 flex-1 rounded-full bg-gray-200 dark:bg-zinc-700">
                          <div
                            className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-red-300 via-gray-300 to-green-300"
                            style={{ width: "100%" }}
                          />
                          {rp != null && (
                            <div
                              className="absolute top-1/2 h-3 w-1 -translate-y-1/2 rounded-full bg-gray-800 dark:bg-gray-100"
                              style={{ left: `calc(${rp * 100}% - 2px)` }}
                            />
                          )}
                        </div>
                        <span className="font-mono text-[10px] text-gray-400 dark:text-zinc-500">
                          {row.high?.toFixed(0)}
                        </span>
                      </div>
                    </div>
                    <div className="px-2 py-1.5">
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${pill(row.vsOpen)}`}>
                        OPEN {row.vsOpen}
                      </span>
                    </div>
                    <div className="px-2 py-1.5">
                      {row.signal === 1 ? "▲" : row.signal === -1 ? "▼" : "—"}
                      <span
                        className={`ml-1 text-[10px] font-bold ${
                          row.signal === 1
                            ? "text-green-600 dark:text-green-400"
                            : row.signal === -1
                            ? "text-red-600 dark:text-red-400"
                            : "text-gray-400 dark:text-zinc-500"
                        }`}
                      >
                        {row.signal === 1 ? "BULL" : row.signal === -1 ? "BEAR" : "FLAT"}
                      </span>
                    </div>
                    <div className="px-2 py-1.5">
                      <div className="flex items-center gap-1.5">
                        <div className="h-1.5 w-16 overflow-hidden rounded-full bg-gray-200 dark:bg-zinc-700">
                          <div
                            className="h-full rounded-full bg-blue-500"
                            style={{ width: `${Math.min(100, (row.paidWeight / 12.5) * 100)}%` }}
                          />
                        </div>
                        <span className="font-mono text-[11px] text-gray-700 dark:text-zinc-300">
                          {row.paidWeight.toFixed(1)}%
                        </span>
                      </div>
                    </div>
                    <div>
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${tierThemeFor(row.tier).chip}`}>
                        T{row.tier || "-"}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    )}

      {/* Engine tier mix */}
      <div className="mt-3 flex flex-wrap gap-2 text-xs text-gray-500 dark:text-zinc-400">
        {TIER_GROUPS.map((g) => (
          <div key={g.tier} className="border border-gray-200 dark:border-zinc-700 px-2 py-1 rounded text-[10px]">
            {g.label} in engine: {engineTierCounts[g.tier] || 0}
          </div>
        ))}
      </div>

    </div>
  );
}