"use client";

// ============================================================================
// NiftyStockTabs — a dark, tabbed watchlist of the Nifty 50 constituents.
//
// Three tabs, each with its own sentiment badge:
//   • "Nifty 50"  → all 50 stocks (each row tagged with its tier 1/2/3)
//   • "Top 15"    → Tier 1 (heaviest Nifty weightage)
//   • "2nd Tier"  → Tier 2 (next 20)
//
// Per-tab sentiment comes from the backend breakdown:
//   Nifty 50 → composite (all 50)     Top 15 → tier1     2nd Tier → tier2
//
// Data is fetched from /api/nifty-stocks (tick + tier + weight) and
// /api/nifty-sentiment (score + per-tier breakdown) every 5s, the same
// cadence the server uses to recompute sentiment.
// ============================================================================

import { useState, useEffect, useCallback } from "react";

// Match page.tsx: prefer the configured backend URL, fall back to localhost.
const BACKEND_URL =
  process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000";

// ---- Backend payload shapes ------------------------------------------------

// One stock record. `tier`/`weight` are attached server-side (see server.js).
type Stock = {
  symbol: string;
  ltp: number;
  change: number;
  changePercent: number;
  tier?: number; // 1 | 2 | 3
  weight?: number; // Nifty weightage in %
};

// /api/nifty-stocks → { stocks: Record<symbol, Stock>, ... }
type StocksResponse = { stocks: Record<string, Stock> };

// /api/nifty-sentiment → composite + per-tier breakdown.
type SentimentResponse = {
  sentiment: number; // composite (all 50)
  breakdown?: { tier1: number; tier2: number; tier3: number };
};

// ---- Tab definition --------------------------------------------------------
type TabKey = "all" | "tier1" | "tier2";

const TABS: { key: TabKey; label: string }[] = [
  { key: "all", label: "Nifty 50" },
  { key: "tier1", label: "Top 15" },
  { key: "tier2", label: "2nd Tier" },
];

// Short display name: "NSE:RELIANCE-EQ" → "RELIANCE".
function shortName(symbol: string): string {
  if (!symbol) return "Unknown";
  return symbol.replace("NSE:", "").replace("-EQ", "");
}

// ---- Sentiment badge helpers ----------------------------------------------
function sentimentLabel(score: number | undefined | null): string {
  if (score === undefined || score === null || Number.isNaN(score))
    return "—";
  if (score > 20) return "Bullish";
  if (score < -20) return "Bearish";
  return "Neutral";
}

function sentimentClasses(score: number | undefined | null): string {
  if (score === undefined || score === null || Number.isNaN(score))
    return "bg-zinc-700 text-zinc-300";
  if (score > 20) return "bg-emerald-600/20 text-emerald-400 border border-emerald-600/40";
  if (score < -20) return "bg-red-600/20 text-red-400 border border-red-600/40";
  return "bg-amber-500/20 text-amber-400 border border-amber-500/40";
}

// Color for a stock's change row: up = green, down = red, flat = gray.
function changeClasses(pct: number): string {
  if (pct > 0) return "text-emerald-400";
  if (pct < 0) return "text-red-400";
  return "text-zinc-500";
}

export default function NiftyStockTabs() {
  const [activeTab, setActiveTab] = useState<TabKey>("all");
  const [stocks, setStocks] = useState<Stock[]>([]);
  const [sentiment, setSentiment] = useState<SentimentResponse | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string>("");

  // Fetch both endpoints together; re-run on a 5s timer.
  const refresh = useCallback(async () => {
    try {
      const [stocksRes, sentRes] = await Promise.all([
        fetch(`${BACKEND_URL}/api/nifty-stocks`),
        fetch(`${BACKEND_URL}/api/nifty-sentiment`),
      ]);
      if (!stocksRes.ok || !sentRes.ok) return;

      const sData = (await stocksRes.json()) as StocksResponse;
      const sentData = (await sentRes.json()) as SentimentResponse;

      if (sData && sData.stocks) {
        setStocks(Object.values(sData.stocks));
      }
      if (sentData) {
        setSentiment(sentData);
      }
      setLastUpdated(
        new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })
      );
    } catch (err) {
      // Keep last good data on a transient fetch failure.
      console.error("NiftyStockTabs fetch failed:", err);
    }
  }, []);

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 5000);
    return () => clearInterval(id);
  }, [refresh]);

  // ---- Which stocks to show + which sentiment score to badge, per tab ----
  let visibleStocks: Stock[] = stocks;
  let score: number | undefined = sentiment?.sentiment; // default: composite

  if (activeTab === "tier1") {
    visibleStocks = stocks.filter((s) => s.tier === 1);
    score = sentiment?.breakdown?.tier1;
  } else if (activeTab === "tier2") {
    visibleStocks = stocks.filter((s) => s.tier === 2);
    score = sentiment?.breakdown?.tier2;
  }

  // Sort heaviest weightage first (fallback: most positive change first).
  visibleStocks = [...visibleStocks].sort(
    (a, b) => (b.weight || 0) - (a.weight || 0) || b.changePercent - a.changePercent
  );

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 shadow-sm">
      {/* Header: title + last-updated + sentiment badge for the active tab */}
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold text-zinc-100">
          Nifty 50 Sentiment
        </h2>
        <div className="flex items-center gap-3">
          {lastUpdated && (
            <span className="text-xs text-zinc-500">Updated {lastUpdated}</span>
          )}
          <span
            className={`rounded-full px-3 py-1 text-sm font-medium ${sentimentClasses(score)}`}
          >
            {sentimentLabel(score)}
            {typeof score === "number" && !Number.isNaN(score) &&
              ` ${score > 0 ? "+" : ""}${score.toFixed(1)}`}
          </span>
        </div>
      </div>

      {/* Tab buttons */}
      <div className="mb-4 flex gap-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setActiveTab(t.key)}
            className={`rounded-lg px-4 py-1.5 text-sm font-medium transition ${
              activeTab === t.key
                ? "bg-emerald-600 text-white"
                : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Stock list */}
      {visibleStocks.length === 0 ? (
        <div className="py-8 text-center text-sm text-zinc-500">
          No live data yet — wait for the first tick.
        </div>
      ) : (
        <div className="max-h-[520px] overflow-y-auto pr-1">
          {visibleStocks.map((s) => (
            <div
              key={s.symbol}
              className="flex items-center justify-between rounded-lg px-3 py-2 hover:bg-zinc-800"
            >
              {/* Left: name + NSE tag (and tier chip on the "all" tab) */}
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-medium text-zinc-100">
                  {shortName(s.symbol)}
                </span>
                <span className="rounded bg-zinc-700 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-300">
                  NSE
                </span>
                {/* Tier chip only on the mixed "Nifty 50" tab for grouping. */}
                {activeTab === "all" && typeof s.tier === "number" && (
                  <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
                    T{s.tier}
                  </span>
                )}
              </div>

            {/* Right: LTP, then change + % below */}
            <div className="flex flex-col items-end">
              <span className="text-sm font-semibold text-zinc-100">
                {s.ltp != null
                  ? s.ltp.toLocaleString("en-IN", {
                      maximumFractionDigits: 2,
                    })
                  : "—"}
              </span>
              <span className={`text-xs ${changeClasses(s.changePercent || 0)}`}>
                {(s.change || 0) > 0 ? "+" : ""}
                {s.change || 0} ({(s.changePercent || 0) > 0 ? "+" : ""}
                {(s.changePercent || 0).toFixed(2)}%)
              </span>
            </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
