const service = require('../services/reward.service');
const verifyAd = require('../services/adVerification.service');

// Dispatch a validated wallet or administration operation.
exports.handle = function handle(operation) {
  // Wrap results in the common API envelope.
  return async function respond(request, response) {
    const data = await service[operation](request.user || request.admin, request.validatedBody, request.validatedParams);
    response.json({ success: true, data });
  };
};

// Acknowledge callbacks after durable reward processing.
exports.verify = async function verify(request, response) {
  await service.rewardAd(await verifyAd(request.originalUrl));
  response.sendStatus(200);
};
