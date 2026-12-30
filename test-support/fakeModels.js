/** Creates in-memory model fakes for isolated HTTP endpoint tests. */
function createFakeModels() {
  const users = [];
  const refreshTokens = [];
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

  // In-memory auth fixtures start with no deleted identities.
  const OfferHistoryModel = { async exists() { return null; } };
  return { UserModel, RefreshTokenModel, OfferHistoryModel, users, refreshTokens };
}

module.exports = { createFakeModels };
