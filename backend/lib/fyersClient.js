const FyersAPI = require("fyers-api-v3").fyersModel;
const { getAccessToken } = require("./auth");

// Returns a Fyers client instance with the app ID, redirect URL, and
// (if we have one) today's access token already set.
function getFyersClient() {
  const fyers = new FyersAPI();
  fyers.setAppId(process.env.FYERS_APP_ID);
  fyers.setRedirectUrl(process.env.FYERS_REDIRECT_URL);

  const token = getAccessToken();
  if (token) {
    fyers.setAccessToken(token);
  }

  return fyers;
}

module.exports = { getFyersClient };
