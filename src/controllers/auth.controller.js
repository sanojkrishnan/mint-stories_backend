/** Creates controller handlers for the supplied auth service. */
function createAuthController(authService) {
  /** Creates a guest account and returns its token pair. */
  async function createGuest(request, response) {
    const data = await authService.createGuest(request.body.installationId);
    response.status(201).json({ success: true, data });
  }

  /** Rotates a refresh token and returns a replacement token pair. */
  async function refresh(request, response) {
    const data = await authService.refresh(request.body.refreshToken);
    response.status(200).json({ success: true, data });
  }

  /** Revokes the supplied refresh token without disclosing whether it existed. */
  async function logout(request, response) {
    const data = await authService.logout(request.body.refreshToken);
    response.status(200).json({ success: true, data });
  }

  /** Starts OTP delivery for a normalized email address. */
  async function requestOtp(request, response) {
    const data = await authService.requestOtp(request.body.email || request.body.phone);
    response.status(202).json({ success: true, data });
  }

  // Confirm ownership before displaying the password form.
  async function confirmOtp(request, response) {
    response.json({ success: true, data: await authService.confirmOtp(request.body) });
  }

  /** Verifies an email code and logs in or upgrades the current guest. */
  async function verifyOtp(request, response) {
    const data = await authService.verifyOtp(
      request.body.email || request.body.phone,
      request.body.code,
      request.user || null, request.body.idToken, request.body.displayName, request.body.password,
    );
    response.status(200).json({ success: true, data });
  }

  // Start the mandatory OTP challenge for a Google address.
  async function google(request, response) {
    response.status(202).json({ success: true, data: await authService.google(request.body.idToken) });
  }

  // Return the standard session envelope or an accepted delivery request.
  function password(operation) {
    // Forward only validated input and the authorized viewer.
    return async function handlePassword(request, response) {
      const data = await authService.passwords[operation](request.body, request.user);
      response.status(operation === 'request' ? 202 : 200).json({ success: true, data });
    };
  }

  return { confirmOtp, password, google, createGuest, refresh, logout, requestOtp, verifyOtp };
}

module.exports = { createAuthController };
