// Fyers Data Socket Client for Nifty Heavyweights
// Tier 1: Top 15 stocks (~65% Nifty weightage) - Primary signal
// Tier 2: Next 20 stocks (~25% Nifty weightage) - Secondary confirmation
// Tier 3: Bottom 15 stocks (~10% Nifty weightage) - Small-caps tail of Nifty 50
// All 50 stocks now feed the overall Nifty trend, as instructed.

const { fyersDataSocket } = require('fyers-api-v3');
const redisClient = require('./redisClient');

// Tier 1: Top 15 High-weightage Nifty stocks (~65% weight)
const TIER_1_TOP_15 = [
  'NSE:RELIANCE-EQ',    // ~12.5%
  'NSE:HDFCBANK-EQ',    // ~8.2%
  'NSE:ICICIBANK-EQ',   // ~6.8%
  'NSE:TCS-EQ',         // ~4.9%
  'NSE:INFY-EQ',        // ~4.3%
  'NSE:KOTAKBANK-EQ',   // ~3.8%
  'NSE:SBIN-EQ',        // ~3.2%
  'NSE:BAJFINANCE-EQ',  // ~3.1%
  'NSE:LT-EQ',          // ~2.9%
  'NSE:AXISBANK-EQ',    // ~2.7%
  'NSE:ASIANPAINT-EQ',  // ~2.4%
  'NSE:MARUTI-EQ',      // ~2.0%
  'NSE:TITAN-EQ',       // ~1.8%
  'NSE:SUNPHARMA-EQ',   // ~1.8%
  'NSE:ULTRACEMCO-EQ'   // ~1.6%
];

// Tier 2: Next 20 Mid-weightage Nifty stocks (~25% weight)
const TIER_2_NEXT_20 = [
  'NSE:ITC-EQ',         // ~1.6%
  'NSE:COALINDIA-EQ',   // ~1.5%
  'NSE:ADANIPORTS-EQ',  // ~1.4%
  'NSE:WIPRO-EQ',       // ~1.3%
  'NSE:ONGC-EQ',        // ~1.2%
  'NSE:POWERGRID-EQ',   // ~1.1%
  'NSE:BAJAJ-AUTO-EQ',  // ~1.0%
  'NSE:TMPV-EQ',  // ~0.9%
  'NSE:BPCL-EQ',        // ~0.8%
  'NSE:IOC-EQ',         // ~0.8%
  'NSE:INDUSINDBK-EQ',  // ~0.7%
  'NSE:DRREDDY-EQ',     // ~0.7%
  'NSE:HCLTECH-EQ',    // ~0.7%
  'NSE:TECHM-EQ',      // ~0.6%
  'NSE:GRASIM-EQ',     // ~0.6%
  'NSE:JSWSTEEL-EQ',   // ~0.5%
  'NSE:HEROMOTOCO-EQ', // ~0.5%
  'NSE:BRITANNIA-EQ',  // ~0.5%
  'NSE:DIVISLAB-EQ',   // ~0.5%
  'NSE:CIPLA-EQ'       // ~0.5%
];

// Tier 3: Bottom 15 Low-weightage Nifty stocks (~10% total weight)
// These are the tail of the Nifty 50 index — small individual impact,
// but together they complete the full 50-stock picture.
const TIER_3_BOTTOM_15 = [
  'NSE:NTPC-EQ',        // ~0.9%
  'NSE:SHRIRAMFIN-EQ',  // ~0.8%
  'NSE:HINDALCO-EQ',    // ~0.8%
  'NSE:NESTLEIND-EQ',   // ~0.7%
  'NSE:MOTHERSON-EQ',   // ~0.7%
  'NSE:APOLLOHOSP-EQ',  // ~0.7%
  'NSE:ICICIGI-EQ',     // ~0.6%
  'NSE:LUPIN-EQ',       // ~0.6%
  'NSE:GODREJCP-EQ',    // ~0.5%
  'NSE:AMBUJACEM-EQ',   // ~0.5%
  'NSE:BALKRISIND-EQ',  // ~0.5%
  'NSE:TORNTPHARM-EQ',  // ~0.5%
  'NSE:PFC-EQ',         // ~0.5%
  'NSE:IRCTC-EQ',       // ~0.5%
  'NSE:RECLTD-EQ'       // ~0.4%
];

