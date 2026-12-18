const { promisify } = require('node:util');
const { randomBytes, scrypt: scryptCallback, timingSafeEqual } = require('node:crypto');
const AdminUser = require('../models/AdminUser');
const { ApiError } = require('../middleware/errorHandler');
const { createAdminToken } = require('./token.service');

const scrypt = promisify(scryptCallback);
const PASSWORD_KEY_LENGTH = 64;
const dummyHash = 'scrypt$' + randomBytes(16).toString('hex') + '$' + randomBytes(64).toString('hex');

/** Creates admin login and password-hashing operations. */
function createAdminAuthService({ AdminUserModel = AdminUser } = {}) {
  /** Authenticates an admin with email and password and issues an admin token. */
  async function login(email, password) {
    const admin = await AdminUserModel.findOne({ email: email.toLowerCase() }, '+passwordHash');
    const validPassword = await verifyPassword(password, admin?.passwordHash || dummyHash);

    if (!admin || !validPassword) {
      throw new ApiError('Email or password is incorrect.', 401, 'INVALID_CREDENTIALS');
    }

    return {
      accessToken: createAdminToken(admin),
      tokenType: 'Bearer',
      expiresIn: 3600,
      admin: { id: String(admin._id), email: admin.email, role: admin.role },
    };
  }

  return { login };
}

/** Creates a salted scrypt password hash for admin provisioning. */
async function hashAdminPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const derivedKey = await scrypt(password, salt, PASSWORD_KEY_LENGTH);
  return `scrypt$${salt}$${derivedKey.toString('hex')}`;
}

/** Compares a password with its encoded scrypt hash using constant-time equality. */
async function verifyPassword(password, encodedHash) {
  const [algorithm, salt, storedHex] = encodedHash.split('$');

  if (algorithm !== 'scrypt' || !salt || !/^[a-f0-9]{128}$/i.test(storedHex || '')) {
    return false;
  }

  const storedKey = Buffer.from(storedHex, 'hex');
  const candidateKey = await scrypt(password, salt, storedKey.length);
  return timingSafeEqual(candidateKey, storedKey);
}

module.exports = { createAdminAuthService, hashAdminPassword };
