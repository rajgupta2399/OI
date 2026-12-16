require("dotenv").config();

// Check for required environment variables
if (!process.env.FYERS_APP_ID || !process.env.FYERS_ACCESS_TOKEN) {
  console.error('❌ Missing required Fyers credentials in .env file');
  console.log('Please copy .env.example to .env and add your APP_ID and ACCESS_TOKEN');
  process.exit(1);
}

const express = require("express");
const cors = require("cors");
const cron = require("node-cron");
const crypto = require("crypto");

const { getFyersClient } = require("./lib/fyersClient");
const { saveToken, isTokenFresh, clearToken } = require("./lib/auth");
// Add Redis client for real-time stock data storage
// NOTE: getNiftySentiment/getAllStocks are module-level helpers exported by
// redisClient (they are NOT methods on the raw redis `client` instance)
const {
  getNiftySentiment,
  getNiftySentimentTier,
  getAllStocks,
  clearMarketData
} = require("./lib/redisClient");
// Initialize Fyers Socket Client for real-time Nifty 50 data
const fyersSocketClient = require("./lib/fyersSocket");

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors({ origin: process.env.FRONTEND_URL || "http://localhost:3000" }));
// app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Holds the "state" value we send on login, so we can verify it
// matches on the way back (CSRF protection for the OAuth flow).
let pendingLoginState = null;

// Ensure TOKEN is defined and accessible globally or within the scope
const TOKEN = process.env.FYERS_ACCESS_TOKEN; // Use the correct environment variable

// ---------------------------------------------------------------
// GET /auth/login
// Sends the browser to the Fyers login page.
// ---------------------------------------------------------------
app.get("/auth/login", (req, res) => {
  const fyers = getFyersClient();

  pendingLoginState = crypto.randomBytes(16).toString("hex");

  // fyers-api-v3's generateAuthCode() builds the login URL using the
  // app id / redirect url we set on the client, plus a state we pass in.
  const authUrl = fyers.generateAuthCode({ state: pendingLoginState });

  res.redirect(authUrl);
});

// ---------------------------------------------------------------
// GET /auth/callback
// Fyers redirects here after the user logs in, with ?auth_code=...&state=...
// ---------------------------------------------------------------
app.get("/auth/callback", async (req, res) => {
  const { auth_code, state, s } = req.query;

  if (s === "error" || !auth_code) {
    return res
      .status(400)
      .send(`Login failed or was cancelled. Query received: ${JSON.stringify(req.query)}`);
  }

  if (state !== pendingLoginState) {
    return res.status(400).send("State mismatch - possible CSRF, aborting login.");
  }

  try {
    const fyers = getFyersClient();

    const response = await fyers.generate_access_token({
      secret_key: process.env.FYERS_SECRET_ID,
      auth_code: auth_code,
    });

    if (response.s !== "ok" || !response.access_token) {
      return res.status(400).json(response);
    }

    saveToken(response.access_token);

    res.send(
      "Login successful. Access token stored. You can close this tab and use the app."
    );
  } catch (err) {
    console.error("Token exchange failed:", err);
    res.status(500).send("Token exchange failed. Check server logs.");
  }
});

async function exchangeAuthCode(auth_code) {
  const fyers = getFyersClient();

  const response = await fyers.generate_access_token({
    secret_key: process.env.FYERS_SECRET_ID,
    auth_code: auth_code,
  });

  if (response.s === "ok" && response.access_token) {
    saveToken(response.access_token);
  }

  return response;
}

