# Mint Stories backend

Express and Mongoose provide the versioned API shared by the admin console and mobile app. The service owns publication, identity, playback eligibility, rewards, purchases and reporting.

## Local setup

Use Node.js 20.19 or newer, npm and an isolated MongoDB database. Media workflows also require a working FFmpeg executable. Run npm ci in this directory, configure a private .env and run npm run dev. Use npm start for the normal process. Verify GET /api/v1/health and a catalogue read before starting clients.

| Purpose | Configuration names |
|---|---|
| Runtime | NODE_ENV, PORT, MONGODB_URI, MONGO_CONNECT_TIMEOUT_MS |
| Routing | API_PUBLIC_BASE_URL, CORS_ORIGINS, TRUSTED_PROXY_IPS |
| Independent server keys | JWT_ACCESS_SECRET, JWT_ADMIN_SECRET, PLAYBACK_SIGNING_SECRET, OFFER_HISTORY_SECRET |
| Media | R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, MEDIA_WORK_DIR, FFMPEG_PATH, VIDEO_UPLOAD_MAX_MIB |
| Edge HLS | MEDIA_DELIVERY_MODE, MEDIA_WORKER_BASE_URL, PLAYBACK_SIGNING_KEY_ID, PLAYBACK_PRIVATE_KEY, MEDIA_STATUS_SECRET |
| Identity | GOOGLE_WEB_CLIENT_ID, FACEBOOK_APP_ID, FACEBOOK_APP_SECRET |
| Ads | EPISODE_ADS, ADMOB_UNIT_ID, ADMOB_VERIFIER_KEYS_URL, AD_KEYS_CACHE_MS, AD_KEYS_TIMEOUT_MS |
| Payments and push | REVENUECAT_WEBHOOK_SECRET, EXPO_ACCESS_TOKEN, PUSH_TIMEOUT_MS |

Use independent randomly generated keys. Check src/config/env.js and production.js for validation. Production requires HTTPS, explicit proxy trust, secure MongoDB transport, private R2 and the media Worker. Local media storage is limited to development without a complete R2 configuration. Set the public origin correctly for signed links.

- **npm run admin:create** reads INITIAL_ADMIN_EMAIL and INITIAL_ADMIN_PASSWORD. Supply them privately for provisioning and remove them afterward.
- **npm run seed** and **npm run seed:preview** write test records. Use disposable development data only. Preview generation also needs storage and encoding capacity.

## Request architecture

~~~mermaid
flowchart TD
  Start[server.js] --> App[app.js]
  Start --> Init[Database, recovery, reward installation, search indexes and daily statistics]
  Mobile[Mobile viewer] --> App
  Admin[Admin browser] --> App
  Providers[Verified provider callbacks] --> App
  App --> Security[Security, CORS, logging and parsing]
  Security --> Routes[routes] --> Checks[Middleware and validators]
  Checks --> Controllers[controllers] --> Services[services] --> Models[models] --> DB[(MongoDB)]
  Services --> Storage[FFmpeg and R2]
  Services --> External[Identity, billing, ads and push providers]
  Controllers --> Response[JSON, acknowledgement or media stream]
  App --> Errors[Global error handling]
~~~

Keep HTTP mapping in routes and controllers, business rules in services and persistence constraints in models. Starting the app factory alone skips server initialization and scheduled work.

## Identity and data ownership

- Guest viewers have authenticated sessions. Access tokens last 15 minutes and refresh tokens rotate with a 30-day lifetime. Verify live account state, session version and revocation. Social sign-in uses provider proof and the current viewer session. Keep guest merge and deletion recovery idempotent. Offer history prevents repeated newcomer benefits after deletion.
- Admin sessions use a separate two-hour token in an HttpOnly cookie. Session restoration recovers CSRF metadata without extending expiry. Check role, session revocation and browser request headers on the server. The admin console guide explains refresh behavior.
- Catalogue reads filter published series. Featured and new windows live in catalogueWindows.service.js. Trending combines likes, qualified views and shares. Keep search index maintenance aligned with writes. Identical public reads can share a pending promise. Completed and failed reads are discarded. Keep viewer-specific results outside that mechanism.

