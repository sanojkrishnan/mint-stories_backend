const mongoose = require('mongoose');

/** Builds health details without exposing connection configuration. */
function getHealthStatus() {
  return {
    status: 'ok',
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
  };
}

module.exports = { getHealthStatus };