// Combine all 50 Nifty stocks (Tier 1 + Tier 2 + Tier 3)
const ACTIVE_STOCKS = [...TIER_1_TOP_15, ...TIER_2_NEXT_20, ...TIER_3_BOTTOM_15];

// Stock weights map for weighted sentiment calculation
const STOCK_WEIGHTS = {
  // Tier 1 (Top 15)
  'NSE:RELIANCE-EQ': 12.5,
  'NSE:HDFCBANK-EQ': 8.2,
  'NSE:ICICIBANK-EQ': 6.8,
  'NSE:TCS-EQ': 4.9,
  'NSE:INFY-EQ': 4.3,
  'NSE:KOTAKBANK-EQ': 3.8,
  'NSE:SBIN-EQ': 3.2,
  'NSE:BAJFINANCE-EQ': 3.1,
  'NSE:LT-EQ': 2.9,
  'NSE:AXISBANK-EQ': 2.7,
  'NSE:ASIANPAINT-EQ': 2.4,
  'NSE:MARUTI-EQ': 2.0,
  'NSE:TITAN-EQ': 1.8,
  'NSE:SUNPHARMA-EQ': 1.8,
  'NSE:ULTRACEMCO-EQ': 1.6,
  // Tier 2 (Next 20)
  'NSE:ITC-EQ': 1.6,
  'NSE:COALINDIA-EQ': 1.5,
  'NSE:ADANIPORTS-EQ': 1.4,
  'NSE:WIPRO-EQ': 1.3,
  'NSE:ONGC-EQ': 1.2,
  'NSE:POWERGRID-EQ': 1.1,
  'NSE:BAJAJ-AUTO-EQ': 1.0,
  'NSE:TATAMOTORS-EQ': 0.9,
  'NSE:BPCL-EQ': 0.8,
  'NSE:IOC-EQ': 0.8,
  'NSE:INDUSINDBK-EQ': 0.7,
  'NSE:DRREDDY-EQ': 0.7,
  'NSE:HCLTECH-EQ': 0.7,
  'NSE:TECHM-EQ': 0.6,
  'NSE:GRASIM-EQ': 0.6,
  'NSE:JSWSTEEL-EQ': 0.5,
  'NSE:HEROMOTOCO-EQ': 0.5,
  'NSE:BRITANNIA-EQ': 0.5,
  'NSE:DIVISLAB-EQ': 0.5,
  'NSE:CIPLA-EQ': 0.5,
  // Tier 3 (Bottom 15)
  'NSE:NTPC-EQ': 0.9,
  'NSE:SHRIRAMFIN-EQ': 0.8,
  'NSE:HINDALCO-EQ': 0.8,
  'NSE:NESTLEIND-EQ': 0.7,
  'NSE:MOTHERSON-EQ': 0.7,
  'NSE:APOLLOHOSP-EQ': 0.7,
  'NSE:ICICIGI-EQ': 0.6,
  'NSE:LUPIN-EQ': 0.6,
  'NSE:GODREJCP-EQ': 0.5,
  'NSE:AMBUJACEM-EQ': 0.5,
  'NSE:BALKRISIND-EQ': 0.5,
  'NSE:TORNTPHARM-EQ': 0.5,
  'NSE:PFC-EQ': 0.5,
  'NSE:IRCTC-EQ': 0.5,
  'NSE:RECLTD-EQ': 0.4
};

class FyersSocketManager {
  constructor() {
    this.socket = null;
    this.isConnected = false;
    // NEW (memory-leak fix): keep the latest tick of every symbol in memory.
    // Sentiment is then computed from this ~50-entry map instead of scanning
    // Redis on every single tick (the per-tick scan was the OOM cause).
    this.latestTicks = {};
    this.lastSentimentCalc = 0;
    // How often (ms) we recompute + persist the composite Nifty sentiment.
    // 5s keeps the number fresh for the UI without hammering Redis.
    this.SENTIMENT_INTERVAL_MS = 5000;
  }

