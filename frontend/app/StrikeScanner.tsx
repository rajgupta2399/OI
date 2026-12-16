"use client";

import { useMemo } from "react";

// ---- Mirror the option-chain shape already fetched in page.tsx ----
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

type StrikeScannerProps = {
  data: OptionChainData;
  spotPrice?: number;
  atmStrike?: number | null;
};

// ---- Option-buying checklist (from your reference image) ----
// Delta & Gamma come back from Fyers as raw fractions, so we scale them
// to the desk scale the checklist uses before comparing to the thresholds.
const DELTA_SCALE = 100; // 0.55 -> 55
const GAMMA_SCALE = 1000; // 0.013 -> 13
const DELTA_MIN = 50;
const GAMMA_MIN = 13;
const IV_MAX = 14;
const OI_MAX = 50000;

type Side = "CE" | "PE";

type Candidate = {
  strike: number;
  type: Side;
  ltp: number;
  oi: number;
  deltaScaled: number; // raw delta * DELTA_SCALE
  gammaScaled: number; // raw gamma * GAMMA_SCALE
  iv: number;
  checks: { delta: boolean; gamma: boolean; iv: boolean; oi: boolean };
  passCount: number;
  allPass: boolean;
};

const CHECK_LABELS: Array<{ key: "delta" | "gamma" | "iv" | "oi"; label: string; show: number }> = [
  { key: "delta", label: "Delta > 50", show: 0 },
  { key: "gamma", label: "Gamma > 13", show: 0 },
  { key: "iv", label: "IV < 14", show: 0 },
  { key: "oi", label: "OI < 50,000", show: 0 },
];

