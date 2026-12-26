/** Creates in-memory model fakes for isolated HTTP endpoint tests. */
function createFakeModels() {
  const users = [];
  const refreshTokens = [];
  const otpCodes = [];
  let nextId = 1;

  /** Builds a plain user record with a save method for upgrade-flow tests. */
  function makeUser(attributes) {
    const user = { _id: String(nextId), ...attributes };
    nextId += 1;

    /** Saves the user fake in place so identity and attached data remain stable. */
    async function saveUser() {
      return user;
    }

    // Mirror the atomic bonus increment used during guest registration.
    user.$inc = (field, amount) => { user[field] = (user[field] ?? 0) + amount; };
    user.save = saveUser;
    return user;
  }

  const UserModel = {
    // Mirror the session revocation write in the in-memory account.
    async updateOne(filter, pipeline) {
      const user = await this.findById(filter._id);
      if (user) user.revokedSessions = pipeline[0].$set.revokedSessions.$concatArrays[1].$literal;
    },
    /** Creates and stores one fake user record. */
    async create(attributes) {
      const user = makeUser(attributes);
      users.push(user);
      return user;
    },
    /** Finds one fake user by its identifier. */
    async findById(id) {
      for (const user of users) {
        if (user._id === String(id)) {
          return user;
        }
      }

      return null;
    },
    /** Finds one fake user by normalized email. */
    async findOne(query) {
      for (const user of users) {
        if (query.phone ? user.phone === query.phone : user.email === query.email) {
          return user;
        }
      }

      return null;
    },
  };

  const RefreshTokenModel = {
    // Revoke all sessions on guest upgrade.
    async deleteMany({ userId }) {
      for (let index = refreshTokens.length - 1; index >= 0; index--) {
        if (refreshTokens[index].userId === userId) refreshTokens.splice(index, 1);
      }
    },
    /** Stores one fake refresh-token record. */
    async create(attributes) {
      const token = { _id: String(nextId), ...attributes };
      nextId += 1;
      refreshTokens.push(token);
      return token;
    },

    /** Atomically consumes a matching unexpired fake refresh token. */
    async findOneAndDelete(query) {
      let index = -1;
      for (let tokenIndex = 0; tokenIndex < refreshTokens.length; tokenIndex += 1) {
        const token = refreshTokens[tokenIndex];
        if (token.tokenHash === query.tokenHash && token.expiresAt > query.expiresAt.$gt) {
          index = tokenIndex;
          break;
        }
      }

      if (index < 0) {
        return null;
      }

      return refreshTokens.splice(index, 1)[0];
    },

    /** Deletes a fake refresh token matching the supplied hash. */
    async deleteOne(query) {
      let index = -1;
      for (let tokenIndex = 0; tokenIndex < refreshTokens.length; tokenIndex += 1) {
        if (refreshTokens[tokenIndex].tokenHash === query.tokenHash) {
          index = tokenIndex;
          break;
        }
      }

      if (index < 0) {
        return { deletedCount: 0 };
      }

      refreshTokens.splice(index, 1);
      return { deletedCount: 1 };
    },
  };

  const OtpCodeModel = {
    /** Removes fake OTP records matching the supplied query. */
    async deleteMany(query) {
      const beforeCount = otpCodes.length;
      for (let index = otpCodes.length - 1; index >= 0; index -= 1) {
        const code = otpCodes[index];
        const emailMatches = code.email === query.email;
        const hashMatches = !query.codeHash || code.codeHash === query.codeHash;
        if (emailMatches && hashMatches) {
          otpCodes.splice(index, 1);
        }
      }
      return { deletedCount: beforeCount - otpCodes.length };
    },
    /** Creates and stores one fake OTP record. */
    async create(attributes) {
      const code = { _id: String(nextId), attempts: 0, ...attributes };
      nextId += 1;
      otpCodes.push(code);
      return code;
    },

    /** Atomically increments attempts for one valid and unexpired fake OTP. */
    async findOneAndUpdate(query, update) {
      let code = null;
      for (const record of otpCodes) {
        const isEligible = record.email === query.email
          && record.expiresAt > query.expiresAt.$gt
          && record.attempts < query.attempts.$lt;
        const isNewer = !code || record.expiresAt > code.expiresAt;

        if (isEligible && isNewer) {
          code = record;
        }
      }

      if (!code) {
        return null;
      }

      code.attempts += update.$inc.attempts;
      return code;
    },

    /** Consumes a fake OTP only when its attempt state has not changed. */
    async deleteOne(query) {
      let index = -1;
      for (let codeIndex = 0; codeIndex < otpCodes.length; codeIndex += 1) {
        const code = otpCodes[codeIndex];
        if (
          code._id === query._id
          && code.expiresAt > query.expiresAt.$gt
          && code.attempts === query.attempts
          && code.codeHash === query.codeHash
        ) {
          index = codeIndex;
          break;
        }
      }

      if (index < 0) {
        return { deletedCount: 0 };
      }

      otpCodes.splice(index, 1);
      return { deletedCount: 1 };
    },
  };

  // In-memory auth fixtures start with no deleted identities.
  const OfferHistoryModel = { async exists() { return null; } };
  return { UserModel, RefreshTokenModel, OtpCodeModel, OfferHistoryModel, users, refreshTokens, otpCodes };
}

module.exports = { createFakeModels };
