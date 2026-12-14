"use client";

import { memo, useMemo, useState } from "react";
import { Shell } from "./OiCharts";

// Chart 10 - GEX/DEX Wall (standalone; does not modify Charts 1,2,3,6,7,8,9).
// Keeps Chart 9's features (per-strike OI flow bars, trapped/true verdict,
// window + depth selectors, spot column, ATM highlight) and adds:
//  - GEX = Gamma * OI * Spot^2 / 1e9  (CE positive, PE negative, "Cr" as per terminal)
//  - DEX = Delta * OI * Spot   / 1e7  (CE positive, PE negative, "Cr")
//  - Per-strike regime: where price moves (magnet / reject / fast-run) and
//    whether the strike acts as support or resistance.

export type GexDexRow = {
    strike: number;
    ceOi: number | null;
    peOi: number | null;
    ceOptDelta: number | null;
    peOptDelta: number | null;
    ceGamma: number | null;
    peGamma: number | null;
};

type FlowRow = {
    strike: number;
    label: string;
    isATM: boolean;
    ceAdded: number;
    ceClosed: number;
    peAdded: number;
    peClosed: number;
    ceNet: number;
    peNet: number;
    // GEX / DEX (live OI + greeks from chartRows)
    ceGex: number | null; // positive
    peGex: number | null; // negative
    netGex: number;
    ceDex: number | null; // positive
    peDex: number | null; // negative
    netDex: number;
};

const fmt = (n: number) => {
    if (Math.abs(n) >= 100000) return `${(n / 100000).toFixed(2)}L`;
    return n.toLocaleString();
};
const fmtCr = (n: number | null) =>
    n === null ? "-" : `${n > 0 ? "+" : ""}${n.toFixed(1)}Cr`;

// Minimum |net GEX| (Cr) to call a strike a wall at all
const WALL_THRESHOLD = 250;

type Regime =
    | "FLOOR_MAGNET"
    | "FLOOR_AWAY"
    | "CEILING_MAGNET"
    | "CEILING_AWAY"
    | "TRAPPED_PUTS"
    | "TRAPPED_CALLS"
    | "PIN_RANGE"
    | "NO_DATA";

function regimeFor(
    r: FlowRow,
    spot: number,
    netDexTotal: number
): { key: Regime; label: string; className: string } {
    if (r.ceGex === null && r.peGex === null)
        return { key: "NO_DATA", label: "NO GREEKS", className: "bg-zinc-200 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400" };

    const engineUp = netDexTotal > 0;

    // Put-dominant strike (net GEX negative = put wall fatter)
    if (r.netGex < -WALL_THRESHOLD) {
        if (r.strike < spot)
            // Floor below spot: bounces while it holds; magnet only if engine pushes down into it
            return engineUp
                ? { key: "FLOOR_AWAY", label: "FLOOR (ENGINE AWAY)", className: "bg-green-700 text-white" }
                : { key: "FLOOR_MAGNET", label: "FLOOR + MAGNET (DRIFTS HERE)", className: "bg-green-600 text-white" };
        // Put wall ABOVE spot = writers trapped under pressure
        return { key: "TRAPPED_PUTS", label: "TRAPPED PUTS (ABOVE SPOT)", className: "bg-orange-600 text-white" };
    }

    // Call-dominant strike (net GEX positive = call wall fatter)
    if (r.netGex > WALL_THRESHOLD) {
        if (r.strike > spot)
            // Ceiling above spot: caps while it holds; magnet only if engine pushes up into it
            return engineUp
                ? { key: "CEILING_MAGNET", label: "CEILING + MAGNET (DRIFTS HERE)", className: "bg-red-600 text-white" }
                : { key: "CEILING_AWAY", label: "CEILING (ENGINE AWAY)", className: "bg-red-700 text-white" };
        // Call wall BELOW spot = writers trapped under pressure
        return { key: "TRAPPED_CALLS", label: "TRAPPED CALLS (BELOW SPOT)", className: "bg-orange-600 text-white" };
    }

    return { key: "PIN_RANGE", label: "PIN / CHOP", className: "bg-zinc-500 text-white" };
}

// Diverging bar: extends right of center for +, left for -.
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

