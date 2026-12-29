const path = require("node:path");
const dotenv = require("dotenv");
const Joi = require("joi");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

// Isolated test runs can start on a clean checkout without permanent signing keys.
if (process.env.NODE_TEST_CONTEXT && process.env.NODE_ENV !== 'production') {
  for (const name of ['JWT_ACCESS_SECRET', 'JWT_ADMIN_SECRET', 'OTP_HASH_SECRET', 'PLAYBACK_SIGNING_SECRET', 'OFFER_HISTORY_SECRET']) {
    if (!process.env[name]) process.env[name] = require('node:crypto').randomBytes(48).toString('hex');
  }
}

const environmentSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid("development", "test", "production")
    .default("development"),
  PORT: Joi.number().port().default(3000),
  EPISODE_ADS: Joi.number().integer().valid(1, 2).default(1),
  VIDEO_UPLOAD_MAX_MIB: Joi.number().integer().min(1).max(2048).default(2048),
  MONGO_CONNECT_TIMEOUT_MS: Joi.number().integer().min(500).max(60000).default(5000),
  SMS_TIMEOUT_MS: Joi.number().integer().min(500).max(60000).default(8000),
  PUSH_TIMEOUT_MS: Joi.number().integer().min(500).max(60000).default(10000),
  ADMOB_VERIFIER_KEYS_URL: Joi.string().valid('https://www.gstatic.com/admob/reward/verifier-keys.json')
    .default('https://www.gstatic.com/admob/reward/verifier-keys.json'),
  AD_KEYS_CACHE_MS: Joi.number().integer().min(60000).max(86400000).default(3600000),
  AD_KEYS_TIMEOUT_MS: Joi.number().integer().min(500).max(60000).default(5000),
  MONGODB_URI: Joi.string()
    .uri({ scheme: ["mongodb", "mongodb+srv"] })
    .default("mongodb://127.0.0.1:27017/mint_stories"),
  CORS_ORIGINS: Joi.string().default("http://localhost:5173"),
  JWT_ACCESS_SECRET: Joi.string().min(32).required(),
  OFFER_HISTORY_SECRET: Joi.string().min(32).required(),
  OTP_HASH_SECRET: Joi.string().min(32).required(),
  JWT_ADMIN_SECRET: Joi.string().min(32).required(),
  PLAYBACK_SIGNING_SECRET: Joi.string().min(32).required(),
  R2_ACCOUNT_ID: Joi.when("NODE_ENV", {
    is: "production",
    then: Joi.string().min(1).required(),
    otherwise: Joi.string().allow("").default(""),
  }),
  R2_ACCESS_KEY_ID: Joi.when("NODE_ENV", {
    is: "production",
    then: Joi.string().min(1).required(),
    otherwise: Joi.string().allow("").default(""),
  }),
  R2_SECRET_ACCESS_KEY: Joi.when("NODE_ENV", {
    is: "production",
    then: Joi.string().min(1).required(),
    otherwise: Joi.string().allow("").default(""),
  }),
  R2_BUCKET: Joi.when("NODE_ENV", {
    is: "production",
    then: Joi.string().min(1).required(),
    otherwise: Joi.string().allow("").default(""),
  }),
  API_PUBLIC_BASE_URL: Joi.when("NODE_ENV", {
    is: "production",
    then: Joi.string().uri().required(),
    otherwise: Joi.string().uri().allow("").default(""),
  }),
  FFMPEG_PATH: Joi.string().allow("").default(""),
}).unknown(true);

const { error, value } = environmentSchema.validate(process.env, {
  abortEarly: false,
  convert: true,
});

if (error) {
  const invalidKeys = new Set();

  for (const detail of error.details) {
    invalidKeys.add(detail.path.join("."));
  }

  throw new Error(
    `Invalid environment configuration for: ${[...invalidKeys].join(", ")}`,
  );
}

const corsOrigins = [];

for (const origin of value.CORS_ORIGINS.split(",")) {
  const trimmedOrigin = origin.trim();

  if (trimmedOrigin) {
    corsOrigins.push(trimmedOrigin);
  }
}

module.exports = {
  environment: {
    nodeEnv: value.NODE_ENV,
    smtp: require('./smtp').smtpSettings(value),
    trustedProxies: value.NODE_ENV === 'production'
      ? require('./production').productionSettings(value, corsOrigins) : [],
    port: value.PORT,
    episodeAds: value.EPISODE_ADS,
    maxVideoBytes: value.VIDEO_UPLOAD_MAX_MIB * 1024 * 1024,
    mongoConnectTimeoutMs: value.MONGO_CONNECT_TIMEOUT_MS,
    smsTimeoutMs: value.SMS_TIMEOUT_MS,
    pushTimeoutMs: value.PUSH_TIMEOUT_MS,
    adKeysUrl: value.ADMOB_VERIFIER_KEYS_URL,
    adKeysCacheMs: value.AD_KEYS_CACHE_MS,
    adKeysTimeoutMs: value.AD_KEYS_TIMEOUT_MS,
    mongoUri: value.MONGODB_URI,
    corsOrigins,
    jwtAccessSecret: value.JWT_ACCESS_SECRET,
    offerHistorySecret: value.OFFER_HISTORY_SECRET,
    otpHashSecret: value.OTP_HASH_SECRET,
    jwtAdminSecret: value.JWT_ADMIN_SECRET,
    playbackSigningSecret: value.PLAYBACK_SIGNING_SECRET,
    r2AccountId: value.R2_ACCOUNT_ID,
    r2AccessKeyId: value.R2_ACCESS_KEY_ID,
    r2SecretAccessKey: value.R2_SECRET_ACCESS_KEY,
    r2Bucket: value.R2_BUCKET,
    apiPublicBaseUrl: value.API_PUBLIC_BASE_URL,
    ffmpegPath: value.FFMPEG_PATH,
  },
};
