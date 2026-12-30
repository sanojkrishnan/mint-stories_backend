const { log, failure } = require('./activityLog.service');
const { environment } = require('../config/env');
const providers = require('../config/providers');
const { Release, PushDevice } = require('../models/Release');
const Drama = require('../models/Drama');

// Store only explicitly opted-in installations.
exports.subscribe = async function subscribe(userId, { token, enabled }) {
  if (enabled) await PushDevice.updateOne({ token }, { $set: { userId } }, { upsert: true });
  else await PushDevice.deleteOne({ token, userId });
  return { enabled };
};

// Send small batches without delaying publication or exposing device tokens.
async function broadcast(title, body, dramaId, releaseId) {
  const headers = { 'Content-Type': 'application/json' };
  if (providers.pushToken) headers.Authorization = 'Bearer ' + providers.pushToken;
  let last;
  while (true) {
    const devices = await PushDevice.find(last ? { _id: { $gt: last } } : {}).sort('_id').limit(providers.pushBatchSize).lean();
    if (!devices.length) return;
    const messages = devices.map(device => ({
      to: device.token, title, body, data: { dramaId, releaseId }, sound: 'default', channelId: 'releases',
    }));
    const result = await fetch(providers.pushUrl, {
      method: 'POST', redirect: 'error', headers, body: JSON.stringify(messages), signal: AbortSignal.timeout(environment.pushTimeoutMs),
    });
    if (!result.ok) throw new Error('Push request rejected');
    const { data } = await result.json();
    const expired = devices.filter((device, index) =>
      data[index]?.details?.error === 'DeviceNotRegistered');
    if (expired.length) await PushDevice.deleteMany({ _id: { $in: expired.map(device => device._id) } });
    if (devices.length < providers.pushBatchSize) return;
    last = devices.at(-1)._id;
  }
}

// Record a release once, even when concurrent uploads or admin saves retry.
exports.publish = async function publish(document, episode = false) {
  try {
    if (!document || (episode && (document.status !== 'ready' || !document.hlsPath))) return;
    const drama = episode ? await Drama.findById(document.dramaId) : document;
    if (drama?.status !== 'published') return;
    const source = (episode ? 'episode:' : 'series:') + document._id;
    const result = await Release.updateOne({ source }, { $setOnInsert: {
      dramaId: drama._id, episodeId: episode ? document._id : undefined,
    } }, { upsert: true });
    if (!result.upsertedCount) return;
    if (episode) await Drama.updateOne({ _id: drama._id }, { $max: { latestReleaseAt: new Date() } });
    const title = episode ? 'New episode' : 'New series';
    const body = drama.title + (episode ? ' - Episode ' + document.episodeNumber : '');
    void broadcast(title, body, drama.id, String(result.upsertedId))
      .then(() => log('release.broadcast.complete'))
      .catch(error => { void failure('release.broadcast.failed', error); console.warn('Release push delivery failed.'); });
  } catch (error) {
    if (error.code !== 11000) {
      void failure('release.record.failed', error);
      console.warn('Could not record release.');
    }
  }
};

// Resolve current publication state before revealing any titles.
exports.list = async function list() {
  const { items } = await visibleRecords({}, 100, { createdAt: -1 });
  return items.slice(0, 30);
};

// Resolve published titles and playable episodes for either release list.
async function visibleRecords(filter, limit, sort) {
  const records = await Release.find(filter).sort(sort).limit(limit)
    .populate({ path: 'dramaId', match: { status: 'published' }, select: 'title' })
    .populate({ path: 'episodeId', match: { status: 'ready', hlsPath: { $type: 'string', $ne: '' } },
      select: 'episodeNumber dramaId' }).lean();
  const items = [];
  for (const record of records) {
    const { dramaId: drama, episodeId: episode } = record;
    if (!drama || (record.source.startsWith('episode:') && !episode?.dramaId.equals(drama._id))) continue;
    items.push({ id: record._id, dramaId: drama._id, title: drama.title,
      episodeNumber: episode?.episodeNumber, createdAt: record.createdAt });
  }
  return { items, next: records.length === limit ? records.at(-1)._id : null };
}

exports.visibleRecords = visibleRecords;
