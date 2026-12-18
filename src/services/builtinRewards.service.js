const { Task } = require('../models/RewardTask');
const User = require('../models/User');
const { ApiError } = require('../middleware/errorHandler');

const payouts = [10, 10, 20, 20, 25, 30, 50];
const definitions = [
  ...payouts.map((coins, index) => ['day' + (index + 1), 'Daily check-in ' + (index + 1), coins, 'checkin']),
  ['bonus', 'Watch a bonus ad', 30, 'ad'],
  ['telegram', 'Join our Telegram channel', 30],
  ['video', 'Watch rewarded videos', 20, 'ad'],
  ['facebook', 'Follow Mint Stories on Facebook', 20],
  ['youtube', 'Subscribe to Mint Stories on YouTube', 20],
  ['instagram', 'Follow Mint Stories on Instagram', 20],
  ['invite', 'Invite friends today', 500],
  ['share', 'Share Mint Stories with friends', 30],
];

// Stable IDs keep claim history and edited amounts across releases.
const defaults = definitions.map(([builtin, title, coins, kind = 'manual']) => ({
  _id: Buffer.from('mt' + builtin).toString('hex').padEnd(24, '0'), builtin, title, coins, kind, active: true,
}));

// Concurrent starts only insert missing records. Never reset an edited payout.
async function installRewards() {
  await Task.bulkWrite(defaults.map(task => ({
    updateOne: { filter: { _id: task._id }, update: { $setOnInsert: task }, upsert: true, timestamps: false },
  })));
}

// Server UTC days keep rewards independent of the phone clock.
function today(time = Date.now()) {
  return new Date(time).toISOString().slice(0, 10);
}

// Restart after a missed day and wrap after the seventh reward.
function streak(user, time = Date.now()) {
  const date = today(time);
  const claimed = user.checkinDate === date;
  const consecutive = user.checkinDate === today(time - 86400000);
  const day = claimed ? user.checkinDay : consecutive ? user.checkinDay % 7 + 1 : 1;
  return { date, claimed, day };
}

// Resolve public destinations from deployment settings without allowing task edits.
function destination(key) {
  const name = ['invite', 'share'].includes(key) ? 'APP' : key.toUpperCase();
  const value = process.env['REWARD_' + name + '_URL'];
  if (!value || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
}

// Show the current streak separately from the offers and custom tasks.
function walletTasks(user, tasks) {
  const checkin = { ...streak(user), coins: [] };
  const offers = [];
  for (const task of tasks) {
    if (task.kind === 'checkin') {
      checkin.coins[Number(task.builtin.slice(3)) - 1] = task.coins;
      continue;
    }
    if (task.builtin === 'video') {
      task.limit = 30;
      task.count = user.rewardedVideos.length;
      if (task.count >= task.limit) continue;
    }
    if (task.builtin && task.kind === 'manual') task.url = destination(task.builtin);
    offers.push(task);
  }
  return { checkin, tasks: offers };
}

// Match the previous state so simultaneous check-ins cannot double-credit.
async function checkin(user) {
  const { day, date, claimed } = streak(user);
  const task = await Task.findOne({ builtin: 'day' + day, kind: 'checkin', active: true });
  if (!task) throw new ApiError('Check-in unavailable.', 503);
  if (!claimed) {
    const result = await User.updateOne({
      _id: user._id, type: 'registered', checkinDate: user.checkinDate ?? null,
    }, { $set: { checkinDate: date, checkinDay: day }, $inc: { coins: task.coins } });
    if (result.modifiedCount) return { day, coins: task.coins };
  }
  throw new ApiError('Already checked in today.', 409, 'ALREADY_CHECKED_IN');
}

// Count each signed transaction once and cap the offer at thirty videos.
async function rewardVideo(userId, transaction, coins) {
  await User.updateOne({
    _id: userId, type: 'registered', rewardedVideos: { $ne: transaction },
    'rewardedVideos.29': { $exists: false },
  }, { $push: { rewardedVideos: transaction }, $inc: { coins } });
}

module.exports = { installRewards, today, streak, walletTasks, checkin, rewardVideo, defaults };
