const { createHmac, timingSafeEqual } = require('node:crypto');
const path = require('node:path').posix;
const { environment } = require('../config/env');
const { ApiError } = require('../middleware/errorHandler');
const SeriesQuality = require('../models/SeriesQuality');
const { qualities } = require('../config/videoQuality');
const Episode = require('../models/Episode');
const { createStorageService } = require('./storage.service');
const { isVip } = require('./purchase.service');
const { authorizePlayback } = require('./reward.service');
const { startPlayback } = require('./view.service');

const PLAYBACK_URL_TTL_SECONDS = 5 * 60;

/** Creates short-lived signed playback URLs and serves signed HLS assets. */
function createPlaybackService({
  EpisodeModel = Episode,
  storageService = createStorageService(),
  signingSecret = environment.playbackSigningSecret,
  publicBaseUrl = environment.apiPublicBaseUrl,
} = {}) {
  // Earlier uploads used three fixed HLS renditions.
  function availableQualities(episode) {
    const names = episode.qualities ?? ['360p', '540p', '720p'];
    // Never interpolate arbitrary stored values into signed paths.
    return qualities.filter(name => names.includes(name));
  }

  // Scope the preference to the authenticated viewer and the episode's parent drama.
  async function setSeriesQuality(episodeId, userId, quality) {
    const episode = await EpisodeModel.findById(episodeId);
    if (!episode || episode.status !== 'ready' || !episode.hlsPath) {
      throw new ApiError('Episode unavailable.', 404, 'EPISODE_NOT_READY');
    }
    const filter = { userId, dramaId: episode.dramaId };
    if (quality === 'auto') {
      await SeriesQuality.deleteOne(filter);
    } else {
      if (!availableQualities(episode).includes(quality)) {
        throw new ApiError('Quality unavailable.', 400, 'QUALITY_UNAVAILABLE');
      }
      await SeriesQuality.updateOne(filter, { $set: { quality } }, { upsert: true, runValidators: true });
    }
    return { quality };
  }

  /** Returns a signed application URL for a ready episode's master playlist. */
  async function createPlayUrl(episodeId, request) {
    const episode = await EpisodeModel.findById(episodeId);
    if (!episode || episode.status !== 'ready' || !episode.hlsPath) {
      throw new ApiError('Episode is not available for playback.', 404, 'EPISODE_NOT_READY');
    }

    await authorizePlayback(request.user, episode);
    const expiresAt = Math.floor(Date.now() / 1000) + PLAYBACK_URL_TTL_SECONDS;
    const available = availableQualities(episode);
    const saved = request.user && await SeriesQuality.findOne({
      userId: request.user._id, dramaId: episode.dramaId,
    }).lean();
    const preferred = saved?.quality ?? 'auto';
    const quality = available.includes(preferred) ? preferred : 'auto';
    const playlist = quality === 'auto' ? episode.hlsPath
      : path.join(path.dirname(episode.hlsPath), quality, 'index.m3u8');
    const url = signedAssetUrl(episode, playlist, expiresAt, request);
    const playbackId = request.user && request.get('DNT') !== '1'
      ? await startPlayback(episode, request.user, request.get('X-Playback-Id'))
      : undefined;
    return { url, playbackId, vipStartedAt: isVip(request.user) ? request.user.vipStartedAt ?? null : null,
      vipUntil: isVip(request.user) ? request.user.vipUntil : null,
      allowBanner: request.user.type === 'registered' && !isVip(request.user), quality, preferred, qualities: available, expiresAt: new Date(expiresAt * 1000).toISOString() };
  }

  /** Streams a signed HLS asset, rewriting manifest references to signed URLs. */
  async function streamAsset({ episodeId, assetPath, expires, signature, request, response }) {
    const episode = await EpisodeModel.findById(episodeId);
    const key = assetPath ? `${path.dirname(episode && episode.hlsPath || '')}/${assetPath}` : '';
    const expiry = Number(expires);

    if (!episode || episode.status !== 'ready' || !episode.hlsPath || !isSafeAsset(key, episode.hlsPath)) {
      throw new ApiError('Signed media URL is invalid or expired.', 403, 'INVALID_MEDIA_SIGNATURE');
    }
    if (!verifySignature(episodeId, key, expiry, signature)) {
      throw new ApiError('Signed media URL is invalid or expired.', 403, 'INVALID_MEDIA_SIGNATURE');
    }

    const body = await storageService.getObject(key);
    if (key.endsWith('.m3u8')) {
      const manifest = await readManifest(body);
      const rewritten = rewriteManifest(manifest, (reference) => {
        const childKey = path.join(path.dirname(key), reference);
        return signedAssetUrl(episode, childKey, expiry, request);
      });
      response.type('application/vnd.apple.mpegurl').send(rewritten);
      return;
    }

    response.type(key.endsWith('.ts') ? 'video/mp2t' : 'application/octet-stream');
    for await (const chunk of body) {
      response.write(chunk);
    }
    response.end();
  }

  /** Creates an absolute signed URL using configured public origin or the request origin. */
  function signedAssetUrl(episode, key, expiresAt, request) {
    const base = publicBaseUrl || `${request.protocol}://${request.get('host')}`;
    const signature = createSignature(String(episode._id), key, expiresAt);
    const relative = `/api/v1/episodes/${episode._id}/stream/${key.slice(path.dirname(episode.hlsPath).length + 1)}`;
    return `${base.replace(/\/$/, '')}${relative}?expires=${expiresAt}&signature=${signature}`;
  }

  /** Computes the HMAC signature bound to one episode, object key, and expiry. */
  function createSignature(episodeId, key, expiresAt) {
    return createHmac('sha256', signingSecret)
      .update(`${episodeId}\n${key}\n${expiresAt}`)
      .digest('base64url');
  }

  /** Validates expiry and compares a supplied HMAC in constant time. */
  function verifySignature(episodeId, key, expiresAt, signature) {
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isInteger(expiresAt) || expiresAt <= now || expiresAt > now + PLAYBACK_URL_TTL_SECONDS) {
      return false;
    }
    const expected = Buffer.from(createSignature(episodeId, key, expiresAt));
    const supplied = Buffer.from(String(signature || ''));
    return expected.length === supplied.length && timingSafeEqual(expected, supplied);
  }

  return { createPlayUrl, streamAsset, setSeriesQuality };
}

/** Checks that a media key is beneath the episode's stored playlist directory. */
function isSafeAsset(key, masterPath) {
  const prefix = `${path.dirname(masterPath)}/`;
  return key.startsWith(prefix) && !key.includes('..') && /^[A-Za-z0-9_./-]+$/.test(key);
}

/** Reads a bounded HLS manifest body from the storage provider. */
async function readManifest(body) {
  const chunks = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > 1024 * 1024) {
      throw new ApiError('HLS playlist is too large.', 502, 'INVALID_HLS_MANIFEST');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Rewrites relative HLS resource lines into individually signed application URLs. */
function rewriteManifest(manifest, signReference) {
  const lines = manifest.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (line && !line.startsWith('#') && !/^[a-z]+:/i.test(line)) {
      lines[index] = signReference(line);
    }
  }
  return lines.join('\n');
}

module.exports = { PLAYBACK_URL_TTL_SECONDS, createPlaybackService, isSafeAsset, rewriteManifest };