## Playback and measurement

~~~mermaid
sequenceDiagram
  participant App
  participant API
  participant DB as MongoDB
  participant Media as Storage
  App->>API: Request episode page and series access
  API->>DB: Read playable inventory, starts and grants
  App->>API: GET episode play
  API->>DB: Check publication, eligibility and quality
  alt Unlock required
    API-->>App: Unlock required
    App->>API: Coin unlock or verified ad flow
    App->>API: Retry after confirmed grant
  end
  API->>DB: Record start and eligible analytics event
  API-->>App: Signed playlist and playback metadata
  alt Edge mode
    App->>Worker: Signed playlist and segment requests
    Worker->>API: HEAD current revision before cache
    Worker->>Media: Private R2 on miss
    Worker-->>App: Rewritten manifest or binary segment
  else Local mode
    App->>API: Signed playlist and segment requests
    API->>Media: Read validated asset
    API-->>App: Rewritten manifest or binary segment
  end
  App->>API: PUT history and POST analytics/view
~~~

The included allowance is one third of playable episodes rounded down, with a minimum of one for a nonempty series and a cap of ten. An eligible episode can still require an unlock. Keep coin debit and permanent grant atomic. Verify VIP eligibility for 1080p. Signed URLs expire within five minutes and VIP expiry can shorten them. Each asset request checks availability and signature. The analytics event can reuse the authorized drama snapshot within the request. Keep starts, resume checkpoints and qualified unique views separate.

## Publishing, rewards and operations

- Validate artwork and uploads before publication. Preserve processing states, HLS renditions, watermarking, thumbnail generation and temporary workspace cleanup. The first episode uses series artwork. Later episodes can use extracted frames.
- Keep task completion, pending credits and collection distinct. Social queues have independent progression. Episode unlock ads, bonus ads and check-in bonuses have separate accounting. Verify callbacks before granting value. Use server settings for current prices and limits.
- Run **npm test** with disposable MongoDB instances. MONGOMS_SYSTEM_BINARY can point to a compatible installed binary. Exercise success, denial, retry and duplicate requests when changing grants.
- Activity logs under logs retain seven UTC calendar dates. Correlate route, duration, status and request ID. Remove private data before sharing diagnostics.
- For the local k6 harness run **node scripts/runLoad.cjs smoke** first. Other modes are load, media and staggered. Media needs the preview fixture. Runs overwrite matching summaries. The mixed test met its latency target after optimization, while simultaneous starts still had connection refusals. See the [benchmark review](scripts/k6-review.md). Repeat on separate staging hosts before estimating capacity.

## HTTP request map

All paths are relative to **/api/v1**. A colon marks a path parameter and *asset represents the remaining media path. Viewer includes authenticated guests. API only means the endpoint is available without a direct call identified in this client. The router column links to the request validation and handler registration.

