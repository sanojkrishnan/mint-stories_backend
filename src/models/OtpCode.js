const mongoose = require('mongoose');

const otpCodeSchema = new mongoose.Schema({
  email: { type: String, required: true, trim: true, lowercase: true },
  codeHash: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  attempts: { type: Number, required: true, default: 0, min: 0, max: 5 },
});

module.exports = mongoose.model('OtpCode', otpCodeSchema);