export function StrikeScanner({ data, spotPrice, atmStrike }: StrikeScannerProps) {
  const rows = data.optionsChain || [];

  // Build one candidate per (strike, side) from the flat chain.
  const candidatesBySide = useMemo(() => {
    const byStrike = new Map<number, { ce?: Candidate; pe?: Candidate }>();
    for (const row of rows) {
      if (row.strike_price === -1 || !row.option_type) continue;
      const side: Side = row.option_type === "CE" ? "CE" : "PE";
      const g = row.greeks;
      const oi = row.oi ?? 0;
      // Delta is signed by Fyers (CE +, PE −). The "Delta > 50" rule is a
      // magnitude rule (ITM option), so compare on |delta| for both sides.
      const deltaScaled = Math.abs(g?.delta ?? 0) * DELTA_SCALE;
      const gammaScaled = (g?.gamma ?? 0) * GAMMA_SCALE;
      const iv = g?.iv ?? 0;
      const checks = {
        delta: deltaScaled > DELTA_MIN,
        gamma: gammaScaled > GAMMA_MIN,
        iv: iv < IV_MAX,
        oi: oi < OI_MAX,
      };
      const passCount =
        (checks.delta ? 1 : 0) + (checks.gamma ? 1 : 0) + (checks.iv ? 1 : 0) + (checks.oi ? 1 : 0);
      const candidate: Candidate = {
        strike: row.strike_price,
        type: side,
        ltp: row.ltp,
        oi,
        deltaScaled,
        gammaScaled,
        iv,
        checks,
        passCount,
        allPass: passCount === 4,
      };
      const entry = byStrike.get(row.strike_price) || {};
      entry[side === "CE" ? "ce" : "pe"] = candidate;
      byStrike.set(row.strike_price, entry);
    }
    const collect = (s: Side) =>
      Array.from(byStrike.values())
        .map((e) => e[s === "CE" ? "ce" : "pe"])
        .filter((c): c is Candidate => !!c);
    // Rank: all-4-pass first, then most checks, then highest gamma.
    const sortForSide = (list: Candidate[]) =>
      [...list].sort((a, b) => {
        if (a.allPass !== b.allPass) return a.allPass ? -1 : 1;
        if (a.passCount !== b.passCount) return b.passCount - a.passCount;
        return b.gammaScaled - a.gammaScaled;
      });
    return { ce: sortForSide(collect("CE")), pe: sortForSide(collect("PE")) };
  }, [rows]);

  // ---- Which side to recommend from the OI wall ----
  const putWall = data.putOi;
  const callWall = data.callOi;
  const tie = putWall === callWall;
  const putWallStronger = !tie && putWall > callWall;
  // Put wall stronger -> strong floor -> upside breakout -> buy CE.
  // Call wall stronger -> strong cap -> downside breakdown -> buy PE.
  const side: Side = putWallStronger ? "CE" : "PE";
  const recommended = candidatesBySide[side === "CE" ? "ce" : "pe"];
  const best = recommended[0];
  const bestPasses = !!best?.allPass;

  const sideAccent =
    side === "CE"
      ? "text-emerald-400 bg-emerald-500/10 border-emerald-500/30"
      : "text-rose-400 bg-rose-500/10 border-rose-500/30";

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm dark:border-zinc-700 dark:bg-zinc-900">
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-bold text-gray-800 dark:text-zinc-100">
            Strike Scanner
          </span>
          <span className="text-xs text-gray-400 dark:text-zinc-500">
            Option Buying Checklist
          </span>
        </div>
        <div className="flex items-center gap-3 text-xs text-gray-500 dark:text-zinc-400">
          {spotPrice !== undefined && (
            <span>
              Spot <span className="font-semibold text-gray-700 dark:text-zinc-200">{spotPrice.toFixed(0)}</span>
            </span>
          )}
          {atmStrike != null && (
            <span>
              ATM <span className="font-semibold text-gray-700 dark:text-zinc-200">{atmStrike}</span>
            </span>
          )}
        </div>
      </div>

      {/* Wall comparison -> recommended side */}
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <div className="flex flex-1 min-w-[220px] flex-col gap-1.5">
          <WallBar label="Call Wall" value={callWall} max={Math.max(callWall, putWall, 1)} tone="rose" />
          <WallBar label="Put Wall" value={putWall} max={Math.max(callWall, putWall, 1)} tone="emerald" />
        </div>
        <div className={`flex flex-col gap-1 rounded-lg border px-4 py-2.5 ${sideAccent}`}>
          <span className="text-[10px] font-bold uppercase tracking-wider opacity-70">
            {tie ? "Wall even" : putWallStronger ? "Put wall stronger" : "Call wall stronger"}
          </span>
          <span className="text-lg font-black">
            {tie ? "No edge" : `BUY ${side}`}
          </span>
        </div>
      </div>

      {/* Best pick card */}
      {best ? (
        <div
          className={`mb-4 rounded-lg border p-4 ${
            bestPasses
              ? "border-emerald-400 bg-emerald-50 dark:border-emerald-500/40 dark:bg-emerald-500/10"
              : "border-amber-400 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-400">
                Best {side} pick
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-black text-gray-900 dark:text-zinc-100">
                  {best.strike}
                </span>
                <span className={`text-sm font-bold ${side === "CE" ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                  {side}
                </span>
                <span className="text-sm text-gray-500 dark:text-zinc-400">
                  LTP {best.ltp.toLocaleString()}
                </span>
              </div>
            </div>
            <div
              className={`rounded-full px-3 py-1 text-xs font-bold ${
                bestPasses
                  ? "bg-emerald-500 text-white"
                  : "bg-amber-500 text-white"
              }`}
            >
              {bestPasses ? "ALL 4 PASS" : `${best.passCount}/4 PASS`}
            </div>
          </div>
          {/* Checklist chips for the best pick */}
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <CheckChip label="Delta" pass={best.checks.delta} value={best.deltaScaled.toFixed(0)} target="> 50" />
            <CheckChip label="Gamma" pass={best.checks.gamma} value={best.gammaScaled.toFixed(1)} target="> 13" />
            <CheckChip label="IV" pass={best.checks.iv} value={best.iv.toFixed(1)} target="< 14" />
            <CheckChip label="OI" pass={best.checks.oi} value={best.oi.toLocaleString()} target="< 50k" />
          </div>
        </div>
      ) : (
        <div className="mb-4 rounded-lg border border-dashed border-gray-300 p-4 text-center text-sm text-gray-400 dark:border-zinc-700 dark:text-zinc-500">
          No {side} strikes in the chain yet.
        </div>
      )}

      {/* Candidate table for the recommended side */}
      <div>
        <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-zinc-400">
          {side} Candidates ({recommended.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-gray-400 dark:text-zinc-500">
                <th className="px-2 py-2">Strike</th>
                <th className="px-2 py-2 text-right">LTP</th>
                <th className="px-2 py-2 text-right">Delta</th>
                <th className="px-2 py-2 text-right">Gamma</th>
                <th className="px-2 py-2 text-right">IV</th>
                <th className="px-2 py-2 text-right">OI</th>
                <th className="px-2 py-2 text-center">Checks</th>
              </tr>
            </thead>
            <tbody>
              {recommended.map((c, i) => {
                const isBest = i === 0;
                return (
                  <tr
                    key={c.strike}
                    className={`border-b border-gray-100 dark:border-zinc-800 ${
                      c.allPass
                        ? "bg-emerald-50 dark:bg-emerald-500/10"
                        : isBest
                          ? "bg-amber-50 dark:bg-amber-500/10"
                          : ""
                    }`}
                  >
                    <td className="px-2 py-2 font-semibold text-gray-800 dark:text-zinc-200">
                      {c.strike}
                      {isBest && (
                        <span className="ml-2 rounded bg-gray-900 px-1.5 py-0.5 text-[9px] font-bold text-white dark:bg-zinc-700">
                          TOP
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-right text-gray-600 dark:text-zinc-300">
                      {c.ltp.toLocaleString()}
                    </td>
                    <td className={`px-2 py-2 text-right ${c.checks.delta ? "text-emerald-600 dark:text-emerald-400" : "text-gray-400 dark:text-zinc-500"}`}>
                      {c.deltaScaled.toFixed(0)}
                    </td>
                    <td className={`px-2 py-2 text-right ${c.checks.gamma ? "text-emerald-600 dark:text-emerald-400" : "text-gray-400 dark:text-zinc-500"}`}>
                      {c.gammaScaled.toFixed(1)}
                    </td>
                    <td className={`px-2 py-2 text-right ${c.checks.iv ? "text-emerald-600 dark:text-emerald-400" : "text-gray-400 dark:text-zinc-500"}`}>
                      {c.iv.toFixed(1)}
                    </td>
                    <td className={`px-2 py-2 text-right ${c.checks.oi ? "text-emerald-600 dark:text-emerald-400" : "text-gray-400 dark:text-zinc-500"}`}>
                      {c.oi.toLocaleString()}
                    </td>
                    <td className="px-2 py-2 text-center">
                      <div className="flex justify-center gap-1">
                        <Dot pass={c.checks.delta} />
                        <Dot pass={c.checks.gamma} />
                        <Dot pass={c.checks.iv} />
                        <Dot pass={c.checks.oi} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {recommended.length === 0 && (
            <div className="py-3 text-center text-sm text-gray-400 dark:text-zinc-500">
              No candidates on the {side} side.
            </div>
          )}
        </div>
        <div className="mt-3 flex flex-wrap gap-3 text-[10px] text-gray-400 dark:text-zinc-500">
          {CHECK_LABELS.map((c) => (
            <span key={c.key}>
              <span className="inline-block h-2 w-2 rounded-full bg-gray-300 align-middle dark:bg-zinc-600"></span>
              {c.label}
            </span>
          ))}
          <span className="ml-auto">Scaled: Delta×100, Gamma×1000 to desk values</span>
        </div>
      </div>
    </div>
  );
}

function WallBar({
  label,
  value,
  max,
  tone,
}: {
  label: string;
  value: number;
  max: number;
  tone: "rose" | "emerald";
}) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  const fill = tone === "rose" ? "bg-rose-500" : "bg-emerald-500";
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-16 shrink-0 text-gray-500 dark:text-zinc-400">{label}</span>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-gray-200 dark:bg-zinc-700">
        <div className={`h-full ${fill} rounded-full`} style={{ width: `${pct}%` }} />
      </div>
      <span className="w-16 shrink-0 text-right text-gray-500 dark:text-zinc-400">
        {value.toLocaleString()}
      </span>
    </div>
  );
}

function CheckChip({
  label,
  pass,
  value,
  target,
}: {
  label: string;
  pass: boolean;
  value: string;
  target: string;
}) {
  return (
    <div
      className={`rounded-md border px-2.5 py-1.5 ${
        pass
          ? "border-emerald-400 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-300"
          : "border-rose-300 bg-rose-50 text-rose-600 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300"
      }`}
    >
      <div className="text-[10px] font-bold uppercase tracking-wide">
        {label} <span className="opacity-70">{target}</span>
      </div>
      <div className="text-sm font-black">{value}</div>
    </div>
  );
}

function Dot({ pass }: { pass: boolean }) {
  return (
    <span
      className={`inline-block h-2 w-2 rounded-full ${
        pass ? "bg-emerald-500" : "bg-gray-300 dark:bg-zinc-600"
      }`}
    />
  );
}
