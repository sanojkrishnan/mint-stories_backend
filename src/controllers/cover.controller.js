const { pipeline } = require('node:stream/promises');

// Deliver saved cover metadata and image responses.
function createCoverController(coverService) {
  // Return the updated drama after the storage write succeeds.
  async function uploadCover(request, response) {
    const data = await coverService.uploadCover(request.validatedParams.id, request.file);
    response.json({ success: true, data });
  }

  // Replace only the landscape banner for this series.
  async function uploadFeaturedCover(request, response) {
    const data = await coverService.uploadCover(request.validatedParams.id, request.file, true);
    response.json({ success: true, data });
  }

  // Permit cross-origin display from the separately hosted admin panel.
  async function getCover(request, response) {
    const image = await coverService.getCover(request.params.filename);
    response.set('Cross-Origin-Resource-Policy', 'cross-origin');
    response.set('Cache-Control', 'public, max-age=86400');
    response.type('image/jpeg');
    await pipeline(image, response);
  }

  return { uploadCover, uploadFeaturedCover, getCover };
}

module.exports = { createCoverController };