| Method | Path | Access | Caller or entry point | Router |
|---|---|---|---|---|
| GET | `/admin/analytics/categories` | Editor or super admin | analytics.ts / reportApi.ts | [adminAnalytics](src/routes/adminAnalytics.routes.js) |
| GET | `/admin/analytics/daily-active-users` | Editor or super admin | API only | [adminAnalytics](src/routes/adminAnalytics.routes.js) |
| GET | `/admin/analytics/dramas` | Editor or super admin | analytics.ts / reportApi.ts | [adminAnalytics](src/routes/adminAnalytics.routes.js) |
| GET | `/admin/analytics/dramas/:dramaId/episodes` | Editor or super admin | analytics.ts / reportApi.ts | [adminAnalytics](src/routes/adminAnalytics.routes.js) |
| GET | `/admin/analytics/dramas/:dramaId/funnel` | Editor or super admin | analytics.ts / reportApi.ts | [adminAnalytics](src/routes/adminAnalytics.routes.js) |
| GET | `/admin/analytics/dramas/:dramaId/summary` | Editor or super admin | analytics.ts / reportApi.ts | [adminAnalytics](src/routes/adminAnalytics.routes.js) |
| GET | `/admin/analytics/earnings` | Super admin | EarningsReport / AdBreakdown | [earnings](src/routes/earnings.routes.js) |
| GET | `/admin/analytics/earnings/ads` | Super admin | EarningsReport / AdBreakdown | [earnings](src/routes/earnings.routes.js) |
| PUT | `/admin/analytics/earnings/ads` | Super admin | EarningsReport / AdBreakdown | [earnings](src/routes/earnings.routes.js) |
| GET | `/admin/analytics/overview` | Editor or super admin | analytics.ts / reportApi.ts | [adminAnalytics](src/routes/adminAnalytics.routes.js) |
| GET | `/admin/categories` | Editor or super admin | catalogueApi.ts | [admin](src/routes/admin.routes.js) |
| POST | `/admin/categories` | Editor or super admin | catalogueApi.ts | [admin](src/routes/admin.routes.js) |
| GET | `/admin/categories/:id` | Editor or super admin | API only | [admin](src/routes/admin.routes.js) |
| PUT | `/admin/categories/:id` | Editor or super admin | catalogueApi.ts | [admin](src/routes/admin.routes.js) |
| DELETE | `/admin/categories/:id` | Editor or super admin | catalogueApi.ts | [admin](src/routes/admin.routes.js) |
| GET | `/admin/dramas` | Editor or super admin | catalogueApi.ts | [admin](src/routes/admin.routes.js) |
| POST | `/admin/dramas` | Editor or super admin | catalogueApi.ts | [admin](src/routes/admin.routes.js) |
| GET | `/admin/dramas/:id` | Editor or super admin | catalogueApi.ts | [admin](src/routes/admin.routes.js) |
| PUT | `/admin/dramas/:id` | Editor or super admin | catalogueApi.ts | [admin](src/routes/admin.routes.js) |
| DELETE | `/admin/dramas/:id` | Editor or super admin | catalogueApi.ts | [admin](src/routes/admin.routes.js) |
| POST | `/admin/dramas/:id/cover` | Editor or super admin | catalogueApi.ts | [cover](src/routes/cover.routes.js) |
| POST | `/admin/dramas/:id/featured-cover` | Editor or super admin | catalogueApi.ts | [cover](src/routes/cover.routes.js) |
| GET | `/admin/episodes` | Editor or super admin | catalogueApi.ts | [admin](src/routes/admin.routes.js) |
| POST | `/admin/episodes` | Editor or super admin | EpisodesPage | [admin](src/routes/admin.routes.js) |
| GET | `/admin/episodes/:id` | Editor or super admin | catalogueApi.ts | [admin](src/routes/admin.routes.js) |
| PUT | `/admin/episodes/:id` | Editor or super admin | API only | [admin](src/routes/admin.routes.js) |
| DELETE | `/admin/episodes/:id` | Editor or super admin | API only | [admin](src/routes/admin.routes.js) |
| POST | `/admin/episodes/:id/upload` | Editor or super admin | catalogueApi.ts | [adminMedia](src/routes/adminMedia.routes.js) |
| POST | `/admin/login` | Admin credentials | authService.ts | [admin](src/routes/admin.routes.js) |
| POST | `/admin/logout` | Editor or super admin | authService.ts | [admin](src/routes/admin.routes.js) |
| GET | `/admin/rewards` | Super admin | RewardsPage / RewardSettings | [reward](src/routes/reward.routes.js) |
| POST | `/admin/rewards/prices` | Super admin | RewardsPage / RewardSettings | [reward](src/routes/reward.routes.js) |
| POST | `/admin/rewards/queue` | Super admin | RewardsPage / RewardSettings | [reward](src/routes/reward.routes.js) |
| POST | `/admin/rewards/remove-link` | Super admin | RewardsPage / RewardSettings | [reward](src/routes/reward.routes.js) |
| POST | `/admin/rewards/tasks` | Super admin | RewardsPage / RewardSettings | [reward](src/routes/reward.routes.js) |
| PATCH | `/admin/rewards/tasks/:id` | Super admin | RewardsPage / RewardSettings | [reward](src/routes/reward.routes.js) |
| GET | `/admin/session` | Editor or super admin | authService.ts | [admin](src/routes/admin.routes.js) |
| GET | `/admin/support` | Super admin | SupportPage | [support](src/routes/support.routes.js) |
| POST | `/analytics/view` | Viewer | progress.ts | [view](src/routes/view.routes.js) |
| POST | `/auth/guest` | Installation | apiClient.ts | [auth](src/routes/auth.routes.js) |
| POST | `/auth/logout` | Refresh token | apiClient.ts | [auth](src/routes/auth.routes.js) |
| POST | `/auth/refresh` | Refresh token | apiClient.ts | [auth](src/routes/auth.routes.js) |
| POST | `/auth/social` | Viewer | socialSignIn.ts | [auth](src/routes/auth.routes.js) |
| GET | `/categories` | Public | catalogue.ts | [catalogue](src/routes/catalogue.routes.js) |
| GET | `/covers/:filename` | Public | Artwork loader | [cover](src/routes/cover.routes.js) |
| GET | `/dramas` | Public | homeRows.ts | [catalogue](src/routes/catalogue.routes.js) |
| GET | `/dramas/:dramaId` | Public | drama.ts / home.ts | [catalogue](src/routes/catalogue.routes.js) |
| GET | `/dramas/:dramaId/episodes` | Public | drama.ts / home.ts | [catalogue](src/routes/catalogue.routes.js) |
| GET | `/dramas/:dramaId/next` | Viewer | useNextSeries | [release](src/routes/release.routes.js) |
| PUT | `/episodes/:episodeId/like` | Viewer | social.ts | [social](src/routes/social.routes.js) |
| DELETE | `/episodes/:episodeId/like` | Viewer | social.ts | [social](src/routes/social.routes.js) |
| GET | `/episodes/:episodeId/play` | Viewer | playback.ts | [playback](src/routes/playback.routes.js) |
| PUT | `/episodes/:episodeId/quality` | Viewer | playback.ts | [playback](src/routes/playback.routes.js) |
| POST | `/episodes/:episodeId/share` | Viewer | social.ts | [social](src/routes/social.routes.js) |
| GET | `/episodes/:episodeId/social` | Viewer | API only | [social](src/routes/social.routes.js) |
| POST | `/episodes/:episodeId/social/start` | Viewer | social.ts | [social](src/routes/social.routes.js) |
| GET | `/episodes/:episodeId/stream/*asset` | Local signed URL | Native HLS player | [playback](src/routes/playback.routes.js) |
| POST | `/favorites/:dramaId` | Viewer | drama.ts / library.ts | [user](src/routes/user.routes.js) |
| DELETE | `/favorites/:dramaId` | Viewer | drama.ts / library.ts | [user](src/routes/user.routes.js) |
| GET | `/for-you` | Viewer | API only | [release](src/routes/release.routes.js) |
| GET | `/for-you/feed` | Viewer | forYou.ts | [release](src/routes/release.routes.js) |
| GET | `/health` | Public | Operations | [health](src/routes/health.routes.js) |
| PUT | `/history` | Viewer | progress.ts / library.ts / drama.ts | [user](src/routes/user.routes.js) |
| GET | `/home` | Public | home.ts | [catalogue](src/routes/catalogue.routes.js) |
| GET | `/home/trending` | Public | homeRows.ts | [catalogue](src/routes/catalogue.routes.js) |
| GET | `/me` | Viewer | VipMembership | [user](src/routes/user.routes.js) |
| DELETE | `/me` | Member and provider proof | apiClient.ts | [user](src/routes/user.routes.js) |
| PUT | `/me` | Viewer | API only | [user](src/routes/user.routes.js) |
| GET | `/me/favorites` | Viewer | drama.ts / library.ts | [user](src/routes/user.routes.js) |
| GET | `/me/history` | Viewer | progress.ts / library.ts / drama.ts | [user](src/routes/user.routes.js) |
| GET | `/me/notifications` | Viewer | notifications.ts | [release](src/routes/release.routes.js) |
| PUT | `/me/notifications/clear` | Viewer | notifications.ts | [release](src/routes/release.routes.js) |
| PUT | `/me/notifications/open` | Viewer | notifications.ts | [release](src/routes/release.routes.js) |
| PUT | `/me/push` | Viewer | releaseAlerts.ts | [release](src/routes/release.routes.js) |
| GET | `/releases` | Viewer | releaseAlerts.ts | [release](src/routes/release.routes.js) |
| GET | `/rewards` | Viewer | rewards.ts / RewardsScreen | [reward](src/routes/reward.routes.js) |
| POST | `/rewards/checkin` | Viewer | rewards.ts / RewardsScreen | [reward](src/routes/reward.routes.js) |
| POST | `/rewards/claim` | Viewer | rewards.ts / RewardsScreen | [reward](src/routes/reward.routes.js) |
| POST | `/rewards/collect` | Viewer | useRewardClaims | [reward](src/routes/reward.routes.js) |
| POST | `/rewards/purchases` | Provider verification | Purchase provider | [reward](src/routes/reward.routes.js) |
| GET | `/rewards/series/:id/access` | Viewer | drama.ts | [reward](src/routes/reward.routes.js) |
| POST | `/rewards/unlock` | Viewer | playback.ts | [reward](src/routes/reward.routes.js) |
| GET | `/rewards/verify` | Provider verification | Ad provider | [reward](src/routes/reward.routes.js) |
| GET | `/rewards/vip` | Viewer | rewards.ts / RewardsScreen | [reward](src/routes/reward.routes.js) |
| GET | `/search` | Public | SearchScreen | [catalogue](src/routes/catalogue.routes.js) |
| POST | `/support` | Viewer | ProfileSupport | [support](src/routes/support.routes.js) |

