const { receivePurchase } = require('../services/purchase.service');

// Acknowledge the store only after the wallet write finishes.
exports.purchase = async function purchase(request, response) {
  await receivePurchase(request.get('Authorization'), request.body?.event);
  response.sendStatus(200);
};

const service = require('../services/reward.service');
const verifyAd = require('../services/adVerification.service');

// Preserve the number array for older clients while exposing pending payments.
exports.episodeAccess = async function episodeAccess(request, response) {
  const { eligible, requiresUnlock, freeEpisodes } = await service.episodeAccess(request.user, request.validatedParams);
  response.json({ success: true, data: eligible, requiresUnlock, freeEpisodes });
};

// Dispatch a validated wallet or administration operation.
exports.handle = function handle(operation) {
  // Wrap results in the common API envelope.
  return async function respond(request, response) {
    const data = await service[operation](request.user || request.admin, request.validatedBody ?? request.validatedQuery, request.validatedParams);
    response.json({ success: true, data });
  };
};

// Acknowledge callbacks after durable reward processing.
exports.verify = async function verify(request, response) {
  await service.rewardAd(await verifyAd(request.originalUrl));
  response.sendStatus(200);
};
