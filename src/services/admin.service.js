const { adminSearch } = require('./catalogueSearch.service');
const releases = require('./release.service');
const AdminUser = require('../models/AdminUser');
const Drama = require('../models/Drama');
const Episode = require('../models/Episode');
const Category = require('../models/Category');
const { ApiError } = require('../middleware/errorHandler');
const { createAdminAuthService } = require('./adminAuth.service');

/** Creates admin authentication and catalog-management operations. */
function createAdminService({
  AdminUserModel = AdminUser,
  DramaModel = Drama,
  EpisodeModel = Episode,
  CategoryModel = Category,
} = {}) {
  const authService = createAdminAuthService({ AdminUserModel });

  /** Signs in an admin with email/password credentials. */
  async function login(credentials) {
    return authService.login(credentials.email, credentials.password);
  }

  /** Lists one admin-managed resource with stable pagination. */
  async function list(model, { page, limit, status, q, dramaId, order }) {
    const filter = {};
    let sort = { createdAt: -1, _id: -1 };
    if (model === DramaModel) {
      if (status) filter.status = status;
      Object.assign(filter, adminSearch(Drama, q));
    }
    if (model === CategoryModel) {
      Object.assign(filter, adminSearch(Category, q));
      sort = { sortOrder: 1, name: 1, _id: 1 };
    }
    if (model === EpisodeModel) {
      if (dramaId) filter.dramaId = dramaId;
      sort = { episodeNumber: order === 'desc' ? -1 : 1, _id: 1 };
    }
    const offset = (page - 1) * limit;
    const [items, total] = await Promise.all([
      model.find(filter).sort(sort).skip(offset).limit(limit),
      model.countDocuments(filter),
    ]);
    return { items, total, page, limit, pages: Math.ceil(total / limit) };
  }

  /** Returns one admin-managed document or a consistent not-found response. */
  async function get(model, id) {
    const document = await model.findById(id);
    if (!document) {
      throw new ApiError('The requested record was not found.', 404, 'NOT_FOUND');
    }
    return document;
  }

  /** Creates a document in the selected admin-managed collection. */
  async function create(model, values) {
    const document = await model.create(values);
    if (model === Drama && document.status === 'published') await releases.publish(document);
    return document;
  }

  /** Updates a document while applying schema validation. */
  async function update(model, id, values) {
    const publishing = model === Drama && values.status === 'published';
    const previous = publishing && await model.findById(id).select('status publishedAt latestReleaseAt');
    if (publishing && previous && !previous.latestReleaseAt) {
      const publishedAt = values.publishedAt ?? previous.publishedAt ?? new Date();
      values = { ...values, publishedAt, latestReleaseAt: publishedAt };
    }
    const document = await model.findByIdAndUpdate(id, { $set: values }, {
      new: true,
      runValidators: true,
    });
    if (!document) {
      throw new ApiError('The requested record was not found.', 404, 'NOT_FOUND');
    }
    if (publishing && previous?.status !== 'published') await releases.publish(document);
    return document;
  }

  /** Deletes one document or returns a consistent not-found response. */
  async function remove(model, id) {
    const document = await model.findByIdAndDelete(id);
    if (!document) {
      throw new ApiError('The requested record was not found.', 404, 'NOT_FOUND');
    }
    return { id: String(document._id), deleted: true };
  }

  /** Provides the Mongoose model corresponding to a fixed resource name. */
  function modelFor(resource) {
    const models = { dramas: DramaModel, episodes: EpisodeModel, categories: CategoryModel };
    return models[resource];
  }

  return { login, session: authService.session, logout: authService.logout, list, get, create, update, remove, modelFor };
}

module.exports = { createAdminService };
