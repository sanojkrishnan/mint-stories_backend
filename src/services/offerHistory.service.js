const { createHmac } = require('node:crypto');
const { environment } = require('../config/env');
const OfferHistory = require('../models/OfferHistory');

// Separate the identifier namespaces so phone and Google values cannot overlap.
function digest(kind, value) {
  return createHmac('sha256', environment.offerHistorySecret).update(kind + '/' + value).digest('hex');
}

// Recognize common Gmail aliases without changing the address used for delivery.
function identityKeys({ email, phone, googleId, facebookId, installationHash }) {
  const keys = [];
  if (email) {
    let address = email.trim().toLowerCase();
    if (/@(gmail|googlemail)\.com$/.test(address)) {
      address = address.split('@')[0].split('+')[0].replace(/\./g, '') + '@gmail.com';
    }
    keys.push(digest('email', address));
  }
  if (phone) keys.push(digest('phone', phone));
  if (facebookId) keys.push(digest('facebook', facebookId));
  if (googleId) keys.push(digest('google', googleId));
  if (installationHash) keys.push(installationHash);
  return keys;
}

// Never accept a client assertion of welcome eligibility.
async function returningViewer(identity, model = OfferHistory) {
  return Boolean(await model.exists({ _id: { $in: identityKeys(identity) } }));
}

// The installation marker never authenticates a user or restores a session.
function installationHash(id) {
  return id ? digest('installation', id.toLowerCase()) : undefined;
}

// Block guest sessions already created on the installation as well as future ones.
async function remember(user, currentHash) {
  const hashes = [user.installationHash, currentHash].filter(Boolean);
  const keys = new Set([...identityKeys(user), ...hashes]);
  for (const _id of keys) {
    await OfferHistory.updateOne({ _id }, { $setOnInsert: { _id } }, { upsert: true });
  }
  if (hashes.length) await require('../models/User').updateMany(
    { type: 'guest', installationHash: { $in: hashes } }, { $set: { returningViewer: true } });
}

module.exports = { installationHash, returningViewer, remember };