export const GexDexWallChart = memo(function GexDexWallChart({
    rows,
    allHistory,
    atmStrike,
    spotPrice,
    strikeStep = 50,
    depth = 4,
}: {
    rows: GexDexRow[];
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

    // Live OI + greeks lookup by strike (from current chartRows)
    const liveByStrike = useMemo(
        () => new Map(rows.map((r) => [r.strike, r])),
        [rows]
    );

    const flowRows = useMemo((): FlowRow[] => {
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

        return strikes.map((strike) => {
            const live = liveByStrike.get(strike);

            // GEX / DEX from live OI + greeks (terminal-verified scaling: GEX /1e9, DEX /1e7)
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
                    ? (live.peOptDelta * live.peOi * spot) / 1e7 // PE delta is negative -> negative DEX
                    : null;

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
                ceAdded, ceClosed, peAdded, peClosed,
                ceNet: ceAdded - ceClosed,
                peNet: peAdded - peClosed,
                ceGex, peGex,
                netGex: (ceGex ?? 0) + (peGex ?? 0),
                ceDex, peDex,
                netDex: (ceDex ?? 0) + (peDex ?? 0),
            };
        });
    }, [history, windowMinutes, atmStrike, strikeStep, depthStrikes, spotPrice, liveByStrike]);

    if (!atmStrike || spotPrice === undefined) {
        return (
            <Shell title="Chart 10 - GEX/DEX Wall: Where Price Moves">
                <div className="flex h-[300px] items-center justify-center text-zinc-500">
                    Waiting for spot &amp; ATM...
                </div>
            </Shell>
        );
    }

    const spot = spotPrice;
    const maxFlow = Math.max(1, ...flowRows.flatMap((d) => [Math.abs(d.ceNet), Math.abs(d.peNet)]));
    const maxGex = Math.max(1, ...flowRows.map((d) => Math.max(Math.abs(d.ceGex ?? 0), Math.abs(d.peGex ?? 0))));
    const maxDex = Math.max(1, ...flowRows.map((d) => Math.max(Math.abs(d.ceDex ?? 0), Math.abs(d.peDex ?? 0))));

    // Overall engine = net DEX across the whole window
    const netDexTotal = flowRows.reduce((s, d) => s + d.netDex, 0);
    const engineUp = netDexTotal > 0;

    // Nearest strongest GEX wall relative to spot (magnet target)
    const walls = flowRows.filter((d) => Math.abs(d.netGex) > WALL_THRESHOLD);
    const magnet = walls.length
        ? walls.reduce((best, d) =>
            Math.abs(d.netGex) > Math.abs(best.netGex) ? d : best
        )
        : null;

    // Net OI across ATM ± 2 strikes (5-strike subset), shown on the ATM row —
    // same convention as Chart 9 ("PE: 2.10L / CE: -1.4L").
    const atmIdx = flowRows.findIndex((r) => r.isATM);
    const subset =
        atmIdx !== -1
            ? flowRows.slice(Math.max(0, atmIdx - 2), Math.min(flowRows.length, atmIdx + 3))
            : [];
    const totalPeNet = subset.reduce((s, d) => s + d.peNet, 0);
    const totalCeNet = subset.reduce((s, d) => s + d.ceNet, 0);

    // Outermost floor (highest put-dominant strike below spot) and outermost
    // ceiling (lowest call-dominant strike above spot) → accelerate zone note
    const floors = flowRows.filter((d) => d.netGex < -WALL_THRESHOLD && d.strike < spot);
    const ceilings = flowRows.filter((d) => d.netGex > WALL_THRESHOLD && d.strike > spot);
    const lastFloor = floors.length
        ? floors.reduce((best, d) => (d.strike > best.strike ? d : best))
        : null;
    const lastCeiling = ceilings.length
        ? ceilings.reduce((best, d) => (d.strike < best.strike ? d : best))
        : null;

    let topLabel: string;
    let topClass: string;
    let topDesc: string;
    if (!magnet) {
        topLabel = "NO STRONG GEX WALL IN VIEW";
        topClass = "bg-zinc-700 text-white";
        topDesc = "No strike carries a dominant GEX wall within the window. Range / chop is likely — follow the DEX engine for direction.";
    } else {
        const isFloor = magnet.netGex < 0;
        const towardWall = isFloor ? !engineUp : engineUp; // engine pushing INTO the wall?
        topLabel = towardWall
            ? `MAGNET ${isFloor ? "DOWN" : "UP"} → ${magnet.strike}`
            : `REJECT AT ${magnet.strike}`;
        topClass = towardWall
            ? isFloor
                ? "bg-red-600 text-white" // drifting down to the floor
                : "bg-green-600 text-white" // drifting up to the ceiling
            : "bg-amber-500 text-black";
        topDesc =
            `${magnet.strike} is a ${isFloor ? "FLOOR (put wall)" : "CEILING (call wall)"} (net GEX ${fmtCr(magnet.netGex)}). ` +
            `Engine (net DEX ${fmtCr(netDexTotal)}) is ${engineUp ? "UP" : "DOWN"} ` +
            (towardWall ? "— pushing INTO the wall: price magnetizes into it and parks." : "— pushing AWAY: expect rejection at it.");
    }

    // Accelerate note: beyond the outermost wall, the market is short-gamma
    const accelNote =
        [
            lastFloor && `Below ${lastFloor.strike} (last floor) → SHORT-GAMMA: any breakdown ACCELERATES down`,
            lastCeiling && `Above ${lastCeiling.strike} (last ceiling) → SHORT-GAMMA: any breakout ACCELERATES up`,
        ]
            .filter(Boolean)
            .join(" · ");

    return (
        <Shell
            title="Chart 10 - GEX/DEX Wall: Where Price Moves (Support / Resistance)"
            subtitle="GEX = Gamma×OI×Spot²/10⁹ · DEX = Delta×OI×Spot/10⁷ (Cr, terminal convention). Put wall below spot = support · Call wall above spot = resistance · DEX = dealer hedging engine."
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
                    Spot {spot} (ATM {atmStrike}) · Engine DEX:{" "}
                    <b className={engineUp ? "text-green-600" : "text-red-600"}>
                        {fmtCr(netDexTotal)} {engineUp ? "▲ up-push" : "▼ down-push"}
                    </b>
                </span>
            </div>

            <div className="mb-3 flex flex-wrap items-center gap-3">
                <span className={`px-3 py-1 rounded-full text-sm font-bold ${topClass}`}>
                    {topLabel}
                </span>
            </div>
            <p className="mb-2 text-xs text-zinc-500 dark:text-zinc-400">{topDesc}</p>
            {accelNote && (
                <p className="mb-4 text-xs font-medium text-zinc-600 dark:text-zinc-400">
                    ⚡ {accelNote}
                </p>
            )}

            <div className="overflow-x-auto">
                <table className="w-full min-w-[1150px] border-collapse text-sm">
                    <thead>
                        <tr className="border-b border-zinc-200 dark:border-zinc-800">
                            <th className="w-24 text-left py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">Strike</th>
                            <th className="w-1/4 text-left py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">PE OI Flow (←)</th>
                            <th className="w-1/4 text-left py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">CE OI Flow (→)</th>
                            <th className="w-32 text-center py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">GEX (Cr)</th>
                            <th className="w-32 text-center py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">DEX (Cr)</th>
                            <th className="w-40 text-center py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">Net OI (ATM+ITM+OTM)</th>
                            <th className="w-44 text-center py-2 px-3 font-medium text-zinc-500 dark:text-zinc-400">Where Price Moves</th>
                        </tr>
                    </thead>
                    <tbody>
                        {flowRows.map((d) => {
                            const regime = regimeFor(d, spot, netDexTotal);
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

                                    {/* PE OI flow (left bar, same colors as Chart 9) */}
                                    <td className="py-2 px-3">
                                        <div className="relative h-8 flex items-center justify-end">
                                            {d.peNet !== 0 && (
                                                <div
                                                    className={`h-full rounded-l transition-all duration-300 ${d.peNet > 0
                                                            ? d.strike >= spot
                                                                ? "bg-gradient-to-r from-orange-600 to-orange-400"
                                                                : "bg-gradient-to-r from-green-600 to-green-400"
                                                            : "bg-gradient-to-r from-red-600 to-red-400"
                                                        }`}
                                                    style={{
                                                        width: `${Math.min(Math.abs(d.peNet) / maxFlow * 100, 100)}%`,
                                                        minWidth: "8px",
                                                    }}
                                                    title={`PE Added ${fmt(d.peAdded)} / Closed ${fmt(d.peClosed)} / Net ${fmt(d.peNet)}`}
                                                />
                                            )}
                                            <span className="absolute right-2 z-10 bg-black/70 backdrop-blur text-white text-xs font-mono font-medium px-2 py-0.5 rounded shadow-sm pointer-events-none">
                                                {fmt(d.peAdded)}A / {fmt(d.peClosed)}C / {fmt(d.peNet)}
                                            </span>
                                        </div>
                                    </td>

                                    {/* CE OI flow (right bar) */}
                                    <td className="py-2 px-3">
                                        <div className="relative h-8 flex items-center justify-start">
                                            {d.ceNet !== 0 && (
                                                <div
                                                    className={`h-full rounded-r transition-all duration-300 ${d.ceNet > 0
                                                            ? d.strike <= spot
                                                                ? "bg-gradient-to-r from-orange-600 to-orange-400"
                                                                : "bg-gradient-to-r from-red-600 to-red-400"
                                                            : "bg-gradient-to-r from-green-600 to-green-400"
                                                        }`}
                                                    style={{
                                                        width: `${Math.min(Math.abs(d.ceNet) / maxFlow * 100, 100)}%`,
                                                        minWidth: "8px",
                                                    }}
                                                    title={`CE Added ${fmt(d.ceAdded)} / Closed ${fmt(d.ceClosed)} / Net ${fmt(d.ceNet)}`}
                                                />
                                            )}
                                            <span className="absolute left-2 z-10 bg-black/70 backdrop-blur text-white text-xs font-mono font-medium px-2 py-0.5 rounded shadow-sm pointer-events-none">
                                                {fmt(d.ceAdded)}A / {fmt(d.ceClosed)}C / {fmt(d.ceNet)}
                                            </span>
                                        </div>
                                    </td>

                                    {/* GEX diverging bar (CE + right, PE - left) */}
                                    <td className="py-2 px-3 text-center">
                                        <DivergeBar value={d.netGex} max={maxGex} color={d.netGex >= 0 ? "#22c55e" : "#ef4444"} />
                                        <div className="text-[11px] font-mono text-zinc-600 dark:text-zinc-400">
                                            {fmtCr(d.netGex)}{" "}
                                            <span className="text-zinc-400 dark:text-zinc-500">
                                                (CE {fmtCr(d.ceGex)} / PE {fmtCr(d.peGex)})
                                            </span>
                                        </div>
                                    </td>

                                    {/* DEX diverging bar */}
                                    <td className="py-2 px-3 text-center">
                                        <DivergeBar value={d.netDex} max={maxDex} color={d.netDex >= 0 ? "#22c55e" : "#ef4444"} />
                                        <div className="text-[11px] font-mono text-zinc-600 dark:text-zinc-400">
                                            {fmtCr(d.netDex)}{" "}
                                            <span className="text-zinc-400 dark:text-zinc-500">
                                                (CE {fmtCr(d.ceDex)} / PE {fmtCr(d.peDex)})
                                            </span>
                                        </div>
                                    </td>

                                    {/* Net OI across ATM±2 strikes, shown on the ATM row (Chart 9 convention) */}
                                    <td className="py-2 px-3 text-center">
                                        {d.isATM && (
                                            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-200 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700">
                                                <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                                                    PE: {fmt(totalPeNet)} / CE: {fmt(totalCeNet)}
                                                </span>
                                            </div>
                                        )}
                                    </td>

                                    {/* Regime badge */}
                                    <td className="py-2 px-3 text-center">
                                        <span className={`inline-block px-2 py-0.5 rounded text-xs font-bold whitespace-nowrap ${regime.className}`}>
                                            {regime.label}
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
                    <div className="w-6 h-3 rounded-l bg-green-600" />
                    <span>Floor / support (put wall below spot)</span>
                </div>
                <div className="flex items-center gap-2">
                    <div className="w-6 h-3 rounded-l bg-red-600" />
                    <span>Ceiling / resistance (call wall above spot)</span>
                </div>
                <div className="flex items-center gap-2">
                    <div className="w-6 h-3 rounded-l bg-orange-600" />
                    <span>Trapped writers (wall on wrong side of spot)</span>
                </div>
                <div className="flex items-center gap-2">
                    <div className="w-6 h-2 rounded bg-green-500" />
                    <span>GEX/DEX bar · + = call/long-gamma · − = put/short-gamma</span>
                </div>
            </div>
        </Shell>
    );
});