/** Creates fake admin and catalog models for admin-route tests. */
function createFakeAdminModels({ admins = [], dramas = [], episodes = [], categories = [] } = {}) {
  let nextId = 1;

  /** Finds a fake row by identifier. */
  async function findById(records, id) {
    return records.find((record) => String(record._id) === String(id)) || null;
  }

  /** Updates a fake row by identifier with the supplied Mongo-style set values. */
  async function updateById(records, id, update) {
    const record = await findById(records, id);
    if (record) Object.assign(record, update.$set);
    return record;
  }

  /** Creates a minimal Mongoose-like query over fake rows. */
  function makeQuery(records) {
    let offset = 0;
    let limit = Infinity;
    const query = {
      /** Sorts the result set by one field. */
      sort(options) {
        const [field, direction] = Object.entries(options)[0];
        records.sort((first, second) => String(first[field] || '').localeCompare(String(second[field] || '')) * direction);
        return query;
      },
      /** Sets the result offset. */
      skip(value) {
        offset = value;
        return query;
      },
      /** Sets the maximum result count. */
      limit(value) {
        limit = value;
        return query;
      },
      /** Resolves the selected fake rows. */
      then(resolve, reject) {
        return Promise.resolve(records.slice(offset, offset + limit)).then(resolve, reject);
      },
    };
    return query;
  }

  /** Adds CRUD model methods to one fake collection. */
  function makeResourceModel(records) {
    return {
      /** Finds all fake records. */
      find() { return makeQuery(records); },
      /** Counts fake records. */
      async countDocuments() { return records.length; },
      /** Finds a fake record by identifier. */
      findById(id) { return findById(records, id); },
      /** Creates and stores a fake record. */
      async create(values) {
        const record = { _id: String(nextId++).padStart(24, '0'), ...values, createdAt: new Date() };
        records.push(record);
        return record;
      },
      /** Updates a fake record by identifier. */
      findByIdAndUpdate(id, update) { return updateById(records, id, update); },
      /** Deletes and returns a fake record. */
      async findByIdAndDelete(id) {
        const index = records.findIndex((record) => String(record._id) === String(id));
        return index < 0 ? null : records.splice(index, 1)[0];
      },
    };
  }

  const AdminUserModel = {
    /** Finds a fake admin by email. */
    async findOne(filter) {
      return admins.find((admin) => admin.email === filter.email) || null;
    },
    /** Finds a fake admin by identifier. */
    findById(id) { return findById(admins, id); },
  };

  return {
    AdminUserModel,
    DramaModel: makeResourceModel(dramas),
    EpisodeModel: makeResourceModel(episodes),
    CategoryModel: makeResourceModel(categories),
    admins,
    dramas,
    episodes,
    categories,
  };
}

module.exports = { createFakeAdminModels };