  // NEW (memory-leak fix): pull the last-known ticks back from Redis once on
  // startup, so sentiment works even before the first live tick arrives.
  async hydrateFromRedis() {
    try {
      const stocks = await redisClient.getAllStocks();
      for (const [symbol, data] of Object.entries(stocks)) {
        if (data) this.latestTicks[symbol] = data;
      }
      if (Object.keys(stocks).length) {
        console.log(`📦 Hydrated ${Object.keys(stocks).length} latest ticks from Redis`);
      }
    } catch (err) {
      console.error('Could not hydrate ticks from Redis:', err.message);
    }
  }

  connect() {
    const appId = process.env.FYERS_APP_ID;
    const { getAccessToken } = require('./auth');
    const accessToken = getAccessToken() || process.env.FYERS_ACCESS_TOKEN;

    if (!appId || !accessToken) {
      console.error('❌ Missing FYERS_APP_ID or FYERS_ACCESS_TOKEN in env');
      return;
    }

    const token = `${appId}:${accessToken}`;

    try {
      // Restore last-known ticks so sentiment is available immediately
      this.hydrateFromRedis();

      // Pass a real log directory (string) to the SDK. Passing null crashed
      // the SDK's Logger constructor — it calls path.join(logDir, ...) even
      // when logging is disabled. logging=false stops all file writes.
      this.socket = new fyersDataSocket(token, process.cwd(), false);

      this.socket.on('connect', () => {
        console.log('✅ Connected to Fyers Data Socket (Official SDK)');
        this.isConnected = true;
        // Subscribe to all 50 Nifty stocks (FullMode is default in SDK)
        this.socket.subscribe(ACTIVE_STOCKS);
        if (typeof this.socket.mode === 'function' && this.socket.FullMode) {
          this.socket.mode(this.socket.FullMode);
        }
        if (typeof this.socket.autoreconnect === 'function') {
          this.socket.autoreconnect(10);
        }
        console.log(`📡 Subscribed to all Nifty 50 heavyweights: Tier 1 (15) + Tier 2 (20) + Tier 3 (15) = ${ACTIVE_STOCKS.length} stocks`);
      });

      this.socket.on('message', async (data) => {
        if (data && data.symbol) {
          // Log live ticks to the terminal (useful for debugging/monitoring)
          // live data from websocket is very fast, so this can flood the console. Uncomment if needed.
          // console.log(`[TICK] ${data.symbol.padEnd(18)} | LTP: ${String(data.ltp).padStart(8)} | Chg: ${String(data.chp).padStart(6)}% | Vol: ${data.vol_traded_today || data.volume}`);

          const stockData = {
            symbol: data.symbol,
            ltp: data.ltp,
            volume: data.vol_traded_today || data.volume,
            high: data.high_price || data.high,
            low: data.low_price || data.low,
            open: data.open_price || data.open,
            change: data.ch,
            changePercent: data.chp,
            timestamp: Date.now()
          };

          // 1) Update the in-memory map (O(1)) — the source of truth for sentiment
          this.latestTicks[stockData.symbol] = stockData;
          // 2) Persist to Redis (one bounded key per symbol, see redisClient)
          await redisClient.storeStockTick(stockData.symbol, stockData);
          // 3) Recompute sentiment at most once every 5s.
          // WHY (memory-leak fix): this used to run on EVERY tick, which
          // triggered a full Redis scan hundreds of times per second and
          // OOM-crashed the process within ~100s.
          const now = Date.now();
          if (now - this.lastSentimentCalc >= this.SENTIMENT_INTERVAL_MS) {
            this.lastSentimentCalc = now;
            await this.calculateNiftySentiment();
          }
        }
      });

      this.socket.on('error', (err) => {
        console.error('WebSocket Error:', err);
        this.isConnected = false;
      });

      this.socket.on('close', () => {
        console.log('❌ Fyers Data Socket connection closed');
        this.isConnected = false;
      });

      this.socket.connect();
    } catch (err) {
      console.error('Error initializing Fyers Data Socket:', err);
    }
  }