## Project file tree

This snapshot covers application source, tests, assets, scripts and project configuration. Generated native projects, local credentials, dependencies, build output, logs and raw benchmark data are excluded.

~~~text
backend/
+-- package-lock.json
+-- package.json
+-- README.md
+-- scripts/
|   +-- createAdmin.js
|   +-- journey.k6.js
|   +-- k6-review.md
|   +-- media.k6.js
|   +-- playDemo.js
|   +-- previewThumbnails.js
|   +-- runLoad.cjs
|   +-- seed.js
|   +-- seedPreview.js
|   +-- seedViews.js
+-- src/
|   +-- app.js
|   +-- config/
|   |   +-- database.js
|   |   +-- env.js
|   |   +-- google.js
|   |   +-- mediaWorkspace.js
|   |   +-- policy.js
|   |   +-- production.js
|   |   +-- providers.js
|   |   +-- rewards.js
|   |   +-- videoQuality.js
|   +-- controllers/
|   |   +-- admin.controller.js
|   |   +-- adminAnalytics.controller.js
|   |   +-- adminMedia.controller.js
|   |   +-- auth.controller.js
|   |   +-- catalogue.controller.js
|   |   +-- cover.controller.js
|   |   +-- earnings.controller.js
|   |   +-- health.controller.js
|   |   +-- playback.controller.js
|   |   +-- release.controller.js
|   |   +-- reward.controller.js
|   |   +-- social.controller.js
|   |   +-- support.controller.js
|   |   +-- user.controller.js
|   |   +-- view.controller.js
|   +-- database/

