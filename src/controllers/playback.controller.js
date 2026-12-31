/** Creates handlers for short-lived signed HLS playback. */
function createPlaybackController(playbackService) {
  /** Returns the signed master-playlist URL for an available episode. */
  async function getPlayUrl(request, response) {
    const data = await playbackService.createPlayUrl(
      request.validatedParams.episodeId,
      request,
    );
    response.set('Cache-Control', 'private, no-store');
    response.status(200).json({ success: true, data });
  }

  // Save a preference without accepting a client-supplied account or series ID.
  async function setSeriesQuality(request, response) {
    const data = await playbackService.setSeriesQuality(
      request.validatedParams.episodeId, request.user, request.validatedBody.quality,
    );
    response.json({ success: true, data });
  }

  /** Streams one signed HLS manifest or media segment from object storage. */
  async function streamAsset(request, response) {
    const assetValue = request.validatedParams.asset;
    const assetPath = Array.isArray(assetValue) ? assetValue.join('/') : assetValue;
    response.set('Cache-Control', 'private, no-store');
    await playbackService.streamAsset({
      episodeId: request.validatedParams.episodeId,
      assetPath,
      vip: request.validatedQuery.vip === '1',
      expires: request.validatedQuery.expires,
      signature: request.validatedQuery.signature,
      request,
      response,
    });
  }

  return { getPlayUrl, streamAsset, setSeriesQuality };
}

// Return no viewer information or media bytes to the edge availability probe.
async function mediaStatus(request, response) {
  const media = require('../config/env').environment.media;
  const { id, version } = request.params;
  const allowed = await require('../services/edgeMedia.service').available(media, request.get('Authorization'), id, version);
  response.status(allowed ? 204 : 404).end();
}

module.exports = { createPlaybackController, mediaStatus };