  // Calculate Nifty sentiment: Primary = Tier 1 (Top 15), Secondary = Tier 2 (Next 20), Tertiary = Tier 3 (Bottom 15)
  // NEW (memory-leak fix): reads from this.latestTicks (in-memory map of ~50
  // entries) instead of calling redisClient.getAllStocks() on every tick.
  // Redis is only used to PERSIST the result, not to source the inputs.
  // Also persists a per-tier score so the UI can show 3 tabs independently.
  async calculateNiftySentiment() {
    try {
      const stocks = this.latestTicks;

      // --- Tier 1 calculation (Top 15 - ~65% weight) ---
      let tier1Score = 0;
      let tier1Weight = 0;
      for (const symbol of TIER_1_TOP_15) {
        const data = stocks[symbol];
        if (data && typeof data.changePercent === 'number') {
          const weight = STOCK_WEIGHTS[symbol] || 1;
          tier1Score += (data.changePercent / 100) * weight;
          tier1Weight += weight;
        }
      }
      const tier1Sentiment = tier1Weight > 0 ? (tier1Score / tier1Weight) * 100 : 0;

      // --- Tier 2 calculation (Next 20 - ~25% weight) ---
      let tier2Score = 0;
      let tier2Weight = 0;
      for (const symbol of TIER_2_NEXT_20) {
        const data = stocks[symbol];
        if (data && typeof data.changePercent === 'number') {
          const weight = STOCK_WEIGHTS[symbol] || 1;
          tier2Score += (data.changePercent / 100) * weight;
          tier2Weight += weight;
        }
      }
      const tier2Sentiment = tier2Weight > 0 ? (tier2Score / tier2Weight) * 100 : 0;

      // --- Tier 3 calculation (Bottom 15 - ~10% weight) ---
      let tier3Score = 0;
      let tier3Weight = 0;
      for (const symbol of TIER_3_BOTTOM_15) {
        const data = stocks[symbol];
        if (data && typeof data.changePercent === 'number') {
          const weight = STOCK_WEIGHTS[symbol] || 1;
          tier3Score += (data.changePercent / 100) * weight;
          tier3Weight += weight;
        }
      }
      const tier3Sentiment = tier3Weight > 0 ? (tier3Score / tier3Weight) * 100 : 0;

      // Composite: weighted blend across all 50 stocks.
      // Tier 1 carries 70%, Tier 2 carries 30% of the old composite.
      // Tier 3 now folds in as a smaller third pillar (10% of total).
      const compositeSentiment =
        (tier1Sentiment * 0.7) + (tier2Sentiment * 0.2) + (tier3Sentiment * 0.1);

      // Persist all four scores so the UI can read each tab independently.
      await redisClient.setNiftySentiment(compositeSentiment);
      await redisClient.setNiftySentimentTier('tier1', tier1Sentiment);
      await redisClient.setNiftySentimentTier('tier2', tier2Sentiment);
      await redisClient.setNiftySentimentTier('tier3', tier3Sentiment);

      // live data from websocket is very fast, so this can flood the console. Uncomment if needed.
      // console.log(`📊 Sentiment Updated: Composite: ${compositeSentiment.toFixed(2)} | T1: ${tier1Sentiment.toFixed(2)} | T2: ${tier2Sentiment.toFixed(2)} | T3: ${tier3Sentiment.toFixed(2)}`);
    } catch (err) {
      console.error('Error calculating sentiment:', err);
    }
  }
}

// Per-symbol metadata used by the API to tag each stock with its tier + weight.
// Built once at load time; a symbol that appears in no tier defaults to
// tier 0 / weight 0 (shouldn't happen, but keeps the map total).
const SYMBOL_METADATA = {};
TIER_1_TOP_15.forEach((s) => { SYMBOL_METADATA[s] = { tier: 1, weight: STOCK_WEIGHTS[s] || 0 }; });
TIER_2_NEXT_20.forEach((s) => { SYMBOL_METADATA[s] = { tier: 2, weight: STOCK_WEIGHTS[s] || 0 }; });
TIER_3_BOTTOM_15.forEach((s) => { SYMBOL_METADATA[s] = { tier: 3, weight: STOCK_WEIGHTS[s] || 0 }; });

const instance = new FyersSocketManager();
module.exports = instance;
// Also expose the tier definitions + metadata so server.js can enrich
// /api/nifty-stocks with per-symbol tier and weight.
module.exports.TIER_1_TOP_15 = TIER_1_TOP_15;
module.exports.TIER_2_NEXT_20 = TIER_2_NEXT_20;
module.exports.TIER_3_BOTTOM_15 = TIER_3_BOTTOM_15;
module.exports.STOCK_WEIGHTS = STOCK_WEIGHTS;
module.exports.SYMBOL_METADATA = SYMBOL_METADATA;