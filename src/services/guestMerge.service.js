const User = require('../models/User');
const RefreshToken = require('../models/RefreshToken');
const { ApiError } = require('../middleware/errorHandler');
const { transferGuestRecords } = require('./guestRecords.service');

const privateFields = '+openedReleases +clearedThroughRelease +mergeTarget +mergedGuests';

// Preserve both daily usage totals and the later cooldown for each independent task queue.
function combineQueue(member, guest) {
  if (!member || guest.day > member.day) return guest;
  if (guest.day < member.day) return member;
  return {
    day: guest.day, ids: [...(member.ids || []), ...(guest.ids || [])], count: (member.count || 0) + (guest.count || 0),
    next: (guest.next || 0) > (member.next || 0) ? guest.next : member.next,
  };
}

// Keep credentials, purchases, VIP eligibility and the member's existing profile authoritative.
function accountUpdate(member, guest) {
  const changes = {};
  const additions = { mergedGuests: guest._id };
  for (const field of ['renderedEpisodes', 'startedEpisodes', 'completedEpisodes', 'previews', 'unlocks',
    'completedTasks', 'pendingRewards', 'dailyAds', 'rewardedVideos', 'openedReleases']) {
    if (guest[field]?.length) additions[field] = { $each: guest[field] };
  }
  for (const field of ['displayName', 'avatarUrl', 'installationHash', 'invitationDay', 'feedbackRewardedAt']) {
    if (guest[field] && !member[field]) changes[field] = guest[field];
  }
  if (String(guest.clearedThroughRelease || '') > String(member.clearedThroughRelease || '')) {
    changes.clearedThroughRelease = guest.clearedThroughRelease;
  }
  if (guest.invitationDay > (member.invitationDay || '')) changes.invitationDay = guest.invitationDay;
  if (guest.checkinDate && (guest.checkinDate > (member.checkinDate || '') ||
      (guest.checkinDate === member.checkinDate && guest.checkinDay > member.checkinDay))) {
    changes.checkinDate = guest.checkinDate;
    changes.checkinCoins = guest.checkinCoins;
    changes.checkinDay = guest.checkinDay;
  }
  for (const queue of ['video', 'follow', 'subscribe']) {
    if (guest.social?.[queue]) changes['social.' + queue] = combineQueue(member.social?.[queue], guest.social[queue]);
  }
  const seen = new Set((member.adReceipts ?? []).map(receipt => receipt.transaction));
  const receipts = (guest.adReceipts ?? []).filter(receipt => !seen.has(receipt.transaction));
  if (receipts.length) additions.adReceipts = { $each: receipts };
  return { $inc: { coins: guest.coins || 0 }, $addToSet: additions, $set: changes };
}

// Commit the wallet and its receipt together, so restart recovery can never credit it twice.
async function creditOnce(guest) {
  const filter = { _id: guest.mergeTarget, type: 'registered', deletionPending: { $ne: true } };
  for (let attempt = 0; attempt < 5; attempt++) {
    const member = await User.findOne(filter).select(privateFields).lean();
    if (!member) throw new ApiError('Account unavailable.', 409, 'SESSION_CHANGED');
    if (member.mergedGuests?.some(id => id.equals(guest._id))) return;
    const result = await User.updateOne({ ...filter, updatedAt: member.updatedAt ?? null,
      mergedGuests: { $ne: guest._id } }, accountUpdate(member, guest));
    if (result.modifiedCount) return;
  }
  throw new ApiError('Account changed. Please retry.', 409, 'SESSION_CHANGED');
}

// Remove the guest only after the wallet and every related record have transferred.
async function finishMerge(guest) {
  await creditOnce(guest);
  await transferGuestRecords(guest._id, guest.mergeTarget);
  await RefreshToken.deleteMany({ userId: guest._id });
  await User.deleteOne({ _id: guest._id, type: 'guest', mergeTarget: guest.mergeTarget });
}

// Only bind a server-authenticated guest to a separately verified member.
async function mergeGuest(viewer, member) {
  if (member.type !== 'registered' || member.deletionPending) {
    throw new ApiError('Account unavailable.', 409, 'SESSION_CHANGED');
  }
  // A failed transfer invalidates the old guest token. Recover by verified member ID instead.
  await recoverTransfers(member._id);
  if (viewer?.type !== 'guest') return;
  const guest = await User.findOneAndUpdate({
    _id: viewer._id, type: 'guest', deletionPending: { $ne: true }, mergeTarget: { $exists: false },
  }, {
    $set: { mergeTarget: member._id, deletionPending: true }, $inc: { sessionVersion: 1 },
  }, { returnDocument: 'after' }).select(privateFields).lean();
  if (!guest) throw new ApiError('Guest session changed.', 409, 'SESSION_CHANGED');
  await finishMerge(guest);
}

// Recover unfinished transfers before ordinary deletion cleanup runs.
async function resumeGuestMerges() {
  await recoverTransfers({ $exists: true });
}

// Login resolves only this member's pending records. Startup can recover every pending record.
async function recoverTransfers(mergeTarget) {
  const pending = User.find({ type: 'guest', mergeTarget }).select(privateFields);
  for await (const guest of pending.lean().cursor()) await finishMerge(guest);
}

module.exports = { mergeGuest, resumeGuestMerges };
