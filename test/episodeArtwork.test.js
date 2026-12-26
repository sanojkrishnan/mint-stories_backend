const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Drama = require('../src/models/Drama');
const Episode = require('../src/models/Episode');
const { createCatalogueService } = require('../src/services/catalogue.service');
const { createUserService } = require('../src/services/user.service');
const getNextDrama = require('../src/services/nextDrama.service');
require('../test-support/analyticsDatabase').useAnalyticsDatabase();

// Verify the same artwork selection across playback, discovery and resumed sessions.
test('episode one tracks cover edits and later checkpoints use the video frame', async () => {
  const drama = await Drama.create({ title: 'Preview', coverUrl: '/cover.jpg', status: 'published' });
  const dramaId = drama._id;
  const userId = new mongoose.Types.ObjectId();
  await Episode.create([1, 2].map(episodeNumber => ({ dramaId, episodeNumber, status: 'ready',
    hlsPath: 'master.m3u8', thumbnailUrl: '/frame' + episodeNumber + '.jpg' })));
  const catalogue = createCatalogueService();
  const users = createUserService();
  const page = await catalogue.getDramaEpisodes(dramaId);
  assert.deepEqual(page.items.map(item => item.thumbnailUrl), ['/cover.jpg', '/frame2.jpg']);
  await Drama.updateOne({ _id: dramaId }, { coverUrl: '/updated.jpg' });
  assert.equal((await getNextDrama(null, userId, true)).firstEpisode.thumbnailUrl, '/updated.jpg');
  await users.saveHistory(userId, { dramaId, lastEpisodeNumber: 2, positionSeconds: 5 });
  const options = { limit: 1, includeThumbnail: true };
  assert.equal((await users.listHistory(userId, options)).items[0].thumbnailUrl, '/frame2.jpg');
  await Drama.updateOne({ _id: dramaId }, { status: 'hidden' });
  assert.equal((await users.listHistory(userId, options)).items[0].thumbnailUrl, undefined);
});
