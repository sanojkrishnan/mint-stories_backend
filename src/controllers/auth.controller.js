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

  // Exchange a verified social identity for the standard session.
  async function social(request, response) {
    const data = await authService.social(request.user, request.body);
    response.json({ success: true, data });
  }

  return { social, createGuest, refresh, logout };
}

module.exports = { createAuthController };
