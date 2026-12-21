const Drama = require('../models/Drama');
const { Release } = require('../models/Release');

const { featuredDays } = require('../config/policy');
const day = 86400000;

// Use non-overlapping boundaries and let MongoDB clamp calendar months at month end.
function releaseFilter(section, now = new Date()) {
  const weekAgo = new Date(now.getTime() - featuredDays * day);
  if (section === 'featured') return { latestReleaseAt: { $gt: weekAgo, $lte: now } };
  if (section !== 'new') return {};
  return {
    latestReleaseAt: { $gt: new Date(now.getTime() - (featuredDays + 31) * day), $lte: weekAgo },
    $expr: { $gt: [
      { $dateAdd: { startDate: { $add: ['$latestReleaseAt', featuredDays * day] }, unit: 'month', amount: 1 } },
      now,
    ] },
  };
}

// Recover publication dates for existing series once, preserving later episode releases.
async function initializeReleaseDates() {
  const missing = { status: 'published', latestReleaseAt: null };
  for await (const drama of Drama.find(missing).select('publishedAt createdAt').lean().cursor()) {
    const release = await Release.findOne({ dramaId: drama._id }).sort({ createdAt: -1 }).select('createdAt').lean();
    const date = release?.createdAt ?? drama.publishedAt ?? drama.createdAt ?? drama._id.getTimestamp();
    await Drama.updateOne({ ...missing, _id: drama._id }, { $set: { latestReleaseAt: date } }, { timestamps: false });
  }
}

module.exports = { releaseFilter, initializeReleaseDates };
