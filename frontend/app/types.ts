export interface StockData {
  symbol: string;
  ltp: number;
  volume: number;
  high: number;
  low: number;
  open: number;
  change: number;
  changePercent: number;
  timestamp: number;
}

export interface WeightedData {
  timestamp: string;
  stocks: Record<string, StockData>;
  weights: Record<string, number>;
  tiers: Record<string, number>; // symbol -> 1 | 2 | 3
}

export type StockRow = StockData & {
  vsOpen: "ABOVE" | "BELOW" | "n/a";
  signal: number; // +1 bull, -1 bear, 0 neutral
  paidWeight: number;
  tier: number;
};