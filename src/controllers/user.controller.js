/** Creates response handlers for authenticated user operations. */
function createUserController(userService) {
  /** Returns the authenticated user's safe profile representation. */
  async function getProfile(request, response) {
    const data = await userService.getProfile(request.user);
    response.status(200).json({ success: true, data });
  }

  /** Updates the authenticated user's display name or avatar. */
  async function updateProfile(request, response) {
    const data = await userService.updateProfile(request.user._id, request.validatedBody);
    response.status(200).json({ success: true, data });
  }

  /** Returns the authenticated user's paginated favorites. */
  async function listFavorites(request, response) {
    const data = await userService.listFavorites(request.user._id, request.validatedQuery);
    response.status(200).json({ success: true, data });
  }

  /** Adds a drama to the authenticated user's favorites idempotently. */
  async function addFavorite(request, response) {
    const data = await userService.addFavorite(request.user._id, request.validatedParams.dramaId);
    response.status(200).json({ success: true, data });
  }

  /** Removes a favorite for the authenticated user. */
  async function removeFavorite(request, response) {
    const data = await userService.removeFavorite(request.user._id, request.validatedParams.dramaId);
    response.status(200).json({ success: true, data });
  }

  /** Returns the authenticated user's paginated watch history. */
  async function listHistory(request, response) {
    const data = await userService.listHistory(request.user._id, request.validatedQuery);
    response.status(200).json({ success: true, data });
  }

  /** Saves the authenticated user's latest episode and playback position. */
  async function saveHistory(request, response) {
    const data = await userService.saveHistory(request.user._id, request.validatedBody);
    response.status(200).json({ success: true, data });
  }

  // Acknowledge only after related account records have been removed.
  async function deleteAccount(request, response) {
    await require('../services/accountDeletion.service').deleteAccount(request.user, request.validatedBody);
    response.status(204).end();
  }

  return {
    deleteAccount,
    getProfile,
    updateProfile,
    listFavorites,
    addFavorite,
    removeFavorite,
    listHistory,
    saveHistory,
  };
}

module.exports = { createUserController };
