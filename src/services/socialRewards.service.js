const { Link, Settings } = require('../models/RewardSettings');
const { indexValues } = require('../models/adminSearch');
const { adminSearch } = require('./catalogueSearch.service');
const User = require('../models/User');
const { ApiError } = require('../middleware/errorHandler');
const { today } = require('./builtinRewards.service');
const { products, welcome, productsFor } = require('./purchase.service');

const { socialCooldownMs } = require('../config/rewards');
const queues = ['video', 'follow'];

// Resolve defaults without needing seed data.
async function settings() {
  return await Settings.findById('store') || new Settings({ _id: 'store' });
}

// Accept HTTPS destinations without credentials and exclude TikTok subdomains.
function validLink(value) {
  if (!value || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password &&
    !/(^|\.)(tiktok\.com|tiktok\.cn|tiktokv\.com|tiktok\.shop|tiktokcdn\.com)\.*$/i.test(url.hostname);
}

// Resolve current INR prices, including the optional first-week offer.
function catalogue(config, user) {
  const items = user ? productsFor(user) : [...products, welcome];
  return items.map(item => {
    const price = config.prices?.get(item.id) ?? item.price;
    const offer = item.offer;
    if (!offer) return { ...item, price };
    const discount = config.prices?.get(offer.id) ?? offer.price;
    return { ...item, price, offer: discount < price ? { ...offer, price: discount } : undefined };
  });
}

// Return the next unpaid destination, never the rest of the queue.
async function nextTask(user, queue, config, now) {
  const { coins, limit } = config[queue];
  const progress = user.social?.[queue];
  const count = progress?.day === today(now) ? progress.count : 0;
  const link = await Link.findOne({ queue, active: true, _id: { $nin: user.completedTasks } }).sort('_id');
  if (!link) return {};
  const midnight = Date.parse(today(now)) + 86400000;
  const available = Math.max(count >= limit ? midnight : 0, progress?.next?.getTime() || 0);
  if (available > now) return { wait: { queue, count, limit, available } };
  const host = new URL(link.url).hostname.replace(/^www\./, '');
  const title = (queue === 'video' ? 'Watch video' : 'Subscribe or follow') + ' - ' + host;
  return { task: { _id: link.id, title, queue, kind: 'manual', url: link.url, coins, count, limit } };
}

// Credit only the current item and atomically advance its independent cooldown.
async function completeLink(user, taskId, queue) {
  const now = Date.now();
  const { task } = await nextTask(user, queue, await settings(), now);
  if (task?._id !== taskId) throw new ApiError('Refresh rewards for the next available link.', 409);
  const key = 'social.' + queue;
  const result = await User.updateOne({
    _id: user._id, deletionPending: { $ne: true }, completedTasks: { $ne: taskId },
    [key + '.next']: user.social?.[queue]?.next ?? null,
  }, {
    $inc: { coins: task.coins }, $addToSet: { completedTasks: taskId },
    $set: { [key]: { day: today(now), count: task.count + 1, next: new Date(now + socialCooldownMs) } },
  });
  if (!result.modifiedCount) throw new ApiError('Task already completed.', 409);
  return { coins: task.coins };
}

// Read both independent queues for the wallet.
async function socialWallet(user, config) {
  const now = Date.now();
  const entries = await Promise.all(queues.map(queue => nextTask(user, queue, config, now)));
  return { serverTime: now, waits: entries.map(entry => entry.wait).filter(Boolean),
    socialTasks: entries.map(entry => entry.task).filter(Boolean) };
}

// Include active links in publication order for administrators.
async function dashboard(query) {
  const config = await settings();
  return { video: config.video, follow: config.follow, products: catalogue(config),
    links: await Link.find({ active: true, ...adminSearch(Link, query) }).sort('_id').lean() };
}

// Append batches in order and preserve prior completions when restoring links.
async function saveQueue(admin, { queue, coins, limit, urls }) {
  if (urls.some(url => !validLink(url))) throw new ApiError('Use HTTPS links excluding TikTok.', 400);
  const links = new Set(urls.map(url => new URL(url).href));
  if (links.size) await Link.bulkWrite([...links].map(url => ({
    updateOne: { filter: { queue, url }, update: { $setOnInsert: { _id: new Link()._id },
      $set: { active: true, ...indexValues({ url }, ['url']) } }, upsert: true },
  })));
  await Settings.updateOne({ _id: 'store' }, { $set: { [queue]: { coins, limit } } }, { upsert: true });
  return { saved: true };
}

// Hide a destination without recycling its completion identifier.
async function removeLink(admin, { id }) {
  await Link.updateOne({ _id: id }, { $set: { active: false } });
  return { removed: true };
}

// Store only prices for the fixed set of native product identifiers.
async function savePrices(admin, prices) {
  if (prices.mint_vip_weekly_welcome >= prices.mint_vip_weekly) {
    throw new ApiError('Welcome price must be below the weekly price.', 400);
  }
  await Settings.updateOne({ _id: 'store' }, { $set: { prices } }, { upsert: true });
  return { saved: true };
}

module.exports = { settings, validLink, catalogue, socialWallet, completeLink, dashboard, saveQueue, removeLink, savePrices };
