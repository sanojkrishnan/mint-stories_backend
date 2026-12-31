const cors = require('cors');
const express = require('express');
const helmet = require('helmet');
const morgan = require('morgan');
const { environment } = require('./config/env');
const healthRoutes = require('./routes/health.routes');
const { globalErrorHandler, notFoundHandler } = require('./middleware/errorHandler');
const User = require('./models/User');
const { createAuthService } = require('./services/auth.service');
const { createAuthRoutes } = require('./routes/auth.routes');
const Category = require('./models/Category');
const Drama = require('./models/Drama');
const Episode = require('./models/Episode');
const { createCatalogueService } = require('./services/catalogue.service');
const { createCatalogueRoutes } = require('./routes/catalogue.routes');
const Favorite = require('./models/Favorite');
const WatchHistory = require('./models/WatchHistory');
const { createUserService } = require('./services/user.service');
const { createSocialRoutes } = require('./routes/social.routes');
const { createUserRoutes } = require('./routes/user.routes');
const AdminUser = require('./models/AdminUser');
const { createAdminService } = require('./services/admin.service');
const { createAdminRoutes } = require('./routes/admin.routes');
const { createAdminMediaRoutes } = require('./routes/adminMedia.routes');
const { createAdminMediaService } = require('./services/adminMedia.service');
const { createStorageService } = require('./services/storage.service');
const { createCoverService } = require('./services/cover.service');
const { createCoverRoutes } = require('./routes/cover.routes');
const { createPlaybackService } = require('./services/playback.service');
const { createPlaybackRoutes } = require('./routes/playback.routes');
const { createViewRoutes } = require('./routes/view.routes');
const { createAdminAnalyticsRoutes } = require('./routes/adminAnalytics.routes');

/** Log only route templates, excluding query strings, identifiers and unmatched input. */
function safeRequestUrl(request) {
  return request.route?.path || '[unmatched]';
}

morgan.token('safe-url', safeRequestUrl);

/** Creates an Express app with injectable auth dependencies for endpoint tests. */
function createApp(options = {}) {
  const app = express();
  const userModel = options.userModel || User;
  const authService = options.authService || createAuthService({ UserModel: userModel });
  const catalogueService = options.catalogueService || createCatalogueService({
    CategoryModel: options.CategoryModel || Category,
    DramaModel: options.DramaModel || Drama,
    EpisodeModel: options.EpisodeModel || Episode,
  });
  const userService = options.userService || createUserService({
    UserModel: userModel,
    DramaModel: options.DramaModel || Drama,
    FavoriteModel: options.favoriteModel || Favorite,
    WatchHistoryModel: options.watchHistoryModel || WatchHistory,
  });
  const adminUserModel = options.adminUserModel || AdminUser;
  const adminService = options.adminService || createAdminService({
    AdminUserModel: adminUserModel,
    DramaModel: options.DramaModel || Drama,
    EpisodeModel: options.EpisodeModel || Episode,
    CategoryModel: options.CategoryModel || Category,
  });
  const storageService = options.storageService || createStorageService();
  const coverService = createCoverService({
    DramaModel: options.DramaModel || Drama, EpisodeModel: options.EpisodeModel || Episode, storageService,
  });
  const adminMediaService = options.adminMediaService || createAdminMediaService({
    EpisodeModel: options.EpisodeModel || Episode,
    storageService,
  });
  const playbackService = options.playbackService || createPlaybackService({
    EpisodeModel: options.EpisodeModel || Episode,
    storageService,
  });

  app.use(require('./services/activityLog.service').requestLogger());
  app.use(helmet());
  require('./middleware/security').installSecurity(app, environment);
  app.use('/api/v1/admin', cors({ origin: environment.corsOrigins, credentials: true, maxAge: 600 }));
  app.use(cors({ origin: environment.corsOrigins, maxAge: 600 }));
  app.use(morgan(':method :safe-url :status :response-time ms - :res[content-length]'));
  app.use(express.json({ limit: require('./config/policy').jsonBodyLimit, inflate: false }));
  if (environment.media.mode === 'edge') app.use('/internal/media', require('./routes/mediaStatus.routes'));
  app.use('/api/v1/health', healthRoutes);
  app.use('/api/v1/auth', createAuthRoutes({ authService, userModel }));
  app.use('/api/v1', createCatalogueRoutes({ catalogueService }));
  app.use('/api/v1', createCoverRoutes({ adminUserModel, coverService }));
  app.use('/api/v1/episodes', createSocialRoutes(userModel));
  app.use('/api/v1', createUserRoutes({ userService, userModel }));
  app.use('/api/v1/admin', createAdminRoutes({ adminService, adminUserModel }));
  app.use('/api/v1/admin/analytics/earnings', require('./routes/earnings.routes')(adminUserModel));
  app.use('/api/v1/admin/analytics', createAdminAnalyticsRoutes(adminUserModel));
  app.use('/api/v1/admin', createAdminMediaRoutes({ adminMediaService, adminUserModel }));
  app.use('/api/v1/analytics', createViewRoutes({ userModel }));
  app.use('/api/v1', createPlaybackRoutes({ playbackService, userModel }));
  app.use('/api/v1', require('./routes/reward.routes')(userModel, adminUserModel));
  app.use('/api/v1', require('./routes/support.routes')(userModel, adminUserModel));
  app.use('/api/v1', require('./routes/release.routes')(userModel));
  app.use(notFoundHandler);
  app.use(globalErrorHandler);

  return app;
}

const app = createApp();

module.exports = app;
module.exports.createApp = createApp;
