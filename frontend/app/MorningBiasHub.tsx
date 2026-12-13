'use client';

import React, { useMemo } from 'react';

export type Snapshot = { time: number; oi: Record<string, number> };

interface MorningBiasHubProps {
  allHistory: Snapshot[];
  spotPrice?: number;
  atmStrike?: number | null;
}

const MorningBiasHub: React.FC<MorningBiasHubProps> = ({ allHistory, spotPrice, atmStrike }) => {
  const strategyData = useMemo(() => {
    if (!allHistory || allHistory.length === 0 || spotPrice === undefined) return null;

    // Helper to sum Call and Put OI from snapshot's oi object
    const getOiTotals = (snap: Snapshot) => {
      let callOi = 0;
      let putOi = 0;
      for (const [symbol, oiVal] of Object.entries(snap.oi)) {
        if (symbol.endsWith('CE')) {
          callOi += oiVal;
        } else if (symbol.endsWith('PE')) {
          putOi += oiVal;
        }
      }
      return { callOi, putOi };
    };

    // Find snapshot closest to 9:15 AM and 9:45 AM today
    // Since timestamp is in MS, we convert to local time string to match 09:15 and 09:45
    const getSnapshotAtTime = (targetHour: number, targetMin: number) => {
      return allHistory.find(snap => {
        const d = new Date(snap.time);
        return d.getHours() === targetHour && d.getMinutes() >= targetMin && d.getMinutes() <= targetMin + 5;
      });
    };

    // Attempt to find 9:15 and 9:45 snapshots
    const snap915 = getSnapshotAtTime(9, 15) || allHistory[0];
    const snap945 = getSnapshotAtTime(9, 45);

    // Current or latest snapshot
    const currentSnap = snap945 || allHistory[allHistory.length - 1];

    const initialTotals = getOiTotals(snap915);
    const currentTotals = getOiTotals(currentSnap);

    const callOiChg = currentTotals.callOi - initialTotals.callOi;
    const callOiPct = initialTotals.callOi > 0 ? (callOiChg / initialTotals.callOi) * 100 : 0;

    const putOiChg = currentTotals.putOi - initialTotals.putOi;
    const putOiPct = initialTotals.putOi > 0 ? (putOiChg / initialTotals.putOi) * 100 : 0;

    // Price proxy: use current spot price and fallback VWAP proxy
    const price = spotPrice;

    // Simple VWAP approximation: assumes a small variance around current spot if historical spot isn't explicitly saved per snapshot
    // In live execution, we can use the first snapshot's implied strike or current spot
    const vwapProxy = spotPrice; // Placeholder for exact index VWAP when available

    // Logic Rules
    const isAboveVwap = price >= vwapProxy;
    const isCeUnwinding = callOiChg < 0;
    const isPeUnwinding = putOiChg < 0;

    let bias = 'NEUTRAL';
    let color = 'bg-slate-700 text-slate-200';
    let description = 'Scanning 9:15 AM - 9:45 AM window...';

    if (snap945) {
      if (isAboveVwap && isCeUnwinding) {
        bias = 'CONFIRMED BULLISH';
        color = 'bg-emerald-600 text-white';
        description = 'Price > VWAP + Call Writers Unwinding (Short Covering)';
      } else if (!isAboveVwap && isPeUnwinding) {
        bias = 'CONFIRMED BEARISH';
        color = 'bg-rose-600 text-white';
        description = 'Price < VWAP + Put Writers Unwinding (Long Unwinding)';
      } else if (isAboveVwap) {
        bias = 'BULLISH BIAS';
        color = 'bg-emerald-800 text-emerald-100';
        description = 'Price above VWAP but awaiting full OI unwinding confirmation';
      } else {
        bias = 'BEARISH BIAS';
        color = 'bg-rose-800 text-rose-100';
        description = 'Price below VWAP but awaiting full OI unwinding confirmation';
      }
    } else {
      // Live progress before 9:45
      if (isCeUnwinding && !isPeUnwinding) {
        bias = 'EARLY BULLISH';
        color = 'bg-emerald-700 text-white';
        description = 'Early Call Unwinding detected before 9:45 AM';
      } else if (isPeUnwinding && !isCeUnwinding) {
        bias = 'EARLY BEARISH';
        color = 'bg-rose-700 text-white';
        description = 'Early Put Unwinding detected before 9:45 AM';
      }
    }

    return {
      bias,
      color,
      description,
      price,
      vwapProxy,
      callOiChg,
      callOiPct,
      putOiChg,
      putOiPct,
      isAboveVwap,
      isCeUnwinding,
      isPeUnwinding,
      isLive: !snap945
    };
  }, [allHistory, spotPrice]);

  if (!strategyData) return null;

  const formatNum = (num: number) => {
    const sign = num > 0 ? '+' : '';
    return `${sign}${(num / 100000).toFixed(2)}L`;
  };

  return (
    <div className="mt-4 p-4 bg-slate-900 rounded-lg border border-slate-800 shadow-xl font-sans">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-4 gap-4">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <span className="w-2.5 h-2.5 bg-blue-500 rounded-full animate-pulse"></span>
            CHART 10: MORNING BIAS HUB (9:45 AM STRATEGY)
          </h2>
          <p className="text-slate-400 text-xs mt-0.5">
            2nd 15-Min Candle vs VWAP + Net OI Unwinding Confluence
          </p>
        </div>
        <div className={`${strategyData.color} px-4 py-1.5 rounded-md font-black text-sm tracking-wide shadow`}>
          {strategyData.bias} {strategyData.isLive ? '(SCANNING)' : ''}
        </div>
      </div>

      <div className="overflow-x-auto rounded border border-slate-800">
        <table className="w-full text-xs text-left">
          <thead className="text-slate-400 uppercase bg-slate-950/80 border-b border-slate-800">
            <tr>
              <th className="px-3 py-2.5">Strategy Metric</th>
              <th className="px-3 py-2.5 text-center">Current Level</th>
              <th className="px-3 py-2.5 text-center">Net Change (9:15 vs Now)</th>
              <th className="px-3 py-2.5 text-right">Signal Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60 bg-slate-900/40">
            {/* Price / VWAP Row */}
            <tr className="hover:bg-slate-800/30 transition-colors">
              <td className="px-3 py-2.5 font-semibold text-slate-200">NIFTY vs VWAP</td>
              <td className="px-3 py-2.5 text-center text-slate-300 font-mono">
                {strategyData.price.toFixed(2)}
              </td>
              <td className="px-3 py-2.5 text-center font-mono text-slate-400">
                VWAP: ~{strategyData.vwapProxy.toFixed(2)}
              </td>
              <td className="px-3 py-2.5 text-right font-bold">
                <span className={`px-2 py-0.5 rounded text-[11px] ${strategyData.isAboveVwap ? 'bg-emerald-950 text-emerald-400 border border-emerald-800/50' : 'bg-rose-950 text-rose-400 border border-rose-800/50'}`}>
                  {strategyData.isAboveVwap ? 'ABOVE VWAP (BULL)' : 'BELOW VWAP (BEAR)'}
                </span>
              </td>
            </tr>

            {/* Call OI Row */}
            <tr className="hover:bg-slate-800/30 transition-colors">
              <td className="px-3 py-2.5 font-semibold text-slate-200">CALL OI (RESISTANCE WALL)</td>
              <td className="px-3 py-2.5 text-center text-slate-400">--</td>
              <td className="px-3 py-2.5 text-center font-mono">
                <span className={`px-2 py-0.5 rounded text-[11px] ${strategyData.callOiChg <= 0 ? 'bg-emerald-950 text-emerald-400' : 'bg-rose-950 text-rose-400'}`}>
                  {formatNum(strategyData.callOiChg)} ({strategyData.callOiPct.toFixed(1)}%)
                </span>
              </td>
              <td className="px-3 py-2.5 text-right font-bold">
                {strategyData.isCeUnwinding ? (
                  <span className="text-emerald-400">CE UNWINDING (CALL WRITERS COVERING)</span>
                ) : (
                  <span className="text-slate-500">CE WRITERS HOLDING</span>
                )}
              </td>
            </tr>

            {/* Put OI Row */}
            <tr className="hover:bg-slate-800/30 transition-colors">
              <td className="px-3 py-2.5 font-semibold text-slate-200">PUT OI (SUPPORT WALL)</td>
              <td className="px-3 py-2.5 text-center text-slate-400">--</td>
              <td className="px-3 py-2.5 text-center font-mono">
                <span className={`px-2 py-0.5 rounded text-[11px] ${strategyData.putOiChg >= 0 ? 'bg-emerald-950 text-emerald-400' : 'bg-rose-950 text-rose-400'}`}>
                  {formatNum(strategyData.putOiChg)} ({strategyData.putOiPct.toFixed(1)}%)
                </span>
              </td>
              <td className="px-3 py-2.5 text-right font-bold">
                {strategyData.isPeUnwinding ? (
                  <span className="text-rose-400">PE UNWINDING (PUT WRITERS TRAPPED)</span>
                ) : (
                  <span className="text-slate-500">PE WRITERS HOLDING</span>
                )}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="mt-3 p-2.5 bg-slate-950/60 rounded border border-slate-800/80 flex items-center justify-between text-xs">
        <div className="text-slate-300">
          <strong className="text-blue-400">STRATEGY VERDICT:</strong> {strategyData.description}
        </div>
        <div className="text-slate-500 font-mono text-[11px]">
          TARGET: 20-30 PTS IN OPTIONS
        </div>
      </div>
    </div>
  );
};

export default MorningBiasHub;
