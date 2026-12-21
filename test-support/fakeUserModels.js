/** Creates in-memory user, favorite, and history models for HTTP tests. */
function createFakeUserModels(users = [], favorites = [], watchHistory = []) {
  /** Finds a fake user by identifier without changing its stored object. */
  async function findUserById(id) {
    for (const user of users) {
      if (String(user._id) === String(id)) {
        return user;
      }
    }

    return null;
  }

  /** Updates one fake user by identifier while retaining its other fields. */
  async function updateUserById(id, update) {
    const user = await findUserById(id);

    if (user) {
      Object.assign(user, update.$set);
    }

    return user;
  }

  /** Checks whether a fake user-owned record matches a query. */
  function recordMatches(record, filter) {
    for (const [field, value] of Object.entries(filter)) {
      if (value === null && record[field] == null) continue;
      if (String(record[field]) !== String(value)) {
        return false;
      }
    }

    return true;
  }

  /** Creates a chainable paginated query over fake user-owned records. */
  function createRecordQuery(records, filter) {
    let sortField = null;
    let sortDirection = -1;
    let offset = 0;
    let pageSize = Infinity;
    const query = {
      /** Sets the fake record sort order. */
      sort(options) {
        const sortEntries = Object.entries(options);
        sortField = sortEntries[0] ? sortEntries[0][0] : null;
        sortDirection = sortEntries[0] ? sortEntries[0][1] : -1;
        return query;
      },
      /** Sets the fake record offset. */
      skip(value) {
        offset = value;
        return query;
      },
      /** Sets the fake record page size. */
      limit(value) {
        pageSize = value;
        return query;
      },
      /** Resolves the filtered, sorted, and paginated fake records. */
      then(resolve, reject) {
        const rows = [];
        for (const record of records) {
          if (recordMatches(record, filter)) {
            rows.push(record);
          }
        }

        if (sortField) {
          rows.sort(compareRecords);
        }

        return Promise.resolve(rows.slice(offset, offset + pageSize)).then(resolve, reject);
      },
    };

    /** Compares fake records by the selected sort field. */
    function compareRecords(first, second) {
      const firstValue = first[sortField] instanceof Date
        ? first[sortField].getTime()
        : first[sortField];
      const secondValue = second[sortField] instanceof Date
        ? second[sortField].getTime()
        : second[sortField];

      if (firstValue === secondValue) {
        return 0;
      }

      return (firstValue < secondValue ? -1 : 1) * sortDirection;
    }

    return query;
  }

  let nextRecordId = 1;

  const FavoriteModel = {
    /** Finds fake favorites matching the supplied user scope. */
    find(filter) {
      return createRecordQuery(favorites, filter);
    },
    /** Counts fake favorites matching the supplied user scope. */
    async countDocuments(filter) {
      let count = 0;
      for (const favorite of favorites) {
        if (recordMatches(favorite, filter)) {
          count += 1;
        }
      }
      return count;
    },
    /** Inserts one fake favorite unless the compound key already exists. */
    async updateOne(filter, update, options = {}) {
      for (const favorite of favorites) {
        if (recordMatches(favorite, filter)) {
          Object.assign(favorite, update.$set);
          if (update.$unset?.removedAt) delete favorite.removedAt;
          return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
        }
      }

      if (!options.upsert) return { modifiedCount: 0 };
      const favorite = { _id: String(nextRecordId), ...update.$setOnInsert };
      nextRecordId += 1;
      favorites.push(favorite);
      return { matchedCount: 0, upsertedCount: 1 };
    },
    /** Finds one fake favorite matching the compound key. */
    async findOne(filter) {
      for (const favorite of favorites) {
        if (recordMatches(favorite, filter)) {
          return favorite;
        }
      }

      return null;
    },
    /** Deletes one fake favorite matching the user/drama compound key. */
    async deleteOne(filter) {
      for (let index = 0; index < favorites.length; index += 1) {
        if (recordMatches(favorites[index], filter)) {
          favorites.splice(index, 1);
          return { deletedCount: 1 };
        }
      }

      return { deletedCount: 0 };
    },
  };

  const WatchHistoryModel = {
    /** Finds fake watch-history records matching the supplied user scope. */
    find(filter) {
      return createRecordQuery(watchHistory, filter);
    },
    /** Counts fake watch-history records matching the supplied user scope. */
    async countDocuments(filter) {
      let count = 0;
      for (const history of watchHistory) {
        if (recordMatches(history, filter)) {
          count += 1;
        }
      }
      return count;
    },
    /** Upserts fake watch history by its user/drama compound key. */
    async findOneAndUpdate(filter, update) {
      for (const history of watchHistory) {
        if (recordMatches(history, filter)) {
          if (update.$set) {
            Object.assign(history, update.$set);
          }
          return history;
        }
      }

      const history = { _id: String(nextRecordId), ...update.$setOnInsert, ...update.$set };
      nextRecordId += 1;
      watchHistory.push(history);
      return history;
    },
  };

  const UserModel = { findById: findUserById, findByIdAndUpdate: updateUserById };

  return {
    UserModel,
    FavoriteModel,
    WatchHistoryModel,
    users,
    favorites,
    watchHistory,
  };
}

module.exports = { createFakeUserModels };
