const { getHealthStatus } = require('../services/health.service');

/** Returns process and database readiness information. */
function getHealth(_request, response) {
  response.status(200).json({ success: true, data: getHealthStatus() });
}

module.exports = { getHealth };