|   +-- jobs/
|   |   +-- dailyStats.js
|   +-- middleware/
|   |   +-- adminAuth.middleware.js
|   |   +-- adminCookie.js
|   |   +-- auth.middleware.js
|   |   +-- errorHandler.js
|   |   +-- registered.js
|   |   +-- security.js
|   |   +-- videoUpload.middleware.js
|   +-- models/
|   |   +-- adminSearch.js
|   |   +-- AdminUser.js
|   |   +-- Category.js
|   |   +-- DailyStats.js
|   |   +-- Drama.js
|   |   +-- dramaSearch.js
|   |   +-- Earnings.js
|   |   +-- Episode.js
|   |   +-- EpisodeProgress.js
|   |   +-- EpisodeSocial.js
|   |   +-- EpisodeView.js
|   |   +-- Favorite.js
|   |   +-- OfferHistory.js
|   |   +-- RefreshToken.js
|   |   +-- Release.js
|   |   +-- RewardSettings.js
|   |   +-- RewardTask.js
|   |   +-- SeriesQuality.js
|   |   +-- SeriesRevenue.js
|   |   +-- SupportMessage.js
|   |   +-- User.js
|   |   +-- ViewEvent.js
|   |   +-- WatchHistory.js
|   +-- routes/
|   |   +-- admin.routes.js
|   |   +-- adminAnalytics.routes.js
|   |   +-- adminMedia.routes.js
|   |   +-- auth.routes.js
|   |   +-- catalogue.routes.js
|   |   +-- cover.routes.js
|   |   +-- earnings.routes.js
|   |   +-- health.routes.js
|   |   +-- playback.routes.js
|   |   +-- release.routes.js
|   |   +-- reward.routes.js
|   |   +-- social.routes.js
|   |   +-- support.routes.js
|   |   +-- user.routes.js
|   |   +-- view.routes.js
|   +-- server.js
|   +-- services/
|   |   +-- accountDeletion.service.js
|   |   +-- activityLog.service.js
|   |   +-- admin.service.js
|   |   +-- adminAnalytics.service.js
|   |   +-- adminAuth.service.js
|   |   +-- adminMedia.service.js
|   |   +-- adVerification.service.js
|   |   +-- auth.service.js
|   |   +-- builtinRewards.service.js
|   |   +-- catalogue.service.js
|   |   +-- catalogueSearch.service.js
|   |   +-- catalogueViews.service.js
|   |   +-- catalogueWindows.service.js
|   |   +-- cover.service.js
|   |   +-- coverage.service.js
|   |   +-- dailyAds.service.js
|   |   +-- dailyStats.service.js
|   |   +-- earnings.service.js
|   |   +-- facebook.service.js
|   |   +-- google.service.js
|   |   +-- guestMerge.service.js
|   |   +-- guestRecords.service.js
|   |   +-- health.service.js
|   |   +-- hlsManifest.js
|   |   +-- nextDrama.service.js
|   |   +-- notification.service.js
|   |   +-- offerHistory.service.js
|   |   +-- playback.service.js
|   |   +-- purchase.service.js
|   |   +-- release.service.js
|   |   +-- reward.service.js
|   |   +-- rewardCollection.service.js
|   |   +-- seriesEngagement.service.js
|   |   +-- seriesRevenue.service.js
|   |   +-- session.service.js
|   |   +-- sharePendingRead.js
|   |   +-- social.service.js
|   |   +-- socialLogin.service.js
|   |   +-- socialRewards.service.js
|   |   +-- storage.service.js
|   |   +-- storeReceipt.service.js
|   |   +-- support.service.js
|   |   +-- token.service.js
|   |   +-- trending.service.js
|   |   +-- user.service.js
|   |   +-- videoWatermark.js
|   |   +-- view.service.js
|   +-- validators/
|       +-- admin.validator.js
|       +-- auth.validator.js
|       +-- catalogue.validator.js
|       +-- user.validator.js
+-- test/
|   +-- accountDeletion.test.js
|   +-- activityLog.test.js
|   +-- admin.crud.test.js
|   +-- admin.episode-upload.test.js
|   +-- admin.login.test.js
|   +-- adminAnalytics.test.js
|   +-- adminCookie.test.js
|   +-- adminSearch.test.js
|   +-- adVerification.test.js
|   +-- auth.guest.test.js
|   +-- auth.logout.test.js
|   +-- auth.refresh.test.js
|   +-- builtinRewards.test.js
|   +-- catalogue.categories.test.js
|   +-- catalogue.drama-detail.test.js
|   +-- catalogue.dramas.test.js
|   +-- catalogue.episodes.test.js
|   +-- catalogue.home.test.js
|   +-- catalogue.integration.test.js
|   +-- catalogue.pagination.test.js
|   +-- catalogue.search.test.js
|   +-- catalogue.seed.test.js
|   +-- catalogueWindows.test.js
|   +-- dailyStats.test.js
|   +-- drama.cover.test.js
|   +-- earnings.test.js
|   +-- episodeAccess.test.js
|   +-- episodeArtwork.test.js
|   +-- guestMerge.test.js
|   +-- media.r2.test.js
|   +-- pageWindows.test.js
|   +-- playback.quality.test.js
|   +-- playback.signed-url.test.js
|   +-- releases.test.js
|   +-- rewards.test.js
|   +-- runtimeConfig.test.js
|   +-- security.test.js
|   +-- seedViews.test.js
|   +-- seriesAllowance.test.js
|   +-- seriesEngagement.test.js
|   +-- sessionAuthorization.test.js
|   +-- sharePendingRead.test.js
|   +-- social.test.js
|   +-- socialLogin.test.js
|   +-- socialQueues.test.js
|   +-- support.test.js
|   +-- trending.test.js
|   +-- user.favorite-add.test.js
|   +-- user.favorite-delete.test.js
|   +-- user.favorites-get.test.js
|   +-- user.history-get.test.js
|   +-- user.history-update.test.js
|   +-- user.profile-get.test.js
|   +-- user.profile-update.test.js
|   +-- view.test.js
+-- test-support/
    +-- adminSession.js
    +-- analyticsDatabase.js
    +-- fakeAdminModels.js
    +-- fakeCatalogueModels.js
    +-- fakeModels.js
    +-- fakeUserModels.js
