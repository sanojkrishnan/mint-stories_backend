const fs = require('node:fs/promises');
const { ApiError } = require('../middleware/errorHandler');

/** Creates handlers for authenticated admin media operations. */
function createAdminMediaController(adminMediaService) {
  /** Uploads and processes one source video for an episode. */
  async function uploadEpisode(request, response, next) {
    if (!request.file) {
      await fs.rm(request.videoTempDirectory, { recursive: true, force: true });
      next(new ApiError('A video file is required in the video field.', 400, 'INVALID_UPLOAD'));
      return;
    }

    const data = await adminMediaService.uploadEpisode(request.validatedParams.id, request.file);
    response.status(200).json({ success: true, data });
  }

  return { uploadEpisode };
}

module.exports = { createAdminMediaController };
