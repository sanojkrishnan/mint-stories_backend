const { sign, timingSafeEqual } = require('node:crypto');
const Episode = require('../models/Episode');
const Drama = require('../models/Drama');
const { ApiError } = require('../middleware/errorHandler');

const revision = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

// Encode a compact JWS component without including viewer identity.
function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

// Bind the grant to exactly one encoder output and the selected quality ceiling.
function edgeUrl(config, episode, quality, available, vip, expiresAt) {
  const id = String(episode._id);
  const version = episode.hlsPath.split('/')[2];
  const allowed = available.filter(name => (vip || name !== '1080p') && (quality === 'auto' || name === quality));
  const now = Math.floor(Date.now() / 1000);
  const exp = Math.floor(expiresAt);
  if (!revision.test(version) || episode.hlsPath !== 'episodes/' + id + '/' + version + '/master.m3u8' ||
      !allowed.length || exp <= now) throw new ApiError('Media unavailable.', 403, 'MEDIA_UNAVAILABLE');
  const header = encode({ alg: 'ES256', typ: 'JWT', kid: config.kid });
  const claims = encode({ iss: 'mint-stories', aud: 'mint-stories-media', id, version, allowed, iat: now, exp });
  const data = header + '.' + claims;
  const signature = sign('sha256', Buffer.from(data), { key: config.privateKey, dsaEncoding: 'ieee-p1363' });
  const file = quality === 'auto' ? 'master.m3u8' : quality + '/index.m3u8';
  return config.origin + '/media/' + id + '/' + version + '/' + file + '?token=' + data + '.' + signature.toString('base64url');
}

// Check live publication before a Worker may return even a cached segment.
async function available(config, credential, id, version) {
  if (config.mode !== 'edge' || !revision.test(version) || !/^[a-f0-9]{24}$/.test(id)) return false;
  const actual = Buffer.from(credential || '');
  const expected = Buffer.from('Bearer ' + config.secret);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
  const episode = await Episode.findOne({ _id: id, status: 'ready',
    hlsPath: 'episodes/' + id + '/' + version + '/master.m3u8' }).select('dramaId').lean();
  return Boolean(episode && await Drama.exists({ _id: episode.dramaId, status: 'published' }));
}
module.exports = { edgeUrl, available };
