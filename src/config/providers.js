// Pin trusted destinations independently of credentials supplied by deployment.
module.exports = {
  adKeysUrl: 'https://www.gstatic.com/admob/reward/verifier-keys.json',
  adKeysCacheMs: 60 * 60 * 1000,
  pushUrl: 'https://exp.host/--/api/v2/push/send',
  pushBatchSize: 100,

  // Derive the R2 endpoint from the configured Cloudflare account.
  storageEndpoint(accountId) {
    return `https://${accountId}.r2.cloudflarestorage.com`;
  },

  // Resolve the public task link for this deployment.
  rewardUrl(name) {
    return process.env['REWARD_' + name + '_URL'];
  },

  // Read provider credentials on use so rotations do not require module reloads.
  get adUnitIds() { return process.env.ADMOB_UNIT_ID; },
  // Optional token for authenticated push delivery.
  get pushToken() { return process.env.EXPO_ACCESS_TOKEN; },
  // Shared authorization header for purchase callbacks.
  get purchaseSecret() { return process.env.REVENUECAT_WEBHOOK_SECRET; },
  // SMS delivery endpoint and its matching token.
  get smsUrl() { return process.env.OTP_DELIVERY_URL; },
  // Keep the SMS token server-side.
  get smsToken() { return process.env.OTP_DELIVERY_TOKEN; },
};
