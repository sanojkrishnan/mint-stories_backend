const { createHmac, timingSafeEqual } = require('node:crypto');
const path = require('node:path').posix;
const { environment } = require('../config/env');
const { ApiError } = require('../middleware/errorHandler');
const SeriesQuality = require('../models/SeriesQuality');
const { qualities } = require('../config/videoQuality');
const Episode = require('../models/Episode');
const { createStorageService } = require('./storage.service');
const { isVip } = require('./purchase.service');
const { authorizePlayback, recordStart } = require('./reward.service');
const { startPlayback } = require('./view.service');

const { PLAYBACK_URL_TTL_SECONDS, playlistMaxBytes } = require('../config/policy');

/** Creates short-lived signed playback URLs and serves signed HLS assets. */
function createPlaybackService({
  EpisodeModel = Episode,
  storageService = createStorageService(),
  media = environment.media,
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
  async function setSeriesQuality(episodeId, user, quality) {
    const episode = await EpisodeModel.findById(episodeId);
    if (!episode || episode.status !== 'ready' || !episode.hlsPath) {
      throw new ApiError('Episode unavailable.', 404, 'EPISODE_NOT_READY');
    }
    if (quality === '1080p' && !isVip(user)) {
      throw new ApiError('1080p requires an active VIP pass.', 403, 'VIP_REQUIRED');
    }
    const filter = { userId: user._id, dramaId: episode.dramaId };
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

    const drama = await authorizePlayback(request.user, episode);
    const vip = isVip(request.user);
    const deadline = Math.floor(Date.now() / 1000) + PLAYBACK_URL_TTL_SECONDS;
    const expiresAt = vip ? Math.min(deadline, (media.mode === 'edge' ? Math.floor : Math.ceil)(request.user.vipUntil.getTime() / 1000)) : deadline;
    const available = availableQualities(episode);
    const saved = request.user && await SeriesQuality.findOne({
      userId: request.user._id, dramaId: episode.dramaId,
    }).lean();
    const preferred = saved?.quality ?? 'auto';
    const allowed = vip || preferred !== '1080p';
    const quality = allowed && available.includes(preferred) ? preferred : 'auto';
    const playlist = quality === 'auto' ? episode.hlsPath
      : path.join(path.dirname(episode.hlsPath), quality, 'index.m3u8');
    const url = media.mode === 'edge'
      ? require('./edgeMedia.service').edgeUrl(media, episode, quality, available, vip, expiresAt)
      : signedAssetUrl(episode, playlist, expiresAt, request, vip);
    const playbackId = request.user && request.get('DNT') !== '1'
      ? await startPlayback(episode, request.user, request.get('X-Playback-Id'), drama)
      : undefined;
    await recordStart(request.user, episode);
    return { url, playbackId, vipStartedAt: vip ? request.user.vipStartedAt ?? null : null,
      vipUntil: vip ? request.user.vipUntil : null,
      allowBanner: false, quality, preferred, qualities: available, expiresAt: new Date(expiresAt * 1000).toISOString() };
  }

  /** Streams a signed HLS asset, rewriting manifest references to signed URLs. */
  async function streamAsset({ episodeId, assetPath, expires, signature, vip = false, request, response }) {
    if (media.mode === 'edge') throw new ApiError('Local streaming disabled.', 404);
    // Recheck availability for each segment without loading the full episode document.
    const episode = await EpisodeModel.findById(episodeId, 'status hlsPath', { lean: true });
    const key = assetPath ? `${path.dirname(episode && episode.hlsPath || '')}/${assetPath}` : '';
    const expiry = Number(expires);

    if (!episode || episode.status !== 'ready' || !episode.hlsPath || !isSafeAsset(key, episode.hlsPath)) {
      throw new ApiError('Signed media URL is invalid or expired.', 403, 'INVALID_MEDIA_SIGNATURE');
    }
    if ((!vip && key.split('/').includes('1080p')) || !verifySignature(episodeId, key, expiry, signature, vip)) {
      throw new ApiError('Signed media URL is invalid or expired.', 403, 'INVALID_MEDIA_SIGNATURE');
    }

    const body = await storageService.getObject(key);
    if (key.endsWith('.m3u8')) {
      const manifest = await readManifest(body);
      const permitted = !vip && key === episode.hlsPath ? standardManifest(manifest) : manifest;
      const rewritten = rewriteManifest(permitted, (reference) => {
        const childKey = path.join(path.dirname(key), reference);
        return signedAssetUrl(episode, childKey, expiry, request, vip);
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
  function signedAssetUrl(episode, key, expiresAt, request, vip) {
    const base = publicBaseUrl || `${request.protocol}://${request.get('host')}`;
    const signature = createSignature(String(episode._id), key, expiresAt, vip);
    const relative = `/api/v1/episodes/${episode._id}/stream/${key.slice(path.dirname(episode.hlsPath).length + 1)}`;
    return `${base.replace(/\/$/, '')}${relative}?expires=${expiresAt}&signature=${signature}${vip ? '&vip=1' : ''}`;
  }

  /** Computes the HMAC signature bound to one episode, object key, and expiry. */
  function createSignature(episodeId, key, expiresAt, vip) {
    return createHmac('sha256', signingSecret)
      .update(vip ? 'vip\n' : '')
      .update(`${episodeId}\n${key}\n${expiresAt}`)
      .digest('base64url');
  }

  /** Validates expiry and compares a supplied HMAC in constant time. */
  function verifySignature(episodeId, key, expiresAt, signature, vip) {
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isInteger(expiresAt) || expiresAt <= now || expiresAt > now + PLAYBACK_URL_TTL_SECONDS) {
      return false;
    }
    const expected = Buffer.from(createSignature(episodeId, key, expiresAt, vip));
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
    if (size > playlistMaxBytes) {
      throw new ApiError('HLS playlist is too large.', 502, 'INVALID_HLS_MANIFEST');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// Remove the Full HD stream declaration alongside its URI before signing the remaining variants.
function standardManifest(manifest) {
  const lines = manifest.split(/\r?\n/);
  const output = [];
  let declaration;
  for (const line of lines) {
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      declaration = line;
      continue;
    }
    if (line.trim() && !line.trim().startsWith('#')) {
      const restricted = line.trim().split('/').includes('1080p');
      if (declaration && !restricted) output.push(declaration);
      declaration = undefined;
      if (restricted) continue;
    }
    output.push(line);
  }
  return output.join('\n');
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
