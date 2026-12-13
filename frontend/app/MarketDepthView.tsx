'use client';

import React, { useMemo } from 'react';

// Simplified type based on the option chain rows
interface OptionRow {
  strike_price: number;
  option_type: "CE" | "PE" | "";
  oi?: number;
  oich?: number;
}

interface MarketDepthViewProps {
  data: { optionsChain: OptionRow[] } | null;
  spotPrice?: number;
}

export const MarketDepthView: React.FC<MarketDepthViewProps> = ({ data, spotPrice }) => {
  const depthData = useMemo(() => {
    if (!data?.optionsChain) return null;

    const strikes = data.optionsChain
      .filter((r) => r.strike_price !== -1)
      .reduce((acc, row) => {
        const s = acc.get(row.strike_price) || { strike: row.strike_price, ceOi: 0, peOi: 0, ceChg: 0, peChg: 0 };
        if (row.option_type === "CE") {
          s.ceOi = row.oi || 0;
          s.ceChg = row.oich || 0;
        } else if (row.option_type === "PE") {
          s.peOi = row.oi || 0;
          s.peChg = row.oich || 0;
        }
        acc.set(row.strike_price, s);
        return acc;
      }, new Map<number, any>());

    const sortedStrikes = Array.from(strikes.values()).sort((a, b) => a.strike - b.strike);

    // Cumulative OI trend line calculation
    let cum = 0;
    const withTrend = sortedStrikes.map(s => {
      cum += (s.peOi - s.ceOi);
      return { ...s, trend: cum };
    });

    const resistance = [...sortedStrikes].sort((a, b) => b.ceOi - a.ceOi).slice(0, 3);
    const support = [...sortedStrikes].sort((a, b) => b.peOi - a.peOi).slice(0, 3);

    return { strikes: withTrend, resistance, support };
  }, [data]);

  if (!depthData) return <div className="p-4 text-slate-500">Loading Market Depth...</div>;

  const formatOi = (n: number) => (n >= 1000000 ? `${(n / 1000000).toFixed(2)}Cr` : `${(n / 100000).toFixed(2)}L`);

  return (
    <div className="bg-slate-900 border border-slate-700 rounded-lg p-4 shadow-xl text-xs">
      <div className="flex justify-between items-center mb-4">
        <h2 className="text-sm font-bold text-white uppercase tracking-wider">Market Depth Analysis</h2>
        <div className="text-slate-400">Spot: <span className="text-white font-mono">{spotPrice?.toFixed(2)}</span></div>
      </div>

      <div className="grid grid-cols-4 gap-4">
        {/* Main Chart Area */}
        <div className="col-span-3 h-64 flex items-end gap-1">
          {depthData.strikes.map((s) => (
            <div key={s.strike} className="flex-1 flex flex-col items-center gap-1 group">
              <div className="flex flex-col w-full gap-0.5 h-full justify-end">
                <div style={{ height: `${Math.min(100, (s.ceOi / 2000000) * 100)}%` }} className="bg-rose-500/80 w-full rounded-t-sm"></div>
                <div style={{ height: `${Math.min(100, (s.peOi / 2000000) * 100)}%` }} className="bg-emerald-500/80 w-full rounded-b-sm"></div>
              </div>
              <div className="text-[9px] text-slate-500 rotate-90 origin-left mt-2">{s.strike}</div>
            </div>
          ))}
        </div>

        {/* Sidebar */}
        <div className="col-span-1 border-l border-slate-700 pl-4 space-y-4">
          <div>
            <h3 className="text-[10px] font-bold text-rose-400 uppercase mb-2">Resistance (Top 3 CE)</h3>
            {depthData.resistance.map(r => (
              <div key={r.strike} className="flex justify-between text-slate-300 py-0.5">
                <span>{r.strike}</span> <span>{formatOi(r.ceOi)}</span>
              </div>
            ))}
          </div>
          <div>
            <h3 className="text-[10px] font-bold text-emerald-400 uppercase mb-2">Support (Top 3 PE)</h3>
            {depthData.support.map(s => (
              <div key={s.strike} className="flex justify-between text-slate-300 py-0.5">
                <span>{s.strike}</span> <span>{formatOi(s.peOi)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
