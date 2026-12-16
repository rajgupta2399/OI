"use client";

import { useEffect, useRef, useState } from "react";
import {
  OiAndChangeChart,
  OiChangeOnlyChart,
  DeltaChart,
  SmartFlowSignalChart,
  ChartRow,
  DeltaRow,
  ExposureRow,
} from "./OiCharts";
import { WallProfileChart } from "./WallProfileChart";
import { MarketStructureChart } from "./MarketStructureChart";
import { TrapDetectorChart } from "./TrapDetectorChart";
import { GexDexWallChart } from "./GexDexWallChart";
import NiftyWeightStrategyChart from "./NiftyWeightStrategyChart";
import MorningBiasHub from "./MorningBiasHub";
import { StrikeScanner } from "./StrikeScanner";
import { MarketDepthView } from "./MarketDepthView";
// import NiftyPowerGauge from "./NiftyPowerGauge";
// NEW: tabbed Nifty 50 / Top 15 / 2nd Tier watchlist with per-tier sentiment
import NiftyStockTabs from "./NiftyStockTabs";
import { SimpleWallProfileChart } from "./SimpleWallProfileChart";

const BACKEND_URL =
  process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000";

type Greeks = {
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  iv: number;
};

type OptionRow = {
  symbol: string;
  strike_price: number;
  option_type: "CE" | "PE" | "";
  ltp: number;
  ltpch: number;
  oi?: number;
  oich?: number;
  oichp?: number;
  greeks?: Greeks;
};

type OptionChainData = {
  callOi: number;
  putOi: number;
  optionsChain: OptionRow[];
};

type Snapshot = { time: number; oi: Record<string, number> };

const REFRESH_SECONDS = 10;
const STRIKES_EACH_SIDE = 4; // 4 up + 4 down + ATM = 9 strikes
const DELTA_MINUTES = 5;
const HISTORY_KEY = "nifty-oi-history-v1";
const HISTORY_KEEP_MS = 40 * 60 * 1000;

// Returns the previous object reference if the content is identical, so
// memoized charts skip re-rendering when nothing actually changed.
function useStable<T>(value: T): T {
  const ref = useRef(value);
  if (JSON.stringify(ref.current) !== JSON.stringify(value)) {
    ref.current = value;
  }
  return ref.current;
}

