const mongoose = require('mongoose');

const { socialCoins, socialLimit } = require('../config/rewards');
const queue = new mongoose.Schema({
  coins: { type: Number, default: socialCoins },
  limit: { type: Number, default: socialLimit },
}, { _id: false });

const settings = new mongoose.Schema({
  _id: String,
  video: { type: queue, default: () => ({}) },
  subscribe: { type: queue, default: () => ({}) },
  follow: { type: queue, default: () => ({}) },
  prices: { type: Map, of: Number },
});

const link = new mongoose.Schema({
  queue: { type: String, enum: ['video', 'follow', 'subscribe'], required: true },
  url: { type: String, required: true },
  active: { type: Boolean, default: true },
}, { timestamps: true });
link.index({ queue: 1, url: 1 }, { unique: true });
link.index({ queue: 1, active: 1, _id: 1 });
require('./adminSearch').addSearchFields(link, ['url'], { active: 1, _id: 1 });

exports.Settings = mongoose.model('RewardSettings', settings);
exports.Link = mongoose.model('RewardLink', link);
