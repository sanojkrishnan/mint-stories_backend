const { isVip } = require('./purchase.service');
const User = require('../models/User');
const Favorite = require('../models/Favorite');
const WatchHistory = require('../models/WatchHistory');
const { googleClientId } = require('../config/google');
const { ApiError } = require('../middleware/errorHandler');

const { DEFAULT_PAGE_SIZE } = require('../config/policy');
const { guestPreviews } = require('../config/rewards');

/** Creates authenticated user operations using injectable Mongoose models. */
function createUserService({
  UserModel = User,
  FavoriteModel = Favorite,
  WatchHistoryModel = WatchHistory,
} = {}) {
  /** Returns only the profile fields defined for the signed-in user. */
  async function getProfile(user) {
    return serializeProfile(user);
  }

  /** Updates only mutable profile fields for the authenticated user. */
  async function updateProfile(userId, changes) {
    const user = await UserModel.findByIdAndUpdate(
      userId,
      { $set: changes },
      { new: true, runValidators: true },
    );

    if (!user) {
      throw new ApiError('User profile was not found.', 404, 'USER_NOT_FOUND');
    }

    return serializeProfile(user);
  }

  /** Returns a paginated favorite list scoped to the authenticated user. */
  async function listFavorites(userId, { page = 1, limit = DEFAULT_PAGE_SIZE, dramaId } = {}) {
    const filter = { userId, removedAt: null };
    if (dramaId) filter.dramaId = dramaId;
    const offset = (page - 1) * limit;
    const [items, total] = await Promise.all([
      FavoriteModel.find(filter).sort({ createdAt: -1, _id: -1 }).skip(offset).limit(limit),
      FavoriteModel.countDocuments(filter),
    ]);

    return { items, total, page, limit, pages: Math.ceil(total / limit) };
  }

  /** Adds a favorite once and returns the existing record on repeated requests. */
  async function addFavorite(userId, dramaId, automatic = false) {
    const filter = { userId, dramaId };

    try {
      await FavoriteModel.updateOne(
        filter,
        { $setOnInsert: { ...filter, createdAt: new Date() },
          ...(!automatic && { $unset: { removedAt: 1 } }) },
        { upsert: true, runValidators: true },
      );
    } catch (error) {
      if (!error || error.code !== 11000) {
        throw error;
      }
    }

    if (automatic) return;
    const favorite = await FavoriteModel.findOne({ ...filter, removedAt: null });
    return { favorite };
  }

  /** Removes one favorite belonging to the authenticated user. */
  async function removeFavorite(userId, dramaId) {
    const result = await FavoriteModel.updateOne({ userId, dramaId, removedAt: null },
      { $set: { removedAt: new Date() } });
    return { favorite: false, removed: result.modifiedCount > 0 };
  }

  /** Returns a paginated watch-history list scoped to the authenticated user. */
  async function listHistory(userId, { page = 1, limit = DEFAULT_PAGE_SIZE, dramaId } = {}) {
    const filter = { userId };
    if (dramaId) filter.dramaId = dramaId;
    const offset = (page - 1) * limit;
    const [items, total] = await Promise.all([
      WatchHistoryModel.find(filter).sort({ updatedAt: -1, _id: -1 }).skip(offset).limit(limit),
      WatchHistoryModel.countDocuments(filter),
    ]);

    return { items, total, page, limit, pages: Math.ceil(total / limit) };
  }

  /** Creates or updates the single history record for one user and drama. */
  async function saveHistory(userId, { dramaId, lastEpisodeNumber, positionSeconds }) {
    const filter = { userId, dramaId };
    const update = {
      $set: { lastEpisodeNumber, positionSeconds, updatedAt: new Date() },
      $setOnInsert: filter,
    };

    try {
      return await WatchHistoryModel.findOneAndUpdate(filter, update, {
        new: true,
        upsert: true,
        runValidators: true,
        setDefaultsOnInsert: true,
      });
    } catch (error) {
      if (!error || error.code !== 11000) {
        throw error;
      }

      return WatchHistoryModel.findOneAndUpdate(filter, { $set: update.$set }, {
        new: true,
        runValidators: true,
      });
    }
  }

  /** Maps a User document to fields safe for profile API responses. */
  function serializeProfile(user) {
    return {
      id: String(user._id),
      type: user.type,
      email: user.email || null,
      phone: user.phone || null,
      googleWebClientId: user.type === 'guest' ? googleClientId() : undefined,
      hasPassword: (user.sessionVersion ?? 0) > 0,
      ...(isVip(user) ? { vipStartedAt: user.vipStartedAt ?? null, vipUntil: user.vipUntil } : {}),
      coins: user.coins ?? 0,
      remainingPreviews: user.returningViewer ? 0 : Math.max(0, guestPreviews - (user.previews?.length ?? 0)),
      displayName: user.displayName || null,
      avatarUrl: user.avatarUrl || null,
      createdAt: user.createdAt || null,
      updatedAt: user.updatedAt || null,
    };
  }

  return {
    getProfile,
    updateProfile,
    listFavorites,
    addFavorite,
    removeFavorite,
    listHistory,
    saveHistory,
  };
}

module.exports = { createUserService };
