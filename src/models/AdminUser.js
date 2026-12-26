const mongoose = require('mongoose');

const adminUserSchema = new mongoose.Schema({
  email: { type: String, required: true, trim: true, lowercase: true },
  revokedSessions: { type: [{ _id: false, sessionId: String, expiresAt: Date }], default: undefined },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['super_admin', 'editor'], required: true },
  createdAt: { type: Date, required: true, default: Date.now },
});

adminUserSchema.index({ email: 1 }, { unique: true });

module.exports = mongoose.model('AdminUser', adminUserSchema);
