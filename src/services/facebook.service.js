const { createPublicKey } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { ApiError } = require('../middleware/errorHandler');

// Keep provider credentials on the intended host and bound network waits.
async function getJson(url, headers = {}) {
  const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(6000) });
  if (!response.ok) throw new Error('Facebook unavailable');
  return response.json();
}

// Verify the signed identity returned by Facebook Limited Login on iOS.
async function limitedIdentity(token, audience) {
  const { keys } = await getJson('https://www.facebook.com/.well-known/oauth/openid/jwks/');
  const kid = jwt.decode(token, { complete: true })?.header.kid;
  const key = keys.find(item => item.kid === kid && item.kty === 'RSA');
  const claims = jwt.verify(token, createPublicKey({ key, format: 'jwk' }), {
    algorithms: ['RS256'], issuer: 'https://www.facebook.com', audience,
  });
  if (!claims.exp || !claims.sub) throw new Error('Invalid identity');
  return { id: claims.sub, name: claims.name };
}

// Accept only a user token issued to the configured Facebook app.
module.exports = async function verifyFacebook(token) {
  const appId = process.env.FACEBOOK_APP_ID?.trim();
  const secret = process.env.FACEBOOK_APP_SECRET?.trim();
  if (!appId || !secret) throw new ApiError('Facebook sign-in unavailable.', 503, 'FACEBOOK_DISABLED');
  try {
    let profile;
    if (token.split('.').length === 3) {
      profile = await limitedIdentity(token, appId);
    } else {
      const url = new URL('https://graph.facebook.com/debug_token');
      url.searchParams.set('input_token', token);
      const { data } = await getJson(url, { Authorization: 'Bearer ' + appId + '|' + secret });
      if (!data?.is_valid || data.app_id !== appId || data.type !== 'USER' || !data.user_id) throw new Error();
      profile = await getJson('https://graph.facebook.com/me?fields=id,name', { Authorization: 'Bearer ' + token });
      if (profile.id !== data.user_id) throw new Error();
    }
    if (typeof profile.id !== 'string' || !profile.id) throw new Error();
    return { facebookId: profile.id, displayName: profile.name?.trim().slice(0, 80) };
  } catch {
    throw new ApiError('Facebook verification failed.', 400, 'INVALID_FACEBOOK');
  }
};
