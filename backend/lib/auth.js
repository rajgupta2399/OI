// Handles storing and retrieving the Fyers access token.
//
// Fyers access tokens expire daily at 6:30 AM, and getting a fresh one
// requires an actual browser login (OTP etc.) - it cannot be fully
// automated without your own credentials typed in a browser each day.
// So this module just gives you a clean, single place to:
//   - save the token after a successful login
//   - read it when making API calls
//   - know whether today's token is still considered valid

const fs = require("fs");
const path = require("path");

const TOKEN_FILE = path.join(__dirname, "..", "token.json");

let inMemoryToken = null; // { access_token, obtained_at }

function saveToken(access_token) {
  const record = {
    access_token,
    obtained_at: new Date().toISOString(),
  };
  inMemoryToken = record;
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(record, null, 2));
}

function loadToken() {
  if (inMemoryToken) return inMemoryToken;

  if (fs.existsSync(TOKEN_FILE)) {
    try {
      inMemoryToken = JSON.parse(fs.readFileSync(TOKEN_FILE, "utf-8"));
      return inMemoryToken;
    } catch (e) {
      return null;
    }
  }
  return null;
}

// Fyers invalidates all tokens at 6:30 AM daily, regardless of when
// they were issued. So "is this token still valid" really means
// "was it obtained today, after the most recent 6:30 AM reset".
function isTokenFresh() {
  const token = loadToken();
  if (!token) return false;

  const obtained = new Date(token.obtained_at);
  const now = new Date();

  const last630 = new Date(now);
  last630.setHours(6, 30, 0, 0);
  if (now < last630) {
    // Before 6:30 AM today, so the last reset was yesterday 6:30 AM
    last630.setDate(last630.getDate() - 1);
  }

  return obtained > last630;
}

function clearToken() {
  inMemoryToken = null;
  if (fs.existsSync(TOKEN_FILE)) {
    fs.unlinkSync(TOKEN_FILE);
  }
}

function getAccessToken() {
  const token = loadToken();
  return token ? token.access_token : null;
}

module.exports = {
  saveToken,
  getAccessToken,
  isTokenFresh,
  clearToken,
};
