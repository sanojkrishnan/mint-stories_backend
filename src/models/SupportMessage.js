const mongoose = require('mongoose');

const supportMessage = new mongoose.Schema({
  kind: { type: String, enum: ['contact', 'feedback'], required: true },
  message: { type: String, required: true, maxlength: 2000 },
  replyEmail: { type: String, maxlength: 254 },
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('SupportMessage', supportMessage);
