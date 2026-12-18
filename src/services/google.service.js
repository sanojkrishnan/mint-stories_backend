const { OAuth2Client } = require('google-auth-library');
const { ApiError } = require('../middleware/errorHandler');
const { googleClientId } = require('../config/google');
const client = new OAuth2Client();

// Only trust a Google token issued for this app with verified contact details.
module.exports = async function verifyGoogle(idToken) {
  const audience = googleClientId();
  if (!audience) throw new ApiError('Google sign-in unavailable.', 503, 'GOOGLE_DISABLED');
  try {
    const ticket = await client.verifyIdToken({ idToken, audience });
    const identity = ticket.getPayload();
    if (identity.email_verified === true && identity.email && identity.sub) {
      return { email: identity.email.toLowerCase(), googleId: identity.sub, displayName: identity.name?.trim().slice(0, 80) };
    }
  } catch {
    // Return the same error for invalid credentials and verification failure.
  }
  throw new ApiError('Google verification failed.', 400, 'INVALID_GOOGLE');
};