app.get("/auth/manual", (req, res) => {
  res.send(`
    <html>
      <body style="font-family: sans-serif; max-width: 600px; margin: 60px auto;">
        <h2>Finish Fyers login</h2>
        <ol>
          <li>Click <a href="/auth/login" target="_blank">here to log in to Fyers</a> (opens a new tab).</li>
          <li>After logging in, you'll land on google.com. Copy the <b>entire URL</b> from the address bar (it will contain <code>auth_code=</code> and <code>state=</code>).</li>
          <li>Paste it below and submit.</li>
        </ol>
        <form method="POST" action="/auth/manual">
          <input type="text" name="redirected_url" placeholder="https://www.google.com/?s=ok&code=200&auth_code=...&state=..." style="width: 100%; padding: 8px;" />
          <button type="submit" style="margin-top: 10px; padding: 8px 16px;">Submit</button>
        </form>
      </body>
    </html>
  `);
});

app.post("/auth/manual", async (req, res) => {
  const { redirected_url } = req.body;

  if (!redirected_url) {
    return res.status(400).send("Please paste the full redirected URL.");
  }

  let parsed;
  try {
    parsed = new URL(redirected_url);
  } catch (err) {
    return res.status(400).send("That doesn't look like a valid URL. Paste the full address bar contents.");
  }

  const auth_code = parsed.searchParams.get("auth_code");
  const state = parsed.searchParams.get("state");
  const s = parsed.searchParams.get("s");

  if (s === "error" || !auth_code) {
    return res.status(400).send(`No auth_code found in that URL. Full query: ${parsed.search}`);
  }

  if (pendingLoginState && state !== pendingLoginState) {
    return res.status(400).send(
      "State mismatch - this doesn't match the login attempt that generated it. Try the login link again and paste the URL from that attempt."
    );
  }

  try {
    const response = await exchangeAuthCode(auth_code);

    if (response.s !== "ok" || !response.access_token) {
      return res.status(400).json(response);
    }

    res.send("Login successful. Access token stored. You can close this tab and use the app.");
  } catch (err) {
    console.error("Token exchange failed:", err);
    res.status(500).send("Token exchange failed. Check server logs.");
  }
});

// ---------------------------------------------------------------
// GET /auth/status
// Lets the frontend check whether we currently have a usable token.
// ---------------------------------------------------------------
app.get("/auth/status", (req, res) => {
  res.json({ authenticated: isTokenFresh() });
});

// ---------------------------------------------------------------
// GET /api/nifty-sentiment
// Returns the current Nifty sentiment score based on heavyweights.
// Optional ?tier=1|2|3 returns a single tier's score.
// Default (no tier) returns the composite (all 50 stocks) plus a
// breakdown object with each tier's individual score.
// ---------------------------------------------------------------
app.get("/api/nifty-sentiment", async (req, res) => {
  try {
    const { tier } = req.query;

    // A single tier was requested — return just that one score.
    if (tier === "1" || tier === "2" || tier === "3") {
      const score = await getNiftySentimentTier(`tier${tier}`);
      return res.json({
        tier: Number(tier),
        sentiment: score,
        timestamp: Date.now(),
        bullish: score > 20,
        bearish: score < -20,
        neutral: score >= -20 && score <= 20
      });
    }

    // Default: composite + per-tier breakdown for the three UI tabs.
    const [all, tier1, tier2, tier3] = await Promise.all([
      getNiftySentiment(),
      getNiftySentimentTier("tier1"),
      getNiftySentimentTier("tier2"),
      getNiftySentimentTier("tier3")
    ]);
    res.json({
      sentiment: all,
      breakdown: { tier1, tier2, tier3 },
      timestamp: Date.now(),
      bullish: all > 20,
      bearish: all < -20,
      neutral: all >= -20 && all <= 20
    });
  } catch (error) {
    console.error('Error fetching Nifty sentiment:', error);
    res.status(500).json({ error: 'Failed to fetch sentiment data' });
  }
});

