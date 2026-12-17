/** Creates in-memory catalogue models for isolated endpoint tests. */
function createFakeCatalogueModels({ categories = [], dramas = [], episodes = [], watchHistory = [] } = {}) {
  /** Checks whether a fake document matches the supported Mongo-style filter. */
  function matches(document, filter) {
    for (const [key, expected] of Object.entries(filter)) {
      if (key === '$or') {
        let oneBranchMatches = false;
        for (const branch of expected) {
          if (matches(document, branch)) {
            oneBranchMatches = true;
            break;
          }
        }

        if (!oneBranchMatches) {
          return false;
        }
        continue;
      }

      const actual = document[key];

      const operatorObject = expected
        && typeof expected === 'object'
        && !Array.isArray(expected)
        && !(expected instanceof Date)
        && Object.keys(expected).some((operator) => operator.startsWith('$'));

      if (operatorObject) {
        if ('$exists' in expected && (actual !== undefined) !== expected.$exists) {
          return false;
        }
        if ('$ne' in expected && String(actual) === String(expected.$ne)) {
          return false;
        }
        continue;
      }

      if (expected instanceof RegExp) {
        const values = Array.isArray(actual) ? actual : [actual];
        let valueMatches = false;
        for (const value of values) {
          if (expected.test(String(value || ''))) {
            valueMatches = true;
            break;
          }
        }

        if (!valueMatches) {
          return false;
        }
        continue;
      }

      if (Array.isArray(actual)) {
        let arrayValueMatches = false;
        for (const value of actual) {
          if (String(value) === String(expected)) {
            arrayValueMatches = true;
            break;
          }
        }

        if (!arrayValueMatches) {
          return false;
        }
        continue;
      }

      if (String(actual) !== String(expected)) {
        return false;
      }
    }

    return true;
  }

  /** Creates a chainable fake Mongoose query with sorting and pagination. */
  function createQuery(sourceRows, filter, single = false) {
    let sortOptions = {};
    let offset = 0;
    let pageSize = Infinity;

    /** Compares fake rows using the active sort order. */
    function compareRows(first, second) {
      for (const [key, direction] of Object.entries(sortOptions)) {
        const left = first[key] === undefined ? null : first[key];
        const right = second[key] === undefined ? null : second[key];
        const leftValue = left instanceof Date ? left.getTime() : left;
        const rightValue = right instanceof Date ? right.getTime() : right;

        if (leftValue !== rightValue) {
          return (leftValue < rightValue ? -1 : 1) * direction;
        }
      }

      return 0;
    }

    const query = {
      /** Applies a stable in-memory sort to the fake query result. */
      sort(options) {
        sortOptions = options;
        return query;
      },
      /** Applies the row offset to the fake query result. */
      skip(value) {
        offset = value;
        return query;
      },
      /** Applies a maximum row count to the fake query result. */
      limit(value) {
        pageSize = value;
        return query;
      },
      /** Returns the fake query result as a promise. */
      then(resolve, reject) {
        try {
          let rows = filterRows(sourceRows, filter);

          if (Object.keys(sortOptions).length) {
            rows.sort(compareRows);
          }

          rows = rows.slice(offset, offset + pageSize);
          return Promise.resolve(single ? rows[0] || null : rows).then(resolve, reject);
        } catch (error) {
          return Promise.reject(error).then(resolve, reject);
        }
      },
    };

    return query;
  }

  const CategoryModel = {
    /** Finds fake categories matching the query. */
    find(filter) {
      return createQuery(categories, filter);
    },
    /** Counts fake categories matching the query. */
    async countDocuments(filter) {
      return filterRows(categories, filter).length;
    },
    /** Finds one fake category matching the query. */
    findOne(filter) {
      return createQuery(categories, filter, true);
    },
  };
  const DramaModel = {
    /** Finds fake dramas matching the query. */
    find(filter) {
      return createQuery(dramas, filter);
    },
    /** Counts fake dramas matching the query. */
    async countDocuments(filter) {
      return filterRows(dramas, filter).length;
    },
    /** Finds one fake drama matching the query. */
    findOne(filter) {
      return createQuery(dramas, filter, true);
    },
  };
  const EpisodeModel = {
    /** Finds fake episodes matching the query. */
    find(filter) {
      return createQuery(episodes, filter);
    },
    /** Counts fake episodes matching the query. */
    async countDocuments(filter) {
      return filterRows(episodes, filter).length;
    },
  };
  const WatchHistoryModel = {
    /** Ranks published dramas from recent user history fixtures. */
    async aggregate(pipeline) {
      const cutoff = pipeline[0].$match.updatedAt.$gte;
      const limitStage = pipeline.find((stage) => stage.$limit !== undefined);
      const rowLimit = limitStage ? limitStage.$limit : Infinity;
      const ranked = new Map();

      for (const history of watchHistory) {
        if (!(history.updatedAt >= cutoff)) {
          continue;
        }
        const drama = dramas.find((candidate) => String(candidate._id) === String(history.dramaId));
        if (!drama || drama.status !== 'published') {
          continue;
        }
        const key = String(drama._id);
        const current = ranked.get(key) || { drama, recentWatchers: 0, lastWatchedAt: new Date(0) };
        current.recentWatchers += 1;
        if (history.updatedAt > current.lastWatchedAt) {
          current.lastWatchedAt = history.updatedAt;
        }
        ranked.set(key, current);
      }

      return [...ranked.values()]
        .sort((first, second) => second.recentWatchers - first.recentWatchers
          || second.lastWatchedAt - first.lastWatchedAt)
        .slice(0, rowLimit)
        .map((entry) => entry.drama);
    },
  };

  /** Filters a fake model collection using supported Mongo-style conditions. */
  function filterRows(rows, filter) {
    const matchesRows = [];

    for (const row of rows) {
      if (matches(row, filter)) {
        matchesRows.push(row);
      }
    }

    return matchesRows;
  }

  // Default fixture dramas have no qualified playback sessions.
  async function readViews() {
    return new Map();
  }

  return { CategoryModel, DramaModel, EpisodeModel, WatchHistoryModel, readViews };
}

module.exports = { createFakeCatalogueModels };