export default function Home() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [data, setData] = useState<OptionChainData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [secondsToNextRefresh, setSecondsToNextRefresh] =
    useState(REFRESH_SECONDS);

  const historyRef = useRef<Snapshot[]>([]);
  const refreshIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const alignTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  async function checkAuth() {
    try {
      const res = await fetch(`${BACKEND_URL}/auth/status`);
      const json = await res.json();
      setAuthenticated(json.authenticated);
    } catch {
      setAuthenticated(false);
    }
  }

  async function fetchOptionChain() {
    try {
      setError(null);
      const res = await fetch(
        // `${BACKEND_URL}/api/option-chain?symbol=NSE:NIFTY26DECFUT&strikecount=15`
        `${BACKEND_URL}/api/option-chain?symbol=NSE:NIFTY50-INDEX&strikecount=15`

        // NIFTYBANK-INDEX
        // `${BACKEND_URL}/api/option-chain?symbol=NSE:NIFTYBANK-INDEX&strikecount=15`
        // BSE:SENSEX-INDEX
        // `${BACKEND_URL}/api/option-chain?symbol=BSE:SENSEX-INDEX-INDEX&strikecount=15`
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Request failed (${res.status})`);
      }
      const json: OptionChainData = await res.json();

      // Save a snapshot of current OI per symbol (for the 5-min delta).
      const now = Date.now();
      const snap: Snapshot = { time: now, oi: {} };
      for (const r of json.optionsChain) {
        if (r.option_type) snap.oi[r.symbol] = r.oi ?? 0;
      }
      historyRef.current = [...historyRef.current, snap].filter(
        (s) => s.time > now - HISTORY_KEEP_MS
      );
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(historyRef.current));
      } catch { }

      setData(json);
      setLastUpdated(
        new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })
      );
    } catch (err: any) {
      setError(err.message || "Failed to fetch option chain.");
    }
  }

  async function refreshNow() {
    await checkAuth();
    await fetchOptionChain();
  }

  useEffect(() => {
    // Restore saved history so a page reload doesn't reset the 5-min delta.
    try {
      const saved = localStorage.getItem(HISTORY_KEY);
      if (saved) {
        const parsed: Snapshot[] = JSON.parse(saved);
        historyRef.current = parsed.filter(
          (s) => s.time > Date.now() - HISTORY_KEEP_MS
        );
      }
    } catch { }

    refreshNow();

    const periodMs = REFRESH_SECONDS * 1000;
    const delay = periodMs - (Date.now() % periodMs);
    alignTimeoutRef.current = setTimeout(() => {
      refreshNow();
      refreshIntervalRef.current = setInterval(refreshNow, periodMs);
    }, delay);

    countdownIntervalRef.current = setInterval(() => {
      const msIntoPeriod = Date.now() % periodMs;
      setSecondsToNextRefresh(Math.ceil((periodMs - msIntoPeriod) / 1000));
    }, 1000);

    return () => {
      if (alignTimeoutRef.current) clearTimeout(alignTimeoutRef.current);
      if (refreshIntervalRef.current) clearInterval(refreshIntervalRef.current);
      if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    };
  }, []);

  // ---------- derive data ----------
  const strikes = data?.optionsChain?.filter((row) => row.option_type !== "");
  const underlying = data?.optionsChain?.find((row) => row.strike_price === -1);
  const spotPrice = underlying?.ltp;

  // Baseline snapshot for the 5-min delta
  const history = historyRef.current;
  const latestSnap = history[history.length - 1];
  let baseline: Snapshot | undefined;
  if (latestSnap) {
    const target = latestSnap.time - DELTA_MINUTES * 60000 + 15000; // 15s tolerance
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].time <= target) {
        baseline = history[i];
        break;
      }
    }
  }
  const collectedMin = latestSnap
    ? (latestSnap.time - history[0].time) / 60000
    : 0;

  // Build one record per strike
  type Full = ChartRow & {
    ceDelta: number | null;
    peDelta: number | null;
    ceGamma: number | null;
    peGamma: number | null;
    ceOptDelta: number | null;
    peOptDelta: number | null;
    ceIv: number | null;
    peIv: number | null;
  };
  const byStrike = new Map<number, Full>();
  for (const row of strikes || []) {
    const e: Full = byStrike.get(row.strike_price) || {
      strike: row.strike_price,
      ceOi: null,
      ceOich: null,
      peOi: null,
      peOich: null,
      ceDelta: null,
      peDelta: null,
      ceGamma: null,
      peGamma: null,
      ceOptDelta: null,
      peOptDelta: null,
      ceIv: null,
      peIv: null,
    };
    const base = baseline?.oi[row.symbol];
    const delta =
      base !== undefined && row.oi !== undefined ? row.oi - base : null;
    if (row.option_type === "CE") {
      e.ceOi = row.oi ?? null;
      e.ceOich = row.oich ?? null;
      e.ceDelta = delta;
      e.ceGamma = row.greeks?.gamma ?? null;
      e.ceOptDelta = row.greeks?.delta ?? null;
      e.ceIv = row.greeks?.iv ?? null;
    } else {
      e.peOi = row.oi ?? null;
      e.peOich = row.oich ?? null;
      e.peDelta = delta;
      e.peGamma = row.greeks?.gamma ?? null;
      e.peOptDelta = row.greeks?.delta ?? null;
      e.peIv = row.greeks?.iv ?? null;
    }
    byStrike.set(row.strike_price, e);
  }
  const sorted = Array.from(byStrike.values()).sort((a, b) => a.strike - b.strike);

  // ATM +/- 4 strikes. Window shifts only when the nearest strike changes.
  let windowRows: Full[] = [];
  let atmStrike: number | null = null;
  if (sorted.length > 0 && spotPrice !== undefined) {
    const atmIdx = sorted.reduce(
      (best, r, i) =>
        Math.abs(r.strike - spotPrice) < Math.abs(sorted[best].strike - spotPrice)
          ? i
          : best,
      0
    );
    atmStrike = sorted[atmIdx].strike;
    windowRows = sorted.slice(
      Math.max(0, atmIdx - STRIKES_EACH_SIDE),
      atmIdx + STRIKES_EACH_SIDE + 1
    );
  }

  // Calculate Exposure Rows (DEX/GEX)
  const exposureRows = useStable<ExposureRow[]>(
    windowRows.map((r) => {
      const ceDex = r.ceOi !== null && r.ceDelta !== null ? r.ceOi * r.ceDelta : null;
      const peDex = r.peOi !== null && r.peDelta !== null ? r.peOi * r.peDelta : null;
      const ceGex = r.ceOi !== null && r.ceGamma !== null ? r.ceOi * r.ceGamma : null;
      const peGex = r.peOi !== null && r.peGamma !== null ? r.peOi * r.peGamma : null;
      const netDex = (peDex ?? 0) - (ceDex ?? 0); // Positive = bullish
      const netGex = (peGex ?? 0) - (ceGex ?? 0); // Positive = bullish gamma
      return {
        strike: r.strike,
        ceOi: r.ceOi,
        peOi: r.peOi,
        ceDelta: r.ceDelta,
        peDelta: r.peDelta,
        ceGamma: r.ceGamma,
        peGamma: r.peGamma,
        ceDex,
        peDex,
        ceGex,
        peGex,
        netDex,
        netGex,
      };
    })
  );

  const chartRows = useStable<Full[]>(
    windowRows.map((r) => ({ ...r }))
  );

  const deltaReady = !!baseline;
  const deltaRows = useStable<DeltaRow[]>(
    windowRows.map((r) => ({
      strike: r.strike,
      ceDelta: r.ceDelta,
      peDelta: r.peDelta,
      net:
        r.ceDelta !== null && r.peDelta !== null ? r.peDelta - r.ceDelta : null,
    }))
  );

  // ---------- bias ----------
  const atmRow = windowRows.find((r) => r.strike === atmStrike);
  const levelBias =
    atmRow && atmRow.peOi !== null && atmRow.ceOi !== null
      ? atmRow.peOi > atmRow.ceOi
        ? "Bullish"
        : atmRow.peOi < atmRow.ceOi
          ? "Bearish"
          : "Neutral"
      : null;

  const netTotal = deltaReady
    ? deltaRows.reduce((s, r) => s + (r.net || 0), 0)
    : null;
  const flowBias =
    netTotal === null
      ? null
      : netTotal > 0
        ? "Bullish"
        : netTotal < 0
          ? "Bearish"
          : "Neutral";

  const overall =
    levelBias && flowBias
      ? levelBias === flowBias
        ? levelBias
        : "Mixed"
      : levelBias || flowBias;

  const biasColor =
    overall === "Bullish"
      ? "bg-green-100 text-green-800"
      : overall === "Bearish"
        ? "bg-red-100 text-red-800"
        : "bg-zinc-200 text-zinc-800";

  return (
    <div className=" bg-zinc-50 p-8 font-sans dark:bg-black">
      <div className="">
        <header className="mb-6 flex items-center justify-between">
          <h1 className="text-2xl font-semibold text-black dark:text-zinc-50">
            NIFTY 50 Option Chain Monitor
          </h1>
          <div className="flex items-center gap-3 text-sm">
            <span className="text-zinc-500 dark:text-zinc-400">
              Next refresh in {secondsToNextRefresh}s
            </span>
            {authenticated === false && (
              <a
                href={`${BACKEND_URL}/auth/manual`}
                className="rounded-full bg-black px-4 py-2 text-white hover:bg-zinc-800 dark:bg-white dark:text-black"
              >
                Login with Fyers
              </a>
            )}
            {authenticated === true && (
              <span className="rounded-full bg-green-100 px-4 py-2 text-green-800">
                Authenticated
              </span>
            )}
          </div>
        </header>

        {error && (
          <div className="mb-4 rounded-lg bg-red-100 p-4 text-red-800">
            {error}
          </div>
        )}

        {data && (
          <div className="mb-4 flex flex-wrap items-center gap-6 text-sm text-zinc-600 dark:text-zinc-400">
            <span>Call OI: {data.callOi?.toLocaleString()}</span>
            <span>Put OI: {data.putOi?.toLocaleString()}</span>
            {spotPrice !== undefined && <span>NIFTY: {spotPrice}</span>}
            {atmStrike !== null && <span>ATM: {atmStrike}</span>}
            {lastUpdated && <span>Last updated: {lastUpdated}</span>}
            {overall && (
              <span className={`rounded-full px-3 py-1 font-medium ${biasColor}`}>
                Bias: {overall}
                {levelBias && ` (ATM level: ${levelBias}`}
                {flowBias && `, ${DELTA_MINUTES}m flow: ${flowBias})`}
                {levelBias && !flowBias && ")"}
              </span>
            )}
          </div>
        )}

        {chartRows.length > 0 && (
          <div className="mb-6 flex flex-col gap-6">




            {/* <WallProfileChart
              allHistory={historyRef.current}
              currentOi={latestSnap?.oi || {}}
              rows={chartRows}
              spotPrice={spotPrice}
              atmStrike={atmStrike}
            /> */}

            <SimpleWallProfileChart
              allHistory={historyRef.current}
              currentOi={latestSnap?.oi || {}}
              spotPrice={spotPrice}
              atmStrike={atmStrike}
            />
            <GexDexWallChart
              rows={chartRows}
              allHistory={historyRef.current}
              atmStrike={atmStrike}
              spotPrice={spotPrice}
            />

            {/* NEW: option-buying strike scanner — picks CE/PE from the OI
                wall, then ranks candidates against the 4-check checklist. */}
            {/* {data && (
              <StrikeScanner
                data={data}
                spotPrice={spotPrice}
                atmStrike={atmStrike}
              />
            )} */}


            <NiftyWeightStrategyChart />

            <TrapDetectorChart
              allHistory={historyRef.current}
              atmStrike={atmStrike}
              spotPrice={spotPrice}
            />
            <OiAndChangeChart
              rows={chartRows}
              spotPrice={spotPrice}
              atmStrike={atmStrike}
            />


            {/* <NiftyPowerGauge /> */}
            {/* <NiftyStockTabs /> */}

            {/* <MorningBiasHub
              allHistory={historyRef.current}
              spotPrice={spotPrice}
              atmStrike={atmStrike}
            /> */}
            {/* <DeltaChart
              rows={deltaRows}
              spotPrice={spotPrice}
              atmStrike={atmStrike}
              minutes={DELTA_MINUTES}
              ready={deltaReady}
              collected={collectedMin}
            /> */}
            {/* 
            <MarketStructureChart
              allHistory={historyRef.current}
              spotPrice={spotPrice}
              atmStrike={atmStrike}
            /> */}

            {/* <SmartFlowSignalChart
              rows={chartRows}
              spotPrice={spotPrice}
              atmStrike={atmStrike}
            /> */}



            {/* NEW: tabbed Nifty 50 / Top 15 / 2nd Tier watchlist with
                per-tier sentiment badges (see NiftyStockTabs.tsx). */}

            {/* <MarketDepthView
              data={data}
              spotPrice={spotPrice}
            /> */}

            {/* <OiChangeOnlyChart
              rows={chartRows}
              spotPrice={spotPrice}
              atmStrike={atmStrike}
            /> */}


          </div>
        )}

        {/* No use of this right now
        <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
          <table className="w-full text-sm">
            <thead className="bg-zinc-100 text-left dark:bg-zinc-900">
              <tr>
                <th className="p-3">Strike</th>
                <th className="p-3">Type</th>
                <th className="p-3">LTP</th>
                <th className="p-3">LTP Chg</th>
                <th className="p-3">OI</th>
                <th className="p-3">OI Chg</th>
                <th className="p-3">OI Chg %</th>
                <th className="p-3">Delta</th>
                <th className="p-3">Gamma</th>
                <th className="p-3">Theta</th>
              </tr>
            </thead>
            <tbody>
              {strikes?.map((row) => (
                <tr
                  key={row.symbol}
                  className="border-t border-zinc-200 dark:border-zinc-800"
                >
                  <td className="p-3">{row.strike_price}</td>
                  <td className="p-3">{row.option_type}</td>
                  <td className="p-3">{row.ltp}</td>
                  <td className={`p-3 ${row.ltpch >= 0 ? "text-green-600" : "text-red-600"}`}>
                    {row.ltpch}
                  </td>
                  <td className="p-3">{row.oi?.toLocaleString()}</td>
                  <td className={`p-3 ${(row.oich || 0) >= 0 ? "text-green-600" : "text-red-600"}`}>
                    {row.oich}
                  </td>
                  <td className="p-3">{row.oichp}%</td>
                  <td className="p-3">{row.greeks?.delta ?? "-"}</td>
                  <td className="p-3">{row.greeks?.gamma ?? "-"}</td>
                  <td className="p-3">{row.greeks?.theta ?? "-"}</td>
                </tr>
              ))}
              {!strikes && (
                <tr>
                  <td colSpan={10} className="p-6 text-center text-zinc-500">
                    No data yet. Log in with Fyers to begin.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div> */}
      </div>
    </div>
  );
}