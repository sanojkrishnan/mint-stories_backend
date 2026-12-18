// Expose only a public OAuth client ID and use it as the sole token audience.
function googleClientId() {
  const id = process.env.GOOGLE_WEB_CLIENT_ID?.trim();
  return id && /^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(id) ? id : null;
}

module.exports = { googleClientId };
