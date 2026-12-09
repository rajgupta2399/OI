require("dotenv").config();

const express = require("express");
const cors = require("cors");
const cron = require("node-cron");
const crypto = require("crypto");

const { getFyersClient } = require("./lib/fyersClient");
const { saveToken, isTokenFresh, clearToken } = require("./lib/auth");

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors({ origin: process.env.FRONTEND_URL }));
// app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Holds the "state" value we send on login, so we can verify it
// matches on the way back (CSRF protection for the OAuth flow).
let pendingLoginState = null;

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
// Daily reminder at 6:35 AM: clear the stored token so the app
// clearly shows "not authenticated" until you log in again.
// Fyers requires an actual browser login each day - this cannot
// be fully automated without you present to log in (OTP etc.).
// ---------------------------------------------------------------
cron.schedule("35 6 * * *", () => {
  clearToken();
  console.log(
    `[${new Date().toISOString()}] Daily token reset: cleared old token. ` +
    `Visit http://localhost:${PORT}/auth/login to re-authenticate for today.`
  );
});

app.listen(PORT, () => {
  console.log(`Fyers backend running on http://localhost:${PORT}`);
  console.log(`Login at: http://localhost:${PORT}/auth/manual`);
});
