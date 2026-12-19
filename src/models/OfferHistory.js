const mongoose = require('mongoose');

// Store only a domain-separated keyed digest, with no contact or account reference.
const offerHistory = new mongoose.Schema({ _id: String }, { versionKey: false });
module.exports = mongoose.model('OfferHistory', offerHistory);
