const { addViewCounts, getSeriesViews } = require('./catalogueViews.service');
const { sharePendingRead } = require('./sharePendingRead');
const mongoose = require('mongoose');
const Category = require('../models/Category');
const Drama = require('../models/Drama');
const Episode = require('../models/Episode');
const trending = require('./trending.service');
const { ApiError } = require('../middleware/errorHandler');

const { releaseFilter } = require('./catalogueWindows.service');
const newestFirst = { latestReleaseAt: -1, _id: -1 };
const { trendingLimit, DEFAULT_PAGE_SIZE } = require('../config/policy');

/** Creates read-only catalogue operations using injectable Mongoose models. */
function createCatalogueService({
  CategoryModel = Category,
  DramaModel = Drama,
  EpisodeModel = Episode,
  getTrendingDramas = trending.getTrendingDramas,
  readViews = getSeriesViews,
} = {}) {
  /** Returns published home sections and active categories from catalogue records. */
  async function getHome(limit = DEFAULT_PAGE_SIZE) {
    const now = new Date();
    const [categories, banners, newReleases, trending] = await Promise.all([
      CategoryModel.find({ isActive: true }).sort({ sortOrder: 1, _id: 1 }),
      DramaModel.find({ status: 'published', ...releaseFilter('featured', now) })
        .sort(newestFirst)
        .limit(limit),
      DramaModel.find({ status: 'published', ...releaseFilter('new', now) })
        .sort(newestFirst)
        .limit(limit),
      getTrendingDramas(Math.min(limit, trendingLimit)),
    ]);
    const byCategory = [];

    for (const category of categories) {
      const dramas = await DramaModel.find({
        status: 'published',
        categoryIds: category._id,
      })
        .sort(newestFirst)
        .limit(limit);

      byCategory.push({ category, dramas });
    }

    await addViewCounts(readViews, banners, trending, newReleases, ...byCategory.map(section => section.dramas));
    return { banners, trending, newReleases, byCategory };
  }

  // Read an extra ranked series to detect the next page.
  async function getTrendingPage({ page, limit }) {
    const offset = (page - 1) * limit;
    const remaining = trendingLimit - offset;
    if (remaining <= 0) return { items: [], hasMore: false };
    const items = await getTrendingDramas(Math.min(limit + 1, remaining), offset);
    await addViewCounts(readViews, items);
    return { items: items.slice(0, limit), hasMore: items.length > limit };
  }

  /** Returns active categories ordered by configured display order. */
  async function getCategories({ page = 1, limit = DEFAULT_PAGE_SIZE } = {}) {
    const filter = { isActive: true };
    const offset = (page - 1) * limit;
    const [items, total] = await Promise.all([
      CategoryModel.find(filter).sort({ sortOrder: 1, name: 1, _id: 1 }).skip(offset).limit(limit),
      CategoryModel.countDocuments(filter),
    ]);

    return { items, total, page, limit, pages: Math.ceil(total / limit) };
  }

  /** Resolves an active category slug or ObjectId to its document identifier. */
  async function resolveActiveCategoryId(category) {
    if (mongoose.isValidObjectId(category)) {
      const categoryById = await CategoryModel.findOne({ _id: category, isActive: true });

      if (categoryById) {
        return categoryById._id;
      }
    }

    const categoryBySlug = await CategoryModel.findOne({ slug: category, isActive: true });
    return categoryBySlug ? categoryBySlug._id : null;
  }

  /** Lists published dramas with optional active-category and tag filters. */
  async function getDramas({ category, tag, section, page = 1, limit = DEFAULT_PAGE_SIZE } = {}) {
    const filter = { status: 'published', ...releaseFilter(section) };

    if (category) {
      const categoryId = await resolveActiveCategoryId(category);

      if (!categoryId) {
        return { items: [], total: 0, page, limit, pages: 0 };
      }

      filter.categoryIds = categoryId;
    }

    if (tag) {
      filter.tags = tag;
    }

    const offset = (page - 1) * limit;
    const [items, total] = await Promise.all([
      DramaModel.find(filter)
        .sort(newestFirst)
        .skip(offset)
        .limit(limit),
      DramaModel.countDocuments(filter),
    ]);

    await addViewCounts(readViews, items);
    return { items, total, page, limit, pages: Math.ceil(total / limit) };
  }

  /** Searches published drama titles and tags without treating input as regex syntax. */
  async function searchDramas({ q, page = 1, limit = DEFAULT_PAGE_SIZE } = {}) {
    const escapedQuery = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const expression = new RegExp(escapedQuery, 'i');
    const filter = {
      status: 'published',
      $or: require('./catalogueSearch.service').searchConditions(DramaModel, q, expression),
    };
    const offset = (page - 1) * limit;
    const [items, total] = await Promise.all([
      DramaModel.find(filter)
        .sort(newestFirst)
        .skip(offset)
        .limit(limit),
      DramaModel.countDocuments(filter),
    ]);

    await addViewCounts(readViews, items);
    return { items, total, page, limit, pages: Math.ceil(total / limit) };
  }

  /** Returns a published drama or a not-found error for non-public records. */
  async function getDramaById(dramaId) {
    const drama = await DramaModel.findOne({ _id: dramaId, status: 'published' });

    if (!drama) {
      throw new ApiError('Drama was not found.', 404, 'DRAMA_NOT_FOUND');
    }

    const items = [drama];
    await addViewCounts(readViews, items);
    return items[0];
  }

  /** Returns one page of ready episodes for a published drama. */
  async function getDramaEpisodes(dramaId, { page = 1, limit = DEFAULT_PAGE_SIZE, fromNumber } = {}) {
    const drama = await DramaModel.findOne({ _id: dramaId, status: 'published' });

    if (!drama) {
      throw new ApiError('Drama was not found.', 404, 'DRAMA_NOT_FOUND');
    }

    const filter = { dramaId, status: 'ready' };
    // Resolve a playback window by episode number even when the catalogue has gaps.
    if (fromNumber) filter.episodeNumber = { $gte: fromNumber, $lt: fromNumber + limit };
    const offset = (page - 1) * limit;
    const [items, total, last] = await Promise.all([
      EpisodeModel.find(filter)
        .sort({ episodeNumber: 1, _id: 1 })
        .skip(offset)
        .limit(limit),
      EpisodeModel.countDocuments(filter),
      !fromNumber && page === 1
        ? EpisodeModel.find(filter, 'episodeNumber').sort({ episodeNumber: -1 }).limit(1)
        : [],
    ]);

    // Resolve the current series cover at read time, including after cover replacements.
    const episodes = items.map(episode => episode.episodeNumber === 1 && drama.coverUrl
      ? { ...(episode.toObject?.() ?? episode), thumbnailUrl: drama.coverUrl }
      : episode);
    return { items: episodes, total, page, limit, pages: Math.ceil(total / limit), lastNumber: last[0]?.episodeNumber };
  }

  return {
    getHome: sharePendingRead(getHome),
    getTrendingPage: sharePendingRead(getTrendingPage),
    getCategories: sharePendingRead(getCategories),
    getDramas: sharePendingRead(getDramas),
    searchDramas: sharePendingRead(searchDramas),
    getDramaById: sharePendingRead(getDramaById),
    getDramaEpisodes: sharePendingRead(getDramaEpisodes),
  };
}

module.exports = { createCatalogueService };
