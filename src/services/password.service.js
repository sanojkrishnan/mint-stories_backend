const { mergeGuest } = require('./guestMerge.service');
const { promisify } = require('node:util');
const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { ApiError } = require('../middleware/errorHandler');
const derive = promisify(scrypt);
const dummy = randomBytes(16).toString('hex') + ':' + randomBytes(32).toString('hex');

// Keep password data separate from OTP and session secrets.
async function deriveKey(password, salt) {
  return derive(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 });
}

// Use a fresh salt for registration and every password replacement.
async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const digest = await deriveKey(password, salt);
  return salt + ':' + digest.toString('hex');
}

// Spend the same work on missing accounts and incorrect passwords.
async function matches(password, encoded) {
  const [salt, digest] = (encoded || dummy).split(':');
  const candidate = await deriveKey(password, salt);
  return timingSafeEqual(candidate, Buffer.from(digest, 'hex')) && Boolean(encoded);
}

// Reuse the same verified identity and token issuer for every authentication method.
module.exports = function passwordService({
  UserModel, RefreshTokenModel, OtpCodeModel, issueTokenPair, checkCode, requestOtp,
}) {
  // Only select the hidden credential for authentication.
  function findAccount({ email, phone }) {
    const contact = phone ? { phone } : { email };
    return UserModel.findOne({ ...contact, type: 'registered', deletionPending: { $ne: true } }).select('+passwordHash');
  }

  // A password never creates an account or grants a signup bonus.
  async function login(body, viewer) {
    const user = await findAccount(body);
    if (!await matches(body.password, user?.passwordHash)) {
      throw new ApiError('Contact or password is incorrect.', 401, 'INVALID_CREDENTIALS');
    }
    await mergeGuest(viewer, user);
    return issueTokenPair(user);
  }

  // Bind password challenges to a different namespace from login codes.
  async function request(body) {
    return requestOtp(body.email || body.phone, 'password:');
  }

  // Replace the credential and invalidate both access and refresh tokens atomically.
  async function replace(user, password, viewer) {
    const passwordHash = await hashPassword(password);
    const version = user.sessionVersion ?? 0;
    const updated = await UserModel.findOneAndUpdate({
      _id: user._id, type: 'registered',
      $or: [{ sessionVersion: version }, ...(version ? [] : [{ sessionVersion: { $exists: false } }])],
    }, {
      $set: { passwordHash }, $inc: { sessionVersion: 1 },
    }, { new: true });
    if (!updated) throw new ApiError('Account changed. Sign in again.', 409, 'SESSION_CHANGED');
    const destinations = [user.email, user.phone].filter(Boolean);
    await Promise.all([
      RefreshTokenModel.deleteMany({ userId: user._id, sessionVersion: { $ne: updated.sessionVersion } }),
      OtpCodeModel.deleteMany({ email: { $in: destinations.flatMap(value => [value, 'password:' + value]) } }),
    ]);
    await mergeGuest(viewer, updated);
    return issueTokenPair(updated);
  }

  // Recovery can only modify the owner of the verified contact.
  async function reset(body, viewer) {
    const consume = await checkCode('password:' + (body.email || body.phone), body.code);
    const user = await findAccount(body);
    await consume();
    if (!user) throw new ApiError('Sign up with a verification code first.', 400, 'REGISTRATION_REQUIRED');
    return replace(user, body.newPassword, viewer);
  }

  // Require the existing password before changing it from Profile.
  async function change(body, viewer) {
    const user = await UserModel.findOne({ _id: viewer._id, type: 'registered' }).select('+passwordHash');
    if (!await matches(body.currentPassword, user?.passwordHash) || user.sessionVersion !== viewer.sessionVersion) {
      throw new ApiError('Current password is incorrect.', 400, 'INVALID_PASSWORD');
    }
    if (body.currentPassword === body.newPassword) {
      throw new ApiError('Choose a different password.', 400, 'SAME_PASSWORD');
    }
    return replace(user, body.newPassword);
  }

  return { hashPassword, matches, login, request, reset, change };
};
module.exports.matches = matches;
