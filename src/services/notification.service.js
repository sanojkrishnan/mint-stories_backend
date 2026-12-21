const User = require('../models/User');
const { Release } = require('../models/Release');
const { visibleRecords } = require('./release.service');
const { ApiError } = require('../middleware/errorHandler');

const pageSize = 30;

// Scan bounded batches so hidden releases cannot crowd out older unread items.
exports.listUnread = async function listUnread(viewer, before) {
  const state = await User.findById(viewer._id).select('openedReleases clearedThroughRelease').lean();
  const range = { $nin: state.openedReleases ?? [] };
  if (before) range.$lt = before;
  if (state.clearedThroughRelease) range.$gt = state.clearedThroughRelease;
  const filter = { _id: range, createdAt: { $gte: viewer.createdAt } };
  const items = [];
  while (items.length <= pageSize) {
    const batch = await visibleRecords(filter, pageSize * 2, { _id: -1 });
    items.push(...batch.items);
    if (!batch.next) break;
    range.$lt = batch.next;
  }
  return { items: items.slice(0, pageSize), nextCursor: items.length > pageSize ? items[pageSize - 1].id : null };
};

// Accept only real release IDs so a client cannot suppress alerts from the future.
async function requireRelease(viewer, releaseId) {
  const release = await Release.findOne({ _id: releaseId, createdAt: { $gte: viewer.createdAt } }).select('_id').lean();
  if (!release) throw new ApiError('Release not found.', 404, 'RELEASE_NOT_FOUND');
  return release._id;
}

// Taps on an already dismissed push should never recreate its receipt.
exports.openRelease = async function openRelease(viewer, releaseId) {
  const id = await requireRelease(viewer, releaseId);
  await User.updateOne({ _id: viewer._id, $or: [
    { clearedThroughRelease: { $exists: false } }, { clearedThroughRelease: { $lt: id } },
  ] }, { $addToSet: { openedReleases: id } });
};

// Advance the cutoff atomically and discard redundant receipts.
exports.clearThrough = async function clearThrough(viewer, releaseId) {
  const id = await requireRelease(viewer, releaseId);
  await User.updateOne({ _id: viewer._id }, {
    $max: { clearedThroughRelease: id }, $pull: { openedReleases: { $lte: id } },
  });
};
