const mongoose = require('mongoose');
const { createHash, randomInt, randomUUID } = require('node:crypto');
const { connectDatabase } = require('../src/config/database');
const { dramaSeeds, EPISODES_PER_DRAMA } = require('./seed');
const Drama = require('../src/models/Drama');
const Episode = require('../src/models/Episode');
const ViewEvent = require('../src/models/ViewEvent');
const DailyStats = require('../src/models/DailyStats');
const { dayMilliseconds, utcDay, rebuildDay } = require('../src/services/dailyStats.service');

const viewerCount = 400;
const historyDays = 29;
const seedFilter = { synthetic: true, playbackId: /^seedViews:/ };

// Verify the sample catalogue before replacing an earlier run.
async function loadCatalogue() {
  const catalogue = [];
  for (const seed of dramaSeeds) {
    const drama = await Drama.findOne({ title: seed.title, status: 'published' }).lean();
    const episodes = drama && await Episode.find({
      dramaId: drama._id, episodeNumber: { $gte: 1, $lte: EPISODES_PER_DRAMA },
      status: 'ready', durationSeconds: { $gt: 0 },
    }).sort({ episodeNumber: 1 }).lean();
    if (episodes?.length !== EPISODES_PER_DRAMA) {
      throw new Error('Sample catalogue incomplete. Run npm run seed first.');
    }
    catalogue.push({ drama, episodes });
  }
  return catalogue;
}

// Shuffle viewer ranks and weighted dates independently for each series.
function shuffle(values) {
  for (let index = values.length - 1; index > 0; index--) {
    const other = randomInt(index + 1);
    [values[index], values[other]] = [values[other], values[index]];
  }
  return values;
}

// Weight weekend and recent dates more heavily while keeping every day represented.
function viewingDates(today) {
  const dates = [];
  for (let offset = 1; offset <= historyDays; offset++) {
    const day = new Date(today - offset * dayMilliseconds);
    const weekend = [0, 6].includes(day.getUTCDay());
    const weight = randomInt(2, 5) + Number(offset <= 10) + Number(weekend) * 2;
    for (let index = 0; index < weight; index++) dates.push(day.getTime());
  }
  return dates;
}

// Generate a continuous session with occasional early exits and short rewatches.
function appendSession(events, series, viewer, day, depth, slot) {
  const viewerKey = createHash('sha256').update('seedViews/' + day + '/' + viewer).digest('hex');
  let start = day + (7 + slot * 3) * 3600000 + randomInt(90) * 60000;
  for (const episode of series.episodes.slice(0, depth)) {
    const duration = episode.durationSeconds;
    const threshold = Math.min(10, duration);
    const abandoned = episode.episodeNumber === depth && depth < EPISODES_PER_DRAMA && randomInt(100) < 75;
    const fraction = abandoned ? randomInt(15, 85) : randomInt(91, 101);
    const uniqueSeconds = Math.max(threshold, Math.round(duration * fraction / 100));
    const activeSeconds = uniqueSeconds + (randomInt(10) === 0 ? randomInt(1, 8) : 0);
    const end = start + activeSeconds * 1000;
    events.push({
      playbackId: 'seedViews:' + randomUUID(),
      synthetic: true,
      viewerKey,
      viewerType: viewer % 5 === 0 ? 'guest' : 'registered',
      dramaId: series.drama._id,
      categoryIds: series.drama.categoryIds,
      episodeId: episode._id,
      durationSeconds: duration,
      activeSeconds,
      uniqueSeconds,
      startedAt: new Date(start),
      qualifiedAt: new Date(start + threshold * 1000),
      completedAt: uniqueSeconds >= duration * 0.9 ? new Date(end) : undefined,
      lastReceivedAt: new Date(end),
      expiresAt: new Date(start + 30 * dayMilliseconds),
    });
    start = end + randomInt(2, 25) * 1000;
  }
}

// Lose a larger share after the premiere, then taper through later episodes.
function generateEvents(catalogue, today) {
  const events = [];
  const dates = viewingDates(today);
  for (const [index, series] of catalogue.entries()) {
    const viewers = shuffle([...Array(viewerCount).keys()]);
    shuffle(dates);
    const audience = viewerCount - index * 45;
    const reaches = [audience];
    while (reaches.length < series.episodes.length) {
      const retention = reaches.length === 1 ? randomInt(66, 78) : randomInt(79, 94);
      reaches.push(Math.floor(reaches.at(-1) * retention / 100));
    }
    for (let rank = 0; rank < audience; rank++) {
      let depth = 1;
      while (depth < reaches.length && rank < reaches[depth]) depth++;
      const day = dates[rank % dates.length];
      appendSession(events, series, viewers[rank], day, depth, (index + 3) % catalogue.length);
    }
  }
  return events;
}

// Block both commands before any database operations.
function assertDevelopmentDatabase() {
  if (process.env.NODE_ENV?.trim().toLowerCase() === 'production') {
    throw new Error('View seeding and cleanup are disabled in production.');
  }
}

// Replace only this script's synthetic sessions and force finalized reports to refresh.
async function seedViews(clear = false) {
  assertDevelopmentDatabase();
  const now = new Date();
  const today = utcDay(now);
  const events = clear ? [] : generateEvents(await loadCatalogue(), today);
  const oldest = new Date(today - historyDays * dayMilliseconds);
  const removed = await ViewEvent.deleteMany(seedFilter);
  // Older days may have incomplete raw data, so restore the saved real totals.
  await DailyStats.updateMany(
    { day: { $lt: oldest }, withoutSeedViews: { $exists: true } },
    [{ $replaceWith: { $mergeObjects: ['$withoutSeedViews', { _id: '$_id' }] } }],
    { updatePipeline: true },
  );
  try {
    for (let offset = 0; offset < events.length; offset += 500) {
      await ViewEvent.insertMany(events.slice(offset, offset + 500));
    }
  } finally {
    for (let offset = 1; offset <= historyDays; offset++) {
      await rebuildDay(new Date(today - offset * dayMilliseconds), now);
    }
  }
  console.info(`Removed ${removed.deletedCount} synthetic views, inserted ${events.length}, refreshed ${historyDays} days.`);
}

// Reject unknown flags and production before connecting to the configured database.
async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && args[0] !== '--clear')) {
    throw new Error('Usage: node scripts/seedViews.js [--clear]');
  }
  assertDevelopmentDatabase();
  try {
    await connectDatabase();
    await seedViews(args[0] === '--clear');
  } finally {
    await mongoose.disconnect();
  }
}

// Keep database connection details out of terminal errors.
function reportFailure(error) {
  console.error(error.constructor === Error ? error.message : 'View seed failed: ' + error.name);
  process.exitCode = 1;
}

if (require.main === module) main().catch(reportFailure);

module.exports = { seedViews };