~~~

## Related references

[Decisions](../docs/DECISIONS.md) / [Data model](../docs/schema.md) / [API contract](../docs/api.md) / [admin](../admin/README.md) / [mobile](../mobile/README.md)

Links to sibling projects assume a shared workspace. Keep this guide synchronized with route changes. Never commit private environment files, real account data, tokens, signed URLs or provider credentials.

## Container deployment

Build the Dockerfile from the backend directory. Provide production settings at runtime through the hosting secret manager. The process runs as the node user and listens on PORT, default 3000. Give it writable temporary space for encoding and writable storage for /app/logs. Keep the API behind an HTTPS reverse proxy. Forward /api/v1 and /internal/media unchanged, replace untrusted forwarding headers, and match the trusted proxy IP list to the actual ingress. Align proxy upload limits and timeouts with media processing. Check health, database startup, R2 upload and signed playback before routing traffic. Start with one scheduler instance until coordination of background jobs is verified.

## Edge playback

Normal development starts with local signed HLS. Production requires the private bucket, Worker hostname, ES256 key ID and private key, plus a separate availability secret. See [.env.example](.env.example) for the new variable names. Local stream routes deny access in edge mode. The authenticated HEAD /internal/media/:id/:version route is outside /api/v1 and checks the published revision on every asset. Keep its path, scheme and Authorization header intact at ingress.

Read [selection and credentials](../docs/EDGE_MEDIA_CONFIGURATION.md), [security](../docs/EDGE_MEDIA_SECURITY.md), [isolated tests](../docs/EDGE_MEDIA_LOCAL_TESTING.md), [production setup](../docs/EDGE_MEDIA_PRODUCTION_SETUP.md) and [rollback](../docs/EDGE_MEDIA_ROLLBACK.md).