// ---------------------------------------------------------------
// GET /api/nifty-stocks
// Returns real-time data for all 50 Nifty stocks, each tagged with
// its tier (1/2/3) and Nifty weightage so the UI can build three tabs.
// ---------------------------------------------------------------
app.get("/api/nifty-stocks", async (req, res) => {
  try {
    const { SYMBOL_METADATA } = fyersSocketClient;
    const stocks = await getAllStocks();

    // Attach tier + weight to each stock record.
    const enriched = Object.fromEntries(
      Object.entries(stocks).map(([symbol, data]) => {
        const meta = SYMBOL_METADATA[symbol] || { tier: 0, weight: 0 };
        return [symbol, { ...data, tier: meta.tier, weight: meta.weight }];
      })
    );

    res.json({
      stocks: enriched,
      timestamp: Date.now(),
      count: Object.keys(enriched).length
    });
  } catch (error) {
    console.error('Error fetching Nifty stocks:', error);
    res.status(500).json({ error: 'Failed to fetch stock data' });
  }
});

// ---------------------------------------------------------------
// GET /api/option-chain?symbol=NSE:NIFTY50-INDEX&strikecount=6
// ---------------------------------------------------------------
app.get("/api/option-chain", async (req, res) => {
  if (!isTokenFresh()) {
    return res.status(401).json({
      error: "Not authenticated or token expired. Visit /auth/login first.",
    });
  }

  const symbol = req.query.symbol || "NSE:NIFTY50-INDEX";
  const strikecount = req.query.strikecount || "6";

  try {
    const fyers = getFyersClient();
    const response = await fyers.getOptionChain({
      symbol,
      strikecount,
      timestamp: "",
      greeks: 1,
    });

    if (response.s !== "ok") {
      return res.status(400).json(response);
    }

    res.json(response.data);
  } catch (err) {
    console.error("Option chain fetch failed:", err);
    res.status(500).json({ error: "Option chain fetch failed." });
  }
});

// ---------------------------------------------------------------
// Daily cleanup at 4:00 PM: clear Redis market data
// ---------------------------------------------------------------
cron.schedule("0 16 * * *", () => {
  clearMarketData();
  console.log(`[${new Date().toISOString()}] Daily market data cleanup: flushed Redis.`);
});

// ---------------------------------------------------------------
// GET /api/nifty50-strategy
// Simple version: live ticks + tier weights + tiers, straight from
// Redis. Zero Fyers API calls for this endpoint (LTP/volume/open etc.
// and the tier data are all in-memory/Redis). No VWAP, no MA50.
// ---------------------------------------------------------------
app.get('/api/nifty50-strategy', async (req, res) => {
  try {
    const allStocks = await getAllStocks();

    const { STOCK_WEIGHTS, SYMBOL_METADATA } = fyersSocketClient;
    const weights = { ...STOCK_WEIGHTS };
    const tiers = Object.fromEntries(
      Object.keys(allStocks).map(sym => {
        const meta = SYMBOL_METADATA[sym] || { tier: 0 };
        return [sym, meta.tier];
      })
    );

    res.json({
      timestamp: new Date().toISOString(),
      stocks: allStocks,
      weights,
      tiers
    });
  } catch (err) {
    console.error('Nifty strategy endpoint error:', err);
    res.status(500).json({ error: 'Failed to fetch strategy data' });
  }
});


app.listen(PORT, () => {
  console.log(`Fyers backend running on http://localhost:${PORT}`);
  console.log(`Login at: http://localhost:${PORT}/auth/manual`);
  console.log("🔗 Connecting to Fyers Data Socket for real-time Nifty 50 data...");

  fyersSocketClient.connect();
  console.log("✅ Fyers Data Socket connection initiated");
});

// app.listen(PORT, () => {
//   console.log(`Fyers backend running on http://localhost:${PORT}`);
//   console.log(`Login at: http://localhost:${PORT}/auth/manual`);
// });
//   console.log(`Fyers backend running on http://localhost:${PORT}`);
//   console.log(`Login at: http://localhost:${PORT}/auth/manual`);
//   console.log("🔗 Connecting to Fyers Data Socket for real-time Nifty 50 data...");

//   // WebSocket connection for real-time Nifty data
//   fyersSocketClient.connect();
//   console.log('✅ Fyers Data Socket connection initiated');
// })