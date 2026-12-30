const { pendingReward } = require('./rewardCollection.service');
const { Task } = require('../models/RewardTask');
const { indexValues } = require('../models/adminSearch');
const User = require('../models/User');
const { ApiError } = require('../middleware/errorHandler');

const providers = require('../config/providers');
const { definitions, bonusMax, streakDays } = require('../config/rewards');

// Stable IDs keep claim history and edited amounts across releases.
const defaults = definitions.map(([builtin, title, coins, kind = 'manual']) => ({
  _id: Buffer.from('mt' + builtin).toString('hex').padEnd(24, '0'), builtin, title, coins, kind, active: true,
}));

// Concurrent starts only insert missing records. Never reset an edited payout.
async function installRewards() {
  // Rename existing invitations without replacing the configured payout.
  const { title } = defaults.find(task => task.builtin === 'invite');
  await Task.updateOne({ builtin: 'invite', title: 'Invite friends today' },
    { $set: { title, ...indexValues({ title }, ['title']) } });
  await Task.bulkWrite(defaults.map(task => ({
    updateOne: { filter: { _id: task._id }, update: { $setOnInsert: { ...task, ...indexValues(task, ['title']) } },
      upsert: true, timestamps: false },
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
  const day = claimed ? user.checkinDay : consecutive ? user.checkinDay % streakDays + 1 : 1;
  return { date, claimed, day };
}

// Resolve public destinations from deployment settings without allowing task edits.
function destination(key) {
  const name = ['invite', 'share'].includes(key) ? 'APP' : key.toUpperCase();
  const value = providers.rewardUrl(name);
  if (!value || !URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
}

// Show the current streak separately from the offers and custom tasks.
function walletTasks(user, tasks) {
  const checkin = { ...streak(user), coins: [], bonus: require('./dailyAds.service').usage(user, 'checkin', today()) };
  const offers = [];
  for (const task of tasks) {
    if (task.kind === 'checkin') {
      const index = Number(task.builtin.slice(3)) - 1;
      checkin.coins[index] = checkin.claimed && index + 1 === checkin.day ? user.checkinCoins ?? task.coins : task.coins;
      continue;
    }
    if (task.kind === 'ad') {
      Object.assign(task, require('./dailyAds.service').usage(user, 'task', today()));
      task.coins = Math.min(task.coins, bonusMax);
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
      _id: user._id, deletionPending: { $ne: true }, checkinDate: user.checkinDate ?? null,
    }, { $set: { checkinDate: date, checkinDay: day, checkinCoins: task.coins }, $push: { pendingRewards: pendingReward(task, 'checkin') } });
    if (result.modifiedCount) return { day, coins: task.coins };
  }
  throw new ApiError('Already checked in today.', 409, 'ALREADY_CHECKED_IN');
}

module.exports = { installRewards, today, streak, walletTasks, checkin, defaults };
