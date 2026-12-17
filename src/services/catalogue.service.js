const { addViewCounts, getSeriesViews } = require('./catalogueViews.service');
const mongoose = require('mongoose');
const Category = require('../models/Category');
const Drama = require('../models/Drama');
const Episode = require('../models/Episode');
const WatchHistory = require('../models/WatchHistory');
const { ApiError } = require('../middleware/errorHandler');

const DEFAULT_PAGE_SIZE = 20;
const TRENDING_WINDOW_DAYS = 7;

/** Creates read-only catalogue operations using injectable Mongoose models. */
function createCatalogueService({
  CategoryModel = Category,
  DramaModel = Drama,
  EpisodeModel = Episode,
  WatchHistoryModel = WatchHistory,
  readViews = getSeriesViews,
} = {}) {
  /** Returns published home sections and active categories from catalogue records. */
  async function getHome(limit = DEFAULT_PAGE_SIZE) {
    const [categories, banners, newReleases, trending] = await Promise.all([
      CategoryModel.find({ isActive: true }).sort({ sortOrder: 1, _id: 1 }),
      DramaModel.find({
        status: 'published',
        coverUrl: { $exists: true, $ne: '' },
      })
        .sort({ publishedAt: -1, _id: 1 })
        .limit(limit),
      DramaModel.find({ status: 'published' })
        .sort({ publishedAt: -1, _id: 1 })
        .limit(limit),
      getTrendingDramas(limit),
    ]);
    const byCategory = [];

    for (const category of categories) {
      const dramas = await DramaModel.find({
        status: 'published',
        categoryIds: category._id,
      })
        .sort({ publishedAt: -1, _id: 1 })
        .limit(limit);

      byCategory.push({ category, dramas });
    }

    await addViewCounts(readViews, banners, trending, newReleases, ...byCategory.map(section => section.dramas));
    return { banners, trending, newReleases, byCategory };
  }

  /** Ranks published dramas by unique users' recent history updates. */
  async function getTrendingDramas(limit, offset = 0) {
    const recentDate = new Date(Date.now() - TRENDING_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    const dramaCollection = DramaModel.collection ? DramaModel.collection.name : 'dramas';
    return WatchHistoryModel.aggregate([
      { $match: { updatedAt: { $gte: recentDate } } },
      {
        $group: {
          _id: '$dramaId',
          recentWatchers: { $sum: 1 },
          lastWatchedAt: { $max: '$updatedAt' },
        },
      },
      {
        $lookup: {
          from: dramaCollection,
          localField: '_id',
          foreignField: '_id',
          as: 'drama',
        },
      },
      { $unwind: '$drama' },
      { $match: { 'drama.status': 'published' } },
      { $sort: { recentWatchers: -1, lastWatchedAt: -1, _id: 1 } },
      ...(offset ? [{ $skip: offset }] : []),
      { $limit: limit },
      { $replaceRoot: { newRoot: '$drama' } },
    ]);
  }

  // Read one extra ranked title to detect the end without counting all watchers.
  async function getTrendingPage({ page, limit }) {
    const items = await getTrendingDramas(limit + 1, (page - 1) * limit);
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
  async function getDramas({ category, tag, page = 1, limit = DEFAULT_PAGE_SIZE } = {}) {
    const filter = { status: 'published' };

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
        .sort({ publishedAt: -1, _id: 1 })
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
      $or: [{ title: expression }, { tags: expression }],
    };
    const offset = (page - 1) * limit;
    const [items, total] = await Promise.all([
      DramaModel.find(filter)
        .sort({ publishedAt: -1, _id: 1 })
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

    return { items, total, page, limit, pages: Math.ceil(total / limit), lastNumber: last[0]?.episodeNumber };
  }

  return {
    getHome,
    getTrendingPage,
    getCategories,
    getDramas,
    searchDramas,
    getDramaById,
    getDramaEpisodes,
  };
}

module.exports = { createCatalogueService };
