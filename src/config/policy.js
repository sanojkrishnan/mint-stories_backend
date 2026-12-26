// Fixed lifetimes and catalogue limits shared by backend services.
module.exports = Object.freeze({
  ACCESS_TOKEN_LIFETIME_SECONDS: 15 * 60,
  REFRESH_TOKEN_LIFETIME_MS: 30 * 24 * 60 * 60 * 1000,
  OTP_CODE_LIFETIME_MS: 5 * 60 * 1000,
  ADMIN_TOKEN_LIFETIME_SECONDS: 2 * 60 * 60,
  PLAYBACK_URL_TTL_SECONDS: 5 * 60,
  coverMaxMiB: 5,
  playlistMaxBytes: 1024 * 1024,
  jsonBodyLimit: '100kb',
  requestLimits: Object.freeze({
    api: 1200, adminLogin: 10, guest: 20, refresh: 100, signIn: 10,
    password: 10, otpVerify: 30, support: 10, deleteAccount: 5,
  }),
  requestWindowMs: 10 * 60 * 1000,
  purchaseClockSkewMs: 5 * 60 * 1000,
  trendingLimit: 50,
  featuredDays: 7,
  DEFAULT_PAGE_SIZE: 20,
});
