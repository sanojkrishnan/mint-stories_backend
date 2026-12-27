const { cookieName } = require('../src/middleware/adminCookie');
const { createAdminToken, verifyAdminToken } = require('../src/services/token.service');

// Build the same cookie and session-bound request headers used by the admin client.
function adminHeaders(admin) {
  const token = createAdminToken(admin);
  return { Cookie: cookieName + '=' + token, 'X-Mint-Admin': '1',
    'X-CSRF-Token': verifyAdminToken(token, true).sessionId };
}

// Exercise the real Set-Cookie response in login and logout tests.
function loginHeaders(response) {
  return { Cookie: response.headers['set-cookie'][0].split(';')[0], 'X-Mint-Admin': '1',
    'X-CSRF-Token': response.body.data.csrfToken };
}

module.exports = { adminHeaders, loginHeaders };
