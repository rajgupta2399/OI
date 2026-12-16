// redis@3.1.2 is a RESP2 client — it does NOT send the HELLO command on
// connect, so it works with the old pre-6.0 Redis server running locally.
// NOTE: under v3 the client auto-connects; client.connect() does not exist.
// NOTE: v3 is callback-based (no native promises, no 'reply' feature), so
// each command is wrapped in a Promise via a helper below.
const redis = require('redis');

// This is the "fast desk" where we store real-time stock ticks
const client = redis.createClient({
  host: 'localhost',
  port: 6379
});

client.on('error', (err) => {
  // Only log genuine errors; ignore the "ECONNREFUSED during startup" noise
  if (!/ECONNREFUSED|socket hang up/i.test(err.message || '')) {
    console.error('Redis Client Error', err);
  }
});

client.on('connect', () => {
  console.log('Connected to Redis (Market Data Storage)');
});

// Wrap a v3 callback command in a Promise so we can keep using async/await
function callRedis(cmd) {
  return new Promise((resolve, reject) => {
    client[cmd.method](...cmd.args, (err, result) => {
      if (err) reject(err);
      else resolve(result);
    });
  });
}

/**
 * Stores the latest tick for a symbol in ONE bounded key per symbol:
 *   stock:latest:{symbol}  (24h TTL)
 *
 * WHY THIS CHANGE (memory-leak fix):
 * The previous version wrote a NEW key per tick (stock:{symbol}:{Date.now()}).
 * At FullMode for 34 stocks, the key space exploded by the hundreds per second
 * and never shrank for 24h, so every getAllStocks() scan returned thousands
 * of keys, overlapping scans piled up, and the process OOM-crashed in ~100s.
 * A single key per symbol is updated in place (SET overwrites, TTL refreshes),
 * so the total key count stays at ~35 forever.
 * @param {string} symbol - The stock symbol
 * @param {object} data - Complete stock data (ltp, volume, etc.)
 */
async function storeStockTick(symbol, data) {
  const key = `stock:latest:${symbol}`;

  // Store complete data as JSON string (overwrites the previous tick for this symbol)
  await callRedis({ method: 'set', args: [key, JSON.stringify(data)] });

  // Auto-delete after 24 hours (refreshed on every tick, so it stays while data flows)
  await callRedis({ method: 'expire', args: [key, 86400] });
}

/**
 * Gets all stocks from Redis (latest tick per symbol)
 * @returns {object} Object mapping symbol to latest stock data
 */
async function getAllStocks() {
  const stocks = {};
  const pattern = 'stock:latest:*';

  // Use a SCAN cursor loop instead of KEYS:
  // - KEYS blocks the whole Redis server while listing; SCAN does not.
  // - With the new bounded key layout there are only ~35 keys, but SCAN is
  //   the correct tool either way and stays safe if the pattern grows.
  let cursor = '0';
  do {
    let reply;
    try {
      reply = await callRedis({ method: 'scan', args: [cursor, 'MATCH', pattern, 'COUNT', 100] });
    } catch (error) {
      console.error('Error scanning Redis keys:', error);
      return stocks;
    }
    cursor = reply[0];
    const keys = reply[1] || [];

    for (const key of keys) {
      try {
        const data = await callRedis({ method: 'get', args: [key] });
        if (data) {
          const stockData = JSON.parse(data);
          const symbol = stockData.symbol;
          // With one key per symbol there is exactly one entry per symbol
          if (symbol) stocks[symbol] = stockData;
        }
      } catch (error) {
        console.error(`Error parsing data for key ${key}:`, error);
      }
    }
  } while (cursor !== '0');

  return stocks;
}

/**
 * Sets Nifty sentiment score in Redis
 * @param {number} score - Sentiment score (-100 to +100)
 */
async function setNiftySentiment(score) {
  const key = 'nifty:sentiment';
  await callRedis({ method: 'set', args: [key, score.toString()] });

  // Auto-delete after 1 hour (sentiment is real-time)
  await callRedis({ method: 'expire', args: [key, 3600] });
}

/**
 * Gets current Nifty sentiment score
 * @returns {number} Sentiment score (-100 to +100)
 */
async function getNiftySentiment() {
  const key = 'nifty:sentiment';
  let score;
  try {
    score = await callRedis({ method: 'get', args: [key] });
  } catch (error) {
    console.error('Error reading Nifty sentiment:', error);
    return 0;
  }
  return score ? parseFloat(score) : 0;
}

/**
 * Sets a per-tier Nifty sentiment score in Redis.
 * Keys: nifty:sentiment:tier1 | nifty:sentiment:tier2 | nifty:sentiment:tier3
 * Same 1-hour TTL as the composite key (sentiment is real-time).
 * @param {string} tier - 'tier1' | 'tier2' | 'tier3'
 * @param {number} score - Sentiment score (-100 to +100)
 */
async function setNiftySentimentTier(tier, score) {
  const key = `nifty:sentiment:${tier}`;
  await callRedis({ method: 'set', args: [key, score.toString()] });
  await callRedis({ method: 'expire', args: [key, 3600] });
}

/**
 * Gets a per-tier Nifty sentiment score
 * @param {string} tier - 'tier1' | 'tier2' | 'tier3'
 * @returns {number} Sentiment score (-100 to +100), 0 if absent
 */
async function getNiftySentimentTier(tier) {
  const key = `nifty:sentiment:${tier}`;
  let score;
  try {
    score = await callRedis({ method: 'get', args: [key] });
  } catch (error) {
    console.error(`Error reading ${tier} sentiment:`, error);
    return 0;
  }
  return score ? parseFloat(score) : 0;
}

/**
 * Clears all market data from the current Redis database.
 * Used for the 4:00 PM market-close cleanup.
 */
async function clearMarketData() {
  try {
    await callRedis({ method: 'flushdb', args: [] });
    console.log('🧹 Redis Market Data cleared (Daily Close Cleanup)');
  } catch (error) {
    console.error('Error clearing Redis data:', error);
  }
}

module.exports = {
  client,
  storeStockTick,
  getAllStocks,
  setNiftySentiment,
  getNiftySentiment,
  setNiftySentimentTier,
  getNiftySentimentTier,
  clearMarketData
};
